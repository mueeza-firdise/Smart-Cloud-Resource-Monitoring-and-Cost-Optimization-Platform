import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import {createServer as createViteServer} from 'vite';
import {
  dispatchSingleAlert,
  evaluateAlertRulesForStep,
  serializeAlertDelivery,
  serializeAlertRule,
  validateAlertRulePayload,
} from './server/alerts.ts';
import {formatTimestamp} from './server/db.ts';
import {
  analyzeUploadedDocument,
  fetchLiveCloudBenchmark,
  formatGeminiError,
  resolveSupportedModel,
  streamClusterAssistantReply,
  SUPPORTED_DOCUMENT_MIME_TYPES,
} from './server/gemini.ts';
import {forecastNext3Steps, predictFutureCpu, trainLinearRegressionModel} from './server/ml.ts';
import {buildPdfReportBuffer} from './server/pdf.ts';
import {calculateCostMetrics, evaluateAutoScaling} from './server/scaler.ts';
import {
  apiErrorMiddleware,
  createRateLimiter,
  enforceSameOriginApiPolicy,
  normalizeSessionId,
  sanitizeBodyMiddleware,
  securityHeadersMiddleware,
} from './server/security.ts';
import {
  appendChatMessages,
  clearChatHistory,
  createAlertRule,
  deleteAlertRule,
  deleteDocumentAnalysis,
  getAlertDeliveries,
  getAlertRuleById,
  getAlertRules,
  getChatHistory,
  getDocumentAnalyses,
  getUserDashboardHistory,
  getUserScalingConfig,
  logUserSimulationStep,
  resetUserDemoBaseline,
  saveDocumentAnalysis,
  updateAlertRule,
  updateUserScalingConfig,
} from './src/db/cloudRepo.ts';
import {
  getUserByUsername,
  isUsernameAvailable,
  normalizeUsername,
  registerUsernameForUser,
} from './src/db/users.ts';
import {
  requireAuth,
  requireFirebaseUserAllowUnverified,
  type AuthRequest,
} from './src/middleware/auth.ts';
import firebaseConfig from './firebase-applet-config.json' with {type: 'json'};

const PORT = Number(process.env.PORT || 3000);
const PROJECT_ROOT = path.resolve(process.cwd(), 'project');

function collectProjectFiles(dir: string, relBase = ''): string[] {
  const results: string[] = [];
  const entries = fs.readdirSync(dir, {withFileTypes: true});
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === '__pycache__' || entry.name === 'cloud.db') {
      continue;
    }
    const relPath = relBase ? `${relBase}/${entry.name}` : entry.name;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectProjectFiles(fullPath, relPath));
    } else if (!entry.name.endsWith('.pkl') && !entry.name.endsWith('.db')) {
      results.push(relPath);
    }
  }
  return results.sort();
}

async function startServer() {
  const mlModel = trainLinearRegressionModel();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(securityHeadersMiddleware);
  app.use('/api', enforceSameOriginApiPolicy);
  app.use(
    '/api',
    createRateLimiter({
      windowMs: 60_000,
      maxRequests: 120,
      keyPrefix: 'api_global',
      keyBy: 'ip',
    }),
  );

  const standardJsonParser = express.json({limit: '256kb'});
  const documentJsonParser = express.json({limit: '35mb'});
  app.use('/api', (req, res, next) => {
    if (req.path === '/documents/analyze' && req.method.toUpperCase() === 'POST') {
      documentJsonParser(req, res, next);
    } else {
      standardJsonParser(req, res, next);
    }
  });
  app.use('/api', sanitizeBodyMiddleware);

  const aiActionLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 15,
    keyPrefix: 'ai_ops',
    keyBy: 'userOrIp',
  });
  const mutationLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 30,
    keyPrefix: 'mut_ops',
    keyBy: 'userOrIp',
  });
  const simulateLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 60,
    keyPrefix: 'sim_ops',
    keyBy: 'userOrIp',
  });
  const authLimiter = createRateLimiter({
    windowMs: 5 * 60_000,
    maxRequests: 20,
    keyPrefix: 'auth_ops',
    keyBy: 'ip',
  });

  app.get('/api/auth/me', requireAuth, (req: AuthRequest, res) => {
    res.json({user: req.dbUser});
  });

  app.get('/api/auth/check-username', authLimiter, async (req, res) => {
    try {
      const raw = String(req.query.username || '');
      const normalized = normalizeUsername(raw);
      if (!normalized) {
        res.json({valid: false, available: false});
        return;
      }
      const available = await isUsernameAvailable(normalized);
      res.json({valid: true, available});
    } catch (error) {
      console.error('Username availability check failed:', error);
      res.status(500).json({error: 'Unable to verify username availability.'});
    }
  });

  app.post(
    '/api/auth/register-username',
    authLimiter,
    requireFirebaseUserAllowUnverified,
    async (req: AuthRequest, res) => {
      try {
        const rawUsername = typeof req.body?.username === 'string' ? req.body.username : '';
        const email = String(req.user?.email || '').trim().slice(0, 254);
        const result = await registerUsernameForUser(req.user!.uid, email, rawUsername);
        if (!result.ok) {
          res.status(result.status).json({error: result.reason});
          return;
        }
        res.json({
          username: result.username,
          displayName: result.displayName,
        });
      } catch (error) {
        console.error('Register username failed:', error);
        res.status(500).json({error: 'Unable to save username.'});
      }
    },
  );

  app.post('/api/auth/username-signin', authLimiter, async (req, res) => {
    try {
      const rawUsername = typeof req.body?.username === 'string' ? req.body.username : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      const normalized = normalizeUsername(rawUsername);
      if (!normalized || !password || password.length > 256) {
        res.status(401).json({error: 'Invalid username or password.'});
        return;
      }

      const record = await getUserByUsername(normalized);
      if (!record) {
        res.status(401).json({error: 'Invalid username or password.'});
        return;
      }

      const verifyRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
        {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({
            email: record.email,
            password,
            returnSecureToken: false,
          }),
        },
      );

      if (!verifyRes.ok) {
        const errBody = (await verifyRes.json().catch(() => ({}))) as {
          error?: {message?: string};
        };
        const code = String(errBody?.error?.message || '');
        if (code.includes('OPERATION_NOT_ALLOWED')) {
          res.status(400).json({
            code: 'auth/operation-not-allowed',
            error:
              'Email/Password sign-in is not enabled yet in Firebase Console. Enable Email/Password under Authentication -> Sign-in method.',
          });
          return;
        }
        if (code.includes('TOO_MANY_ATTEMPTS_TRY_LATER')) {
          res.status(429).json({
            error: 'Too many failed sign-in attempts. Please wait a few minutes or reset your password.',
          });
          return;
        }
        if (code.includes('USER_DISABLED')) {
          res.status(403).json({error: 'This account has been disabled.'});
          return;
        }
        res.status(401).json({error: 'Invalid username or password.'});
        return;
      }

      res.json({email: record.email});
    } catch (error) {
      console.error('Username sign-in failed:', error);
      res.status(500).json({error: 'Authentication service unavailable. Please retry.'});
    }
  });

  app.post('/api/auth/forgot-password', authLimiter, async (req, res) => {
    try {
      const identifier =
        typeof req.body?.identifier === 'string' ? req.body.identifier.trim() : '';
      if (!identifier || identifier.length > 254) {
        res.status(400).json({error: 'Enter your username or email address.'});
        return;
      }

      let targetEmail: string | null = null;
      if (identifier.includes('@')) {
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(identifier)) {
          res.status(400).json({error: 'Enter a valid email address or username.'});
          return;
        }
        targetEmail = identifier.toLowerCase();
      } else {
        const record = await getUserByUsername(identifier);
        targetEmail = record?.email ?? null;
      }

      if (targetEmail) {
        const resetRes = await fetch(
          `https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
          {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({
              requestType: 'PASSWORD_RESET',
              email: targetEmail,
            }),
          },
        );
        if (!resetRes.ok) {
          const errBody = (await resetRes.json().catch(() => ({}))) as {
            error?: {message?: string};
          };
          const code = String(errBody?.error?.message || '');
          if (code.includes('OPERATION_NOT_ALLOWED')) {
            res.status(400).json({
              code: 'auth/operation-not-allowed',
              error:
                'Email/Password authentication is not enabled yet in Firebase Console. Enable it under Authentication -> Sign-in method.',
            });
            return;
          }
          if (code.includes('TOO_MANY_ATTEMPTS_TRY_LATER')) {
            res.status(429).json({
              error: 'Too many reset requests. Please wait a few minutes and try again.',
            });
            return;
          }
        }
      }

      res.json({
        ok: true,
        message:
          'If an account matches that username or email, a password reset link has been sent to its registered inbox.',
      });
    } catch (error) {
      console.error('Forgot password request failed:', error);
      res.status(500).json({error: 'Unable to process password reset request.'});
    }
  });

  app.get('/api/telemetry', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const [history, scalingConfig] = await Promise.all([
        getUserDashboardHistory(userId, 24),
        getUserScalingConfig(userId),
      ]);
      const proactiveForecast = forecastNext3Steps({
        recentLogs: history.resource_logs,
        latestPredictedCpu: history.predictions[history.predictions.length - 1]?.predicted_cpu,
        scaleUpHigh: scalingConfig.scaleUpHigh,
        scaleUpCritical: scalingConfig.scaleUpCritical,
      });
      res.json({history, model: mlModel, scalingConfig, proactiveForecast});
    } catch (error: unknown) {
      console.error('Failed to load telemetry:', error);
      res.status(500).json({error: 'Failed to load telemetry.'});
    }
  });

  app.get('/api/scaling-config', requireAuth, async (req: AuthRequest, res) => {
    try {
      const config = await getUserScalingConfig(req.dbUser!.id);
      res.json({scalingConfig: config});
    } catch (error: unknown) {
      console.error('Failed to load scaling config:', error);
      res.status(500).json({error: 'Failed to load scaling config.'});
    }
  });

  app.put('/api/scaling-config', requireAuth, async (req: AuthRequest, res) => {
    try {
      const body = req.body ?? {};
      const scaleDownLow = Number(body.scaleDownLow);
      const scaleDownModerate = Number(body.scaleDownModerate);
      const scaleUpHigh = Number(body.scaleUpHigh);
      const scaleUpCritical = Number(body.scaleUpCritical);
      const minServers = Math.round(Number(body.minServers));
      const maxServers = Math.round(Number(body.maxServers));

      if (
        ![scaleDownLow, scaleDownModerate, scaleUpHigh, scaleUpCritical, minServers, maxServers].every(
          Number.isFinite,
        )
      ) {
        res.status(400).json({error: 'All threshold and server bound fields must be valid numbers.'});
        return;
      }

      if (scaleDownLow < 5 || scaleUpCritical > 99) {
        res.status(400).json({error: 'CPU thresholds must stay within 5% to 99%.'});
        return;
      }

      if (
        !(
          scaleDownLow < scaleDownModerate &&
          scaleDownModerate < scaleUpHigh &&
          scaleUpHigh < scaleUpCritical
        )
      ) {
        res.status(400).json({
          error:
            'Thresholds must follow strict order: Scale Down (-2) < Scale Down (-1) < Scale Up (+2) < Scale Up (+3).',
        });
        return;
      }

      if (minServers < 1 || maxServers > 50 || minServers >= maxServers) {
        res.status(400).json({
          error: 'Server bounds must satisfy 1 <= Min Servers < Max Servers <= 50.',
        });
        return;
      }

      const updated = await updateUserScalingConfig(req.dbUser!.id, {
        scaleDownLow: Number(scaleDownLow.toFixed(1)),
        scaleDownModerate: Number(scaleDownModerate.toFixed(1)),
        scaleUpHigh: Number(scaleUpHigh.toFixed(1)),
        scaleUpCritical: Number(scaleUpCritical.toFixed(1)),
        minServers,
        maxServers,
      });

      res.json({scalingConfig: updated});
    } catch (error: unknown) {
      console.error('Failed to save scaling thresholds:', error);
      res.status(500).json({error: 'Failed to save scaling thresholds.'});
    }
  });

  app.post('/api/simulate', requireAuth, simulateLimiter, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const mode = String(req.body?.mode || 'normal').toLowerCase();

      if (mode === 'reset_demo') {
        await resetUserDemoBaseline(userId);
        const [refreshed, scalingConfig] = await Promise.all([
          getUserDashboardHistory(userId, 24),
          getUserScalingConfig(userId),
        ]);
        const proactiveForecast = forecastNext3Steps({
          recentLogs: refreshed.resource_logs,
          latestPredictedCpu: refreshed.predictions[refreshed.predictions.length - 1]?.predicted_cpu,
          scaleUpHigh: scalingConfig.scaleUpHigh,
          scaleUpCritical: scalingConfig.scaleUpCritical,
        });
        res.json({
          mode: 'Reset Demo Baseline',
          history: refreshed,
          proactiveForecast,
          recommendations: [
            'Demo baseline restored: CPU = 45.0%, Active Servers = 3. Ready for Peak Traffic trigger.',
          ],
        });
        return;
      }

      const [history, scalingConfig] = await Promise.all([
        getUserDashboardHistory(userId, 1),
        getUserScalingConfig(userId),
      ]);
      const latest = history.resource_logs[history.resource_logs.length - 1];
      const currentServers = latest ? latest.server_count : 3;
      const currentStorage = latest ? latest.storage_usage : 61.5;

      let cpu = 45;
      let ram = 52;
      let usersCount = 340;
      let network = 280;
      let label = 'Normal';
      let forceDemoScale = false;
      let forcedPredictedCpu: number | null = null;

      const rand = (min: number, max: number) =>
        Number((min + Math.random() * (max - min)).toFixed(2));

      if (mode === 'demo_peak') {
        cpu = 92.0;
        ram = 88.4;
        usersCount = 980;
        network = 865.0;
        label = 'Peak (Jury Demo)';
        forcedPredictedCpu = 96.0;
        forceDemoScale = true;
      } else if (mode === 'quiet') {
        cpu = rand(10, 24);
        ram = rand(24, 42);
        usersCount = Math.round(75 + Math.random() * 95);
        network = Number((usersCount * 0.72 + rand(-10, 12)).toFixed(2));
        label = 'Quiet';
      } else if (mode === 'normal') {
        cpu = rand(20, 60);
        ram = rand(34, 62);
        usersCount = Math.round(180 + Math.random() * 280);
        network = Number((usersCount * 0.76 + rand(-15, 20)).toFixed(2));
        label = 'Normal';
      } else if (mode === 'heavy') {
        cpu = rand(60, 85);
        ram = rand(58, 82);
        usersCount = Math.round(480 + Math.random() * 290);
        network = Number((usersCount * 0.8 + rand(-10, 25)).toFixed(2));
        label = 'Heavy';
      } else if (mode === 'peak') {
        cpu = rand(85, 100);
        ram = rand(76, 95);
        usersCount = Math.round(840 + Math.random() * 340);
        network = Number((usersCount * 0.86 + rand(5, 30)).toFixed(2));
        label = 'Peak';
      } else if (mode === 'artificial') {
        const rawIntensity = Number(req.body?.intensity);
        const intensity = Number.isFinite(rawIntensity)
          ? Math.max(0, Math.min(100, rawIntensity))
          : 50;
        const capacityRelief = Math.min(18, Math.max(0, (currentServers - scalingConfig.minServers) * 1.15));
        const rawDemandCpu = 12 + intensity * 0.88 - capacityRelief * 0.45 + rand(-2.2, 2.2);
        cpu = Number(Math.max(8, Math.min(99.5, rawDemandCpu)).toFixed(2));
        ram = Number(Math.max(22, Math.min(95, 26 + intensity * 0.66 + rand(-2.5, 2.5))).toFixed(2));
        usersCount = Math.round(Math.max(60, 85 + intensity * 11.4 + rand(-18, 18)));
        network = Number(Math.max(55, usersCount * 0.82 + rand(-12, 18)).toFixed(2));
        label =
          intensity >= 82
            ? 'Auto: Spike'
            : intensity >= 60
              ? 'Auto: Heavy'
              : intensity >= 25
                ? 'Auto: Normal'
                : 'Auto: Quiet';
      } else {
        res.status(400).json({error: 'Invalid simulation mode.'});
        return;
      }

      const storage = Number(
        Math.min(95, Math.max(45, currentStorage + rand(-0.6, 1.1))).toFixed(2),
      );
      const pred = predictFutureCpu({
        cpuUsage: cpu,
        ramUsage: ram,
        serverCount: currentServers,
        networkLoad: network,
        usersCount,
      });

      const predictedCpu = forcedPredictedCpu ?? pred.predictedCpu;
      const scaling = evaluateAutoScaling({
        currentServers,
        predictedCpu,
        actualCpu: cpu,
        forceDemoScale,
        config: scalingConfig,
      });
      const cost = calculateCostMetrics(scaling.new_servers);
      const ts = formatTimestamp();

      await logUserSimulationStep(userId, {
        resource: {
          timestamp: ts,
          cpu_usage: cpu,
          ram_usage: ram,
          storage_usage: storage,
          server_count: scaling.new_servers,
          network_load: network,
          users_count: usersCount,
          traffic_mode: label,
        },
        prediction: {
          timestamp: ts,
          actual_cpu: cpu,
          predicted_cpu: predictedCpu,
          r2_score: pred.r2Score,
          mae: pred.mae,
        },
        scaling: {
          timestamp: ts,
          previous_servers: scaling.previous_servers,
          new_servers: scaling.new_servers,
          delta: scaling.delta,
          predicted_cpu: predictedCpu,
          action: scaling.action,
          reason: scaling.reason,
        },
        cost: {
          timestamp: ts,
          active_servers: cost.active_servers,
          hourly_cost: cost.hourly_cost,
          daily_cost: cost.daily_cost,
          monthly_cost: cost.monthly_cost,
          cost_without_optimization: cost.cost_without_optimization,
          cost_with_optimization: cost.cost_with_optimization,
          cost_saved_daily: cost.cost_saved_daily,
          savings_percent: cost.savings_percent,
        },
      });

      const updated = await getUserDashboardHistory(userId, 24);
      const proactiveForecast = forecastNext3Steps({
        recentLogs: updated.resource_logs,
        latestPredictedCpu: updated.predictions[updated.predictions.length - 1]?.predicted_cpu,
        scaleUpHigh: scalingConfig.scaleUpHigh,
        scaleUpCritical: scalingConfig.scaleUpCritical,
      });
      const triggeredAlerts = await evaluateAlertRulesForStep({
        userId,
        userEmail: req.dbUser!.email,
        cpuUsage: cpu,
        ramUsage: ram,
        trafficMode: label,
        serverCount: scaling.new_servers,
      }).catch((err) => {
        console.error('Alert rule evaluation failed:', err);
        return [];
      });
      res.json({
        mode: label,
        recommendations: scaling.recommendations,
        scaling,
        history: updated,
        proactiveForecast,
        triggeredAlerts,
      });
    } catch (error: unknown) {
      console.error('Simulation execution failed:', error);
      res.status(500).json({error: 'Simulation execution failed.'});
    }
  });

  // Custom Alert Notification Rule Builder Routes
  app.get('/api/alert-rules', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const [rules, deliveries] = await Promise.all([
        getAlertRules(userId),
        getAlertDeliveries(userId, 25),
      ]);
      res.json({
        rules: rules.map(serializeAlertRule),
        deliveries: deliveries.map(serializeAlertDelivery),
      });
    } catch (error: unknown) {
      console.error('Failed to load alert rules:', error);
      res.status(500).json({error: 'Failed to load alert rules.'});
    }
  });

  app.post('/api/alert-rules', requireAuth, async (req: AuthRequest, res) => {
    try {
      const validation = validateAlertRulePayload((req.body ?? {}) as Record<string, unknown>);
      if (validation.ok === false) {
        res.status(400).json({error: validation.error});
        return;
      }
      const created = await createAlertRule(req.dbUser!.id, validation.data);
      res.status(201).json({rule: serializeAlertRule(created)});
    } catch (error: unknown) {
      console.error('Failed to create alert rule:', error);
      res.status(500).json({error: 'Failed to create alert rule.'});
    }
  });

  app.patch('/api/alert-rules/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ruleId = Number(req.params.id);
      if (!Number.isInteger(ruleId) || ruleId <= 0) {
        res.status(400).json({error: 'Invalid alert rule ID.'});
        return;
      }

      const userId = req.dbUser!.id;
      const existing = await getAlertRuleById(userId, ruleId);
      if (!existing) {
        res.status(404).json({error: 'Alert rule not found.'});
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const merged = {
        name: body.name ?? existing.name,
        metric: body.metric ?? existing.metric,
        thresholdPercent: body.thresholdPercent ?? existing.thresholdPercent,
        channel: body.channel ?? existing.channel,
        target: body.target ?? existing.target,
        enabled: body.enabled ?? existing.enabled,
        cooldownMinutes: body.cooldownMinutes ?? existing.cooldownMinutes,
      };
      const validation = validateAlertRulePayload(merged);
      if (validation.ok === false) {
        res.status(400).json({error: validation.error});
        return;
      }

      const updated = await updateAlertRule(userId, ruleId, validation.data);
      if (!updated) {
        res.status(404).json({error: 'Alert rule not found.'});
        return;
      }
      res.json({rule: serializeAlertRule(updated)});
    } catch (error: unknown) {
      console.error('Failed to update alert rule:', error);
      res.status(500).json({error: 'Failed to update alert rule.'});
    }
  });

  app.delete('/api/alert-rules/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ruleId = Number(req.params.id);
      if (!Number.isInteger(ruleId) || ruleId <= 0) {
        res.status(400).json({error: 'Invalid alert rule ID.'});
        return;
      }
      const deleted = await deleteAlertRule(req.dbUser!.id, ruleId);
      if (!deleted) {
        res.status(404).json({error: 'Alert rule not found.'});
        return;
      }
      res.json({deleted: true});
    } catch (error: unknown) {
      console.error('Failed to delete alert rule:', error);
      res.status(500).json({error: 'Failed to delete alert rule.'});
    }
  });

  app.post('/api/alert-rules/:id/test', requireAuth, mutationLimiter, async (req: AuthRequest, res) => {
    try {
      const ruleId = Number(req.params.id);
      if (!Number.isInteger(ruleId) || ruleId <= 0) {
        res.status(400).json({error: 'Invalid alert rule ID.'});
        return;
      }
      const userId = req.dbUser!.id;
      const rule = await getAlertRuleById(userId, ruleId);
      if (!rule) {
        res.status(404).json({error: 'Alert rule not found.'});
        return;
      }

      const history = await getUserDashboardHistory(userId, 1);
      const latest = history.resource_logs[history.resource_logs.length - 1];
      const currentVal = rule.metric === 'ram' ? latest?.ram_usage ?? 52 : latest?.cpu_usage ?? 45;
      const simulatedBreachValue = Math.max(currentVal, Number((rule.thresholdPercent + 2.5).toFixed(1)));

      const delivery = await dispatchSingleAlert({
        userId,
        userEmail: req.dbUser!.email,
        rule,
        measuredValue: simulatedBreachValue,
        trafficMode: latest?.traffic_mode ?? 'Normal',
        serverCount: latest?.server_count ?? 3,
        isTest: true,
      });

      res.json({delivery});
    } catch (error: unknown) {
      console.error('Alert rule test failed:', error);
      res.status(500).json({error: 'Failed to test alert rule.'});
    }
  });

  // Multi-Turn Gemini Cloud Architect Chat Routes
  app.get('/api/chat/history', requireAuth, async (req: AuthRequest, res) => {
    try {
      const sessionId = normalizeSessionId(req.query.sessionId);
      if (!sessionId) {
        res.status(400).json({error: 'Invalid chat session identifier.'});
        return;
      }
      const rows = await getChatHistory(req.dbUser!.id, sessionId, 50);
      res.json({
        messages: rows.map((r) => {
          let grounding = null;
          if (r.groundingJson) {
            try {
              grounding = JSON.parse(r.groundingJson);
            } catch {
              grounding = null;
            }
          }
          return {
            id: r.id,
            role: r.role as 'user' | 'model',
            model: r.model,
            content: r.content,
            grounding,
            createdAt: r.createdAt.toISOString(),
          };
        }),
      });
    } catch (error: unknown) {
      console.error('Chat history load failed:', error);
      res.status(500).json({error: 'Failed to load chat history.'});
    }
  });

  app.delete('/api/chat/history', requireAuth, async (req: AuthRequest, res) => {
    try {
      const sessionId = normalizeSessionId(req.query.sessionId);
      if (!sessionId) {
        res.status(400).json({error: 'Invalid chat session identifier.'});
        return;
      }
      await clearChatHistory(req.dbUser!.id, sessionId);
      res.json({cleared: true});
    } catch (error: unknown) {
      console.error('Chat history clear failed:', error);
      res.status(500).json({error: 'Failed to clear chat history.'});
    }
  });

  app.post('/api/chat/stream', requireAuth, aiActionLimiter, async (req: AuthRequest, res) => {
    const userId = req.dbUser!.id;
    const rawMessage = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    const sessionId = normalizeSessionId(req.body?.sessionId);
    if (!sessionId) {
      res.status(400).json({error: 'Invalid chat session identifier.'});
      return;
    }
    const useSearchGrounding = req.body?.useSearchGrounding === true;
    const selectedModel = useSearchGrounding
      ? 'gemini-4-hydrogen'
      : resolveSupportedModel(req.body?.model);

    if (!rawMessage || rawMessage.length > 4000) {
      res.status(400).json({error: 'Message must be between 1 and 4000 characters.'});
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (event: string, payload: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
      }
    };

    try {
      const [pastMessages, history, scalingConfig] = await Promise.all([
        getChatHistory(userId, sessionId, 24),
        getUserDashboardHistory(userId, 5),
        getUserScalingConfig(userId),
      ]);

      const latestPrediction = history.predictions[history.predictions.length - 1];
      const proactiveForecast = forecastNext3Steps({
        recentLogs: history.resource_logs,
        latestPredictedCpu: latestPrediction?.predicted_cpu,
        scaleUpHigh: scalingConfig.scaleUpHigh,
        scaleUpCritical: scalingConfig.scaleUpCritical,
      });

      const context = {
        latestResource: history.resource_logs[history.resource_logs.length - 1],
        latestPrediction,
        latestScaling: history.scaling_history[history.scaling_history.length - 1],
        latestCost: history.cost_history[history.cost_history.length - 1],
        scalingConfig,
        modelInfo: mlModel,
        proactiveForecast,
      };

      const reply = await streamClusterAssistantReply({
        model: selectedModel,
        useSearchGrounding,
        history: pastMessages.map((m) => ({role: m.role, content: m.content})),
        userMessage: rawMessage,
        context,
        onChunk: (delta) => sendEvent('chunk', {text: delta}),
      });

      const finalText = reply.text.trim();
      if (!finalText) {
        sendEvent('error', {
          error: 'Gemini returned an empty response. Please retry or switch models.',
          code: 'UPSTREAM_ERROR',
        });
        res.end();
        return;
      }

      const hasGrounding =
        reply.grounding.sources.length > 0 || reply.grounding.webSearchQueries.length > 0;
      const groundingPayload = hasGrounding ? reply.grounding : null;

      await appendChatMessages(userId, sessionId, [
        {role: 'user', model: reply.effectiveModel, content: rawMessage},
        {
          role: 'model',
          model: reply.effectiveModel,
          content: finalText,
          groundingJson: groundingPayload ? JSON.stringify(groundingPayload) : null,
        },
      ]);

      sendEvent('done', {
        model: reply.effectiveModel,
        content: finalText,
        grounding: groundingPayload,
      });
      res.end();
    } catch (error: unknown) {
      console.error('Gemini chat stream failed:', error);
      const formatted = formatGeminiError(error, useSearchGrounding);
      sendEvent('error', {error: formatted.message, code: formatted.code});
      res.end();
    }
  });

  app.post('/api/grounding/benchmark', requireAuth, aiActionLimiter, async (req: AuthRequest, res) => {
    const useSearch = req.body?.mode !== 'standard';
    try {
      const userId = req.dbUser!.id;
      const [history, scalingConfig] = await Promise.all([
        getUserDashboardHistory(userId, 1),
        getUserScalingConfig(userId),
      ]);

      const benchmark = await fetchLiveCloudBenchmark(
        {
          latestResource: history.resource_logs[history.resource_logs.length - 1],
          latestPrediction: history.predictions[history.predictions.length - 1],
          latestScaling: history.scaling_history[history.scaling_history.length - 1],
          latestCost: history.cost_history[history.cost_history.length - 1],
          scalingConfig,
          modelInfo: mlModel,
        },
        useSearch,
      );

      res.json(benchmark);
    } catch (error: unknown) {
      console.error('Cloud benchmark search grounding failed:', error);
      const formatted = formatGeminiError(error, useSearch);
      res.status(formatted.status).json({
        error: formatted.message,
        code: formatted.code,
        canRunStandard: useSearch && formatted.code === 'SEARCH_QUOTA_EXCEEDED',
      });
    }
  });

  // Document & File Analysis Routes (.pdf, .docx, .xlsx, .pptx)
  app.get('/api/documents/history', requireAuth, async (req: AuthRequest, res) => {
    try {
      const rows = await getDocumentAnalyses(req.dbUser!.id, 20);
      res.json({
        analyses: rows.map((row) => {
          let keyPoints: string[] = [];
          let structuredData: Array<{section: string; field: string; value: string}> = [];
          try {
            const parsedKp = JSON.parse(row.keyPointsJson);
            if (Array.isArray(parsedKp)) keyPoints = parsedKp.map(String);
          } catch {
            keyPoints = [];
          }
          try {
            const parsedSd = JSON.parse(row.structuredDataJson);
            if (Array.isArray(parsedSd)) structuredData = parsedSd;
          } catch {
            structuredData = [];
          }
          return {
            id: row.id,
            fileName: row.fileName,
            mimeType: row.mimeType,
            fileSizeBytes: row.fileSizeBytes,
            prompt: row.prompt,
            summary: row.summary,
            keyPoints,
            structuredData,
            answer: row.answer,
            model: row.model,
            createdAt: row.createdAt.toISOString(),
          };
        }),
      });
    } catch (error: unknown) {
      console.error('Failed to load document analyses:', error);
      res.status(500).json({error: 'Failed to load document analyses.'});
    }
  });

  app.post('/api/documents/analyze', requireAuth, aiActionLimiter, async (req: AuthRequest, res) => {
    try {
      const body = req.body ?? {};
      const fileName = typeof body.fileName === 'string' ? path.basename(body.fileName.trim()) : '';
      const rawMime = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
      const dataBase64 = typeof body.dataBase64 === 'string' ? body.dataBase64.trim() : '';
      const prompt =
        typeof body.prompt === 'string' && body.prompt.trim()
          ? body.prompt.trim().slice(0, 2000)
          : 'Summarize the key points, extract structured metrics and entities, and highlight operational or cost insights.';

      if (!fileName || !dataBase64) {
        res.status(400).json({error: 'File name and file contents are required.'});
        return;
      }

      const ext = path.extname(fileName).toLowerCase();
      const canonicalMime = SUPPORTED_DOCUMENT_MIME_TYPES[ext];
      const allowedMimes = new Set(Object.values(SUPPORTED_DOCUMENT_MIME_TYPES));
      const effectiveMime = canonicalMime || (allowedMimes.has(rawMime) ? rawMime : '');

      if (!effectiveMime) {
        res.status(400).json({
          error: 'Unsupported file type. Please upload a .pdf, .docx, .xlsx, or .pptx document.',
        });
        return;
      }

      const cleanBase64 = dataBase64.replace(/^data:[^;]+;base64,/, '').trim();
      const byteLength = Buffer.from(cleanBase64, 'base64').byteLength;
      if (!byteLength) {
        res.status(400).json({error: 'Uploaded file appears empty or unreadable.'});
        return;
      }
      if (byteLength > 25 * 1024 * 1024) {
        res.status(400).json({error: 'File exceeds the 25 MB upload limit.'});
        return;
      }

      const result = await analyzeUploadedDocument({
        fileName,
        mimeType: effectiveMime,
        dataBase64: cleanBase64,
        prompt,
      });

      const saved = await saveDocumentAnalysis(req.dbUser!.id, {
        fileName,
        mimeType: effectiveMime,
        fileSizeBytes: byteLength,
        prompt,
        summary: result.summary,
        keyPointsJson: JSON.stringify(result.keyPoints),
        structuredDataJson: JSON.stringify(result.structuredData),
        answer: result.answer,
        model: result.model,
      });

      res.json({
        analysis: {
          id: saved.id,
          fileName: saved.fileName,
          mimeType: saved.mimeType,
          fileSizeBytes: saved.fileSizeBytes,
          prompt: saved.prompt,
          summary: saved.summary,
          keyPoints: result.keyPoints,
          structuredData: result.structuredData,
          answer: saved.answer,
          model: saved.model,
          createdAt: saved.createdAt.toISOString(),
        },
      });
    } catch (error: unknown) {
      console.error('Document analysis failed:', error);
      const formatted = formatGeminiError(error, false);
      res.status(formatted.status).json({error: formatted.message, code: formatted.code});
    }
  });

  app.delete('/api/documents/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const docId = Number(req.params.id);
      if (!Number.isInteger(docId) || docId <= 0) {
        res.status(400).json({error: 'Invalid document analysis ID.'});
        return;
      }
      const deleted = await deleteDocumentAnalysis(req.dbUser!.id, docId);
      if (!deleted) {
        res.status(404).json({error: 'Document analysis not found.'});
        return;
      }
      res.json({deleted: true});
    } catch (error: unknown) {
      console.error('Document analysis delete failed:', error);
      res.status(500).json({error: 'Failed to delete document analysis.'});
    }
  });

  // Downloadable PDF report
  app.get('/api/report/pdf', requireAuth, async (req: AuthRequest, res) => {
    try {
      const history = await getUserDashboardHistory(req.dbUser!.id, 24);
      const resource = history.resource_logs[history.resource_logs.length - 1];
      const prediction = history.predictions[history.predictions.length - 1];
      const scaling = history.scaling_history[history.scaling_history.length - 1];
      const cost = history.cost_history[history.cost_history.length - 1];

      const pdfBuffer = await buildPdfReportBuffer({
        resource,
        prediction,
        scaling,
        cost,
        scalingHistory: history.scaling_history,
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="cloud_scaling_report_${Date.now()}.pdf"`,
      );
      res.send(pdfBuffer);
    } catch (err) {
      res.status(500).json({error: 'Failed to generate PDF report.'});
    }
  });

  // Read-only Flask project blueprint file browser (strictly confined to project/)
  app.get('/api/project-files', requireAuth, (_req, res) => {
    const files = collectProjectFiles(PROJECT_ROOT);
    res.json({files});
  });

  app.get('/api/project-file', requireAuth, (req, res) => {
    const relPath = String(req.query.path || '');
    if (!relPath || relPath.includes('\0')) {
      res.status(400).json({error: 'Missing or invalid file path.'});
      return;
    }
    const resolved = path.resolve(PROJECT_ROOT, relPath);
    if (!resolved.startsWith(PROJECT_ROOT + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({error: 'File not found.'});
      return;
    }
    const realRoot = fs.realpathSync(PROJECT_ROOT);
    const realTarget = fs.realpathSync(resolved);
    if (!realTarget.startsWith(realRoot + path.sep)) {
      res.status(403).json({error: 'Access denied outside project directory.'});
      return;
    }
    const stat = fs.statSync(realTarget);
    if (!stat.isFile()) {
      res.status(400).json({error: 'Not a file.'});
      return;
    }
    const content = fs.readFileSync(realTarget, 'utf-8');
    const lines = content.split('\n');
    const truncated = relPath.endsWith('.csv') && lines.length > 60;
    res.json({
      path: relPath,
      totalLines: lines.length,
      truncated,
      content: truncated ? lines.slice(0, 60).join('\n') : content,
    });
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({error: 'API endpoint not found.'});
  });

  app.use(apiErrorMiddleware);

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.use((_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CloudScale ML server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
