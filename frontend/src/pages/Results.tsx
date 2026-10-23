// frontend/src/pages/Results.tsx
import React, { useState, useCallback, useMemo, useEffect } from 'react';
import { TaxonomicTree } from '../components/monitoring/TaxonomicTree';
import { KrakenReportTable } from '../components/monitoring/KrakenReportTable';
import { LcaResultsTable } from '../components/monitoring/LcaResultsTable';
import { TaxonomySunburst } from '../components/monitoring/TaxonomySunburst';
import { ContigCoveragePlot, ContigCoverage } from '../components/monitoring/ContigCoveragePlot';
import { HostRemovalPanel, HostRemovalStats } from '../components/monitoring/HostRemovalPanel';
import { HintTooltip } from '../components/common/HintTooltip';
import api from '../services/api';
import {
  Loader2, Download, TreeDeciduous, Table,
  PieChart, FileText, Filter, AlertCircle, Info,
  FolderOpen, Database, RefreshCw, Check, ChevronRight,
  Trash2, Activity, Shield, Archive, 
} from 'lucide-react';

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

// MinIO Folder Types
interface FolderInfo {
  name: string;
  path: string;
  has_report: boolean;
  has_lca: boolean;
  has_results_json: boolean;
  file_count: number;
  size?: number;
  last_modified?: string;
  job_status?: string;        // NEW
  pipeline_type?: string;     // NEW
}

// ============================================================
// Kraken Report Parser
// ============================================================

function parseKrakenReport(reportText: string): KrakenReportEntry[] {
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

function parseLcaResults(lcaText: string): LcaEntry[] {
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

function parseCoverageFromResults(data: any): Record<string, ContigCoverage[]> | undefined {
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

function extractSampleNames(data: any): string[] {
  const names = data?.summary?.sample_names;
  if (!Array.isArray(names)) return [];
  return names.filter((n): n is string => typeof n === 'string' && n.trim().length > 0);
}

function parseHostRemovalFromResults(data: any): Record<string, HostRemovalStats> | undefined {
  const hr = data?.host_removal;
  if (!hr || typeof hr !== 'object') return undefined;
  const out: Record<string, HostRemovalStats> = {};
  for (const [sample, stats] of Object.entries(hr) as [string, any][]) {
    if (!stats || stats.parse_error) continue;
    out[sample] = stats as HostRemovalStats;
  }
  return Object.keys(out).length ? out : undefined;
}

function buildTaxonomyTree(entries: KrakenReportEntry[]): TaxonomyNode {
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

function calculateSummary(krakenReport: KrakenReportEntry[], lcaResults: LcaEntry[]): VeraPipelineResults['summary'] {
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

function parseWfVeraResults(data: any): {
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
function mapRankCode(code: string): string {
  const map: Record<string, string> = {
    'U': 'unclassified', 'R': 'root', 'D': 'domain', 'K': 'kingdom',
    'P': 'phylum', 'C': 'class', 'O': 'order', 'F': 'family',
    'G': 'genus', 'S': 'species', 'S1': 'subspecies', 'S2': 'strain',
    '-': 'no rank',
  };
  return map[code] || code.toLowerCase() || 'no rank';
}

/** Estimate tree depth from rank code */
function rankToDepth(code: string): number {
  const depths: Record<string, number> = {
    'U': 0, 'R': 0, 'D': 1, 'K': 2, 'P': 3, 'C': 4,
    'O': 5, 'F': 6, 'G': 7, 'S': 8, 'S1': 9, 'S2': 10,
  };
  return depths[code] ?? 6;
}


// ============================================================
// API URL Helper
// ============================================================

// Uses relative URL — nginx proxies /api to the backend.
// Works on localhost, 111.88.228.152, or any domain automatically.
const getApiBaseUrl = (): string => {
  if (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_URL) {
    return import.meta.env.VITE_API_URL;
  }
  // Relative URL — nginx handles proxying to backend
  return '';
};

const API_BASE_URL = getApiBaseUrl();

// ============================================================
// MinIO Folder Selector Component
// ============================================================

interface MinioFolderSelectorProps {
  onFolderSelect: (bucket: string, folder: string) => void;
  loading: boolean;
}

const BUCKET_NAME = 'pipeline-data';
const MinioFolderSelector: React.FC<MinioFolderSelectorProps> = ({ onFolderSelect, loading }) => {
  const [folders, setFolders] = useState<FolderInfo[]>([]);
  const [selectedFolder, setSelectedFolder] = useState<string>('');
  const [loadingFolders, setLoadingFolders] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cleanupRunning, setCleanupRunning] = useState(false);
  const [cleanupResult, setCleanupResult] = useState<string | null>(null);

  // Fetch folders on mount
  useEffect(() => {
    fetchFolders();
  }, []);

  const fetchFolders = async () => {
    setLoadingFolders(true);
    setError(null);
    setSelectedFolder('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/v1/storage/folders/${BUCKET_NAME}`);
      if (!response.ok) throw new Error('Failed to fetch folders');
      const data = await response.json();
      setFolders(data.folders || []);
    } catch (err: any) {
      setError(err.message || 'Failed to list folders');
    } finally {
      setLoadingFolders(false);
    }
  };
const handleCleanup = async () => {
  if (!confirm(
    'This will permanently delete all FAILED, CANCELLED, and PENDING jobs ' +
    'from the database AND remove their files from MinIO. ' +
    'COMPLETED jobs will not be touched.\n\nContinue?'
  )) return;

  setCleanupRunning(true);
  setCleanupResult(null);
  try {
    const response = await fetch(
      `${API_BASE_URL}/api/v1/storage/cleanup/failed`,
      { method: 'DELETE' }
    );
    if (!response.ok) {
      const err = await response.json();
      throw new Error(err.detail || 'Cleanup failed');
    }
    const data = await response.json();
    setCleanupResult(
      `Cleaned up ${data.deleted_jobs} job(s) and ${data.deleted_minio_objects} files`
    );
    // Reload folder list
    await fetchFolders();
  } catch (err: any) {
    setCleanupResult(`Error: ${err.message}`);
  } finally {
    setCleanupRunning(false);
  }
};
  const handleLoadResults = () => {
    if (selectedFolder) {
      onFolderSelect(BUCKET_NAME, selectedFolder);
    }
  };

  const formatSize = (bytes?: number) => {
    if (!bytes) return '-';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const formatDate = (dateStr?: string) => {
    if (!dateStr) return '-';
    try {
      return new Date(dateStr).toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch {
      return dateStr;
    }
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center space-x-2">
          <Database className="w-5 h-5 text-green-600" />
          <span className="text-lg font-medium text-gray-800">Select Results from Storage</span>
        </div>
        <button
          onClick={fetchFolders}
          disabled={loadingFolders}
          className="flex items-center space-x-2 px-3 py-1.5 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors disabled:opacity-50"
          title="Refresh folders"
        >
          <RefreshCw className={`w-4 h-4 text-gray-600 ${loadingFolders ? 'animate-spin' : ''}`} />
          <span className="text-sm text-gray-600">Refresh</span>
        </button>
      </div>

      {/* Error Display */}
      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg flex items-center space-x-2">
          <AlertCircle className="w-5 h-5 text-red-500 flex-shrink-0" />
          <span className="text-red-700 text-sm">{error}</span>
          <button 
            onClick={fetchFolders}
            className="ml-auto text-red-600 hover:text-red-800 text-sm underline"
          >
            Retry
          </button>
        </div>
      )}
<div className="flex items-center justify-between mb-4">
  <h3 className="text-lg font-semibold text-gray-800 flex items-center">
    <Database className="w-5 h-5 mr-2 text-green-600" />
    Available Pipeline Results
  </h3>
  <div className="flex items-center space-x-2">
    <button
      onClick={fetchFolders}
      disabled={loadingFolders}
      className="flex items-center space-x-1 px-3 py-1.5 text-sm border border-gray-300 rounded hover:bg-gray-50"
    >
      <RefreshCw className={`w-4 h-4 ${loadingFolders ? 'animate-spin' : ''}`} />
      <span>Refresh</span>
    </button>
    <button
      onClick={handleCleanup}
      disabled={cleanupRunning}
      className="flex items-center space-x-1 px-3 py-1.5 text-sm border border-red-300 text-red-700 rounded hover:bg-red-50 disabled:opacity-50"
      title="Delete all failed/cancelled jobs and their files"
    >
      {cleanupRunning ? (
        <Loader2 className="w-4 h-4 animate-spin" />
      ) : (
        <Trash2 className="w-4 h-4" />
      )}
      <span>Clean Up Failed</span>
    </button>
  </div>
</div>

{cleanupResult && (
  <div className="mb-3 px-3 py-2 text-sm bg-blue-50 border border-blue-200 text-blue-800 rounded">
    {cleanupResult}
  </div>
)}
      {/* Folder List with Details */}
      {folders.length > 0 && (
        <div className="border border-gray-200 rounded-lg overflow-hidden">
          <div className="bg-gray-50 px-4 py-2 border-b border-gray-200">
            <span className="text-sm font-medium text-gray-700">
              Available Result Folders ({folders.length})
            </span>
          </div>
          <div className="max-h-64 overflow-y-auto">
            {folders.map((folder) => (
              <div
                key={folder.name}
                onClick={() => setSelectedFolder(folder.name)}
                className={`flex items-center justify-between px-4 py-3 cursor-pointer border-b border-gray-100 last:border-b-0 transition-colors ${
                  selectedFolder === folder.name
                    ? 'bg-green-50 border-l-4 border-l-green-500'
                    : 'hover:bg-gray-50'
                }`}
              > 
              <div className="text-xs text-gray-500 flex items-center gap-2">
  {folder.job_status && (
    <span className={`px-1.5 py-0.5 rounded font-medium ${
      folder.job_status === 'COMPLETED' ? 'bg-green-100 text-green-700' :
      folder.job_status === 'FAILED'    ? 'bg-red-100 text-red-700' :
      folder.job_status === 'RUNNING'   ? 'bg-blue-100 text-blue-700' :
                                          'bg-gray-100 text-gray-700'
    }`}>
      {folder.job_status}
    </span>
  )}
  {folder.has_results_json && <span className="text-purple-600">✓ wf-vera</span>}
  {folder.has_report && <span className="text-green-600">✓ Report</span>}
  {folder.has_lca && <span className="text-blue-600">✓ LCA</span>}
</div>
                <div className="flex items-center space-x-3">
                  <FolderOpen className={`w-5 h-5 ${selectedFolder === folder.name ? 'text-green-600' : 'text-gray-400'}`} />
                  <div>
                    <div className="font-medium text-gray-800">{folder.name}</div>
                    <div className="text-xs text-gray-500">
					   {folder.has_results_json && <span className="text-purple-600 mr-2">✓ wf-vera</span>}
					   {folder.has_report && <span className="text-green-600 mr-2">✓ Report</span>}
					   {folder.has_lca && <span className="text-blue-600 mr-2">✓ LCA</span>}
					   {!folder.has_results_json && !folder.has_report && !folder.has_lca && (
						 <span className="text-gray-400">No results</span>
					   )}
                    </div>
                  </div>
                </div>
                <div className="text-right text-sm">
                  <div className="text-gray-600">{formatSize(folder.size)}</div>
                  <div className="text-xs text-gray-400">{formatDate(folder.last_modified)}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* No Folders Message */}
      {!loadingFolders && folders.length === 0 && (
        <div className="text-center py-8 text-gray-500 bg-gray-50 rounded-lg">
          <FolderOpen className="w-12 h-12 mx-auto mb-3 text-gray-400" />
          <p>No Vera pipeline results found</p>
          <p className="text-sm mt-1">Run a pipeline first — results will appear here automatically</p>
        </div>
      )}

      {/* Load Button */}
      <div className="flex justify-end">
        <button
          onClick={handleLoadResults}
          disabled={!selectedFolder || loading}
          className={`flex items-center space-x-2 px-6 py-2.5 rounded-lg font-medium transition-colors ${
            !selectedFolder || loading
              ? 'bg-gray-300 text-gray-500 cursor-not-allowed'
              : 'bg-green-600 text-white hover:bg-green-700'
          }`}
        >
          {loading ? (
            <>
              <Loader2 className="w-5 h-5 animate-spin" />
              <span>Loading Results...</span>
            </>
          ) : (
            <>
              <ChevronRight className="w-5 h-5" />
              <span>Load Results</span>
            </>
          )}
        </button>
      </div>

    </div>
  );
};

// ============================================================
// Summary Statistics Component
// ============================================================

interface SummaryStatsProps {
  summary: VeraPipelineResults['summary'];
}

const SummaryStats: React.FC<SummaryStatsProps> = ({ summary }) => {
  const stats = [
    { 
      label: 'Total Contigs', 
      value: summary.totalReads.toLocaleString(),
      color: 'bg-blue-500',
      hint: 'Number of sequences in the taxonomic report: classified (root clade) plus unclassified.'
    },
    { 
      label: 'Classified', 
      value: `${summary.classifiedPercentage.toFixed(1)}%`,
      subValue: `${summary.classifiedReads.toLocaleString()} contigs`,
      color: 'bg-green-500',
      hint: 'Share of sequences assigned to any taxon (the root clade of the report).'
    },
    { 
      label: 'Unclassified', 
      value: `${(100 - summary.classifiedPercentage).toFixed(1)}%`,
      subValue: `${summary.unclassifiedReads.toLocaleString()} contigs`,
      color: 'bg-gray-500',
      hint: 'Share of sequences with no taxonomic assignment.'
    },
    { 
      label: 'Unique Taxa', 
      value: summary.uniqueTaxa.toLocaleString(),
      color: 'bg-purple-500',
      hint: 'Number of taxa with at least one sequence assigned directly to them (taxon count > 0).'
    },
    { 
      label: 'Dominant Domain', 
      value: summary.dominantDomain,
      color: 'bg-indigo-500',
      hint: 'Domain-rank taxon with the largest share of sequences. Viruses may not appear here: in the current NCBI taxonomy they are an acellular root, not a domain.'
    },
    { 
      label: 'Viruses Detected', 
      value: summary.virusesDetected.toLocaleString(),
      color: 'bg-red-500',
      hint: 'Number of sequences assigned to Viruses or any of its descendants (clade count of the Viruses node).'
    },
  ];

  return (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4 mb-6">
      {stats.map((stat, idx) => (
        <div key={idx} className="bg-white rounded-lg shadow p-4 border-l-4" style={{ borderLeftColor: stat.color.replace('bg-', '#') }}>
          <div className={`text-xs font-medium text-gray-500 uppercase tracking-wide`}>
            <HintTooltip text={stat.hint} align={idx === stats.length - 1 ? 'right' : 'left'}>
              {stat.label}
            </HintTooltip>
          </div>
          <div className="mt-1 text-xl font-bold text-gray-900">{stat.value}</div>
          {stat.subValue && (
            <div className="text-xs text-gray-500">{stat.subValue}</div>
          )}
        </div>
      ))}
    </div>
  );
};

// ============================================================
// Rank Filter Component
// ============================================================

const TAXONOMIC_RANKS = [
  { value: 'all', label: 'All Ranks' },
  { value: 'domain', label: 'Domain' },
  { value: 'kingdom', label: 'Kingdom' },
  { value: 'phylum', label: 'Phylum' },
  { value: 'class', label: 'Class' },
  { value: 'order', label: 'Order' },
  { value: 'family', label: 'Family' },
  { value: 'genus', label: 'Genus' },
  { value: 'species', label: 'Species' },
];

interface RankFilterProps {
  selectedRank: string;
  onRankChange: (rank: string) => void;
  minPercentage: number;
  onMinPercentageChange: (value: number) => void;
}

const RankFilter: React.FC<RankFilterProps> = ({ 
  selectedRank, 
  onRankChange,
  minPercentage,
  onMinPercentageChange
}) => {
  return (
    <div className="flex flex-wrap items-center gap-4 mb-4 p-4 bg-gray-50 rounded-lg">
      <div className="flex items-center space-x-2">
        <Filter className="w-4 h-4 text-gray-500" />
        <span className="text-sm font-medium text-gray-700">Filter:</span>
      </div>
      
      <div className="flex items-center space-x-2">
        <label className="text-sm text-gray-600">Rank:</label>
        <select
          value={selectedRank}
          onChange={(e) => onRankChange(e.target.value)}
          className="border border-gray-300 rounded px-3 py-1.5 text-sm focus:outline-none focus:border-green-500"
        >
          {TAXONOMIC_RANKS.map(rank => (
            <option key={rank.value} value={rank.value}>{rank.label}</option>
          ))}
        </select>
      </div>
      
      <div className="flex items-center space-x-2">
        <label className="text-sm text-gray-600">Min %:</label>
        <input
          type="number"
          min="0"
          max="100"
          step="0.1"
          value={minPercentage}
          onChange={(e) => onMinPercentageChange(parseFloat(e.target.value) || 0)}
          className="border border-gray-300 rounded px-3 py-1.5 text-sm w-20 focus:outline-none focus:border-green-500"
        />
      </div>
    </div>
  );
};

// ============================================================
// Main Results Component
// ============================================================

type TabType = 'tree' | 'sunburst' | 'report' | 'lca' | 'coverage' | 'host';

const Results: React.FC = () => {
  // State
  const [results, setResults] = useState<VeraPipelineResults | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<TabType>('tree');
  const [error, setError] = useState<string | null>(null);
  const [selectedRank, setSelectedRank] = useState('all');
  const [minPercentage, setMinPercentage] = useState(0);
  const [currentFolder, setCurrentFolder] = useState<{ bucket: string; folder: string } | null>(null);
  // LCA file the table came from: tells the backend which sample's assembly to use
  const [lcaPath, setLcaPath] = useState<string | null>(null);
  const [sampleNames, setSampleNames] = useState<string[]>([]);
  const [downloading, setDownloading] = useState(false);
  // Handle folder selection from MinIO
const handleFolderSelect = useCallback(async (bucket: string, folder: string) => {
  setLoading(true);
  setError(null);
  
  try {
    const response = await fetch(
      `${API_BASE_URL}/api/v1/storage/vera-results/${bucket}/${folder}`
    );
    
    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.detail || 'Failed to fetch results');
    }
    
    const data = await response.json();
    setLcaPath(data.lca_path ?? null);

    let krakenReport: KrakenReportEntry[] = [];
    let lcaResults: LcaEntry[] = [];
    
    if (data.format === 'wf-vera' && data.results_json) {
      // ── New wf-vera format ─────────────────────────────────
      const parsed = parseWfVeraResults(data.results_json);
      krakenReport = parsed.krakenReport;
      lcaResults = parsed.lcaResults;
    } else {
      // ── Legacy format ──────────────────────────────────────
      if (data.report_content) {
        krakenReport = parseKrakenReport(data.report_content);
      }
      if (data.lca_content) {
        lcaResults = parseLcaResults(data.lca_content);
      }
    }
    
    if (krakenReport.length === 0 && lcaResults.length === 0) {
      throw new Error('No valid data found in the selected folder');
    }
    
	const taxonomyTree = buildTaxonomyTree(krakenReport);
    const summary = calculateSummary(krakenReport, lcaResults);
    const coverage = parseCoverageFromResults(data.results_json);
    const hostRemoval = parseHostRemovalFromResults(data.results_json);

    setResults({
      krakenReport,
      lcaResults,
      taxonomyTree,
      summary,
      coverage,
      hostRemoval,
    });
    
    setCurrentFolder({ bucket, folder });
    setSampleNames(extractSampleNames(data.results_json));

  } catch (err: any) {
    setError(err.message || 'Failed to load results');
    setResults(null);
    setSampleNames([]);
  } finally {
    setLoading(false);
  }
}, []);


  // Filter data based on rank and percentage
  const filteredReport = useMemo(() => {
    if (!results) return [];
    
    return results.krakenReport.filter(entry => {
      const rankMatch = selectedRank === 'all' || entry.rank === selectedRank;
      const percentageMatch = entry.percentage >= minPercentage;
      return rankMatch && percentageMatch;
    });
  }, [results, selectedRank, minPercentage]);

  const filteredTree = useMemo(() => {
    if (!results) return null;
    
    const filterNode = (node: TaxonomyNode): TaxonomyNode | null => {
      if (node.percentage < minPercentage && node.id !== 'root') return null;
      
      const filteredChildren = node.children
        .map(child => filterNode(child))
        .filter((child): child is TaxonomyNode => child !== null);
      
      return { ...node, children: filteredChildren };
    };
    
    return filterNode(results.taxonomyTree);
  }, [results, minPercentage]);

  // Export handlers
  const handleExportJSON = useCallback(() => {
    if (!results) return;
    
    const blob = new Blob([JSON.stringify(results, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vera_results_${currentFolder?.folder || 'export'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [results, currentFolder]);

  const handleDownloadArchive = useCallback(async () => {
    if (!currentFolder || downloading) return;
    setDownloading(true);
    setError(null);
    try {
      const res = await fetch(
        `${API_BASE_URL}/api/v1/storage/vera-archive/${currentFolder.bucket}/${currentFolder.folder}`
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(typeof err.detail === 'string' ? err.detail : `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `wf_vera_results_${currentFolder.folder}.tar.gz`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e: any) {
      setError(e?.message || 'Download failed');
    } finally {
      setDownloading(false);
    }
  }, [currentFolder, downloading]);

  const handleExportCSV = useCallback(() => {
    if (!results) return;
    
    const headers = ['Percentage', 'Clade Counts', 'Taxon Counts', 'Rank', 'Tax ID', 'Name'];
    const rows = results.krakenReport.map(e => 
      [e.percentage, e.cladeCounts, e.taxonCounts, e.rank, e.taxId, e.name].join(',')
    );
    
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vera_taxonomy_report_${currentFolder?.folder || 'export'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [results, currentFolder]);

  // Clear results
  const handleClearResults = useCallback(() => {
    setResults(null);
    setCurrentFolder(null);
    setError(null);
    setLcaPath(null);
  }, []);

  // Tab configuration
  const tabs: { id: TabType; label: string; icon: React.ReactNode }[] = [
    { id: 'tree', label: 'Taxonomic Tree', icon: <TreeDeciduous className="w-4 h-4" /> },
    { id: 'sunburst', label: 'Sunburst Chart', icon: <PieChart className="w-4 h-4" /> },
    { id: 'report', label: 'Report Table', icon: <Table className="w-4 h-4" /> },
    { id: 'lca', label: 'LCA Results', icon: <FileText className="w-4 h-4" /> },
	{ id: 'coverage', label: 'Contig Coverage', icon: <Activity className="w-4 h-4" /> },
    { id: 'host', label: 'Host Removal', icon: <Shield className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-screen bg-gradient-to-br from-green-50 to-green-100 py-8">
      <div className="max-w-7xl mx-auto px-4">
        <div className="bg-white rounded-lg shadow-lg p-6">
          {/* Header */}
          <div className="flex items-center justify-between mb-6">
            <div>
              <h2 className="text-3xl font-bold text-gray-900">Vera Pipeline Results</h2>
              <p className="text-gray-600 mt-1">Taxonomic classification and phylogenetic analysis</p>
            </div>
            {results && (
              <div className="flex space-x-2">
                <button
                  onClick={handleDownloadArchive}
                  disabled={downloading || !currentFolder}
                  className="flex items-center px-4 py-2 border border-gray-300 rounded-lg text-gray-700 hover:bg-gray-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {downloading ? (
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  ) : (
                    <Archive className="w-4 h-4 mr-2" />
                  )}
                  {downloading ? 'Downloading...' : 'Download Results'}
                </button>
                <button
                  onClick={handleExportCSV}
                  className="flex items-center px-4 py-2 border border-gray-300 rounded-lg text-gray-700 hover:bg-gray-50 transition-colors"
                >
                  <Download className="w-4 h-4 mr-2" />
                  Export CSV
                </button>
                <button
                  onClick={handleExportJSON}
                  className="flex items-center px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors"
                >
                  <Download className="w-4 h-4 mr-2" />
                  Export JSON
                </button>
              </div>
            )}
          </div>

          {/* MinIO Folder Selector - Show when no results */}
          {!results && (
            <div className="mb-8 p-6 bg-gray-50 rounded-lg border border-gray-200">
              <MinioFolderSelector 
                onFolderSelect={handleFolderSelect}
                loading={loading}
              />
            </div>
          )}

          {/* Error Display */}
          {error && (
            <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-lg flex items-center space-x-3">
              <AlertCircle className="w-5 h-5 text-red-500" />
              <span className="text-red-700">{error}</span>
            </div>
          )}

          {/* Results Display */}
          {results && (
            <>
              {/* Summary Statistics */}
              <SummaryStats summary={results.summary} />

              {/* Current Folder Info */}
              {currentFolder && (
                <div className="mb-4 flex items-start justify-between text-sm">
                  <div className="space-y-1 text-gray-600">
                    <div className="flex items-center space-x-2">
                      <FolderOpen className="w-4 h-4 text-green-500" />
                      <span>
                        Loaded from: <span className="font-medium">{currentFolder.bucket}/{currentFolder.folder}</span>
                      </span>
                      <Check className="w-4 h-4 text-green-500" />
                    </div>
                    {sampleNames.length > 0 && (
                      <div className="flex items-start space-x-2">
                        <FileText className="w-4 h-4 text-green-500 mt-0.5 flex-shrink-0" />
                        <span>
                          {sampleNames.length === 1 ? 'Sample:' : 'Samples:'}{' '}
                          <span className="font-medium break-all">{sampleNames.join(', ')}</span>
                        </span>
                      </div>
                    )}
                  </div>
                  <button
                    onClick={handleClearResults}
                    className="text-red-500 hover:text-red-700 underline whitespace-nowrap"
                  >
                    Select Different Results File
                  </button>
                </div>
              )}

              {/* Filter Controls */}
              <RankFilter
                selectedRank={selectedRank}
                onRankChange={setSelectedRank}
                minPercentage={minPercentage}
                onMinPercentageChange={setMinPercentage}
              />

              {/* Tab Navigation */}
              <div className="border-b border-gray-200 mb-6">
                <nav className="flex space-x-8">
                  {tabs.map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() => setActiveTab(tab.id)}
                      className={`flex items-center space-x-2 py-3 px-1 border-b-2 font-medium text-sm transition-colors ${
                        activeTab === tab.id
                          ? 'border-green-600 text-green-600'
                          : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                      }`}
                    >
                      {tab.icon}
                      <span>{tab.label}</span>
                    </button>
                  ))}
                </nav>
              </div>

              {/* Tab Content */}
              <div className="min-h-[600px]">
                {activeTab === 'tree' && filteredTree && (
                  <TaxonomicTree data={filteredTree} />
                )}
                {activeTab === 'sunburst' && results && (
                  <TaxonomySunburst data={results.taxonomyTree} minPercentage={minPercentage} />
                )}
                {activeTab === 'report' && (
                  <KrakenReportTable entries={filteredReport} />
                )}
                {activeTab === 'lca' && (
                  <LcaResultsTable
                    entries={results.lcaResults}
                    source={currentFolder ? { bucket: currentFolder.bucket, folder: currentFolder.folder, hint: lcaPath ?? undefined } : undefined}
                  />
                )}
				{activeTab === 'coverage' && (
                  <ContigCoveragePlot
                    data={results.coverage ?? {}}
                    lcaEntries={results.lcaResults}
                    lcaPath={lcaPath}
                  />
                )}
                {activeTab === 'host' && (
                  <HostRemovalPanel data={results.hostRemoval ?? {}} />
                )}
              </div>
            </>
          )}

          {/* Loading State */}
          {loading && (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="w-8 h-8 animate-spin text-green-600" />
              <span className="ml-3 text-gray-600">Loading results from MinIO...</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};


export default Results;
