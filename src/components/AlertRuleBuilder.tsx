import React, {useCallback, useEffect, useState} from 'react';
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  Globe,
  Mail,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type {
  AlertDeliveryItem,
  AlertRuleChannel,
  AlertRuleItem,
  AlertRuleMetric,
} from '../types';

interface AlertRuleBuilderProps {
  token: string;
  getFreshToken?: () => Promise<string | null>;
  userEmail: string;
  refreshSignal?: number;
}

const COOLDOWN_OPTIONS = [
  {value: 0, label: 'No cooldown (every step)'},
  {value: 1, label: '1 minute'},
  {value: 5, label: '5 minutes'},
  {value: 15, label: '15 minutes'},
  {value: 60, label: '60 minutes'},
];

export function AlertRuleBuilder({
  token,
  getFreshToken,
  userEmail,
  refreshSignal = 0,
}: AlertRuleBuilderProps) {
  const [rules, setRules] = useState<AlertRuleItem[]>([]);
  const [deliveries, setDeliveries] = useState<AlertDeliveryItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [editingRuleId, setEditingRuleId] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [metric, setMetric] = useState<AlertRuleMetric>('cpu');
  const [thresholdPercent, setThresholdPercent] = useState<number>(85);
  const [channel, setChannel] = useState<AlertRuleChannel>('email');
  const [target, setTarget] = useState(userEmail);
  const [cooldownMinutes, setCooldownMinutes] = useState<number>(5);

  const [submitting, setSubmitting] = useState(false);
  const [testingId, setTestingId] = useState<number | null>(null);
  const [busyRuleId, setBusyRuleId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const resolveAuthToken = useCallback(async (): Promise<string> => {
    if (getFreshToken) {
      const fresh = await getFreshToken();
      if (fresh) return fresh;
    }
    return token;
  }, [getFreshToken, token]);

  const loadRulesAndDeliveries = useCallback(async () => {
    setLoading(true);
    try {
      const authToken = await resolveAuthToken();
      const res = await fetch('/api/alert-rules', {
        headers: {Authorization: `Bearer ${authToken}`},
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Failed to load custom alert rules.');
        return;
      }
      if (Array.isArray(data.rules)) {
        setRules(
          (data.rules as AlertRuleItem[]).filter(
            (r) => r.channel === 'email' || r.channel === 'webhook',
          ),
        );
      }
      if (Array.isArray(data.deliveries)) setDeliveries(data.deliveries);
    } catch {
      setErrorMsg('Network error loading custom alert rules.');
    } finally {
      setLoading(false);
    }
  }, [resolveAuthToken]);

  useEffect(() => {
    void loadRulesAndDeliveries();
  }, [loadRulesAndDeliveries, refreshSignal]);

  function resetForm(nextChannel?: AlertRuleChannel) {
    const ch = nextChannel ?? 'email';
    setEditingRuleId(null);
    setName('');
    setMetric('cpu');
    setThresholdPercent(85);
    setChannel(ch);
    setTarget(ch === 'email' ? userEmail : '');
    setCooldownMinutes(5);
  }

  function handleChannelSwitch(next: AlertRuleChannel) {
    setChannel(next);
    if (next === 'email' && (!target || target.startsWith('http'))) {
      setTarget(userEmail);
    } else if (next === 'webhook' && target === userEmail) {
      setTarget('');
    }
  }

  function applyQuickTemplate(preset: 'cpu_email' | 'ram_webhook') {
    setEditingRuleId(null);
    setErrorMsg(null);
    setStatusMsg(null);
    if (preset === 'cpu_email') {
      setName('High CPU Email Alert');
      setMetric('cpu');
      setThresholdPercent(85);
      setChannel('email');
      setTarget(userEmail);
      setCooldownMinutes(5);
    } else {
      setName('Memory Saturation Webhook');
      setMetric('ram');
      setThresholdPercent(80);
      setChannel('webhook');
      setTarget('');
      setCooldownMinutes(5);
    }
  }

  async function handleSubmitRule(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg(null);
    setStatusMsg(null);

    const trimmedName = name.trim();
    const trimmedTarget = target.trim();
    if (!trimmedName) {
      setErrorMsg('Please enter a rule name.');
      return;
    }
    if (!trimmedTarget) {
      setErrorMsg(
        channel === 'email'
          ? 'Please provide a destination email address.'
          : 'Please provide an HTTPS webhook URL.',
      );
      return;
    }

    setSubmitting(true);
    try {
      const authToken = await resolveAuthToken();
      const isEditing = editingRuleId !== null;
      const endpoint = isEditing ? `/api/alert-rules/${editingRuleId}` : '/api/alert-rules';
      const method = isEditing ? 'PATCH' : 'POST';

      const res = await fetch(endpoint, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          name: trimmedName,
          metric,
          thresholdPercent,
          channel,
          target: trimmedTarget,
          cooldownMinutes,
          enabled: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Unable to save alert rule.');
        return;
      }

      if (data.rule) {
        const saved = data.rule as AlertRuleItem;
        setRules((prev) =>
          isEditing
            ? prev.map((r) => (r.id === saved.id ? saved : r))
            : [saved, ...prev],
        );
        setStatusMsg(
          isEditing
            ? `Updated alert rule "${saved.name}".`
            : `Created alert rule "${saved.name}" (${saved.metric === 'ram' ? 'Memory' : 'CPU'} > ${saved.thresholdPercent}%).`,
        );
        resetForm(channel);
      }
    } catch {
      setErrorMsg('Network error saving alert rule.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleEnabled(rule: AlertRuleItem) {
    if (busyRuleId !== null) return;
    setBusyRuleId(rule.id);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const authToken = await resolveAuthToken();
      const res = await fetch(`/api/alert-rules/${rule.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({enabled: !rule.enabled}),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Failed to update rule state.');
        return;
      }
      if (data.rule) {
        const updated = data.rule as AlertRuleItem;
        setRules((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      }
    } catch {
      setErrorMsg('Network error toggling alert rule.');
    } finally {
      setBusyRuleId(null);
    }
  }

  async function handleDeleteRule(rule: AlertRuleItem) {
    if (busyRuleId !== null) return;
    setBusyRuleId(rule.id);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const authToken = await resolveAuthToken();
      const res = await fetch(`/api/alert-rules/${rule.id}`, {
        method: 'DELETE',
        headers: {Authorization: `Bearer ${authToken}`},
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setErrorMsg(data.error || 'Failed to delete alert rule.');
        return;
      }
      setRules((prev) => prev.filter((r) => r.id !== rule.id));
      if (editingRuleId === rule.id) {
        resetForm();
      }
      setStatusMsg(`Deleted alert rule "${rule.name}".`);
    } catch {
      setErrorMsg('Network error deleting alert rule.');
    } finally {
      setBusyRuleId(null);
    }
  }

  async function handleTestRule(rule: AlertRuleItem) {
    if (testingId !== null) return;
    setTestingId(rule.id);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const authToken = await resolveAuthToken();
      const res = await fetch(`/api/alert-rules/${rule.id}/test`, {
        method: 'POST',
        headers: {Authorization: `Bearer ${authToken}`},
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Failed to test alert rule.');
        return;
      }
      if (data.delivery) {
        const d = data.delivery as AlertDeliveryItem;
        setDeliveries((prev) => [d, ...prev].slice(0, 25));
        if (d.status === 'failed') {
          setErrorMsg(`Test notification failed: ${d.responseDetail}`);
        } else {
          setStatusMsg(d.responseDetail);
        }
      }
    } catch {
      setErrorMsg('Network error testing alert notification.');
    } finally {
      setTestingId(null);
    }
  }

  function startEditing(rule: AlertRuleItem) {
    setEditingRuleId(rule.id);
    setName(rule.name);
    setMetric(rule.metric);
    setThresholdPercent(rule.thresholdPercent);
    setChannel(rule.channel);
    setTarget(rule.target);
    setCooldownMinutes(rule.cooldownMinutes);
    setErrorMsg(null);
    setStatusMsg(null);
  }

  return (
    <section
      aria-label="Custom Alert Notification Rule Builder"
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100">
            <Bell className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <h2 className="font-display text-base font-bold">
              Custom Alert Notification Rule Builder
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Trigger email or outbound webhook notifications automatically whenever simulated CPU or Memory (RAM) exceeds your custom percentage thresholds.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => applyQuickTemplate('cpu_email')}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Preset: CPU &gt; 85% Email
          </button>
          <button
            type="button"
            onClick={() => applyQuickTemplate('ram_webhook')}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Preset: Memory &gt; 80% Webhook
          </button>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2.5 px-4 py-2.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {statusMsg && (
        <div
          role="status"
          className="flex items-start gap-2.5 px-4 py-2.5 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-800 dark:text-emerald-300"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{statusMsg}</span>
        </div>
      )}

      {/* Rule Builder Form */}
      <form
        onSubmit={handleSubmitRule}
        className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-4"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-4">
            <label
              htmlFor="alert-rule-name"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Rule Name
            </label>
            <input
              id="alert-rule-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              placeholder="e.g. Production CPU Spike"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>

          <div className="lg:col-span-3">
            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Telemetry Metric
            </span>
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setMetric('cpu')}
                className={`py-1.5 px-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  metric === 'cpu'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                CPU Usage
              </button>
              <button
                type="button"
                onClick={() => setMetric('ram')}
                className={`py-1.5 px-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  metric === 'ram'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                Memory (RAM)
              </button>
            </div>
          </div>

          <div className="lg:col-span-3">
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="alert-rule-threshold"
                className="text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Exceeds Threshold
              </label>
              <span className="text-xs font-mono tabular-nums font-semibold text-blue-600 dark:text-blue-400">
                &gt; {thresholdPercent}%
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="range"
                aria-label="Alert threshold percentage slider"
                min={5}
                max={99}
                step={1}
                value={thresholdPercent}
                onChange={(e) => setThresholdPercent(Number(e.target.value))}
                className="flex-1 accent-blue-600 cursor-pointer"
              />
              <input
                id="alert-rule-threshold"
                type="number"
                min={1}
                max={99}
                step={1}
                value={thresholdPercent}
                onChange={(e) => setThresholdPercent(Number(e.target.value))}
                className="w-16 px-2 py-1.5 text-right font-mono tabular-nums text-xs border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 rounded-md text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="alert-rule-cooldown"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Cooldown
            </label>
            <select
              id="alert-rule-cooldown"
              value={cooldownMinutes}
              onChange={(e) => setCooldownMinutes(Number(e.target.value))}
              className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            >
              {COOLDOWN_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-3">
            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Notification Channel
            </span>
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => handleChannelSwitch('email')}
                className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  channel === 'email'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Mail className="w-3.5 h-3.5" />
                <span>Email</span>
              </button>
              <button
                type="button"
                onClick={() => handleChannelSwitch('webhook')}
                className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  channel === 'webhook'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Globe className="w-3.5 h-3.5" />
                <span>Webhook</span>
              </button>
            </div>
          </div>

          <div className="md:col-span-6">
            <label
              htmlFor="alert-rule-target"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              {channel === 'email' ? 'Destination Email Address' : 'HTTPS Webhook Endpoint URL'}
            </label>
            <input
              id="alert-rule-target"
              type={channel === 'email' ? 'email' : 'url'}
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              maxLength={channel === 'email' ? 254 : 500}
              placeholder={
                channel === 'email'
                  ? 'alerts@company.com'
                  : 'https://hooks.slack.com/services/...'
              }
              className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>

          <div className="md:col-span-3 flex items-center justify-end gap-2">
            {editingRuleId !== null && (
              <button
                type="button"
                onClick={() => resetForm()}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              disabled={submitting}
              className="w-full md:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>
                {submitting
                  ? 'Saving...'
                  : editingRuleId !== null
                    ? 'Update Rule'
                    : 'Create Alert Rule'}
              </span>
            </button>
          </div>
        </div>
      </form>

      {/* Active Rules List */}
      <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Configured Alert Rules
          </h3>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {rules.filter((r) => r.enabled).length} active / {rules.length} total
          </span>
        </div>

        {loading ? (
          <div className="text-xs text-slate-500 dark:text-slate-400 py-3">
            Loading alert rules...
          </div>
        ) : rules.length === 0 ? (
          <div className="px-4 py-4 rounded-lg border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
            No custom alert rules configured yet. Create a CPU or Memory threshold rule above to receive email or webhook alerts when simulated load breaches your target.
          </div>
        ) : (
          <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-3 font-semibold">Rule</th>
                  <th className="py-2.5 px-3 font-semibold">Condition</th>
                  <th className="py-2.5 px-3 font-semibold">Channel &amp; Destination</th>
                  <th className="py-2.5 px-3 font-semibold">Cooldown</th>
                  <th className="py-2.5 px-3 font-semibold">Status</th>
                  <th className="py-2.5 px-3 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rules.map((rule) => (
                  <tr key={rule.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {rule.name}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      {rule.metric === 'ram' ? 'Memory (RAM)' : 'CPU'} &gt; {rule.thresholdPercent}%
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300 max-w-xs">
                      <div className="flex items-center gap-1.5 truncate">
                        {rule.channel === 'email' ? (
                          <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        ) : (
                          <Globe className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                        )}
                        <span className="font-mono truncate">{rule.target}</span>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {rule.cooldownMinutes === 0 ? 'None' : `${rule.cooldownMinutes}m`}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <button
                        type="button"
                        disabled={busyRuleId === rule.id}
                        onClick={() => void handleToggleEnabled(rule)}
                        className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                          rule.enabled
                            ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                            : 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {rule.enabled ? 'Enabled' : 'Paused'}
                      </button>
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={testingId === rule.id}
                          onClick={() => void handleTestRule(rule)}
                          title="Send a test alert notification for this rule"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
                        >
                          <Play className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                          <span>{testingId === rule.id ? 'Sending...' : 'Test'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => startEditing(rule)}
                          aria-label={`Edit rule ${rule.name}`}
                          className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busyRuleId === rule.id}
                          onClick={() => void handleDeleteRule(rule)}
                          aria-label={`Delete rule ${rule.name}`}
                          className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Triggered Alert Delivery History */}
      <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Recent Notification Delivery Log
          </h3>
          <button
            type="button"
            onClick={() => void loadRulesAndDeliveries()}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh Log</span>
          </button>
        </div>

        {deliveries.length === 0 ? (
          <div className="text-xs text-slate-500 dark:text-slate-400 py-2">
            No notifications triggered yet. Click <span className="font-semibold text-slate-700 dark:text-slate-200">Test</span> on a rule or run a Peak traffic simulation to trigger matching rules.
          </div>
        ) : (
          <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg max-h-64 overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="py-2 px-3 font-semibold">Time</th>
                  <th className="py-2 px-3 font-semibold">Rule</th>
                  <th className="py-2 px-3 font-semibold">Measured</th>
                  <th className="py-2 px-3 font-semibold">Outcome</th>
                  <th className="py-2 px-3 font-semibold">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {deliveries.map((d) => (
                  <tr key={d.id}>
                    <td className="py-2 px-3 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {new Date(d.createdAt).toLocaleTimeString()}
                    </td>
                    <td className="py-2 px-3 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {d.ruleName}
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {d.metric === 'ram' ? 'RAM' : 'CPU'} {d.measuredValue.toFixed(1)}% (&gt;{d.thresholdPercent}%)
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
                      {d.status === 'delivered'
                        ? 'Delivered'
                        : d.status === 'failed'
                          ? 'Failed'
                          : 'Logged'}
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
