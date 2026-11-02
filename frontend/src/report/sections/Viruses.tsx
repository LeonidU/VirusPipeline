// frontend/src/report/sections/Viruses.tsx — consolidated virus table, joined with variant-calling results
import React, { useMemo } from 'react';
import { useReport } from '../context';
import { Section, Badge, DIVERGENCE_COLORS, fmtInt, fmtNum, fmtPct } from '../ui';
import type { ReferenceFinding, ReferenceSummary, ToolEvidence, TopVirus } from '../types';
import { divKey } from './keys';

const RANK: Record<string, string> = { S: 'species', S1: 'subspecies', S2: 'strain', G: 'genus' };

interface Row extends TopVirus {
  ref?: ReferenceSummary;
  finding?: ReferenceFinding;
}

/** Match a consolidated virus to a variant-calling reference by taxid, else by name. */
function joinReferences(viruses: TopVirus[], refs: ReferenceSummary[], findings: ReferenceFinding[]): Row[] {
  const byTaxid = new Map<string, ReferenceSummary>();
  const byName = new Map<string, ReferenceSummary>();
  for (const r of refs) {
    if (r.taxid !== null && r.taxid !== undefined) byTaxid.set(String(r.taxid), r);
    if (r.taxon_name) byName.set(r.taxon_name.toLowerCase(), r);
  }
  const fByRef = new Map(findings.map((f) => [f.reference, f]));
  return viruses.map((v) => {
    const ref =
      (v.taxid !== null && v.taxid !== undefined ? byTaxid.get(String(v.taxid)) : undefined) ??
      (v.virus_name ? byName.get(v.virus_name.toLowerCase()) : undefined);
    return { ...v, ref, finding: ref ? fByRef.get(ref.reference) : undefined };
  });
}

export const Viruses: React.FC = () => {
  const { data, t } = useReport();
  const rows = useMemo(() => {
    const refs = data.variants.samples.flatMap((s) => s.references);
    return joinReferences(data.findings.top_viruses ?? [], refs, data.findings.per_reference ?? []);
  }, [data]);
  const multiSample = new Set(rows.map((r) => r.sample)).size > 1;
  const hasVariants = data.variants.available;

  return (
    <Section id="viruses" title={t('report.viruses.title')} subtitle={t('report.viruses.hint')}>
      {rows.length === 0 ? (
        <p className="text-sm text-gray-500">{t('report.viruses.none')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
                {multiSample && <th className="px-3 py-2">{t('report.viruses.sample')}</th>}
                <th className="px-3 py-2">{t('report.viruses.name')}</th>
                <th className="px-3 py-2">{t('report.viruses.taxid')}</th>
                <th className="px-3 py-2">{t('report.viruses.rank')}</th>
                <th className="px-3 py-2 text-right" title={t('report.viruses.krakenHint')}>{t('report.viruses.kraken')}</th>
                <th className="px-3 py-2 text-right" title={t('report.viruses.ntHint')}>{t('report.viruses.nt')}</th>
                <th className="px-3 py-2 text-right" title={t('report.viruses.protHint')}>{t('report.viruses.prot')}</th>
                {hasVariants && (
                  <>
                    <th className="px-3 py-2">{t('report.viruses.reference')}</th>
                    <th className="px-3 py-2 text-right">{t('report.viruses.identity')}</th>
                    <th className="px-3 py-2 text-right">{t('report.viruses.snv')}</th>
                    <th className="px-3 py-2">{t('report.viruses.divergence')}</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.map((r, i) => (
                <tr key={i} className="hover:bg-gray-50">
                  {multiSample && <td className="px-3 py-2 font-mono text-xs">{r.sample}</td>}
                  <td className="px-3 py-2 italic">{r.virus_name}</td>
                  <td className="px-3 py-2 font-mono text-xs">
                    {r.taxid ? (
                      <a className="text-blue-700 hover:underline" target="_blank" rel="noreferrer"
                         href={`https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi?id=${r.taxid}`}>{r.taxid}</a>
                    ) : '–'}
                  </td>
                  <td className="px-3 py-2 text-xs text-gray-600">{RANK[r.rank ?? ''] ?? r.rank}</td>
                  <EvidenceCell e={r.evidence?.kraken2} />
                  <EvidenceCell e={r.evidence?.mmseqs2_nucleotide} />
                  <EvidenceCell e={r.evidence?.mmseqs2_protein} />
                  {hasVariants && (
                    <>
                      <td className="px-3 py-2 font-mono text-xs">
                        {r.ref ? (
                          <a className="text-blue-700 hover:underline" href={`#ref-${encodeURIComponent(r.ref.reference)}`}>{r.ref.reference}</a>
                        ) : '–'}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.ref ? fmtNum(r.ref.consensus_identity_est, 4) : '–'}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.ref?.n_consensus_snv ?? '–'}</td>
                      <td className="px-3 py-2">
                        {r.finding ? (
                          <Badge color={DIVERGENCE_COLORS[r.finding.divergence_class]}>{t(divKey(r.finding.divergence_class))}</Badge>
                        ) : '–'}
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
};

/** Count + the tool's own percentage; blank when the tool did not report the taxon. */
const EvidenceCell: React.FC<{ e?: ToolEvidence }> = ({ e }) => (
  <td className="px-3 py-2 text-right tabular-nums">
    {e ? (
      <>
        {fmtInt(e.count)}
        <span className="text-gray-400 text-xs ml-1">({fmtPct(e.percentage, e.percentage < 1 ? 2 : 1)})</span>
      </>
    ) : (
      <span className="text-gray-300">–</span>
    )}
  </td>
);
