import {AlertTriangle, MessageSquareText, SlidersHorizontal, X} from 'lucide-react';
import type {ProactiveForecastSummary} from '../types';

interface PredictiveAlertsToastProps {
  forecast: ProactiveForecastSummary;
  dismissedKey: string | null;
  currentKey: string;
  onDismiss: (key: string) => void;
  onInspectThresholds: () => void;
  onOpenAssistant: () => void;
}

export function PredictiveAlertsToast({
  forecast,
  dismissedKey,
  currentKey,
  onDismiss,
  onInspectThresholds,
  onOpenAssistant,
}: PredictiveAlertsToastProps) {
  if (!forecast.breachDetected || dismissedKey === currentKey) {
    return null;
  }

  const isCritical = forecast.severity === 'critical';

  return (
    <aside
      role="status"
      aria-live="polite"
      aria-label="Predictive Alerts Notification"
      className={`hidden sm:block fixed bottom-5 right-5 z-40 w-[390px] max-w-[calc(100vw-2rem)] rounded-xl border shadow-lg transition-all duration-200 ${
        isCritical
          ? 'border-red-300 dark:border-red-800 bg-white dark:bg-slate-900'
          : 'border-amber-300 dark:border-amber-800 bg-white dark:bg-slate-900'
      }`}
    >
      <div className="p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div
              className={`p-1.5 rounded-lg border shrink-0 mt-0.5 ${
                isCritical
                  ? 'border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400'
                  : 'border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400'
              }`}
            >
              <AlertTriangle className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-display font-bold text-slate-900 dark:text-slate-100">
                <span>Predictive Alerts</span>
                <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                <span
                  className={`font-mono tabular-nums font-semibold ${
                    isCritical
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  Step +{forecast.firstBreachStep} Breach
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                CPU forecast reaches{' '}
                <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                  {forecast.peakProjectedCpu.toFixed(1)}%
                </span>{' '}
                within 3 steps, exceeding Scale-Up High (
                <span className="font-mono tabular-nums font-semibold">
                  &gt;{forecast.scaleUpHigh}%
                </span>
                ).
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onDismiss(currentKey)}
            aria-label="Dismiss Predictive Alerts toast"
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {forecast.steps.map((s) => (
            <div
              key={s.step}
              className={`px-2 py-1.5 rounded-lg border text-center ${
                s.exceedsCritical
                  ? 'border-red-200 dark:border-red-800/80 bg-red-50/80 dark:bg-red-950/40 text-red-700 dark:text-red-300'
                  : s.exceedsHigh
                    ? 'border-amber-200 dark:border-amber-800/80 bg-amber-50/80 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 text-slate-700 dark:text-slate-300'
              }`}
            >
              <div className="text-[10px] font-medium opacity-75">{s.label}</div>
              <div className="font-mono tabular-nums text-xs font-bold mt-0.5">
                {s.predictedCpu.toFixed(1)}%
              </div>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          <button
            type="button"
            onClick={() => {
              onInspectThresholds();
              onDismiss(currentKey);
            }}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap transition-colors cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Adjust Thresholds</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onOpenAssistant();
              onDismiss(currentKey);
            }}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white whitespace-nowrap transition-colors cursor-pointer ${
              isCritical ? 'bg-red-600 hover:bg-red-700' : 'bg-amber-600 hover:bg-amber-700'
            }`}
          >
            <MessageSquareText className="w-3.5 h-3.5" />
            <span>Ask AI</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
