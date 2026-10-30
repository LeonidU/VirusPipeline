// frontend/src/utils/veraResults.ts
// Types and parsers for wf-vera / legacy pipeline output.
// Shared by the Results page and the downloadable HTML report (src/report/),
// so both show exactly the same numbers. Moved out of pages/Results.tsx unchanged.

import type { ContigCoverage } from '../components/monitoring/ContigCoveragePlot';
import type { HostRemovalStats } from '../components/monitoring/HostRemovalPanel';

// ============================================================
// Types for Vera Pipeline Output
// ============================================================

export interface KrakenReportEntry {
  percentage: number;
  cladeCounts: number;
  taxonCounts: number;
  rank: string;
  taxId: number;
  name: string;
  depth: number;
}

export interface LcaEntry {
  sequenceId: string;
  taxId: number;
  rank: string;
  taxonName: string;
  lineage: string;
  fullLineage?: string;
}

export interface TaxonomyNode {
  id: string;
  name: string;
  taxId: number;
  rank: string;
  percentage: number;
  cladeCounts: number;
  taxonCounts: number;
  children: TaxonomyNode[];
  depth: number;
}

export interface VeraPipelineResults {
  krakenReport: KrakenReportEntry[];
  lcaResults: LcaEntry[];
  taxonomyTree: TaxonomyNode;
  summary: {
    totalReads: number;
    classifiedReads: number;
    unclassifiedReads: number;
    classifiedPercentage: number;
    uniqueTaxa: number;
    dominantDomain: string;
    virusesDetected: number;
  };
  coverage?: Record<string, ContigCoverage[]>;
  hostRemoval?: Record<string, HostRemovalStats>;
}


// ============================================================
// Kraken Report Parser
// ============================================================

export function parseKrakenReport(reportText: string): KrakenReportEntry[] {
  const lines = reportText.trim().split('\n');
  const entries: KrakenReportEntry[] = [];

  for (const line of lines) {
    if (!line.trim()) continue;
    
    const parts = line.split('\t');
    if (parts.length < 6) continue;

    const [percentage, cladeCounts, taxonCounts, rank, taxId, rawName] = parts;
    
    const nameMatch = rawName.match(/^(\s*)(.+)$/);
    const depth = nameMatch ? Math.floor(nameMatch[1].length / 2) : 0;
    const name = nameMatch ? nameMatch[2].trim() : rawName.trim();

    entries.push({
      percentage: parseFloat(percentage),
      cladeCounts: parseInt(cladeCounts),
      taxonCounts: parseInt(taxonCounts),
      rank: rank.trim(),
      taxId: parseInt(taxId),
      name,
      depth
    });
  }

  return entries;
}

export function parseLcaResults(lcaText: string): LcaEntry[] {
  const lines = lcaText.trim().split('\n');
  const entries: LcaEntry[] = [];

  for (const line of lines) {
    if (!line.trim()) continue;
    
    const parts = line.split('\t');
    if (parts.length < 4) continue;

    const [sequenceId, taxId, rank, taxonName, lineage = '', fullLineage = ''] = parts;

    entries.push({
      sequenceId: sequenceId.trim(),
      taxId: parseInt(taxId),
      rank: rank.trim(),
      taxonName: taxonName.trim(),
      lineage: lineage.trim(),
      fullLineage: fullLineage.trim(),
    });
  }

  return entries;
}

export function parseCoverageFromResults(data: any): Record<string, ContigCoverage[]> | undefined {
  const cov = data?.coverage;
  if (!cov || typeof cov !== 'object') return undefined;
  const out: Record<string, ContigCoverage[]> = {};
  for (const [sample, rows] of Object.entries(cov) as [string, any[]][]) {
    if (!Array.isArray(rows)) continue;
    const clean = rows
      .filter((c) => c && !c.parse_error && typeof c.length === 'number')
      .map((c) => ({
        contig: c.contig ?? '',
        length: c.length ?? 0,
        numreads: c.numreads ?? 0,
        covbases: c.covbases ?? 0,
        coverage: c.coverage ?? 0,
        meandepth: c.meandepth ?? 0,
        meanbaseq: c.meanbaseq ?? 0,
        meanmapq: c.meanmapq ?? 0,
      }));
    if (clean.length) out[sample] = clean;
  }
  return Object.keys(out).length ? out : undefined;
}

export function extractSampleNames(data: any): string[] {
  const names = data?.summary?.sample_names;
  if (!Array.isArray(names)) return [];
  return names.filter((n): n is string => typeof n === 'string' && n.trim().length > 0);
}

export function parseHostRemovalFromResults(data: any): Record<string, HostRemovalStats> | undefined {
  const hr = data?.host_removal;
  if (!hr || typeof hr !== 'object') return undefined;
  const out: Record<string, HostRemovalStats> = {};
  for (const [sample, stats] of Object.entries(hr) as [string, any][]) {
    if (!stats || stats.parse_error) continue;
    out[sample] = stats as HostRemovalStats;
  }
  return Object.keys(out).length ? out : undefined;
}

export function buildTaxonomyTree(entries: KrakenReportEntry[]): TaxonomyNode {
  const root: TaxonomyNode = {
    id: 'root',
    name: 'All Sequences',
    taxId: 0,
    rank: 'root',
    percentage: 100,
    cladeCounts: entries[0]?.cladeCounts || 0,
    taxonCounts: 0,
    children: [],
    depth: -1
  };

  const stack: TaxonomyNode[] = [root];

  for (const entry of entries) {
    const node: TaxonomyNode = {
      id: `tax_${entry.taxId}`,
      name: entry.name,
      taxId: entry.taxId,
      rank: entry.rank,
      percentage: entry.percentage,
      cladeCounts: entry.cladeCounts,
      taxonCounts: entry.taxonCounts,
      children: [],
      depth: entry.depth
    };

    while (stack.length > 1 && stack[stack.length - 1].depth >= entry.depth) {
      stack.pop();
    }

    const parent = stack[stack.length - 1];
    parent.children.push(node);
    stack.push(node);
  }

  return root;
}

export function calculateSummary(krakenReport: KrakenReportEntry[], lcaResults: LcaEntry[]): VeraPipelineResults['summary'] {
  const unclassified = krakenReport.find(e => e.name === 'unclassified');
  const root = krakenReport.find(e => e.name === 'root');
  const viruses = krakenReport.find(e => e.name === 'Viruses');
  
  const totalReads = (unclassified?.cladeCounts || 0) + (root?.cladeCounts || 0);
  const classifiedReads = root?.cladeCounts || 0;
  const unclassifiedReads = unclassified?.cladeCounts || 0;

  const domains = krakenReport.filter(e => e.rank === 'domain');
  const dominantDomain = domains.sort((a, b) => b.percentage - a.percentage)[0]?.name || 'Unknown';

  return {
    totalReads,
    classifiedReads,
    unclassifiedReads,
    classifiedPercentage: totalReads > 0 ? (classifiedReads / totalReads) * 100 : 0,
    uniqueTaxa: krakenReport.filter(e => e.taxonCounts > 0).length,
    dominantDomain,
    virusesDetected: viruses?.cladeCounts || 0
  };
}

export function parseWfVeraResults(data: any): {
  krakenReport: KrakenReportEntry[];
  lcaResults: LcaEntry[];
} {
  const krakenReport: KrakenReportEntry[] = [];
  const lcaResults: LcaEntry[] = [];

  // ── Extract Kraken2 report entries ───────────────────────────
  const k2reports = data.kraken2?.reports || {};
  for (const sampleEntries of Object.values(k2reports) as any[][]) {
    for (const entry of sampleEntries) {
      if (entry.parse_error) continue;
      krakenReport.push({
        percentage: entry.percentage ?? 0,
        cladeCounts: entry.reads_clade ?? 0,
        taxonCounts: entry.reads_taxon ?? 0,
        rank: mapRankCode(entry.rank ?? ''),
        taxId: entry.taxid ?? 0,
        name: entry.name ?? 'Unknown',
        depth: rankToDepth(entry.rank ?? ''),
      });
    }
  }

  // If no Kraken2 reports, try MMseqs2 nucleotide reports (same format)
  if (krakenReport.length === 0) {
    const mmReports = data.mmseqs2_nucleotide?.reports || {};
    for (const sampleEntries of Object.values(mmReports) as any[][]) {
      for (const entry of sampleEntries) {
        if (entry.parse_error) continue;
        krakenReport.push({
          percentage: entry.percentage ?? 0,
          cladeCounts: entry.reads_clade ?? 0,
          taxonCounts: entry.reads_taxon ?? 0,
          rank: mapRankCode(entry.rank ?? ''),
          taxId: entry.taxid ?? 0,
          name: entry.name ?? 'Unknown',
          depth: rankToDepth(entry.rank ?? ''),
        });
      }
    }
  }

  // ── Extract LCA entries from Kraken2 LCA summaries ───────────
  const k2lca = data.kraken2?.lca_summaries || {};
  for (const [sample, summary] of Object.entries(k2lca) as [string, any][]) {
    if (summary.parse_error) continue;
    // Create an LCA entry per top taxid
    const topTaxids = summary.top_taxids || {};
    for (const [taxid, count] of Object.entries(topTaxids)) {
      lcaResults.push({
        sequenceId: `${sample}_taxid_${taxid}`,
        taxId: parseInt(taxid),
        rank: '',
        taxonName: `TaxID ${taxid}`,
        lineage: `${count} contigs`,
      });
    }
  }

  // Also try mmseqs2 LCA entries
  const mmLca = data.mmseqs2_nucleotide?.lca || {};
  for (const sampleEntries of Object.values(mmLca) as any[][]) {
    for (const entry of sampleEntries) {
      if (entry.parse_error) continue;
      lcaResults.push({
        sequenceId: entry.query ?? '',
        taxId: parseInt(entry.taxid ?? '0'),
        rank: entry.rank ?? '',
        taxonName: entry.name ?? `TaxID ${entry.taxid}`,
        lineage: '',
      });
    }
  }

  return { krakenReport, lcaResults };
}

/** Map single-letter Kraken2 rank codes to full names */
export function mapRankCode(code: string): string {
  const map: Record<string, string> = {
    'U': 'unclassified', 'R': 'root', 'D': 'domain', 'K': 'kingdom',
    'P': 'phylum', 'C': 'class', 'O': 'order', 'F': 'family',
    'G': 'genus', 'S': 'species', 'S1': 'subspecies', 'S2': 'strain',
    '-': 'no rank',
  };
  return map[code] || code.toLowerCase() || 'no rank';
}

/** Estimate tree depth from rank code */
export function rankToDepth(code: string): number {
  const depths: Record<string, number> = {
    'U': 0, 'R': 0, 'D': 1, 'K': 2, 'P': 3, 'C': 4,
    'O': 5, 'F': 6, 'G': 7, 'S': 8, 'S1': 9, 'S2': 10,
  };
  return depths[code] ?? 6;
}
