import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, Cpu, HardDrive, RefreshCw, Server, Clock } from 'lucide-react';
import type { ServerNodeItem } from '../types';
import { type Locale, t as tr } from '../i18n/translations';

export type PollIntervalMs = 5000 | 10000 | 30000 | 0;

function formatUptime(seconds: number, lang: Locale): string {
  const safe = Math.max(0, Math.floor(seconds || 0));
  const days = Math.floor(safe / 86400);
  const hours = Math.floor((safe % 86400) / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  if (days > 0) {
    return lang === 'th' ? `${days} วัน ${hours} ชม.` : `${days}d ${hours}h`;
  }
  if (hours > 0) {
    return lang === 'th' ? `${hours} ชม. ${mins} น.` : `${hours}h ${mins}m`;
  }
  return lang === 'th' ? `${mins} นาที` : `${mins}m`;
}

function formatTimeLabel(raw: string): string {
  if (!raw) return '--:--';
  const normalized = raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) {
    return raw.slice(11, 19) || raw.slice(0, 8);
  }
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

function statusColor(status: ServerNodeItem['status']): string {
  switch (status) {
    case 'online':
      return '#10b981';
    case 'degraded':
      return '#f59e0b';
    case 'maintenance':
      return '#64748b';
    case 'offline':
    default:
      return '#ef4444';
  }
}

function statusTextClass(status: ServerNodeItem['status']): string {
  switch (status) {
    case 'online':
      return 'text-emerald-500';
    case 'degraded':
      return 'text-amber-500';
    case 'maintenance':
      return 'text-slate-400';
    case 'offline':
    default:
      return 'text-red-500';
  }
}

export function NodeHealthVisualizer({
  nodes,
  isDark,
  lang,
  pollIntervalMs,
  isRefreshing,
  lastUpdatedAt,
  onChangePollInterval,
  onRefresh,
}: {
  nodes: ServerNodeItem[];
  isDark: boolean;
  lang: Locale;
  pollIntervalMs: PollIntervalMs;
  isRefreshing: boolean;
  lastUpdatedAt: string | null;
  onChangePollInterval: (next: PollIntervalMs) => void;
  onRefresh: () => void;
}) {
  const [statusFilter, setStatusFilter] = useState<'all' | 'online' | 'attention'>('all');
  const [selectedNodeCode, setSelectedNodeCode] = useState<string>('all');

  const gridStroke = isDark ? '#1e293b' : '#e2e8f0';
  const axisTickColor = isDark ? '#94a3b8' : '#64748b';
  const tooltipStyle = {
    backgroundColor: isDark ? '#0b0f19' : '#ffffff',
    borderColor: isDark ? '#1e293b' : '#cbd5e1',
    borderRadius: '0.5rem',
    fontSize: '12px',
    color: isDark ? '#e2e8f0' : '#0f172a',
  };

  const clusterSummary = useMemo(() => {
    const total = nodes.length;
    const online = nodes.filter((n) => n.status === 'online').length;
    const attention = total - online;
    const avgCpu = total > 0 ? Number((nodes.reduce((s, n) => s + Number(n.cpu_usage_pct || 0), 0) / total).toFixed(1)) : 0;
    const totalRamMb = nodes.reduce((s, n) => s + Number(n.total_ram_mb || 0), 0);
    const usedRamMb = nodes.reduce((s, n) => s + Number(n.used_ram_mb || 0), 0);
    const totalVramMb = nodes.reduce((s, n) => s + Number(n.vram_mb || 0), 0);
    const usedVramMb = nodes.reduce((s, n) => s + Number(n.used_vram_mb || 0), 0);
    const totalEffectiveMemMb = totalRamMb + totalVramMb;
    const usedEffectiveMemMb = usedRamMb + usedVramMb;
    const ramPct = totalEffectiveMemMb > 0 ? Number(((usedEffectiveMemMb / totalEffectiveMemMb) * 100).toFixed(1)) : 0;
    const maxUptimeSec = nodes.reduce((m, n) => Math.max(m, Number(n.uptime_seconds || 0)), 0);
    const avgUptimeSec = total > 0 ? Math.round(nodes.reduce((s, n) => s + Number(n.uptime_seconds || 0), 0) / total) : 0;
    return {
      total,
      online,
      attention,
      avgCpu,
      totalRamMb,
      usedRamMb,
      totalVramMb,
      usedVramMb,
      totalEffectiveMemMb,
      usedEffectiveMemMb,
      ramPct,
      maxUptimeSec,
      avgUptimeSec,
    };
  }, [nodes]);

  const filteredNodes = useMemo(() => {
    return nodes.filter((n) => {
      if (statusFilter === 'online' && n.status !== 'online') return false;
      if (statusFilter === 'attention' && n.status === 'online') return false;
      if (selectedNodeCode !== 'all' && n.node_code !== selectedNodeCode) return false;
      return true;
    });
  }, [nodes, statusFilter, selectedNodeCode]);

  const comparisonData = useMemo(() => {
    return nodes.map((n) => {
      const ramPct = n.total_ram_mb > 0 ? Number(((n.used_ram_mb / n.total_ram_mb) * 100).toFixed(1)) : 0;
      const diskPct = n.total_disk_mb > 0 ? Number(((n.used_disk_mb / n.total_disk_mb) * 100).toFixed(1)) : 0;
      const uptimeHours = Number(((n.uptime_seconds || 0) / 3600).toFixed(1));
      return {
        node_code: n.node_code,
        name: n.name,
        status: n.status,
        cpuPct: Number(n.cpu_usage_pct || 0),
        ramPct,
        diskPct,
        usedRamMb: n.used_ram_mb,
        totalRamMb: n.total_ram_mb,
        uptimeHours,
        uptimeLabel: formatUptime(n.uptime_seconds, lang),
      };
    });
  }, [nodes, lang]);

  return (
    <div className="space-y-6">
      {/* Control Strip */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622]">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <span
              className={`w-2 h-2 rounded-full ${pollIntervalMs > 0 ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`}
              aria-hidden="true"
            />
            <h2 className="text-sm font-semibold">
              {tr(lang, 'ระบบติดตามสุขภาพโหนดแบบเรียลไทม์', 'Real-Time Node Health & Telemetry')}
            </h2>
          </div>
          <p className="text-xs text-slate-500 font-mono">
            {tr(lang, 'แสดง CPU, หน่วยความจำ (RAM) และสถานะ Uptime ของทุกโหนดในคลัสเตอร์', 'Live CPU, Memory, and Uptime status across all managed hosting nodes')}
            {lastUpdatedAt ? ` · ${tr(lang, 'อัปเดตล่าสุด', 'Synced')} ${lastUpdatedAt}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div
            className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-[#090B10] border border-slate-200 dark:border-slate-800"
            role="group"
            aria-label={tr(lang, 'ความถี่ในการอัปเดต', 'Polling interval')}
          >
            {(
              [
                { ms: 5000, label: '5s' },
                { ms: 10000, label: '10s' },
                { ms: 30000, label: '30s' },
                { ms: 0, label: tr(lang, 'หยุดชั่วคราว', 'Paused') },
              ] as const
            ).map((opt) => (
              <button
                key={opt.ms}
                type="button"
                onClick={() => onChangePollInterval(opt.ms)}
                className={`px-2.5 py-1 rounded-md font-mono transition-colors whitespace-nowrap ${
                  pollIntervalMs === opt.ms
                    ? 'bg-blue-600 text-white font-semibold'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/60 font-medium disabled:opacity-60 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            {tr(lang, 'รีเฟรชทันที', 'Refresh Now')}
          </button>
        </div>
      </div>

      {/* Cluster Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622]">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{tr(lang, 'โหนดที่ออนไลน์', 'Online Nodes')}</span>
            <Server className="w-3.5 h-3.5 text-emerald-500" />
          </div>
          <p className="font-mono text-xl font-bold mt-1.5 tabular-nums">
            {clusterSummary.online} / {clusterSummary.total}
          </p>
          <p className="text-[11px] text-slate-500 mt-1 font-mono">
            {clusterSummary.attention > 0
              ? tr(lang, `ต้องตรวจสอบ ${clusterSummary.attention} โหนด`, `${clusterSummary.attention} node(s) require attention`)
              : tr(lang, 'ทุกโหนดทำงานปกติ', 'All nodes operational')}
          </p>
        </div>

        <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622]">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{tr(lang, 'โหลด CPU เฉลี่ยคลัสเตอร์', 'Mean Cluster CPU')}</span>
            <Cpu className="w-3.5 h-3.5 text-blue-500" />
          </div>
          <p className="font-mono text-xl font-bold mt-1.5 tabular-nums">{clusterSummary.avgCpu}%</p>
          <p className="text-[11px] text-slate-500 mt-1 font-mono">
            {tr(lang, 'เกณฑ์แจ้งเตือนโหลดสูง >= 95%', 'Saturation threshold >= 95%')}
          </p>
        </div>

        <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622]">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{tr(lang, 'หน่วยความจำรวม (RAM + vRAM)', 'Memory Pool (RAM + vRAM)')}</span>
            <Activity className="w-3.5 h-3.5 text-emerald-500" />
          </div>
          <p className="font-mono text-xl font-bold mt-1.5 tabular-nums">{clusterSummary.ramPct}%</p>
          <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
            {Math.round(clusterSummary.usedEffectiveMemMb / 1024)} / {Math.round(clusterSummary.totalEffectiveMemMb / 1024)} GB ({Math.round(clusterSummary.totalRamMb / 1024)}G RAM + {Math.round(clusterSummary.totalVramMb / 1024)}G vRAM)
          </p>
        </div>

        <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-white dark:bg-[#111622]">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{tr(lang, 'ระยะเวลาทำงานต่อเนื่องสูงสุด', 'Peak Node Uptime')}</span>
            <Clock className="w-3.5 h-3.5 text-amber-500" />
          </div>
          <p className="font-mono text-xl font-bold mt-1.5 tabular-nums">
            {formatUptime(clusterSummary.maxUptimeSec, lang)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
            {tr(lang, 'เฉลี่ย', 'Avg')} {formatUptime(clusterSummary.avgUptimeSec, lang)}
          </p>
        </div>
      </div>

      {/* Fleet Charts Row */}
      {nodes.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Cluster CPU / Memory / Disk Grouped BarChart */}
          <div className="lg:col-span-7 min-w-0 border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622]">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-sm font-semibold">
                  {tr(lang, 'เปรียบเทียบการใช้ CPU, หน่วยความจำ และดิสก์รายโหนด (%)', 'Node Resource Utilization Comparison (%)')}
                </h3>
                <p className="text-xs text-slate-500">
                  {tr(lang, 'เส้นประ 95% คือจุดที่ Node Scheduler หยุดส่งบัญชีใหม่เข้าโหนด', 'Dashed 95% reference line marks Scheduler overload threshold')}
                </p>
              </div>
            </div>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={comparisonData} margin={{ top: 10, right: 16, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                  <XAxis dataKey="node_code" tick={{ fill: axisTickColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis domain={[0, 100]} unit="%" tick={{ fill: axisTickColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <ReferenceLine y={95} stroke="#ef4444" strokeDasharray="4 4" />
                  <Bar dataKey="cpuPct" name="CPU %" fill="#3b82f6" radius={[4, 4, 0, 0]} maxBarSize={28} />
                  <Bar dataKey="ramPct" name={tr(lang, 'หน่วยความจำ %', 'Memory %')} fill="#10b981" radius={[4, 4, 0, 0]} maxBarSize={28} />
                  <Bar dataKey="diskPct" name={tr(lang, 'ดิสก์ %', 'Disk %')} fill="#f59e0b" radius={[4, 4, 0, 0]} maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Uptime & Health Status Chart */}
          <div className="lg:col-span-5 min-w-0 border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622]">
            <div className="mb-4">
              <h3 className="text-sm font-semibold">
                {tr(lang, 'สถานะ Uptime รายโหนด (ชั่วโมง)', 'Managed Node Uptime & Health Status (Hours)')}
              </h3>
              <p className="text-xs text-slate-500">
                {tr(lang, 'สีแท่งกราฟสะท้อนสถานะล่าสุดของโหนด (เขียว=Online, แดง=Offline)', 'Bar color reflects live node state (Emerald=Online, Amber=Degraded, Red=Offline)')}
              </p>
            </div>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={comparisonData} layout="vertical" margin={{ top: 4, right: 20, left: 6, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} horizontal={false} />
                  <XAxis type="number" tick={{ fill: axisTickColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis
                    type="category"
                    dataKey="node_code"
                    width={72}
                    tick={{ fill: axisTickColor, fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    formatter={(val, _name, item) => {
                      const payload = item?.payload as { uptimeLabel?: string; status?: string } | undefined;
                      return [`${String(val ?? 0)}h (${payload?.uptimeLabel || ''}) · ${String(payload?.status || '').toUpperCase()}`, 'Uptime'];
                    }}
                  />
                  <Bar dataKey="uptimeHours" name={tr(lang, 'ชั่วโมง Uptime', 'Uptime (hrs)')} radius={[0, 4, 4, 0]} maxBarSize={24}>
                    {comparisonData.map((entry) => (
                      <Cell key={entry.node_code} fill={statusColor(entry.status)} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* Filter Bar for Per-Node Telemetry */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#111622] border border-slate-200 dark:border-slate-800 text-xs">
          {(
            [
              { id: 'all', label: tr(lang, `ทั้งหมด (${clusterSummary.total})`, `All (${clusterSummary.total})`) },
              { id: 'online', label: tr(lang, `ออนไลน์ (${clusterSummary.online})`, `Online (${clusterSummary.online})`) },
              { id: 'attention', label: tr(lang, `เฝ้าระวัง / ออฟไลน์ (${clusterSummary.attention})`, `Attention (${clusterSummary.attention})`) },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStatusFilter(f.id)}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap ${
                statusFilter === f.id
                  ? 'bg-white dark:bg-blue-600 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <select
          aria-label={tr(lang, 'เลือกโหนดที่ต้องการแสดง', 'Select managed node')}
          value={selectedNodeCode}
          onChange={(e) => setSelectedNodeCode(e.target.value)}
          className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111622] text-xs font-mono"
        >
          <option value="all">{tr(lang, 'แสดงทุกโหนด', 'All Managed Nodes')}</option>
          {nodes.map((n) => (
            <option key={n.id} value={n.node_code}>
              {n.node_code} — {n.name}
            </option>
          ))}
        </select>
      </div>

      {/* Per-Node Time-Series Health Cards */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {filteredNodes.map((n) => {
          const ramPct = n.total_ram_mb > 0 ? Math.min(100, Number(((n.used_ram_mb / n.total_ram_mb) * 100).toFixed(1))) : 0;
          const diskPct = n.total_disk_mb > 0 ? Math.min(100, Number(((n.used_disk_mb / n.total_disk_mb) * 100).toFixed(1))) : 0;
          const rawHistory = (n.metricsHistory && n.metricsHistory.length > 0
            ? n.metricsHistory
            : [
                {
                  cpu_pct: n.cpu_usage_pct,
                  ram_pct: ramPct,
                  disk_pct: diskPct,
                  recorded_at: n.last_heartbeat_at,
                },
              ]
          ).map((m) => ({
            time: formatTimeLabel(m.recorded_at),
            cpu: Number(m.cpu_pct ?? 0),
            memory: Number(m.ram_pct ?? 0),
            disk: Number(m.disk_pct ?? 0),
          }));

          // Duplicate single point so Recharts renders an area baseline cleanly until 2+ samples arrive
          const seriesData =
            rawHistory.length === 1
              ? [
                  { ...rawHistory[0], time: tr(lang, 'เริ่มต้น', 'Start') },
                  rawHistory[0],
                ]
              : rawHistory;

          const gradCpuId = `cpuGrad-${n.id}`;
          const gradMemId = `memGrad-${n.id}`;

          return (
            <div
              key={n.id}
              className="min-w-0 border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-[#111622] space-y-4"
            >
              {/* Node Header */}
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                    <span className="font-mono">{n.node_code}</span>
                    <span aria-hidden="true" className="text-slate-400">·</span>
                    <span>{n.name}</span>
                  </div>
                  <p className="text-xs font-mono text-slate-500">
                    {n.hostname} · {n.ip_address} · {n.region}
                  </p>
                </div>

                <div className="text-right font-mono text-xs">
                  <div className={`font-semibold inline-flex items-center gap-1.5 ${statusTextClass(n.status)}`}>
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: statusColor(n.status) }}
                      aria-hidden="true"
                    />
                    {n.status.toUpperCase()}
                  </div>
                  <p className="text-slate-500 tabular-nums mt-0.5">
                    {tr(lang, 'Uptime:', 'Uptime:')} {formatUptime(n.uptime_seconds, lang)}
                  </p>
                </div>
              </div>

              {/* CPU & Memory Live AreaChart */}
              <div className="h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={seriesData} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                    <defs>
                      <linearGradient id={gradCpuId} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.35} />
                        <stop offset="95%" stopColor="#3b82f6" stopOpacity={0.02} />
                      </linearGradient>
                      <linearGradient id={gradMemId} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#10b981" stopOpacity={0.32} />
                        <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                    <XAxis dataKey="time" tick={{ fill: axisTickColor, fontSize: 10 }} axisLine={false} tickLine={false} />
                    <YAxis domain={[0, 100]} unit="%" tick={{ fill: axisTickColor, fontSize: 10 }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={tooltipStyle} />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Area
                      type="monotone"
                      dataKey="cpu"
                      name="CPU %"
                      stroke="#3b82f6"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill={`url(#${gradCpuId})`}
                      isAnimationActive={false}
                    />
                    <Area
                      type="monotone"
                      dataKey="memory"
                      name={tr(lang, 'หน่วยความจำ %', 'Memory %')}
                      stroke="#10b981"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill={`url(#${gradMemId})`}
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>

              {/* Detailed Node Stats Footer */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs font-mono tabular-nums">
                <div>
                  <span className="text-slate-500 block">CPU</span>
                  <span className="font-semibold text-blue-500">{n.cpu_usage_pct}%</span>
                </div>
                <div>
                  <span className="text-slate-500 block">{tr(lang, 'RAM จริง', 'Physical RAM')}</span>
                  <span className="font-semibold text-emerald-500">
                    {ramPct}% ({n.used_ram_mb}/{n.total_ram_mb} MB)
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">vRAM</span>
                  <span className="font-semibold text-cyan-500">
                    {n.used_vram_mb ?? 0}/{n.vram_mb ?? 0} MB ({Math.round((n.vram_mb ?? 0) / 1024)} GB)
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block flex items-center gap-1">
                    <HardDrive className="w-3 h-3" /> {tr(lang, 'ดิสก์', 'Disk')}
                  </span>
                  <span className="font-semibold text-amber-500">
                    {diskPct}% ({Math.round(n.used_disk_mb / 1024)}/{Math.round(n.total_disk_mb / 1024)} GB)
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500">
                <span>
                  Nginx ({n.latestHeartbeat?.nginx_status || 'active'}) · PHP-FPM ({n.latestHeartbeat?.php_fpm_status || 'active'}) · MySQL ({n.latestHeartbeat?.mysql_status || 'active'})
                </span>
                <span>
                  {tr(lang, 'บัญชี', 'Accounts')} {n.active_accounts}/{n.max_accounts} · {n.is_local_host ? tr(lang, 'OS Telemetry สด', 'Live Host OS') : tr(lang, 'Agent Heartbeat', 'Agent Heartbeat')}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
