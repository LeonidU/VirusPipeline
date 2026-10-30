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
import { useI18n } from '../i18n';
import { fetchReportConfig, makeReport, type ReportConfig } from '../report/buildReport';
import {
  KrakenReportEntry, LcaEntry, TaxonomyNode, VeraPipelineResults,
  parseKrakenReport, parseLcaResults, parseCoverageFromResults, extractSampleNames,
  parseHostRemovalFromResults, buildTaxonomyTree, calculateSummary, parseWfVeraResults,
} from '../utils/veraResults';
import {
  Loader2, Download, TreeDeciduous, Table,
  PieChart, FileText, Filter, AlertCircle, Info,
  FolderOpen, Database, RefreshCw, Check, ChevronRight,
  Trash2, Activity, Shield, Archive, FileBarChart2,
} from 'lucide-react';

export type { KrakenReportEntry, LcaEntry, TaxonomyNode, VeraPipelineResults };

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
  // Raw results.json of the loaded run — the HTML report needs the parts the page does not parse
  const [rawResultsJson, setRawResultsJson] = useState<Record<string, unknown> | null>(null);
  // "Make Report": enabled by REPORTS_ON on the server (null = not yet known)
  const [reportConfig, setReportConfig] = useState<ReportConfig | null>(null);
  const [makingReport, setMakingReport] = useState(false);
  const [reportNote, setReportNote] = useState<string | null>(null);
  const { t, lang } = useI18n();

  useEffect(() => {
    fetchReportConfig(API_BASE_URL).then(setReportConfig);
  }, []);

  const handleMakeReport = useCallback(async () => {
    if (!results || !currentFolder || makingReport) return;
    setMakingReport(true);
    setReportNote(null);
    setError(null);
    try {
      const server = await makeReport({
        apiBase: API_BASE_URL,
        bucket: currentFolder.bucket,
        folder: currentFolder.folder,
        language: lang,
        results,
        resultsJson: rawResultsJson,
        lcaPath,
      });
      if (!server.analysis && server.analysis_error) {
        setReportNote(t('report.llmFailedNote', { error: server.analysis_error }));
      }
    } catch (e: any) {
      setError(t('report.failed', { error: e?.message || 'unknown error' }));
    } finally {
      setMakingReport(false);
    }
  }, [results, currentFolder, makingReport, lang, rawResultsJson, lcaPath, t]);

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
    setRawResultsJson(data.results_json ?? null);
    setReportNote(null);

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
                {reportConfig && (
                  <button
                    onClick={handleMakeReport}
                    disabled={!reportConfig.reports_on || makingReport || !currentFolder}
                    title={reportConfig.reports_on ? t('report.makeHint') : t('report.disabledHint')}
                    className="flex items-center px-4 py-2 border border-purple-300 text-purple-800 bg-purple-50 rounded-lg hover:bg-purple-100 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {makingReport ? (
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    ) : (
                      <FileBarChart2 className="w-4 h-4 mr-2" />
                    )}
                    {makingReport ? t('report.making') : t('report.make')}
                  </button>
                )}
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

          {reportNote && (
            <div className="mb-6 p-4 bg-amber-50 border border-amber-200 rounded-lg flex items-center space-x-3">
              <Info className="w-5 h-5 text-amber-600" />
              <span className="text-amber-800 text-sm">{reportNote}</span>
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
