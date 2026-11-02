// frontend/src/report/sections/Classification.tsx — summary tiles + consensus tier distribution
import React from 'react';
import { useReport } from '../context';
import { Section, Tile, Badge, TIER_COLORS, fmtInt, fmtPct } from '../ui';
import { TIERS } from '../types';
import { tierKey, tierDescKey } from './keys';

export const Classification: React.FC = () => {
  const { data, t } = useReport();
  const s = data.results.summary;
  const perSample = data.tiers?.per_sample ?? {};
  const samples = Object.keys(perSample);

  return (
    <Section id="classification" title={t('report.class.title')}>
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 mb-8">
        <Tile label={t('report.class.totalContigs')} value={fmtInt(s.totalReads)} accent="#2563eb" />
        <Tile label={t('report.class.classified')} value={fmtInt(s.classifiedReads)} hint={fmtPct(s.classifiedPercentage)} accent="#16a34a" />
        <Tile label={t('report.class.unclassified')} value={fmtInt(s.unclassifiedReads)} hint={fmtPct(100 - s.classifiedPercentage)} accent="#9ca3af" />
        <Tile label={t('report.class.uniqueTaxa')} value={fmtInt(s.uniqueTaxa)} accent="#7c3aed" />
        <Tile label={t('report.class.dominantDomain')} value={<span className="text-base">{s.dominantDomain}</span>} accent="#d97706" />
        <Tile label={t('report.class.viruses')} value={fmtInt(s.virusesDetected)} accent="#dc2626" />
      </div>

      <h3 className="font-semibold text-gray-800 mb-1">{t('report.class.tiers')}</h3>
      <p className="text-sm text-gray-500 mb-3">{t('report.class.tiersHint', { rule: data.tiers?.rule_version ?? '–' })}</p>

      {samples.length === 0 ? (
        <p className="text-sm text-gray-500">{t('report.qc.notAvailable')}</p>
      ) : (
        <div className="space-y-4">
          {samples.map((sample) => {
            const counts = perSample[sample].counts;
            const total = TIERS.reduce((a, k) => a + (counts[k] ?? 0), 0) || 1;
            return (
              <div key={sample}>
                <div className="text-xs text-gray-500 mb-1">
                  {samples.length > 1 && <span className="font-mono text-gray-600 mr-2">{sample}</span>}
                  {t('report.class.scope', { n: perSample[sample].n_scope ?? total })}
                  {perSample[sample].n_assembled ? <> · {t('report.class.assembled', { n: perSample[sample].n_assembled })}</> : null}
                </div>
                <div className="flex h-6 w-full rounded overflow-hidden border border-gray-200" role="img" aria-label={t('report.class.tiers')}>
                  {TIERS.map((k) => {
                    const n = counts[k] ?? 0;
                    if (!n) return null;
                    const pct = (100 * n) / total;
                    return (
                      <div
                        key={k}
                        title={`${t(tierKey(k))}: ${n} (${pct.toFixed(1)}%)`}
                        style={{ width: `${pct}%`, backgroundColor: TIER_COLORS[k] }}
                        className="text-[10px] text-white flex items-center justify-center overflow-hidden"
                      >
                        {pct > 7 ? `${n}` : ''}
                      </div>
                    );
                  })}
                </div>
                <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-2 mt-3 text-xs text-gray-700">
                  {TIERS.map((k) => (
                    <div key={k} className="flex items-start gap-2">
                      <Badge color={TIER_COLORS[k]}>{t(tierKey(k))}</Badge>
                      <div>
                        <div className="font-semibold">{fmtInt(counts[k] ?? 0)} <span className="font-normal text-gray-400">({fmtPct((100 * (counts[k] ?? 0)) / total)})</span></div>
                        <div className="text-gray-500">{t(tierDescKey(k))}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Section>
  );
};
