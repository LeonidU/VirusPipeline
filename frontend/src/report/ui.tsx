// frontend/src/report/ui.tsx — small presentational pieces shared by the report sections
import React from 'react';
import type { DivergenceClass, Tier } from './types';

export const Section: React.FC<{
  id: string;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  aside?: React.ReactNode;
}> = ({ id, title, subtitle, children, aside }) => (
  <section id={id} className="report-section bg-white rounded-lg shadow p-6 mb-6">
    <div className="flex items-start justify-between gap-4 mb-4">
      <div>
        <h2 className="text-xl font-semibold text-gray-900">{title}</h2>
        {subtitle && <p className="text-sm text-gray-500 mt-1">{subtitle}</p>}
      </div>
      {aside && <div className="shrink-0">{aside}</div>}
    </div>
    {children}
  </section>
);

export const Tile: React.FC<{ label: string; value: React.ReactNode; hint?: string; accent?: string }> = ({
  label, value, hint, accent = '#059669',
}) => (
  <div className="bg-white rounded-lg border border-gray-200 p-4 border-l-4" style={{ borderLeftColor: accent }}>
    <div className="text-xs uppercase tracking-wide text-gray-500">{label}</div>
    <div className="mt-1 text-xl font-bold text-gray-900">{value}</div>
    {hint && <div className="text-xs text-gray-500 mt-1">{hint}</div>}
  </div>
);

export const KV: React.FC<{ rows: [string, React.ReactNode][] }> = ({ rows }) => (
  <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
    {rows.map(([k, v], i) => (
      <React.Fragment key={i}>
        <dt className="text-gray-500">{k}</dt>
        <dd className="text-gray-900 break-all">{v}</dd>
      </React.Fragment>
    ))}
  </dl>
);

export const TIER_COLORS: Record<Tier, string> = {
  HIGH: '#15803d',
  MEDIUM: '#65a30d',
  NOVEL: '#7c3aed',
  LOW: '#d97706',
  UNCLASSIFIED: '#9ca3af',
};

export const DIVERGENCE_COLORS: Record<DivergenceClass, string> = {
  same_strain: '#15803d',
  variant: '#65a30d',
  divergent_lineage: '#d97706',
  highly_divergent: '#dc2626',
  insufficient_data: '#9ca3af',
};

export const Badge: React.FC<{ color: string; children: React.ReactNode; title?: string }> = ({ color, children, title }) => (
  <span
    title={title}
    className="inline-block px-2 py-0.5 rounded text-xs font-medium text-white whitespace-nowrap"
    style={{ backgroundColor: color }}
  >
    {children}
  </span>
);

export const Chip: React.FC<{ children: React.ReactNode; title?: string }> = ({ children, title }) => (
  <span title={title} className="inline-block px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-xs mr-1 mb-1">
    {children}
  </span>
);

// ---------------------------------------------------------------- formatters

export const fmtInt = (v: number | null | undefined): string =>
  v === null || v === undefined || Number.isNaN(v) ? '–' : Math.round(v).toLocaleString('en-US');

export const fmtNum = (v: number | null | undefined, digits = 2): string =>
  v === null || v === undefined || Number.isNaN(v) ? '–' : v.toFixed(digits);

export const fmtPct = (v: number | null | undefined, digits = 1): string =>
  v === null || v === undefined || Number.isNaN(v) ? '–' : `${v.toFixed(digits)}%`;

export const fmtDate = (iso: string | null | undefined, lang = 'en'): string => {
  if (!iso) return '–';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(lang === 'zh' ? 'zh-CN' : lang === 'ru' ? 'ru-RU' : 'en-GB', {
    year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit',
  });
};

export const fmtDuration = (sec: number | null | undefined): string => {
  if (sec === null || sec === undefined) return '–';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.round(sec % 60);
  return h ? `${h} h ${m} min` : m ? `${m} min ${s} s` : `${s} s`;
};

export const fmtBp = (v: number | null | undefined): string => {
  if (v === null || v === undefined) return '–';
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)} Mb`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)} kb`;
  return `${v} bp`;
};

export function downloadText(filename: string, text: string, mime = 'text/plain'): void {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function toCsv(rows: Record<string, unknown>[], columns: string[]): string {
  const esc = (v: unknown) => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [columns.join(','), ...rows.map((r) => columns.map((c) => esc(r[c])).join(','))].join('\n');
}
