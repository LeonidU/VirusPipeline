// frontend/src/report/sections/Qc.tsx — host removal (existing panel) + assembly statistics
import React from 'react';
import { HostRemovalPanel } from '../../components/monitoring/HostRemovalPanel';
import { useReport } from '../context';
import { Section, Tile, fmtInt, fmtBp } from '../ui';

export const Qc: React.FC = () => {
  const { data, t } = useReport();
  const host = data.results.hostRemoval;
  const assembly = data.assembly ?? {};
  const samples = Object.keys(assembly);

  return (
    <Section id="qc" title={t('report.qc.title')}>
      <h3 className="font-semibold text-gray-800 mb-2">{t('report.qc.assembly')}</h3>
      {samples.length === 0 ? (
        <p className="text-sm text-gray-500 mb-6">{t('report.qc.notAvailable')}</p>
      ) : (
        <div className="space-y-4 mb-6">
          {samples.map((s) => {
            const a = assembly[s];
            return (
              <div key={s}>
                {samples.length > 1 && <div className="text-sm text-gray-600 mb-1 font-mono">{s}</div>}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <Tile label={t('report.qc.contigs')} value={fmtInt(a.num_contigs)} />
                  <Tile label={t('report.qc.totalLength')} value={fmtBp(a.total_bases)} />
                  <Tile label={t('report.qc.n50')} value={fmtBp(a.n50)} />
                  <Tile label={t('report.qc.maxLength')} value={fmtBp(a.longest)} />
                </div>
              </div>
            );
          })}
        </div>
      )}

      <h3 className="font-semibold text-gray-800 mb-2">{t('report.qc.hostRemoval')}</h3>
      {host && Object.keys(host).length ? (
        <HostRemovalPanel data={host} />
      ) : (
        <p className="text-sm text-gray-500">{t('report.qc.notAvailable')}</p>
      )}
    </Section>
  );
};
