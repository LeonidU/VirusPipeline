// frontend/src/report/sections/Novel.tsx — NOVEL-tier contigs (protein hit, no nucleotide hit)
import React, { useMemo, useState } from 'react';
import { useReport } from '../context';
import { Section, fmtInt, fmtNum } from '../ui';
import type { TierContig } from '../types';
import type { ContigCoverage } from '../../components/monitoring/ContigCoveragePlot';

const LIMIT = 50;

interface Row extends TierContig { sample: string; cov?: ContigCoverage }

export const Novel: React.FC = () => {
  const { data, t } = useReport();
  const [showAll, setShowAll] = useState(false);

  const rows = useMemo<Row[]>(() => {
    const covIndex = new Map<string, ContigCoverage>();
    for (const list of Object.values(data.results.coverage ?? {})) {
      for (const c of list) covIndex.set(c.contig, c);
    }
    const out: Row[] = [];
    for (const [sample, block] of Object.entries(data.tiers?.per_sample ?? {})) {
      for (const c of block.contigs) {
        if (c.tier === 'NOVEL') out.push({ ...c, sample, cov: covIndex.get(c.contig) });
      }
    }
    // longest / deepest first
    out.sort((a, b) => (b.cov?.length ?? 0) - (a.cov?.length ?? 0) || (b.cov?.meandepth ?? 0) - (a.cov?.meandepth ?? 0));
    return out;
  }, [data]);

  const shown = showAll ? rows : rows.slice(0, LIMIT);
  const multiSample = Object.keys(data.tiers?.per_sample ?? {}).length > 1;

  return (
    <Section id="novel" title={t('report.novel.title')} subtitle={t('report.novel.hint')}>
      {rows.length === 0 ? (
        <p className="text-sm text-gray-500">{t('report.novel.none')}</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="min-w-full text-xs">
              <thead>
                <tr className="bg-gray-50 text-gray-500 uppercase tracking-wide text-left">
                  {multiSample && <th className="px-2 py-2">{t('report.viruses.sample')}</th>}
                  <th className="px-2 py-2">{t('report.novel.contig')}</th>
                  <th className="px-2 py-2">{t('report.novel.protHit')}</th>
                  <th className="px-2 py-2">{t('report.novel.protRank')}</th>
                  <th className="px-2 py-2 text-right">{t('report.novel.length')}</th>
                  <th className="px-2 py-2 text-right">{t('report.novel.depth')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {shown.map((r) => (
                  <tr key={`${r.sample}-${r.contig}`} className="hover:bg-gray-50">
                    {multiSample && <td className="px-2 py-1.5 font-mono">{r.sample}</td>}
                    <td className="px-2 py-1.5 font-mono">{r.contig}</td>
                    <td className="px-2 py-1.5 italic">
                      {r.prot_name ?? '–'}
                      {r.prot_taxid && (
                        <a className="ml-1 text-blue-700 hover:underline not-italic" target="_blank" rel="noreferrer"
                           href={`https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi?id=${r.prot_taxid}`}>({r.prot_taxid})</a>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-gray-600">{r.prot_rank ?? '–'}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{fmtInt(r.cov?.length)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{fmtNum(r.cov?.meandepth, 1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > LIMIT && !showAll && (
            <button onClick={() => setShowAll(true)} className="mt-2 text-xs text-blue-700 hover:underline no-print">
              {t('report.novel.more', { n: rows.length - LIMIT })}
            </button>
          )}
        </>
      )}
    </Section>
  );
};
