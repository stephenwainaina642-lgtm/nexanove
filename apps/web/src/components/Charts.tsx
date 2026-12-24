import { useMemo } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatKesCompact, formatNumber } from '@/lib/format';

const AXIS = { fontSize: 11, fill: '#64748B' };
const GRID = '#E6EDF6';

function compactDay(value: string): string {
  const d = new Date(`${value}T00:00:00`);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString('en-KE', { day: 'numeric', month: 'short' });
}

const tooltipStyle = {
  borderRadius: 12,
  border: '1px solid #E6EDF6',
  boxShadow: '0 12px 32px -12px rgba(11,31,58,0.25)',
  fontSize: 12,
  padding: '8px 12px',
};

export interface TrendDatum {
  date: string;
  [key: string]: string | number;
}

export function TrendChart({
  data,
  series,
  height = 240,
  valueKind = 'currency',
}: {
  data: TrendDatum[];
  series: { key: string; label: string; color: string }[];
  height?: number;
  valueKind?: 'currency' | 'number';
}) {
  const fmt = (v: number) => (valueKind === 'currency' ? formatKesCompact(v) : formatNumber(v));
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <defs>
            {series.map((s) => (
              <linearGradient key={s.key} id={`grad-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={s.color} stopOpacity={0.22} />
                <stop offset="100%" stopColor={s.color} stopOpacity={0.01} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid strokeDasharray="3 6" stroke={GRID} vertical={false} />
          <XAxis dataKey="date" tickFormatter={compactDay} tick={AXIS} tickLine={false} axisLine={false} minTickGap={28} />
          <YAxis tickFormatter={(v) => fmt(Number(v))} tick={AXIS} tickLine={false} axisLine={false} width={64} />
          <Tooltip
            contentStyle={tooltipStyle}
            labelFormatter={(label) => compactDay(String(label))}
            formatter={(value: number | string, name: string) => {
              const s = series.find((x) => x.key === name);
              const n = Number(value);
              return [valueKind === 'currency' ? formatKesCompact(n) : formatNumber(n), s?.label ?? name];
            }}
          />
          {series.map((s) => (
            <Area
              key={s.key}
              type="monotone"
              dataKey={s.key}
              name={s.key}
              stroke={s.color}
              strokeWidth={2.4}
              fill={`url(#grad-${s.key})`}
              dot={false}
              activeDot={{ r: 4, strokeWidth: 2, stroke: '#fff' }}
            />
          ))}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export interface CategoryDatum {
  name: string;
  value: number;
  color?: string;
}

const BAR_COLORS = ['#0B1F3A', '#16D97F', '#476FA1', '#F59E0B', '#0284C7', '#7C3AED', '#DC2626', '#0DB568'];

export function HBarChart({
  data,
  height = 240,
  valueKind = 'number',
}: {
  data: CategoryDatum[];
  height?: number;
  valueKind?: 'currency' | 'number';
}) {
  const total = data.reduce((s, d) => s + d.value, 0);
  const fmt = (v: number) => (valueKind === 'currency' ? formatKesCompact(v) : formatNumber(v));
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 28, left: 4, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 6" stroke={GRID} horizontal={false} />
          <XAxis type="number" tickFormatter={(v) => fmt(Number(v))} tick={AXIS} tickLine={false} axisLine={false} />
          <YAxis type="category" dataKey="name" tick={{ ...AXIS, fill: '#152E54' }} tickLine={false} axisLine={false} width={112} />
          <Tooltip contentStyle={tooltipStyle} formatter={(value: number | string) => [valueKind === 'currency' ? formatKesCompact(Number(value)) : formatNumber(Number(value)), 'Count']} />
          <Bar dataKey="value" radius={[0, 8, 8, 0]} barSize={16}>
            {data.map((d, i) => (
              <Cell key={d.name} fill={d.color ?? BAR_COLORS[i % BAR_COLORS.length]} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
      {total === 0 && <p className="-mt-[130px] text-center text-xs text-slate-400">No data for this period yet</p>}
    </div>
  );
}

export function DonutChart({
  data,
  height = 220,
  valueKind = 'number',
}: {
  data: CategoryDatum[];
  height?: number;
  valueKind?: 'currency' | 'number';
}) {
  const total = useMemo(() => data.reduce((s, d) => s + d.value, 0), [data]);
  const fmt = (v: number) => (valueKind === 'currency' ? formatKesCompact(v) : formatNumber(v));
  const visible = data.filter((d) => d.value > 0);
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row">
      <div style={{ height, width: height }} className="relative shrink-0">
        {total > 0 ? (
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie data={visible} dataKey="value" nameKey="name" innerRadius="62%" outerRadius="88%" paddingAngle={2} stroke="none">
                {visible.map((d, i) => (
                  <Cell key={d.name} fill={d.color ?? BAR_COLORS[i % BAR_COLORS.length]} />
                ))}
              </Pie>
              <Tooltip contentStyle={tooltipStyle} formatter={(value: number | string, name: string) => [fmt(Number(value)), name]} />
            </PieChart>
          </ResponsiveContainer>
        ) : (
          <div className="flex h-full w-full items-center justify-center rounded-full border-[18px] border-navy-50 text-xs text-slate-400">No data</div>
        )}
        {total > 0 && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Total</span>
            <span className="text-lg font-semibold tracking-tight text-navy-950">{fmt(total)}</span>
          </div>
        )}
      </div>
      <ul className="w-full space-y-2">
        {visible.map((d, i) => (
          <li key={d.name} className="flex items-center justify-between gap-3 text-sm">
            <span className="flex min-w-0 items-center gap-2 text-slate-600">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: d.color ?? BAR_COLORS[i % BAR_COLORS.length] }} />
              <span className="truncate">{d.name}</span>
            </span>
            <span className="shrink-0 font-medium text-navy-950">{formatNumber(d.value)}</span>
          </li>
        ))}
        {visible.length === 0 && <li className="text-sm text-slate-400">Nothing to show yet.</li>}
      </ul>
    </div>
  );
}
