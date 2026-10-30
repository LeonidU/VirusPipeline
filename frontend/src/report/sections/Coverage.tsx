// frontend/src/report/sections/Coverage.tsx — the Results page's contig coverage plot, unchanged
import React from 'react';
import { ContigCoveragePlot } from '../../components/monitoring/ContigCoveragePlot';
import { useReport } from '../context';
import { Section } from '../ui';

export const Coverage: React.FC = () => {
  const { data, t } = useReport();
  const cov = data.results.coverage ?? {};
  return (
    <Section id="coverage" title={t('report.cov.title')}>
      {Object.keys(cov).length === 0 ? (
        <p className="text-sm text-gray-500">{t('report.qc.notAvailable')}</p>
      ) : (
        <ContigCoveragePlot data={cov} lcaEntries={data.results.lcaResults} lcaPath={data.source.lca_path ?? null} />
      )}
    </Section>
  );
};
