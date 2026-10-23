// frontend/src/components/monitoring/ContigCoveragePlot.tsx
import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { Activity } from 'lucide-react';
import { LcaEntry, isViralEntry } from './LcaResultsTable';

// ============================================================
// Types
// ============================================================

export interface ContigCoverage {
  contig: string;
  length: number;     // bp
  numreads: number;
  covbases: number;
  coverage: number;   // breadth of coverage, %
  meandepth: number;  // mean read depth, ×
  meanbaseq: number;
  meanmapq: number;
}

interface ContigCoveragePlotProps {
  /** sample name -> per-contig coverage rows */
  data: Record<string, ContigCoverage[]>;
  /** per-sequence LCA classification (same rows as the LCA Results tab) */
  lcaEntries?: LcaEntry[];
  /** object path of the LCA table: tells which sample the classification belongs to */
  lcaPath?: string | null;
}

interface TooltipState {
  c: ContigCoverage;
  x: number;
  y: number;
}

type ColorMode = 'breadth' | 'taxonomy';
type TaxClass = 'viral' | 'unclassified' | 'other';

// ============================================================
// Breadth-of-coverage buckets (legend + point color)
// ============================================================

const BUCKETS = [
  { key: 'complete', label: 'Complete (≥99% breadth)', color: '#16a34a' },
  { key: 'partial', label: 'Partial (90–99%)', color: '#f59e0b' },
  { key: 'fragmented', label: 'Fragmented (<90%)', color: '#ef4444' },
] as const;

const colorFor = (coverage: number): string =>
  coverage >= 99 ? BUCKETS[0].color : coverage >= 90 ? BUCKETS[1].color : BUCKETS[2].color;

// ============================================================
// Taxonomic classes (legend + point color)
// ============================================================

const TAX_CLASSES: { key: TaxClass; label: string; color: string }[] = [
  { key: 'viral', label: 'Viral', color: '#dc2626' },
  { key: 'unclassified', label: 'Unclassified', color: '#2563eb' },
  { key: 'other', label: 'Other classified', color: '#16a34a' },
];

const TAX_COLOR: Record<TaxClass, string> = {
  viral: '#dc2626',
  unclassified: '#2563eb',
  other: '#16a34a',
};

// Drawing order: viral points on top so they are never hidden under the bulk.
const TAX_DRAW_ORDER: Record<TaxClass, number> = { other: 0, unclassified: 1, viral: 2 };

// "NODE_3_length_5771_cov_3.98" (coverage) and
// "NODE_3_length_5771_cov_3.98_frame=1_begin=3211_end=3408" (protein LCA ORF) -> "NODE_3"
const contigKey = (id: string): string => {
  const m = id.match(/^(NODE_\d+)(?:_|$)/);
  if (m) return m[1];
  return id.split('_frame')[0];
};

// A contig is viral if any of its ORFs/rows is viral; otherwise "other" if any row is
// classified; otherwise (all rows unclassified, or no LCA row at all) unclassified.
function buildTaxClassMap(entries: LcaEntry[]): Map<string, TaxClass> {
  const map = new Map<string, TaxClass>();
  for (const e of entries) {
    const key = contigKey(e.sequenceId);
    const cls: TaxClass = isViralEntry(e) ? 'viral' : e.taxId && e.taxId !== 0 ? 'other' : 'unclassified';
    const prev = map.get(key);
    if (!prev || cls === 'viral' || (cls === 'other' && prev === 'unclassified')) {
      map.set(key, cls);
    }
  }
  return map;
}

// ============================================================
// Helpers
// ============================================================

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// ============================================================
// Component
// ============================================================

export const ContigCoveragePlot: React.FC<ContigCoveragePlotProps> = ({ data, lcaEntries, lcaPath }) => {
  const samples = useMemo(() => Object.keys(data || {}).sort(), [data]);
  const [selectedSample, setSelectedSample] = useState<string>(samples[0] ?? '');
  const [logScale, setLogScale] = useState(true);
  const [colorMode, setColorMode] = useState<ColorMode>('breadth');
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const [width, setWidth] = useState(720);

  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  // Keep the current sample valid if the data set changes.
  useEffect(() => {
    if (!samples.includes(selectedSample)) setSelectedSample(samples[0] ?? '');
  }, [samples, selectedSample]);

  const contigs = useMemo(
    () => (selectedSample ? data[selectedSample] ?? [] : []),
    [data, selectedSample],
  );

  const taxClassMap = useMemo(() => buildTaxClassMap(lcaEntries ?? []), [lcaEntries]);

  // The LCA table belongs to one sample; contig names (NODE_n) repeat across samples,
  // so taxonomy coloring is offered only where the table matches the selected sample.
  const taxonomyAvailable =
    taxClassMap.size > 0 &&
    (samples.length === 1 || (!!lcaPath && !!selectedSample && lcaPath.includes(selectedSample)));
  const effectiveMode: ColorMode = taxonomyAvailable ? colorMode : 'breadth';

  const taxClassOf = (c: ContigCoverage): TaxClass =>
    taxClassMap.get(contigKey(c.contig)) ?? 'unclassified';

  const taxCounts = useMemo(() => {
    const counts: Record<TaxClass, number> = { viral: 0, unclassified: 0, other: 0 };
    if (!taxonomyAvailable) return counts;
    for (const c of contigs) counts[taxClassMap.get(contigKey(c.contig)) ?? 'unclassified'] += 1;
    return counts;
  }, [contigs, taxClassMap, taxonomyAvailable]);

  const stats = useMemo(() => {
    const depths = contigs.map((c) => c.meandepth);
    const breadths = contigs.map((c) => c.coverage);
    const complete = contigs.filter((c) => c.coverage >= 99).length;
    return {
      n: contigs.length,
      medianDepth: median(depths),
      meanBreadth: breadths.length ? breadths.reduce((a, b) => a + b, 0) / breadths.length : 0,
      completePct: contigs.length ? (complete / contigs.length) * 100 : 0,
    };
  }, [contigs]);

  // Responsive width.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => setWidth(el.clientWidth || 720);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Draw the scatter plot.
  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;

    const height = 460;
    const margin = { top: 16, right: 20, bottom: 52, left: 64 };
    const innerW = Math.max(10, width - margin.left - margin.right);
    const innerH = height - margin.top - margin.bottom;

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();
    svg.attr('width', width).attr('height', height);

    if (contigs.length === 0) return;

    const g = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

    const clsOf = (c: ContigCoverage): TaxClass =>
      taxClassMap.get(contigKey(c.contig)) ?? 'unclassified';
    const fillFor = (c: ContigCoverage): string =>
      effectiveMode === 'taxonomy' ? TAX_COLOR[clsOf(c)] : colorFor(c.coverage);
    const points =
      effectiveMode === 'taxonomy'
        ? [...contigs].sort((a, b) => TAX_DRAW_ORDER[clsOf(a)] - TAX_DRAW_ORDER[clsOf(b)])
        : contigs;

    // ── Scales ──────────────────────────────────────────────────────────
    const lengths = contigs.map((c) => Math.max(c.length, 1));
    const depthVal = (c: ContigCoverage) => (logScale ? Math.max(c.meandepth, 0.1) : c.meandepth);
    const depths = contigs.map(depthVal);

    const xMax = d3.max(lengths) ?? 1;
    const xMin = d3.min(lengths) ?? 1;
    const yMax = d3.max(depths) ?? 1;
    const yMinPos = d3.min(depths.filter((v) => v > 0)) ?? 0.1;

    const xScale = logScale
      ? d3.scaleLog().domain([xMin * 0.9, xMax * 1.1]).range([0, innerW])
      : d3.scaleLinear().domain([0, xMax * 1.05]).range([0, innerW]).nice();
    const yScale = logScale
      ? d3.scaleLog().domain([yMinPos * 0.8, yMax * 1.2]).range([innerH, 0])
      : d3.scaleLinear().domain([0, yMax * 1.05]).range([innerH, 0]).nice();

    // ── Gridlines ───────────────────────────────────────────────────────
    g.append('g')
      .attr('transform', `translate(0,${innerH})`)
      .call((d3.axisBottom(xScale).ticks(5).tickSize(-innerH).tickFormat(() => '') as any))
      .call((sel) => sel.select('.domain').remove())
      .selectAll('line')
      .attr('stroke', '#eef2f7');

    g.append('g')
      .call((d3.axisLeft(yScale).ticks(5).tickSize(-innerW).tickFormat(() => '') as any))
      .call((sel) => sel.select('.domain').remove())
      .selectAll('line')
      .attr('stroke', '#eef2f7');

    // ── Axes ────────────────────────────────────────────────────────────
    const xAxis = d3.axisBottom(xScale).ticks(5, logScale ? '~s' : '~s') as any;
    const yAxis = d3.axisLeft(yScale).ticks(5, '~g') as any;

    g.append('g')
      .attr('transform', `translate(0,${innerH})`)
      .call(xAxis)
      .call((sel) => {
        sel.selectAll('text').attr('fill', '#6b7280').style('font-size', '11px');
        sel.selectAll('line').attr('stroke', '#cbd5e1');
        sel.select('.domain').attr('stroke', '#cbd5e1');
      });

    g.append('g')
      .call(yAxis)
      .call((sel) => {
        sel.selectAll('text').attr('fill', '#6b7280').style('font-size', '11px');
        sel.selectAll('line').attr('stroke', '#cbd5e1');
        sel.select('.domain').attr('stroke', '#cbd5e1');
      });

    // Axis titles
    g.append('text')
      .attr('x', innerW / 2)
      .attr('y', innerH + 42)
      .attr('text-anchor', 'middle')
      .attr('fill', '#6b7280')
      .style('font-size', '12px')
      .text('Contig length (bp)');

    g.append('text')
      .attr('transform', 'rotate(-90)')
      .attr('x', -innerH / 2)
      .attr('y', -48)
      .attr('text-anchor', 'middle')
      .attr('fill', '#6b7280')
      .style('font-size', '12px')
      .text('Mean depth (×)');

    // ── Points ──────────────────────────────────────────────────────────
    g.selectAll('circle.contig')
      .data(points)
      .join('circle')
      .attr('class', 'contig')
      .attr('cx', (c) => xScale(Math.max(c.length, 1)))
      .attr('cy', (c) => yScale(depthVal(c)))
      .attr('r', 4)
      .attr('fill', (c) => fillFor(c))
      .attr('fill-opacity', 0.75)
      .attr('stroke', '#fff')
      .attr('stroke-width', 0.5)
      .style('cursor', 'pointer')
      .on('mouseenter', function (event: MouseEvent, c: ContigCoverage) {
        d3.select(this).attr('r', 6).attr('fill-opacity', 1);
        setTooltip({ c, x: event.clientX, y: event.clientY });
      })
      .on('mousemove', (event: MouseEvent) => {
        setTooltip((prev) => (prev ? { ...prev, x: event.clientX, y: event.clientY } : prev));
      })
      .on('mouseleave', function () {
        d3.select(this).attr('r', 4).attr('fill-opacity', 0.75);
        setTooltip(null);
      });
  }, [contigs, width, logScale, effectiveMode, taxClassMap]);

  if (samples.length === 0) {
    return (
      <div className="text-center py-12 text-gray-500">
        <Activity className="w-12 h-12 mx-auto mb-4 text-gray-400" />
        <p>No contig coverage data available for this run.</p>
        <p className="text-sm mt-1">
          Coverage is produced by the <code>SAMTOOLS_COVERAGE</code> step (<code>align/</code>).
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center space-x-3">
          {samples.length > 1 && (
            <select
              value={selectedSample}
              onChange={(e) => setSelectedSample(e.target.value)}
              className="border border-gray-300 rounded px-3 py-1.5 text-sm focus:outline-none focus:border-green-500"
            >
              {samples.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          )}
          <span className="text-sm text-gray-600">{stats.n.toLocaleString()} contigs</span>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center space-x-2 text-sm text-gray-600">
            <span>Color by:</span>
            <div className="inline-flex rounded-lg border border-gray-300 overflow-hidden">
              {(['breadth', 'taxonomy'] as const).map((m) => {
                const disabled = m === 'taxonomy' && !taxonomyAvailable;
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setColorMode(m)}
                    disabled={disabled}
                    title={disabled ? 'No LCA classification for this sample' : undefined}
                    className={`px-3 py-1.5 transition-colors ${
                      effectiveMode === m
                        ? 'bg-green-600 text-white'
                        : 'bg-white text-gray-600 hover:bg-gray-50'
                    } disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white`}
                  >
                    {m === 'breadth' ? 'Breadth' : 'Taxonomy'}
                  </button>
                );
              })}
            </div>
          </div>
          <label className="flex items-center space-x-2 text-sm text-gray-600 cursor-pointer">
            <input
              type="checkbox"
              checked={logScale}
              onChange={(e) => setLogScale(e.target.checked)}
              className="rounded border-gray-300 text-green-600 focus:ring-green-500"
            />
            <span>Log axes</span>
          </label>
        </div>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: 'Contigs', value: stats.n.toLocaleString() },
          { label: 'Median depth', value: `${stats.medianDepth.toFixed(1)}×` },
          { label: 'Mean breadth', value: `${stats.meanBreadth.toFixed(1)}%` },
          { label: '≥99% breadth', value: `${stats.completePct.toFixed(0)}%` },
        ].map((s) => (
          <div key={s.label} className="bg-gray-50 rounded-lg p-3 border border-gray-100">
            <div className="text-xs font-medium text-gray-500 uppercase tracking-wide">{s.label}</div>
            <div className="mt-1 text-lg font-bold text-gray-900">{s.value}</div>
          </div>
        ))}
      </div>

      {/* Legend */}
      <div className="flex flex-wrap gap-4 px-1">
        {effectiveMode === 'taxonomy'
          ? TAX_CLASSES.map((t) => (
              <div key={t.key} className="flex items-center space-x-1.5">
                <span className="w-3 h-3 rounded-full" style={{ backgroundColor: t.color }} />
                <span className="text-xs text-gray-600">
                  {t.label} ({taxCounts[t.key].toLocaleString()})
                </span>
              </div>
            ))
          : BUCKETS.map((b) => (
              <div key={b.key} className="flex items-center space-x-1.5">
                <span className="w-3 h-3 rounded-full" style={{ backgroundColor: b.color }} />
                <span className="text-xs text-gray-600">{b.label}</span>
              </div>
            ))}
      </div>

      {/* Scatter: contig length vs mean read depth */}
      <div ref={containerRef} className="bg-white border border-gray-200 rounded-lg p-4 relative">
        <svg ref={svgRef} role="img" aria-label="Contig coverage scatter plot" />
        <p className="text-xs text-gray-400 mt-2">
          {effectiveMode === 'taxonomy'
            ? 'Each point is one assembled contig. Color indicates LCA classification: viral if any of its sequences is assigned to Viruses, unclassified if none is classified or the contig has no LCA row; position shows length vs. mean read depth.'
            : 'Each point is one assembled contig. Color indicates breadth of coverage (fraction of the contig covered by ≥1 read); position shows length vs. mean read depth.'}
        </p>
      </div>

      {/* Tooltip */}
      {tooltip && (
        <div
          className="fixed z-50 pointer-events-none bg-white border border-gray-200 rounded-lg shadow-lg p-3 text-xs space-y-1 max-w-xs"
          style={{ left: tooltip.x + 14, top: tooltip.y + 14 }}
        >
          <div className="font-semibold text-gray-900 break-all">{tooltip.c.contig}</div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-gray-600">
            <span>Length</span>
            <span className="text-right font-medium text-gray-800">{tooltip.c.length.toLocaleString()} bp</span>
            <span>Mean depth</span>
            <span className="text-right font-medium text-gray-800">{tooltip.c.meandepth.toFixed(1)}×</span>
            <span>Breadth</span>
            <span className="text-right font-medium text-gray-800">{tooltip.c.coverage.toFixed(2)}%</span>
            <span>Reads</span>
            <span className="text-right font-medium text-gray-800">{tooltip.c.numreads.toLocaleString()}</span>
            <span>Mean MAPQ</span>
            <span className="text-right font-medium text-gray-800">{tooltip.c.meanmapq.toFixed(1)}</span>
            {taxonomyAvailable && (
              <>
                <span>Class</span>
                <span
                  className="text-right font-medium"
                  style={{ color: TAX_COLOR[taxClassOf(tooltip.c)] }}
                >
                  {TAX_CLASSES.find((t) => t.key === taxClassOf(tooltip.c))?.label}
                </span>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default ContigCoveragePlot;
