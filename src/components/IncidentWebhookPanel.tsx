import React, {useCallback, useEffect, useState} from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Hash,
  Play,
  RefreshCw,
  Save,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import type {AlertDeliveryItem, AlertRuleItem} from '../types';

interface IncidentWebhookPanelProps {
  token: string;
  getFreshToken?: () => Promise<string | null>;
  criticalCpuThreshold: number;
  onSyncChange?: () => void;
}

const COOLDOWN_OPTIONS = [
  {value: 0, label: 'Every breach (0m)'},
  {value: 1, label: '1 min cooldown'},
  {value: 5, label: '5 min cooldown'},
  {value: 15, label: '15 min cooldown'},
  {value: 60, label: '60 min cooldown'},
];

interface ChannelFormState {
  target: string;
  thresholdPercent: number;
  cooldownMinutes: number;
  enabled: boolean;
}

export function IncidentWebhookPanel({
  token,
  getFreshToken,
  criticalCpuThreshold,
  onSyncChange,
}: IncidentWebhookPanelProps) {
  const [slackRule, setSlackRule] = useState<AlertRuleItem | null>(null);
  const [pagerDutyRule, setPagerDutyRule] = useState<AlertRuleItem | null>(null);
  const [incidentDeliveries, setIncidentDeliveries] = useState<AlertDeliveryItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [slackForm, setSlackForm] = useState<ChannelFormState>({
    target: '',
    thresholdPercent: criticalCpuThreshold,
    cooldownMinutes: 5,
    enabled: true,
  });

  const [pdForm, setPdForm] = useState<ChannelFormState>({
    target: '',
    thresholdPercent: criticalCpuThreshold,
    cooldownMinutes: 5,
    enabled: true,
  });

  const [savingChannel, setSavingChannel] = useState<'slack' | 'pagerduty' | null>(null);
  const [testingChannel, setTestingChannel] = useState<'slack' | 'pagerduty' | null>(null);
  const [deletingChannel, setDeletingChannel] = useState<'slack' | 'pagerduty' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const resolveAuthToken = useCallback(async (): Promise<string> => {
    if (getFreshToken) {
      const fresh = await getFreshToken();
      if (fresh) return fresh;
    }
    return token;
  }, [getFreshToken, token]);

  const loadIncidentConfigs = useCallback(async () => {
    setLoading(true);
    try {
      const authToken = await resolveAuthToken();
      const res = await fetch('/api/alert-rules', {
        headers: {Authorization: `Bearer ${authToken}`},
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Unable to load Slack and PagerDuty webhook settings.');
        return;
      }

      const allRules: AlertRuleItem[] = Array.isArray(data.rules) ? data.rules : [];
      const foundSlack = allRules.find((r) => r.channel === 'slack') ?? null;
      const foundPd = allRules.find((r) => r.channel === 'pagerduty') ?? null;

      setSlackRule(foundSlack);
      setPagerDutyRule(foundPd);

      if (foundSlack) {
        setSlackForm({
          target: foundSlack.target,
          thresholdPercent: foundSlack.thresholdPercent,
          cooldownMinutes: foundSlack.cooldownMinutes,
          enabled: foundSlack.enabled,
        });
      }
      if (foundPd) {
        setPdForm({
          target: foundPd.target,
          thresholdPercent: foundPd.thresholdPercent,
          cooldownMinutes: foundPd.cooldownMinutes,
          enabled: foundPd.enabled,
        });
      }

      const allDeliveries: AlertDeliveryItem[] = Array.isArray(data.deliveries)
        ? data.deliveries
        : [];
      setIncidentDeliveries(
        allDeliveries.filter((d) => d.channel === 'slack' || d.channel === 'pagerduty'),
      );
    } catch {
      setErrorMsg('Network error loading Slack and PagerDuty configurations.');
    } finally {
      setLoading(false);
    }
  }, [resolveAuthToken]);

  useEffect(() => {
    void loadIncidentConfigs();
  }, [loadIncidentConfigs]);

  useEffect(() => {
    if (!slackRule) {
      setSlackForm((prev) => ({...prev, thresholdPercent: criticalCpuThreshold}));
    }
    if (!pagerDutyRule) {
      setPdForm((prev) => ({...prev, thresholdPercent: criticalCpuThreshold}));
    }
  }, [criticalCpuThreshold, slackRule, pagerDutyRule]);

  async function saveChannelConfig(channel: 'slack' | 'pagerduty', e: React.FormEvent) {
    e.preventDefault();
    if (savingChannel) return;
    setErrorMsg(null);
    setStatusMsg(null);

    const existing = channel === 'slack' ? slackRule : pagerDutyRule;
    const form = channel === 'slack' ? slackForm : pdForm;
    const trimmedTarget = form.target.trim();

    if (!trimmedTarget) {
      setErrorMsg(
        channel === 'slack'
          ? 'Enter a Slack Incoming Webhook URL (https://hooks.slack.com/services/...).'
          : 'Enter a 32-character PagerDuty Integration Key or a public Events v2 HTTPS URL.',
      );
      return;
    }

    setSavingChannel(channel);
    try {
      const authToken = await resolveAuthToken();
      const endpoint = existing ? `/api/alert-rules/${existing.id}` : '/api/alert-rules';
      const method = existing ? 'PATCH' : 'POST';

      const res = await fetch(endpoint, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          name:
            channel === 'slack'
              ? 'Slack Critical CPU Incident'
              : 'PagerDuty Critical CPU Escalation',
          metric: 'cpu',
          thresholdPercent: form.thresholdPercent,
          channel,
          target: trimmedTarget,
          cooldownMinutes: form.cooldownMinutes,
          enabled: form.enabled,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || `Failed to save ${channel} configuration.`);
        return;
      }

      const saved = data.rule as AlertRuleItem;
      if (channel === 'slack') {
        setSlackRule(saved);
        setSlackForm({
          target: saved.target,
          thresholdPercent: saved.thresholdPercent,
          cooldownMinutes: saved.cooldownMinutes,
          enabled: saved.enabled,
        });
      } else {
        setPagerDutyRule(saved);
        setPdForm({
          target: saved.target,
          thresholdPercent: saved.thresholdPercent,
          cooldownMinutes: saved.cooldownMinutes,
          enabled: saved.enabled,
        });
      }

      setStatusMsg(
        `${channel === 'slack' ? 'Slack' : 'PagerDuty'} incident webhook saved (triggers at CPU > ${saved.thresholdPercent}%).`,
      );
      onSyncChange?.();
    } catch {
      setErrorMsg(`Network error saving ${channel} configuration.`);
    } finally {
      setSavingChannel(null);
    }
  }

  async function toggleChannelEnabled(channel: 'slack' | 'pagerduty') {
    const existing = channel === 'slack' ? slackRule : pagerDutyRule;
    if (!existing || savingChannel) return;

    setSavingChannel(channel);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const authToken = await resolveAuthToken();
      const res = await fetch(`/api/alert-rules/${existing.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({enabled: !existing.enabled}),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Failed to update webhook active state.');
        return;
      }
      const updated = data.rule as AlertRuleItem;
      if (channel === 'slack') {
        setSlackRule(updated);
        setSlackForm((prev) => ({...prev, enabled: updated.enabled}));
      } else {
        setPagerDutyRule(updated);
        setPdForm((prev) => ({...prev, enabled: updated.enabled}));
      }
      onSyncChange?.();
    } catch {
      setErrorMsg('Network error updating webhook state.');
    } finally {
      setSavingChannel(null);
    }
  }

  async function testChannel(channel: 'slack' | 'pagerduty') {
    const existing = channel === 'slack' ? slackRule : pagerDutyRule;
    if (!existing || testingChannel) return;

    setTestingChannel(channel);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const authToken = await resolveAuthToken();
      const res = await fetch(`/api/alert-rules/${existing.id}/test`, {
        method: 'POST',
        headers: {Authorization: `Bearer ${authToken}`},
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || `Failed to dispatch test ${channel} incident.`);
        return;
      }
      if (data.delivery) {
        const delivery = data.delivery as AlertDeliveryItem;
        setIncidentDeliveries((prev) => [delivery, ...prev].slice(0, 20));
        if (delivery.status === 'failed') {
          setErrorMsg(delivery.responseDetail);
        } else {
          setStatusMsg(delivery.responseDetail);
        }
      }
      onSyncChange?.();
    } catch {
      setErrorMsg(`Network error testing ${channel} webhook.`);
    } finally {
      setTestingChannel(null);
    }
  }

  async function deleteChannel(channel: 'slack' | 'pagerduty') {
    const existing = channel === 'slack' ? slackRule : pagerDutyRule;
    if (!existing || deletingChannel) return;

    setDeletingChannel(channel);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const authToken = await resolveAuthToken();
      const res = await fetch(`/api/alert-rules/${existing.id}`, {
        method: 'DELETE',
        headers: {Authorization: `Bearer ${authToken}`},
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setErrorMsg(data.error || `Failed to remove ${channel} integration.`);
        return;
      }
      if (channel === 'slack') {
        setSlackRule(null);
        setSlackForm({
          target: '',
          thresholdPercent: criticalCpuThreshold,
          cooldownMinutes: 5,
          enabled: true,
        });
      } else {
        setPagerDutyRule(null);
        setPdForm({
          target: '',
          thresholdPercent: criticalCpuThreshold,
          cooldownMinutes: 5,
          enabled: true,
        });
      }
      setStatusMsg(`${channel === 'slack' ? 'Slack' : 'PagerDuty'} incident integration removed.`);
      onSyncChange?.();
    } catch {
      setErrorMsg(`Network error removing ${channel} configuration.`);
    } finally {
      setDeletingChannel(null);
    }
  }

  return (
    <section
      aria-label="Slack and PagerDuty Incident Webhooks"
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100">
            <ShieldAlert className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
            <h2 className="font-display text-base font-bold">
              Slack &amp; PagerDuty Incident Alerting
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Automatically dispatch formatted incident alerts to Slack channels or trigger PagerDuty v2 incidents when CPU breaches your critical threshold (currently{' '}
            <span className="font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-200">
              {criticalCpuThreshold}%
            </span>
            ).
          </p>
        </div>

        <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
          {[slackRule?.enabled, pagerDutyRule?.enabled].filter(Boolean).length} of 2 integrations active
        </div>
      </div>

      {errorMsg && (
        <div className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {statusMsg && (
        <div className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-xs text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {loading ? (
        <div className="text-xs text-slate-500 dark:text-slate-400 py-3">
          Loading Slack and PagerDuty webhook configurations...
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Slack Incoming Webhook Configuration */}
          <form
            onSubmit={(e) => void saveChannelConfig('slack', e)}
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-5 flex flex-col justify-between gap-4"
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-7 h-7 rounded-md bg-slate-900 dark:bg-slate-800 text-white flex items-center justify-center shrink-0">
                    <Hash className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Slack Incoming Webhook
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {slackRule
                        ? slackRule.enabled
                          ? `Active · CPU > ${slackRule.thresholdPercent}%`
                          : 'Paused'
                        : 'Not configured'}
                    </div>
                  </div>
                </div>

                {slackRule && (
                  <button
                    type="button"
                    disabled={savingChannel === 'slack'}
                    onClick={() => void toggleChannelEnabled('slack')}
                    className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      slackRule.enabled
                        ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {slackRule.enabled ? 'Enabled' : 'Paused'}
                  </button>
                )}
              </div>

              <div>
                <label
                  htmlFor="slack-webhook-url"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Slack Webhook URL
                </label>
                <input
                  id="slack-webhook-url"
                  type="url"
                  value={slackForm.target}
                  onChange={(e) => setSlackForm((prev) => ({...prev, target: e.target.value}))}
                  placeholder="https://hooks.slack.com/services/T00/B00/XXXX"
                  maxLength={500}
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="slack-threshold"
                      className="text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Critical CPU (%)
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setSlackForm((prev) => ({...prev, thresholdPercent: criticalCpuThreshold}))
                      }
                      className="text-[11px] font-mono text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Sync ({criticalCpuThreshold}%)
                    </button>
                  </div>
                  <input
                    id="slack-threshold"
                    type="number"
                    min={1}
                    max={99}
                    step={0.5}
                    value={slackForm.thresholdPercent}
                    onChange={(e) =>
                      setSlackForm((prev) => ({
                        ...prev,
                        thresholdPercent: Number(e.target.value),
                      }))
                    }
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>

                <div>
                  <label
                    htmlFor="slack-cooldown"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Alert Cooldown
                  </label>
                  <select
                    id="slack-cooldown"
                    value={slackForm.cooldownMinutes}
                    onChange={(e) =>
                      setSlackForm((prev) => ({
                        ...prev,
                        cooldownMinutes: Number(e.target.value),
                      }))
                    }
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  >
                    {COOLDOWN_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-200/70 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={savingChannel === 'slack'}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingChannel === 'slack' ? 'Saving...' : slackRule ? 'Update Slack' : 'Save Slack'}</span>
                </button>
                {slackRule && (
                  <button
                    type="button"
                    disabled={testingChannel === 'slack'}
                    onClick={() => void testChannel('slack')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                  >
                    <Play className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                    <span>{testingChannel === 'slack' ? 'Sending...' : 'Send Test'}</span>
                  </button>
                )}
              </div>

              {slackRule && (
                <button
                  type="button"
                  disabled={deletingChannel === 'slack'}
                  onClick={() => void deleteChannel('slack')}
                  aria-label="Remove Slack webhook"
                  className="p-2 text-slate-400 hover:text-red-600 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </form>

          {/* PagerDuty Events API v2 Configuration */}
          <form
            onSubmit={(e) => void saveChannelConfig('pagerduty', e)}
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-5 flex flex-col justify-between gap-4"
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-7 h-7 rounded-md bg-emerald-700 text-white flex items-center justify-center shrink-0">
                    <ShieldAlert className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      PagerDuty Events API v2
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {pagerDutyRule
                        ? pagerDutyRule.enabled
                          ? `Active · CPU > ${pagerDutyRule.thresholdPercent}%`
                          : 'Paused'
                        : 'Not configured'}
                    </div>
                  </div>
                </div>

                {pagerDutyRule && (
                  <button
                    type="button"
                    disabled={savingChannel === 'pagerduty'}
                    onClick={() => void toggleChannelEnabled('pagerduty')}
                    className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      pagerDutyRule.enabled
                        ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {pagerDutyRule.enabled ? 'Enabled' : 'Paused'}
                  </button>
                )}
              </div>

              <div>
                <label
                  htmlFor="pagerduty-target"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Routing / Integration Key or Events v2 Webhook URL
                </label>
                <input
                  id="pagerduty-target"
                  type="text"
                  value={pdForm.target}
                  onChange={(e) => setPdForm((prev) => ({...prev, target: e.target.value}))}
                  placeholder="32-char integration key or https://events.pagerduty.com/v2/enqueue"
                  maxLength={500}
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="pagerduty-threshold"
                      className="text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Critical CPU (%)
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setPdForm((prev) => ({...prev, thresholdPercent: criticalCpuThreshold}))
                      }
                      className="text-[11px] font-mono text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Sync ({criticalCpuThreshold}%)
                    </button>
                  </div>
                  <input
                    id="pagerduty-threshold"
                    type="number"
                    min={1}
                    max={99}
                    step={0.5}
                    value={pdForm.thresholdPercent}
                    onChange={(e) =>
                      setPdForm((prev) => ({
                        ...prev,
                        thresholdPercent: Number(e.target.value),
                      }))
                    }
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>

                <div>
                  <label
                    htmlFor="pagerduty-cooldown"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Alert Cooldown
                  </label>
                  <select
                    id="pagerduty-cooldown"
                    value={pdForm.cooldownMinutes}
                    onChange={(e) =>
                      setPdForm((prev) => ({
                        ...prev,
                        cooldownMinutes: Number(e.target.value),
                      }))
                    }
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  >
                    {COOLDOWN_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-200/70 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={savingChannel === 'pagerduty'}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>
                    {savingChannel === 'pagerduty'
                      ? 'Saving...'
                      : pagerDutyRule
                        ? 'Update PagerDuty'
                        : 'Save PagerDuty'}
                  </span>
                </button>
                {pagerDutyRule && (
                  <button
                    type="button"
                    disabled={testingChannel === 'pagerduty'}
                    onClick={() => void testChannel('pagerduty')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                  >
                    <Play className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                    <span>{testingChannel === 'pagerduty' ? 'Triggering...' : 'Trigger Test'}</span>
                  </button>
                )}
              </div>

              {pagerDutyRule && (
                <button
                  type="button"
                  disabled={deletingChannel === 'pagerduty'}
                  onClick={() => void deleteChannel('pagerduty')}
                  aria-label="Remove PagerDuty integration"
                  className="p-2 text-slate-400 hover:text-red-600 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </form>
        </div>
      )}

      {/* Incident Dispatch Log */}
      <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Recent Slack &amp; PagerDuty Dispatches
          </h3>
          <button
            type="button"
            onClick={() => void loadIncidentConfigs()}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>

        {incidentDeliveries.length === 0 ? (
          <div className="text-xs text-slate-500 dark:text-slate-400 py-1">
            No Slack or PagerDuty incidents dispatched yet. Save an endpoint above and click{' '}
            <span className="font-semibold text-slate-700 dark:text-slate-200">Send Test</span> or trigger a critical CPU breach in Overview.
          </div>
        ) : (
          <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg max-h-52 overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="py-2 px-3 font-semibold">Time</th>
                  <th className="py-2 px-3 font-semibold">Platform</th>
                  <th className="py-2 px-3 font-semibold">CPU Measured</th>
                  <th className="py-2 px-3 font-semibold">Outcome</th>
                  <th className="py-2 px-3 font-semibold">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {incidentDeliveries.map((d) => (
                  <tr key={d.id}>
                    <td className="py-2 px-3 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {new Date(d.createdAt).toLocaleTimeString()}
                    </td>
                    <td className="py-2 px-3 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {d.channel === 'slack' ? 'Slack' : 'PagerDuty'}
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {d.measuredValue.toFixed(1)}% (&gt;{d.thresholdPercent}%)
                    </td>
                    <td
                      className={`py-2 px-3 font-semibold whitespace-nowrap ${
                        d.status === 'delivered'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : d.status === 'failed'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {d.status === 'delivered' ? 'Delivered' : d.status === 'failed' ? 'Failed' : 'Logged'}
                    </td>
                    <td className="py-2 px-3 text-slate-600 dark:text-slate-400">
                      {d.responseDetail}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
