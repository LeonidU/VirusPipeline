// frontend/src/report/sections/Variants.tsx
// Variant calling: thresholds, per-reference summary with divergence class and QC flags,
// a lollipop plot per reference, and the complete, filterable table of calls.
import React, { useMemo, useState } from 'react';
import { Download, ChevronDown, ChevronRight } from 'lucide-react';
import { useReport } from '../context';
import { Section, Badge, Chip, DIVERGENCE_COLORS, fmtInt, fmtNum, fmtPct, downloadText, toCsv } from '../ui';
import type { ReferenceFinding, ReferenceSummary, VariantCall } from '../types';
import { VariantLollipop } from './VariantLollipop';
import { divKey, statusKey, flagLabel } from './keys';

const STATUS_COLOR: Record<string, string> = { ok: '#15803d', low_coverage: '#d97706', no_reads: '#9ca3af' };

type SortKey = keyof VariantCall;

export const Variants: React.FC = () => {
  const { data, t } = useReport();
  const v = data.variants;

  if (!v.available) {
    return (
      <Section id="variants" title={t('report.var.title')}>
        <p className="text-sm text-gray-600">{t('report.var.none')}</p>
      </Section>
    );
  }

  const consensusAf = v.thresholds?.consensus_af ?? 0.5;
  const findingsByRef = new Map(data.findings.per_reference.map((f) => [`${f.sample ?? ''}|${f.reference}`, f]));

  const thresholds = Object.entries(v.thresholds ?? {}).map(([k, val]) => `${k.replace(/_/g, ' ')} = ${val}`).join(' · ');

  return (
    <Section
      id="variants"
      title={t('report.var.title')}
      subtitle={`${t('report.var.caller')}: ${v.caller ?? '–'} · ${t('report.var.platform')}: ${v.platform ?? '–'} · ${t('report.var.thresholds')}: ${thresholds}`}
    >
      {Object.keys(v.definitions ?? {}).length > 0 && (
        <details className="mb-4 text-xs text-gray-600">
          <summary className="cursor-pointer">{t('report.var.definitions')}</summary>
          <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 mt-2">
            {Object.entries(v.definitions).map(([k, d]) => (
              <React.Fragment key={k}><dt className="font-mono">{k}</dt><dd>{d}</dd></React.Fragment>
            ))}
          </dl>
        </details>
      )}

      {v.samples.map((s) => (
        <div key={s.sample} className="mb-8">
          {v.samples.length > 1 && <h3 className="font-semibold text-gray-800 font-mono mb-2">{s.sample}</h3>}
          <ReferenceTable refs={s.references} findings={findingsByRef} sample={s.sample} />
          <div className="space-y-3 mt-4">
            {s.references.map((r) => (
              <ReferencePanel
                key={r.reference}
                r={r}
                finding={findingsByRef.get(`${s.sample}|${r.reference}`)}
                calls={s.calls.filter((c) => c.reference === r.reference)}
                consensusAf={consensusAf}
              />
            ))}
          </div>
          <CallsTable calls={s.calls} sample={s.sample} />
        </div>
      ))}
    </Section>
  );
};

// ---------------------------------------------------------------- per-reference summary

const ReferenceTable: React.FC<{ refs: ReferenceSummary[]; findings: Map<string, ReferenceFinding>; sample: string }> = ({ refs, findings, sample }) => {
  const { t } = useReport();
  const th = (label: string, right = false) => (
    <th className={`px-2 py-2 whitespace-nowrap ${right ? 'text-right' : 'text-left'}`}>{label}</th>
  );
  return (
    <div className="overflow-x-auto">
      <h4 className="font-semibold text-gray-700 text-sm mb-1">{t('report.var.summaryTitle')}</h4>
      <table className="min-w-full text-xs">
        <thead>
          <tr className="bg-gray-50 text-gray-500 uppercase tracking-wide">
            {th(t('report.var.col.reference'))}{th(t('report.var.col.taxon'))}{th(t('report.var.col.length'), true)}
            {th(t('report.var.col.reads'), true)}{th(t('report.var.col.breadth'), true)}{th(t('report.var.col.depth'), true)}
            {th(t('report.var.col.callable'), true)}{th(t('report.var.col.consSnv'), true)}{th(t('report.var.col.consIndel'), true)}
            {th(t('report.var.col.minorSnv'), true)}{th(t('report.var.col.minorIndel'), true)}{th(t('report.var.col.snvPerKb'), true)}
            {th(t('report.var.col.identity'), true)}{th(t('report.var.col.maxMinorAf'), true)}{th(t('report.var.col.status'))}{th(t('report.var.col.class'))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {refs.map((r) => {
            const f = findings.get(`${sample}|${r.reference}`);
            return (
              <tr key={r.reference} className="hover:bg-gray-50">
                <td className="px-2 py-1.5 font-mono"><a href={`#ref-${encodeURIComponent(r.reference)}`} className="text-blue-700 hover:underline">{r.reference}</a></td>
                <td className="px-2 py-1.5 italic max-w-[16rem] truncate" title={r.reference_description}>{r.taxon_name ?? '–'}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmtInt(r.ref_length)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmtInt(r.mapped_reads)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmtNum(r.breadth_pct, 1)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmtNum(r.mean_depth, 1)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmtNum(r.callable_pct, 1)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmtInt(r.n_consensus_snv)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmtInt(r.n_consensus_indel)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmtInt(r.n_minor_snv)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmtInt(r.n_minor_indel)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmtNum(r.consensus_snv_per_kb, 2)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmtNum(r.consensus_identity_est, 4)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmtNum(r.max_minor_af, 3)}</td>
                <td className="px-2 py-1.5"><Badge color={STATUS_COLOR[r.status ?? ''] ?? '#9ca3af'}>{t(statusKey(r.status ?? 'ok'))}</Badge></td>
                <td className="px-2 py-1.5">{f && <Badge color={DIVERGENCE_COLORS[f.divergence_class]}>{t(divKey(f.divergence_class))}</Badge>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};

// ---------------------------------------------------------------- per-reference panel (flags + lollipop)

const ReferencePanel: React.FC<{ r: ReferenceSummary; finding?: ReferenceFinding; calls: VariantCall[]; consensusAf: number }> = ({ r, finding, calls, consensusAf }) => {
  const { t } = useReport();
  const passCalls = useMemo(() => calls.filter((c) => (c.filter ?? 'PASS') === 'PASS'), [calls]);
  const [open, setOpen] = useState(r.status === 'ok' && passCalls.length > 0);
  return (
    <div id={`ref-${encodeURIComponent(r.reference)}`} className="border border-gray-200 rounded">
      <button onClick={() => setOpen((o) => !o)} className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-gray-50">
        {open ? <ChevronDown className="w-4 h-4 text-gray-400" /> : <ChevronRight className="w-4 h-4 text-gray-400" />}
        <span className="font-mono text-sm">{r.reference}</span>
        <span className="italic text-sm text-gray-700 truncate">{r.taxon_name}</span>
        <span className="ml-auto text-xs text-gray-500 whitespace-nowrap">
          {fmtInt(passCalls.length)} PASS · {fmtPct(r.breadth_pct)} · {fmtNum(r.mean_depth, 0)}×
        </span>
        {finding && <Badge color={DIVERGENCE_COLORS[finding.divergence_class]}>{t(divKey(finding.divergence_class))}</Badge>}
      </button>
      {open && (
        <div className="px-3 pb-3">
          {r.reference_description && <div className="text-xs text-gray-500 mb-2">{r.reference_description}</div>}
          {finding && finding.flags.length > 0 && (
            <div className="mb-2 text-xs">
              <span className="text-gray-500 mr-1">{t('report.var.flags')}:</span>
              {finding.flags.map((f) => <Chip key={f}>{flagLabel(t, f)}</Chip>)}
            </div>
          )}
          {finding && finding.hotspots.length > 0 && (
            <div className="mb-2 text-xs text-gray-600">
              <span className="text-gray-500 mr-1">{t('report.var.hotspots')}:</span>
              {finding.hotspots.map((h) => `${fmtInt(h.start)}–${fmtInt(h.end)} (${h.n_variants})`).join(', ')}
            </div>
          )}
          {passCalls.length > 0 && r.ref_length ? (
            <>
              <div className="text-xs text-gray-500 mb-1">{t('report.var.lollipop')} — {t('report.var.lollipopHint', { consensus: consensusAf })}</div>
              <VariantLollipop reference={r.reference} refLength={r.ref_length} calls={passCalls} consensusAf={consensusAf} hotspots={finding?.hotspots} />
            </>
          ) : null}
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------- full table of calls

const COLS: { key: SortKey; label: string; right?: boolean }[] = [
  { key: 'reference', label: 'report.var.col.reference' },
  { key: 'pos', label: 'report.var.col.pos', right: true },
  { key: 'ref', label: 'report.var.col.ref' },
  { key: 'alt', label: 'report.var.col.alt' },
  { key: 'type', label: 'report.var.col.type' },
  { key: 'class', label: 'report.var.col.varClass' },
  { key: 'af', label: 'report.var.col.af', right: true },
  { key: 'depth', label: 'report.var.col.dp', right: true },
  { key: 'alt_depth', label: 'report.var.col.altDp', right: true },
  { key: 'homopolymer', label: 'report.var.col.hp', right: true },
  { key: 'caller_qual', label: 'report.var.col.qual', right: true },
  { key: 'filter', label: 'report.var.col.filter' },
];

const PAGE = 200;

const CallsTable: React.FC<{ calls: VariantCall[]; sample: string }> = ({ calls, sample }) => {
  const { t } = useReport();
  const [showFiltered, setShowFiltered] = useState(false);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'reference', dir: 1 });
  const [limit, setLimit] = useState(PAGE);
  const hasAnnotation = calls.some((c) => c.gene || c.effect);

  const rows = useMemo(() => {
    let r = showFiltered ? calls : calls.filter((c) => (c.filter ?? 'PASS') === 'PASS');
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      r = r.filter((c) => [c.reference, c.taxon_name, c.pos, c.ref, c.alt, c.type, c.class, c.filter, c.gene, c.effect]
        .some((x) => x !== null && x !== undefined && String(x).toLowerCase().includes(q)));
    }
    const { key, dir } = sort;
    return [...r].sort((a, b) => {
      const av = a[key], bv = b[key];
      if (av === bv) return a.pos - b.pos;
      if (av === null || av === undefined) return 1;
      if (bv === null || bv === undefined) return -1;
      return (av < bv ? -1 : 1) * dir;
    });
  }, [calls, showFiltered, search, sort]);

  const exportCsv = () => {
    const columns = ['sample', 'reference', 'taxon_name', 'pos', 'ref', 'alt', 'type', 'class', 'af', 'depth', 'alt_depth',
      'ref_fwd', 'ref_rev', 'alt_fwd', 'alt_rev', 'homopolymer', 'caller_qual', 'caller_filter', 'filter'];
    downloadText(`${sample}_variants.csv`, toCsv(rows as unknown as Record<string, unknown>[], columns), 'text/csv');
  };

  const toggleSort = (key: SortKey) => setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: 1 }));

  return (
    <div className="mt-6">
      <div className="flex flex-wrap items-center gap-3 mb-2">
        <h4 className="font-semibold text-gray-700 text-sm">{t('report.var.tableTitle')}</h4>
        <span className="text-xs text-gray-500">{t('report.var.rows', { shown: Math.min(limit, rows.length), total: rows.length })}</span>
        <div className="ml-auto flex items-center gap-3 no-print">
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('report.var.search')}
                 className="border border-gray-300 rounded px-2 py-1 text-xs w-56" />
          <label className="text-xs text-gray-600 flex items-center gap-1">
            <input type="checkbox" checked={showFiltered} onChange={(e) => setShowFiltered(e.target.checked)} /> {t('report.var.showFiltered')}
          </label>
          <button onClick={exportCsv} className="flex items-center gap-1 px-2 py-1 text-xs border border-gray-300 rounded hover:bg-gray-50">
            <Download className="w-3.5 h-3.5" /> {t('report.var.exportCsv')}
          </button>
        </div>
      </div>
      {!hasAnnotation && <p className="text-xs text-gray-400 mb-2">{t('report.var.annotationPending')}</p>}
      <div className="overflow-x-auto max-h-[32rem] overflow-y-auto border border-gray-200 rounded">
        <table className="min-w-full text-xs">
          <thead className="sticky top-0 bg-gray-50">
            <tr className="text-gray-500 uppercase tracking-wide">
              {COLS.map((c) => (
                <th key={c.key} onClick={() => toggleSort(c.key)}
                    className={`px-2 py-2 whitespace-nowrap cursor-pointer select-none ${c.right ? 'text-right' : 'text-left'}`}>
                  {t(c.label as Parameters<typeof t>[0])}{sort.key === c.key ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
                </th>
              ))}
              {hasAnnotation && <><th className="px-2 py-2 text-left">{t('report.var.col.gene')}</th><th className="px-2 py-2 text-left">{t('report.var.col.effect')}</th></>}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 font-mono">
            {rows.slice(0, limit).map((c, i) => (
              <tr key={`${c.reference}-${c.pos}-${c.alt}-${i}`} className={`hover:bg-gray-50 ${(c.filter ?? 'PASS') !== 'PASS' ? 'text-gray-400' : ''}`}>
                <td className="px-2 py-1 whitespace-nowrap">{c.reference}</td>
                <td className="px-2 py-1 text-right tabular-nums">{fmtInt(c.pos)}</td>
                <td className="px-2 py-1 max-w-[8rem] truncate" title={c.ref}>{c.ref}</td>
                <td className="px-2 py-1 max-w-[8rem] truncate" title={c.alt}>{c.alt}</td>
                <td className="px-2 py-1">{c.type}</td>
                <td className="px-2 py-1">
                  <span className={c.class === 'consensus' ? 'text-red-700' : 'text-blue-700'}>{c.class}</span>
                </td>
                <td className="px-2 py-1 text-right tabular-nums">{fmtNum(c.af, 3)}</td>
                <td className="px-2 py-1 text-right tabular-nums">{fmtInt(c.depth)}</td>
                <td className="px-2 py-1 text-right tabular-nums">{fmtInt(c.alt_depth)}</td>
                <td className="px-2 py-1 text-right tabular-nums">{c.homopolymer ?? '–'}</td>
                <td className="px-2 py-1 text-right tabular-nums">{fmtNum(c.caller_qual, 1)}</td>
                <td className="px-2 py-1 whitespace-nowrap">{c.filter ?? 'PASS'}</td>
                {hasAnnotation && <><td className="px-2 py-1">{c.gene ?? ''}</td><td className="px-2 py-1">{c.effect ?? ''}{c.aa_change ? ` (${c.aa_change})` : ''}</td></>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > limit && (
        <button onClick={() => setLimit((l) => l + PAGE)} className="mt-2 text-xs text-blue-700 hover:underline no-print">
          + {Math.min(PAGE, rows.length - limit)}
        </button>
      )}
    </div>
  );
};
