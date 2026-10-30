// frontend/src/report/sections/Taxonomy.tsx — the same tree and report table as the Results page
import React, { useMemo, useState } from 'react';
import { TreeDeciduous, Table } from 'lucide-react';
import { TaxonomicTree } from '../../components/monitoring/TaxonomicTree';
import { KrakenReportTable } from '../../components/monitoring/KrakenReportTable';
import type { TaxonomyNode } from '../../utils/veraResults';
import { useReport } from '../context';
import { Section } from '../ui';

export const Taxonomy: React.FC = () => {
  const { data, t } = useReport();
  const [view, setView] = useState<'tree' | 'table'>('tree');
  const [minPct, setMinPct] = useState(0);

  const filteredTree = useMemo(() => {
    const filterNode = (node: TaxonomyNode): TaxonomyNode | null => {
      if (node.percentage < minPct && node.id !== 'root') return null;
      const children = node.children
        .map(filterNode)
        .filter((c): c is TaxonomyNode => c !== null);
      return { ...node, children };
    };
    return filterNode(data.results.taxonomyTree);
  }, [data.results.taxonomyTree, minPct]);

  const filteredReport = useMemo(
    () => data.results.krakenReport.filter((e) => e.percentage >= minPct),
    [data.results.krakenReport, minPct],
  );

  const controls = (
    <div className="flex items-center gap-3 no-print">
      <label className="text-xs text-gray-600 flex items-center gap-1">
        {t('report.tax.minPct')}
        <input
          type="number" min={0} max={100} step={0.1} value={minPct}
          onChange={(e) => setMinPct(Math.max(0, parseFloat(e.target.value) || 0))}
          className="w-16 border border-gray-300 rounded px-1 py-0.5 text-xs"
        />
      </label>
      <div className="flex rounded border border-gray-300 overflow-hidden text-xs">
        <button onClick={() => setView('tree')} className={`px-2 py-1 flex items-center gap-1 ${view === 'tree' ? 'bg-green-600 text-white' : 'bg-white hover:bg-gray-50'}`}>
          <TreeDeciduous className="w-3.5 h-3.5" /> {t('report.tax.tree')}
        </button>
        <button onClick={() => setView('table')} className={`px-2 py-1 flex items-center gap-1 ${view === 'table' ? 'bg-green-600 text-white' : 'bg-white hover:bg-gray-50'}`}>
          <Table className="w-3.5 h-3.5" /> {t('report.tax.table')}
        </button>
      </div>
    </div>
  );

  return (
    <Section id="taxonomy" title={t('report.tax.title')} aside={controls}>
      {view === 'tree' && filteredTree ? <TaxonomicTree data={filteredTree} /> : <KrakenReportTable entries={filteredReport} />}
    </Section>
  );
};
