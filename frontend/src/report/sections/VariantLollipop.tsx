// frontend/src/report/sections/VariantLollipop.tsx
// Variant positions along one reference genome: x = position, y = allele frequency.
// Red stems = consensus variants, blue = minor; hatched bands = hotspots from findings.
import React, { useEffect, useRef, useState } from 'react';
import * as d3 from 'd3';
import type { VariantCall } from '../types';

interface Props {
  reference: string;
  refLength: number;
  calls: VariantCall[]; // PASS calls of this reference
  consensusAf: number;
  hotspots?: { start: number; end: number; n_variants: number }[];
  height?: number;
}

const COLORS = { consensus: '#dc2626', minor: '#2563eb', INS: '#7c3aed', DEL: '#d97706' };

export const VariantLollipop: React.FC<Props> = ({ reference, refLength, calls, consensusAf, hotspots = [], height = 180 }) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(800);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) setWidth(Math.max(320, Math.floor(w)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();
    const margin = { top: 12, right: 16, bottom: 34, left: 44 };
    const innerW = width - margin.left - margin.right;
    const innerH = height - margin.top - margin.bottom;
    const g = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

    const x = d3.scaleLinear().domain([1, Math.max(refLength, 1)]).range([0, innerW]);
    const y = d3.scaleLinear().domain([0, 1]).range([innerH, 0]);

    // hotspots
    g.selectAll('rect.hot')
      .data(hotspots)
      .join('rect')
      .attr('class', 'hot')
      .attr('x', (d) => x(d.start))
      .attr('width', (d) => Math.max(2, x(d.end) - x(d.start)))
      .attr('y', 0)
      .attr('height', innerH)
      .attr('fill', '#fbbf24')
      .attr('opacity', 0.18)
      .append('title')
      .text((d) => `hotspot ${d.start}–${d.end}: ${d.n_variants} variants`);

    // consensus threshold
    g.append('line')
      .attr('x1', 0).attr('x2', innerW).attr('y1', y(consensusAf)).attr('y2', y(consensusAf))
      .attr('stroke', '#9ca3af').attr('stroke-dasharray', '4 3');

    // baseline (genome)
    g.append('line').attr('x1', 0).attr('x2', innerW).attr('y1', innerH).attr('y2', innerH).attr('stroke', '#374151').attr('stroke-width', 2);

    const colorOf = (c: VariantCall) =>
      c.type === 'INS' ? COLORS.INS : c.type === 'DEL' ? COLORS.DEL : c.class === 'consensus' ? COLORS.consensus : COLORS.minor;

    const stems = g.selectAll('g.v').data(calls).join('g').attr('class', 'v');
    stems.append('line')
      .attr('x1', (d) => x(d.pos)).attr('x2', (d) => x(d.pos))
      .attr('y1', innerH).attr('y2', (d) => y(d.af ?? 0))
      .attr('stroke', colorOf).attr('stroke-width', 1).attr('opacity', 0.8);
    stems.append('circle')
      .attr('cx', (d) => x(d.pos)).attr('cy', (d) => y(d.af ?? 0))
      .attr('r', calls.length > 400 ? 1.5 : 3)
      .attr('fill', colorOf)
      .append('title')
      .text((d) => `${reference}:${d.pos} ${d.ref}>${d.alt} (${d.type}, ${d.class})\nAF ${d.af?.toFixed(3) ?? '–'}, depth ${d.depth ?? '–'}`);

    g.append('g').attr('transform', `translate(0,${innerH})`)
      .call(d3.axisBottom(x).ticks(Math.min(10, Math.floor(innerW / 80))).tickFormat((v) => d3.format(',')(v as number)))
      .selectAll('text').attr('font-size', 10);
    g.append('g').call(d3.axisLeft(y).ticks(5).tickFormat((v) => `${Math.round((v as number) * 100)}%`)).selectAll('text').attr('font-size', 10);
    g.append('text').attr('x', innerW).attr('y', innerH + 30).attr('text-anchor', 'end').attr('font-size', 10).attr('fill', '#6b7280').text('bp');
    g.append('text').attr('transform', 'rotate(-90)').attr('x', -innerH / 2).attr('y', -34).attr('text-anchor', 'middle').attr('font-size', 10).attr('fill', '#6b7280').text('AF');
  }, [calls, consensusAf, height, hotspots, refLength, reference, width]);

  return (
    <div ref={wrapRef} className="w-full">
      <svg ref={svgRef} width={width} height={height} role="img" aria-label={`variants along ${reference}`} />
    </div>
  );
};
