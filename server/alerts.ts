import dns from 'node:dns/promises';
import net from 'node:net';
import {
  getAlertRules,
  markAlertRuleTriggered,
  recordAlertDelivery,
} from '../src/db/cloudRepo.ts';
import type {
  AlertDeliveryItem,
  AlertDeliveryStatus,
  AlertRuleChannel,
  AlertRuleItem,
  AlertRuleMetric,
} from '../src/types.ts';

export interface ValidatedAlertRuleInput {
  name: string;
  metric: AlertRuleMetric;
  thresholdPercent: number;
  channel: AlertRuleChannel;
  target: string;
  enabled: boolean;
  cooldownMinutes: number;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // private RFC1918
  if (a === 192 && b === 168) return true; // private RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT RFC6598
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmark net
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  if (net.isIPv4(normalized)) {
    return isPrivateOrReservedIpv4(normalized);
  }
  if (net.isIPv6(normalized)) {
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('::ffff:')) {
      const mapped = normalized.slice(7);
      if (net.isIPv4(mapped)) return isPrivateOrReservedIpv4(mapped);
    }
    if (
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb')
    ) {
      return true;
    }
    return false;
  }
  return true;
}

export function validateStaticWebhookUrl(rawTarget: string): {valid: true; normalized: string} | {valid: false; error: string} {
  let parsed: URL;
  try {
    parsed = new URL(rawTarget.trim());
  } catch {
    return {valid: false, error: 'Webhook URL must be a valid https:// or http:// URL.'};
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {valid: false, error: 'Webhook URL must use https:// or http:// protocol.'};
  }

  if (parsed.username || parsed.password) {
    return {valid: false, error: 'Webhook URL must not include embedded credentials.'};
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localdomain')
  ) {
    return {valid: false, error: 'Webhook URL cannot target localhost or internal hostnames.'};
  }

  const unbracketed = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  if (net.isIP(unbracketed) && isPrivateOrReservedIp(unbracketed)) {
    return {valid: false, error: 'Webhook URL cannot target private, loopback, or metadata IP addresses.'};
  }

  return {valid: true, normalized: parsed.toString()};
}

async function assertResolvedPublicWebhookUrl(rawUrl: string): Promise<URL> {
  const staticCheck = validateStaticWebhookUrl(rawUrl);
  if (!staticCheck.valid) {
    throw new Error(staticCheck.error);
  }
  const parsed = new URL(staticCheck.normalized);
  const host = parsed.hostname.startsWith('[') && parsed.hostname.endsWith(']')
    ? parsed.hostname.slice(1, -1)
    : parsed.hostname;

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Blocked webhook dispatch to private or reserved IP address.');
    }
    return parsed;
  }

  const records = await dns.lookup(host, {all: true});
  if (!records || records.length === 0) {
    throw new Error('Webhook hostname could not be resolved.');
  }
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error('Blocked webhook dispatch resolving to a private or internal IP.');
    }
  }
  return parsed;
}

export function validateAlertRulePayload(body: Record<string, unknown>): {
  ok: true;
  data: ValidatedAlertRuleInput;
} | {
  ok: false;
  error: string;
} {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const metric = body.metric;
  const thresholdPercent = Number(body.thresholdPercent);
  const channel = body.channel;
  const target = typeof body.target === 'string' ? body.target.trim() : '';
  const enabled = body.enabled !== false;
  const cooldownRaw = body.cooldownMinutes === undefined ? 5 : Number(body.cooldownMinutes);

  if (!name || name.length > 80) {
    return {ok: false, error: 'Rule name must be between 1 and 80 characters.'};
  }

  if (metric !== 'cpu' && metric !== 'ram') {
    return {ok: false, error: 'Metric must be CPU ("cpu") or Memory ("ram").'};
  }

  if (!Number.isFinite(thresholdPercent) || thresholdPercent < 1 || thresholdPercent > 99) {
    return {ok: false, error: 'Threshold percentage must be between 1% and 99%.'};
  }

  if (channel !== 'email' && channel !== 'webhook') {
    return {ok: false, error: 'Notification channel must be Email or Webhook.'};
  }

  if (!Number.isInteger(cooldownRaw) || cooldownRaw < 0 || cooldownRaw > 1440) {
    return {ok: false, error: 'Cooldown minutes must be an integer between 0 and 1440.'};
  }

  if (channel === 'email') {
    if (!target || target.length > 254 || !EMAIL_REGEX.test(target)) {
      return {ok: false, error: 'Please enter a valid destination email address.'};
    }
    return {
      ok: true,
      data: {
        name,
        metric,
        thresholdPercent: Number(thresholdPercent.toFixed(1)),
        channel,
        target: target.toLowerCase(),
        enabled,
        cooldownMinutes: cooldownRaw,
      },
    };
  }

  if (target.length > 500) {
    return {ok: false, error: 'Webhook URL must be 500 characters or fewer.'};
  }
  const urlCheck = validateStaticWebhookUrl(target);
  if (!urlCheck.valid) {
    return {ok: false, error: urlCheck.error};
  }

  return {
    ok: true,
    data: {
      name,
      metric,
      thresholdPercent: Number(thresholdPercent.toFixed(1)),
      channel,
      target: urlCheck.normalized,
      enabled,
      cooldownMinutes: cooldownRaw,
    },
  };
}

export function serializeAlertRule(row: {
  id: number;
  name: string;
  metric: string;
  thresholdPercent: number;
  channel: string;
  target: string;
  enabled: boolean;
  cooldownMinutes: number;
  lastTriggeredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): AlertRuleItem {
  return {
    id: row.id,
    name: row.name,
    metric: row.metric === 'ram' ? 'ram' : 'cpu',
    thresholdPercent: row.thresholdPercent,
    channel: row.channel === 'webhook' ? 'webhook' : 'email',
    target: row.target,
    enabled: row.enabled,
    cooldownMinutes: row.cooldownMinutes,
    lastTriggeredAt: row.lastTriggeredAt ? row.lastTriggeredAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function serializeAlertDelivery(row: {
  id: number;
  ruleId: number;
  ruleName: string;
  metric: string;
  measuredValue: number;
  thresholdPercent: number;
  channel: string;
  target: string;
  status: string;
  responseDetail: string;
  createdAt: Date;
}): AlertDeliveryItem {
  const status: AlertDeliveryStatus =
    row.status === 'delivered' || row.status === 'failed' ? row.status : 'recorded';
  return {
    id: row.id,
    ruleId: row.ruleId,
    ruleName: row.ruleName,
    metric: row.metric === 'ram' ? 'ram' : 'cpu',
    measuredValue: row.measuredValue,
    thresholdPercent: row.thresholdPercent,
    channel: row.channel === 'webhook' ? 'webhook' : 'email',
    target: row.target,
    status,
    responseDetail: row.responseDetail,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function dispatchSingleAlert(params: {
  userId: number;
  userEmail: string;
  rule: {
    id: number;
    name: string;
    metric: string;
    thresholdPercent: number;
    channel: string;
    target: string;
  };
  measuredValue: number;
  trafficMode: string;
  serverCount: number;
  isTest?: boolean;
}): Promise<AlertDeliveryItem> {
  const metric: AlertRuleMetric = params.rule.metric === 'ram' ? 'ram' : 'cpu';
  const channel: AlertRuleChannel = params.rule.channel === 'webhook' ? 'webhook' : 'email';
  const metricLabel = metric === 'cpu' ? 'CPU Usage' : 'Memory (RAM) Usage';
  const eventType = params.isTest ? 'cloudscale.alert.test' : 'cloudscale.alert.breach';

  let status: AlertDeliveryStatus = 'recorded';
  let responseDetail = '';

  if (channel === 'webhook') {
    try {
      const safeUrl = await assertResolvedPublicWebhookUrl(params.rule.target);
      const payload = {
        event: eventType,
        text: `[CloudScale ML] ${params.rule.name}: ${metricLabel} at ${params.measuredValue.toFixed(1)}% (threshold > ${params.rule.thresholdPercent}%) on ${params.serverCount} nodes (${params.trafficMode} traffic).`,
        rule: {
          id: params.rule.id,
          name: params.rule.name,
          metric,
          thresholdPercent: params.rule.thresholdPercent,
        },
        telemetry: {
          measuredValue: Number(params.measuredValue.toFixed(2)),
          trafficMode: params.trafficMode,
          serverCount: params.serverCount,
          timestamp: new Date().toISOString(),
        },
        ownerEmail: params.userEmail,
      };

      const resp = await fetch(safeUrl.toString(), {
        method: 'POST',
        redirect: 'manual',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'CloudScale-ML-Alerts/1.0',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(5000),
      });

      if (resp.ok) {
        status = 'delivered';
        responseDetail = `Webhook delivered (HTTP ${resp.status}).`;
      } else {
        status = 'failed';
        responseDetail = `Webhook endpoint returned HTTP ${resp.status}.`;
      }
    } catch (err: unknown) {
      status = 'failed';
      responseDetail =
        err instanceof Error ? `Webhook error: ${err.message}` : 'Webhook delivery failed.';
    }
  } else {
    const resendKey = process.env.RESEND_API_KEY?.trim();
    if (resendKey) {
      try {
        const fromAddress =
          process.env.ALERT_EMAIL_FROM?.trim() || 'CloudScale ML Alerts <onboarding@resend.dev>';
        const subject = `${params.isTest ? '[TEST] ' : ''}CloudScale ML Alert: ${metricLabel} ${params.measuredValue.toFixed(1)}% > ${params.rule.thresholdPercent}%`;
        const bodyText = [
          `Alert Rule: ${params.rule.name}`,
          `Metric: ${metricLabel}`,
          `Measured Value: ${params.measuredValue.toFixed(1)}%`,
          `Configured Threshold: > ${params.rule.thresholdPercent}%`,
          `Active Cluster: ${params.serverCount} nodes (${params.trafficMode} traffic)`,
          `Timestamp: ${new Date().toISOString()}`,
        ].join('\n');

        const emailResp = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: fromAddress,
            to: [params.rule.target],
            subject,
            text: bodyText,
          }),
          signal: AbortSignal.timeout(5000),
        });

        if (emailResp.ok) {
          status = 'delivered';
          responseDetail = `Email dispatched to ${params.rule.target} (HTTP ${emailResp.status}).`;
        } else {
          const errText = await emailResp.text().catch(() => '');
          status = 'failed';
          responseDetail = `Email provider returned HTTP ${emailResp.status}${errText ? `: ${errText.slice(0, 120)}` : '.'}`;
        }
      } catch (err: unknown) {
        status = 'failed';
        responseDetail =
          err instanceof Error ? `Email dispatch error: ${err.message}` : 'Email dispatch failed.';
      }
    } else {
      status = 'recorded';
      responseDetail = `Alert recorded for ${params.rule.target}. Add RESEND_API_KEY in Settings > Secrets for external SMTP/email delivery.`;
    }
  }

  const saved = await recordAlertDelivery(params.userId, {
    ruleId: params.rule.id,
    ruleName: params.rule.name,
    metric,
    measuredValue: Number(params.measuredValue.toFixed(2)),
    thresholdPercent: params.rule.thresholdPercent,
    channel,
    target: params.rule.target,
    status,
    responseDetail,
  });

  if (!params.isTest) {
    await markAlertRuleTriggered(params.userId, params.rule.id);
  }

  return serializeAlertDelivery(saved);
}

export async function evaluateAlertRulesForStep(params: {
  userId: number;
  userEmail: string;
  cpuUsage: number;
  ramUsage: number;
  trafficMode: string;
  serverCount: number;
}): Promise<AlertDeliveryItem[]> {
  const rules = await getAlertRules(params.userId);
  const nowMs = Date.now();
  const deliveries: AlertDeliveryItem[] = [];

  for (const rule of rules) {
    if (!rule.enabled) continue;
    const measuredValue = rule.metric === 'ram' ? params.ramUsage : params.cpuUsage;
    if (!(measuredValue > rule.thresholdPercent)) continue;

    if (rule.cooldownMinutes > 0 && rule.lastTriggeredAt) {
      const elapsedMs = nowMs - rule.lastTriggeredAt.getTime();
      if (elapsedMs < rule.cooldownMinutes * 60_000) {
        continue;
      }
    }

    const delivery = await dispatchSingleAlert({
      userId: params.userId,
      userEmail: params.userEmail,
      rule,
      measuredValue,
      trafficMode: params.trafficMode,
      serverCount: params.serverCount,
      isTest: false,
    });
    deliveries.push(delivery);
  }

  return deliveries;
}
