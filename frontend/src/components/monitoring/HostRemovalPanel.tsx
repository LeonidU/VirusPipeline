// frontend/src/components/monitoring/HostRemovalPanel.tsx
import React, { useMemo } from 'react';
import { Shield } from 'lucide-react';

// ============================================================
// Types
// ============================================================

export interface HostRemovalStats {
  total_read_pairs?: number;      // first "N reads" line of the bowtie2 log
  host_alignment_rate?: number;   // overall alignment rate, % (= identified as host)
  retained_rate?: number;         // 100 - host_alignment_rate
  concordant_unique?: number;
  concordant_multi?: number;
  concordant_none?: number;
}

interface HostRemovalPanelProps {
  /** sample name -> parsed bowtie2 host-removal stats */
  data: Record<string, HostRemovalStats>;
}

// ============================================================
// Single-sample card
// ============================================================

const SampleCard: React.FC<{ sample: string; stats: HostRemovalStats }> = ({ sample, stats }) => {
  const hostRate = stats.host_alignment_rate ?? 0;
  const retained = stats.retained_rate ?? Math.max(0, 100 - hostRate);
  const pairs = stats.total_read_pairs;

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
      <div className="flex items-center justify-between">
        <span className="font-semibold text-gray-900">{sample}</span>
        {pairs !== undefined && (
          <span className="text-xs text-gray-500">{pairs.toLocaleString()} input read pairs</span>
        )}
      </div>

      {/* Retained vs. host-removed bar */}
      <div className="h-4 w-full rounded-full overflow-hidden flex bg-gray-100">
        <div
          className="h-full bg-green-500"
          style={{ width: `${retained}%` }}
          title={`Retained: ${retained.toFixed(2)}%`}
        />
        <div
          className="h-full bg-red-400"
          style={{ width: `${hostRate}%` }}
          title={`Host-aligned (removed): ${hostRate.toFixed(2)}%`}
        />
      </div>

      <div className="grid grid-cols-2 gap-4 text-sm">
        <div>
          <div className="flex items-center space-x-2">
            <span className="w-2.5 h-2.5 rounded-full bg-green-500" />
            <span className="text-gray-500">Retained</span>
          </div>
          <div className="text-lg font-bold text-green-600">{retained.toFixed(2)}%</div>
        </div>
        <div>
          <div className="flex items-center space-x-2">
            <span className="w-2.5 h-2.5 rounded-full bg-red-400" />
            <span className="text-gray-500">Host (removed)</span>
          </div>
          <div className="text-lg font-bold text-red-500">{hostRate.toFixed(2)}%</div>
        </div>
      </div>

      {(stats.concordant_unique !== undefined || stats.concordant_multi !== undefined) && (
        <div className="pt-2 border-t border-gray-100 text-xs text-gray-500 grid grid-cols-2 gap-x-4 gap-y-1">
          {stats.concordant_unique !== undefined && (
            <>
              <span>Concordant, unique</span>
              <span className="text-right font-medium text-gray-700">{stats.concordant_unique.toLocaleString()}</span>
            </>
          )}
          {stats.concordant_multi !== undefined && (
            <>
              <span>Concordant, multi</span>
              <span className="text-right font-medium text-gray-700">{stats.concordant_multi.toLocaleString()}</span>
            </>
          )}
        </div>
      )}
    </div>
  );
};

// ============================================================
// Component
// ============================================================

export const HostRemovalPanel: React.FC<HostRemovalPanelProps> = ({ data }) => {
  const samples = useMemo(() => Object.keys(data || {}).sort(), [data]);

  if (samples.length === 0) {
    return (
      <div className="text-center py-12 text-gray-500">
        <Shield className="w-12 h-12 mx-auto mb-4 text-gray-400" />
        <p>No host-removal data available for this run.</p>
        <p className="text-sm mt-1">
          Host depletion stats come from the <code>BOWTIE2_HOST_ALIGN</code> step
          (<code>quality_control/removal_host/</code>).
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-600">
        Reads aligning to the host index are treated as host contamination and removed; the
        remainder proceed to assembly and classification.
      </p>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {samples.map((s) => (
          <SampleCard key={s} sample={s} stats={data[s]} />
        ))}
      </div>
    </div>
  );
};

export default HostRemovalPanel;
