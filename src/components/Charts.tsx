import { type Locale, t } from '../i18n/translations';

interface UsagePoint {
  recorded_date: string;
  disk_mb: number;
  bandwidth_mb: number;
  requests_count?: number;
}

export function UsageAreaChart({ data, lang = 'th' }: { data: UsagePoint[]; lang?: Locale }) {
  if (!data || data.length === 0) {
    return (
      <div className="h-44 flex items-center justify-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
        {t(lang, 'ยังไม่มีข้อมูลการใช้งานที่บันทึกไว้', 'No usage telemetry points recorded yet.')}
      </div>
    );
  }

  const maxBw = Math.max(100, ...data.map((d) => Number(d.bandwidth_mb) || 0));
  const width = 560;
  const height = 160;
  const padX = 28;
  const padY = 18;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  const points = data.map((d, i) => {
    const x = data.length === 1 ? padX + innerW / 2 : padX + (i / (data.length - 1)) * innerW;
    const y = padY + innerH - ((Number(d.bandwidth_mb) || 0) / maxBw) * innerH;
    return { x, y, label: d.recorded_date.slice(5), bw: Number(d.bandwidth_mb).toFixed(1) };
  });

  const linePath = points.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
  const areaPath = `${linePath} L ${points[points.length - 1].x} ${height - padY} L ${points[0].x} ${height - padY} Z`;

  return (
    <div className="w-full">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-44 overflow-visible"
        role="img"
        aria-label={t(lang, 'กราฟการใช้งานแบนด์วิดท์', 'Bandwidth usage chart')}
      >
        <defs>
          <linearGradient id="novaBwGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#2563EB" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#2563EB" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {[0, 0.5, 1].map((tv) => {
          const y = padY + innerH * tv;
          return (
            <line
              key={tv}
              x1={padX}
              x2={width - padX}
              y1={y}
              y2={y}
              stroke="currentColor"
              className="text-slate-200 dark:text-slate-800"
              strokeWidth="1"
            />
          );
        })}
        <path d={areaPath} fill="url(#novaBwGrad)" />
        <path d={linePath} fill="none" stroke="#2563EB" strokeWidth="2.2" />
        {points.map((p) => (
          <g key={p.label}>
            <circle cx={p.x} cy={p.y} r="3.5" fill="#2563EB" />
            <text
              x={p.x}
              y={height - 2}
              textAnchor="middle"
              className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
            >
              {p.label}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

export function NodeUtilizationBars({
  nodes,
  lang = 'th',
}: {
  nodes: Array<{ node_code: string; cpu_usage_pct: number; used_ram_mb: number; total_ram_mb: number; used_disk_mb: number; total_disk_mb: number }>;
  lang?: Locale;
}) {
  return (
    <div className="space-y-4">
      {nodes.map((n) => {
        const ramPct = n.total_ram_mb > 0 ? Math.min(100, Number(((n.used_ram_mb / n.total_ram_mb) * 100).toFixed(1))) : 0;
        const diskPct = n.total_disk_mb > 0 ? Math.min(100, Number(((n.used_disk_mb / n.total_disk_mb) * 100).toFixed(1))) : 0;
        return (
          <div key={n.node_code} className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-mono font-medium text-slate-900 dark:text-slate-100">{n.node_code}</span>
              <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                CPU {n.cpu_usage_pct}% · RAM {ramPct}% · {t(lang, 'ดิสก์', 'Disk')} {diskPct}%
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div className="h-full bg-blue-600" style={{ width: `${Math.min(100, n.cpu_usage_pct)}%` }} />
              </div>
              <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div className="h-full bg-emerald-600" style={{ width: `${ramPct}%` }} />
              </div>
              <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div className="h-full bg-amber-500" style={{ width: `${diskPct}%` }} />
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
