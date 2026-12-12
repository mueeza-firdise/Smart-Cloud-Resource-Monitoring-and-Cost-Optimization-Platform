import {
  Activity,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Gauge,
  Pause,
  Play,
  Server,
  Sliders,
  Waves,
  Zap,
} from 'lucide-react';
import type {
  ArtificialTrafficPattern,
  DashboardHistory,
  ScalingConfig,
  ScalingLog,
} from '../types';

export interface ArtificialTrafficPanelProps {
  history: DashboardHistory | null;
  scalingConfig: ScalingConfig;
  isRunning: boolean;
  simulating: boolean;
  pattern: ArtificialTrafficPattern;
  speedMs: 1500 | 2500;
  customIntensity: number;
  currentIntensity: number;
  tickCount: number;
  onToggleRunning: () => void;
  onPatternChange: (pattern: ArtificialTrafficPattern) => void;
  onSpeedChange: (speedMs: 1500 | 2500) => void;
  onCustomIntensityChange: (value: number) => void;
  onTriggerStep: () => void;
  onOpen3D: () => void;
  scalePulse?: {id: number; direction: 'up' | 'down'; delta: number} | null;
}

const PATTERN_META: Array<{
  id: ArtificialTrafficPattern;
  label: string;
  caption: string;
}> = [
  {id: 'wave', label: 'Auto Wave', caption: 'Surges up & drains down'},
  {id: 'surge', label: 'Flash Surge', caption: 'Sustained peak burst'},
  {id: 'drain', label: 'Cooldown', caption: 'Low traffic scale-in'},
  {id: 'custom', label: 'Custom Load', caption: 'Manual RPS slider'},
];

export function ArtificialTrafficPanel({
  history,
  scalingConfig,
  isRunning,
  simulating,
  pattern,
  speedMs,
  customIntensity,
  currentIntensity,
  tickCount,
  onToggleRunning,
  onPatternChange,
  onSpeedChange,
  onCustomIntensityChange,
  onTriggerStep,
  onOpen3D,
  scalePulse = null,
}: ArtificialTrafficPanelProps) {
  const logs = history?.resource_logs ?? [];
  const scalingLogs = history?.scaling_history ?? [];
  const latestResource = logs[logs.length - 1];
  const latestScaling: ScalingLog | undefined = scalingLogs[scalingLogs.length - 1];

  const activeServers = latestResource?.server_count ?? scalingConfig.minServers;
  const cpuVal = latestResource?.cpu_usage ?? 45;
  const usersCount = latestResource?.users_count ?? 340;
  const networkLoad = latestResource?.network_load ?? 280;
  const prevServers = latestScaling?.previous_servers ?? activeServers;
  const delta = latestScaling?.delta ?? 0;
  const action = latestScaling?.action ?? 'HOLD';

  const totalSlots = Math.min(20, Math.max(scalingConfig.maxServers, activeServers));
  const recentSteps = logs.slice(-14);
  const estimatedRps = Math.round(usersCount * 2.4 + networkLoad * 0.65);

  // Determine per-node load distribution when traffic hits active nodes
  const perNodeCpu =
    activeServers > 0 ? Math.min(99, Math.max(6, cpuVal * (0.94 + ((activeServers % 3) * 0.03)))) : 0;

  return (
    <section
      aria-label="Live Artificial Traffic & Auto-Scale Fleet Shift"
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 border-t-2 border-t-cyan-500 rounded-xl p-6 space-y-5 shadow-xs"
    >
      {/* Header Row: Title + Primary Live Traffic Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {isRunning && (
              <span
                className="w-2 h-2 rounded-full bg-emerald-500 shrink-0"
                aria-hidden="true"
              />
            )}
            <span className={isRunning ? 'font-semibold text-emerald-700 dark:text-emerald-400' : ''}>
              {isRunning ? 'Streaming Artificial Traffic' : 'Artificial Traffic Ready'}
            </span>
            <span aria-hidden="true">·</span>
            <span>Tick #{tickCount}</span>
            <span aria-hidden="true">·</span>
            <span>{estimatedRps.toLocaleString()} req/s</span>
          </div>
          <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white tracking-tight">
            Live Artificial Traffic &amp; Automatic Server Shifting
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Generate synthetic user waves to watch the ML model predict load and provision or drain server nodes automatically.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Speed Selector */}
          <div
            role="group"
            aria-label="Traffic tick interval"
            className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
          >
            <button
              type="button"
              onClick={() => onSpeedChange(2500)}
              className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                speedMs === 2500
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              2.5s Calm
            </button>
            <button
              type="button"
              onClick={() => onSpeedChange(1500)}
              className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                speedMs === 1500
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              1.5s Fast
            </button>
          </div>

          <button
            type="button"
            disabled={simulating}
            onClick={onTriggerStep}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          >
            <Zap className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            <span>Inject 1 Step</span>
          </button>

          <button
            type="button"
            onClick={onToggleRunning}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
              isRunning
                ? 'bg-gradient-to-r from-slate-800 to-slate-900 dark:from-slate-100 dark:to-white text-white dark:text-slate-900 shadow-xs'
                : 'bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-700 hover:to-cyan-700 text-white shadow-sm shadow-blue-600/20'
            }`}
          >
            {isRunning ? (
              <>
                <Pause className="w-3.5 h-3.5 shrink-0" />
                <span>Pause Auto-Traffic</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 shrink-0" />
                <span>Start Auto-Traffic</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Pattern Selector + Custom Load Slider */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-center">
        <div className="xl:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-2">
          {PATTERN_META.map((item) => {
            const active = pattern === item.id;
            const activeClass =
              item.id === 'surge'
                ? 'border-rose-500 bg-rose-50/90 dark:bg-rose-950/45 text-slate-900 dark:text-white shadow-xs'
                : item.id === 'drain'
                  ? 'border-emerald-500 bg-emerald-50/90 dark:bg-emerald-950/45 text-slate-900 dark:text-white shadow-xs'
                  : item.id === 'custom'
                    ? 'border-cyan-500 bg-cyan-50/90 dark:bg-cyan-950/45 text-slate-900 dark:text-white shadow-xs'
                    : 'border-blue-600 bg-blue-50/90 dark:bg-blue-950/45 text-slate-900 dark:text-white shadow-xs';
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onPatternChange(item.id)}
                className={`text-left px-3 py-2.5 rounded-lg border transition-all cursor-pointer ${
                  active
                    ? activeClass
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-xs font-semibold whitespace-nowrap">{item.label}</span>
                  {item.id === 'wave' && <Waves className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />}
                  {item.id === 'surge' && <ArrowUpRight className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />}
                  {item.id === 'drain' && <ArrowDownRight className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />}
                  {item.id === 'custom' && <Sliders className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                  {item.caption}
                </div>
              </button>
            );
          })}
        </div>

        <div className="xl:col-span-5 flex flex-col sm:flex-row sm:items-center gap-3 px-4 py-2.5 rounded-lg bg-sky-50/60 dark:bg-slate-950/60 border border-sky-200/80 dark:border-slate-800">
          <div className="flex items-center justify-between sm:block shrink-0 min-w-[125px]">
            <div className="text-[11px] text-slate-600 dark:text-slate-400">
              {pattern === 'custom' ? 'Manual Target Load' : 'Wave Target Load'}
            </div>
            <div className="font-mono tabular-nums text-sm font-bold text-blue-700 dark:text-sky-300">
              {Math.round(pattern === 'custom' ? customIntensity : currentIntensity)}% intensity
            </div>
          </div>
          <div className="flex-1 flex items-center gap-2.5 min-w-0">
            <Gauge className="w-4 h-4 text-blue-500 shrink-0" />
            <input
              type="range"
              min={5}
              max={100}
              step={1}
              aria-label="Artificial traffic intensity percentage"
              value={Math.round(pattern === 'custom' ? customIntensity : currentIntensity)}
              onChange={(e) => {
                const nextVal = Number(e.target.value);
                if (pattern !== 'custom') {
                  onPatternChange('custom');
                }
                onCustomIntensityChange(nextVal);
              }}
              className="w-full accent-blue-600 cursor-pointer"
            />
          </div>
        </div>
      </div>

      {/* Main Split: Live Server Fleet Grid (Left 7 cols) + Traffic-to-Shift Trajectory (Right 5 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Server Fleet Rack Visualizer */}
        <div className="lg:col-span-7 flex flex-col justify-between gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200">
              <div className="w-6 h-6 rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 ring-1 ring-blue-200/80 dark:ring-blue-800/60 flex items-center justify-center shrink-0">
                <Server className="w-3.5 h-3.5" />
              </div>
              <span>Cluster Node Pool</span>
              <span
                key={scalePulse ? `pool-${scalePulse.id}` : 'pool-idle'}
                className={`font-mono tabular-nums font-normal ${
                  scalePulse
                    ? scalePulse.direction === 'up'
                      ? 'animate-counter-pop font-semibold text-blue-600 dark:text-blue-400'
                      : 'animate-counter-pop font-semibold text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                ({activeServers} online / {totalSlots} capacity)
              </span>
            </div>

            <div className="flex items-center gap-3 font-mono tabular-nums text-[11px]">
              <span
                key={scalePulse ? `shift-${scalePulse.id}` : 'shift-idle'}
                className={`text-slate-600 dark:text-slate-400 ${scalePulse ? 'animate-counter-pop' : ''}`}
              >
                Fleet Shift: <strong className="text-slate-900 dark:text-white">{prevServers}</strong>
                <ArrowRight className="inline w-3 h-3 mx-1 text-slate-400" />
                <strong className="text-slate-900 dark:text-white">{activeServers}</strong>
              </span>
              <span
                className={`font-semibold ${
                  action === 'SCALE_UP'
                    ? 'text-red-600 dark:text-red-400'
                    : action === 'SCALE_DOWN'
                      ? 'text-blue-600 dark:text-blue-400'
                      : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {delta > 0
                  ? `+${delta} Scaled Up`
                  : delta < 0
                    ? `${delta} Scaled Down`
                    : 'Balanced (Hold)'}
              </span>
            </div>
          </div>

          {/* Interactive Grid of Server Nodes */}
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-2.5">
            {Array.from({length: totalSlots}).map((_, idx) => {
              const nodeNumber = idx + 1;
              const isOnline = idx < activeServers;
              const isNewlyAdded = isOnline && delta > 0 && idx >= prevServers;
              const isRecentlyDrained = !isOnline && delta < 0 && idx < prevServers;
              const nodeLoad = isOnline
                ? Math.min(99, Math.max(8, Math.round(perNodeCpu + ((idx % 4) - 1.5) * 3)))
                : 0;

              const pulseNodeClass =
                scalePulse && isNewlyAdded && scalePulse.direction === 'up'
                  ? 'animate-node-scale-in'
                  : scalePulse && isRecentlyDrained && scalePulse.direction === 'down'
                    ? 'animate-node-scale-out'
                    : '';

              return (
                <div
                  key={`${nodeNumber}-${scalePulse && (isNewlyAdded || isRecentlyDrained) ? scalePulse.id : 'base'}`}
                  className={`rounded-lg border px-3 py-2.5 transition-all duration-300 ${pulseNodeClass} ${
                    isNewlyAdded
                      ? 'border-blue-500 bg-blue-50/90 dark:bg-blue-950/50 dark:border-blue-500 shadow-xs'
                      : isRecentlyDrained
                        ? 'border-amber-400/80 border-dashed bg-amber-50/60 dark:bg-amber-950/25 dark:border-amber-700'
                        : isOnline
                          ? cpuVal > scalingConfig.scaleUpCritical
                            ? 'border-red-300 dark:border-red-800 bg-red-50/50 dark:bg-red-950/25'
                            : cpuVal > scalingConfig.scaleUpHigh
                              ? 'border-amber-300 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-950/20'
                              : 'border-emerald-300/90 dark:border-emerald-800/80 bg-emerald-50/40 dark:bg-emerald-950/20'
                          : 'border-slate-200 dark:border-slate-800 border-dashed bg-slate-50/50 dark:bg-slate-950/30 opacity-65'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 text-[11px] font-mono tabular-nums">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      N-{String(nodeNumber).padStart(2, '0')}
                    </span>
                    <span
                      className={`font-semibold ${
                        isNewlyAdded
                          ? 'text-blue-700 dark:text-blue-300'
                          : isRecentlyDrained
                            ? 'text-amber-700 dark:text-amber-300'
                            : isOnline
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {isNewlyAdded
                        ? '+ADDED'
                        : isRecentlyDrained
                          ? '-DRAIN'
                          : isOnline
                            ? `${nodeLoad}%`
                            : 'IDLE'}
                    </span>
                  </div>

                  {/* Per-node load bar */}
                  <div className="mt-2 h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${
                        !isOnline
                          ? 'bg-transparent'
                          : isNewlyAdded
                            ? 'bg-gradient-to-r from-blue-600 to-cyan-500'
                            : nodeLoad > scalingConfig.scaleUpCritical
                              ? 'bg-gradient-to-r from-rose-600 to-red-500'
                              : nodeLoad > scalingConfig.scaleUpHigh
                                ? 'bg-gradient-to-r from-amber-500 to-orange-500'
                                : 'bg-gradient-to-r from-emerald-500 to-teal-400'
                      }`}
                      style={{width: `${isOnline ? nodeLoad : 0}%`}}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
            <span className="truncate">
              {latestScaling?.reason ?? 'Auto-scaler monitoring cluster load continuously.'}
            </span>
            <button
              type="button"
              onClick={onOpen3D}
              className="font-semibold text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              Watch racks shift in 3D Twin →
            </button>
          </div>
        </div>

        {/* Traffic vs. Fleet Timeline Bar Chart */}
        <div className="lg:col-span-5 flex flex-col justify-between gap-4 border-t lg:border-t-0 lg:border-l border-slate-100 dark:border-slate-800 pt-4 lg:pt-0 lg:pl-5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200">
              <div className="w-6 h-6 rounded-md bg-cyan-50 dark:bg-cyan-950/60 text-cyan-600 dark:text-cyan-400 ring-1 ring-cyan-200/80 dark:ring-cyan-800/60 flex items-center justify-center shrink-0">
                <Activity className="w-3.5 h-3.5" />
              </div>
              <span>Traffic Load vs. Active Nodes</span>
            </div>
            <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
              Last {recentSteps.length} steps
            </span>
          </div>

          {/* Dual synchronized vertical bars: CPU load bar & Server count bar */}
          <div className="h-36 flex items-end gap-1.5 pt-2 pb-1 px-1 rounded-lg bg-slate-50/70 dark:bg-slate-950/40 border border-slate-100 dark:border-slate-800/80">
            {recentSteps.map((pt, i) => {
              const cpuHeight = Math.max(8, Math.min(100, Math.round(pt.cpu_usage)));
              const serverHeight = Math.max(
                8,
                Math.min(100, Math.round((pt.server_count / Math.max(1, totalSlots)) * 100)),
              );
              const isLatest = i === recentSteps.length - 1;
              return (
                <div
                  key={pt.id}
                  title={`${pt.timestamp.slice(11, 19)} · ${pt.traffic_mode} · CPU ${pt.cpu_usage.toFixed(1)}% · ${pt.server_count} nodes`}
                  className="flex-1 h-full flex flex-col justify-end items-center gap-1 min-w-0 group"
                >
                  <div className="w-full flex-1 flex items-end justify-center gap-0.5">
                    <div
                      className={`w-1/2 rounded-t-xs transition-all duration-300 ${
                        pt.cpu_usage > scalingConfig.scaleUpCritical
                          ? 'bg-gradient-to-t from-rose-600 to-rose-400'
                          : pt.cpu_usage > scalingConfig.scaleUpHigh
                            ? 'bg-gradient-to-t from-amber-500 to-amber-300'
                            : 'bg-gradient-to-t from-cyan-500 to-sky-400 dark:from-cyan-600 dark:to-sky-400'
                      }`}
                      style={{height: `${cpuHeight}%`}}
                    />
                    <div
                      className={`w-1/2 rounded-t-xs transition-all duration-300 ${
                        isLatest
                          ? 'bg-gradient-to-t from-blue-700 to-blue-500'
                          : 'bg-gradient-to-t from-indigo-500 to-blue-400'
                      }`}
                      style={{height: `${serverHeight}%`}}
                    />
                  </div>
                  <span className="font-mono tabular-nums text-[10px] text-slate-500 dark:text-slate-400">
                    {pt.server_count}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-cyan-500" />
                CPU Demand (%)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-blue-600" />
                Shifted Nodes ({scalingConfig.minServers}–{totalSlots})
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-1 font-mono tabular-nums">
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Users</div>
                <div className="font-semibold text-slate-900 dark:text-white">
                  {usersCount.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Rate Shift</div>
                <div className="font-semibold text-slate-900 dark:text-white">
                  ₹{prevServers * 10} → ₹{activeServers * 10}/h
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Scale Rule</div>
                <div className="font-semibold text-blue-600 dark:text-blue-400">
                  &gt;{scalingConfig.scaleUpHigh}% / &lt;{scalingConfig.scaleDownModerate}%
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
