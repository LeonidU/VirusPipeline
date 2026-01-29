// frontend/src/pages/Results.tsx
import React, { useState, useCallback, useMemo, useEffect } from 'react';
import { TaxonomicTree } from '../components/monitoring/TaxonomicTree';
import { KrakenReportTable } from '../components/monitoring/KrakenReportTable';
import { LcaResultsTable } from '../components/monitoring/LcaResultsTable';
import { TaxonomySunburst } from '../components/monitoring/TaxonomySunburst';
import api from '../services/api';
import { 
  Loader2, Download, TreeDeciduous, Table, 
  PieChart, FileText, Filter, AlertCircle, Info,
  FolderOpen, Database, RefreshCw, Check, ChevronRight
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
}

// MinIO Folder Types
interface FolderInfo {
  name: string;
  path: string;
  has_report: boolean;
  has_lca: boolean;
  size?: number;
  last_modified?: string;
}

interface BucketInfo {
  name: string;
  creation_date: string;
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

    const [sequenceId, taxId, rank, taxonName, lineage = ''] = parts;

    entries.push({
      sequenceId: sequenceId.trim(),
      taxId: parseInt(taxId),
      rank: rank.trim(),
      taxonName: taxonName.trim(),
      lineage: lineage.trim()
    });
  }

  return entries;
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

// ============================================================
// API URL Helper
// ============================================================

// Get the API base URL - works in both dev (Vite proxy) and production (Docker)
const getApiBaseUrl = (): string => {
  // Check for Vite environment variable
  if (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_URL) {
    return import.meta.env.VITE_API_URL;
  }
  // Check for React environment variable
  if (typeof process !== 'undefined' && process.env?.REACT_APP_API_URL) {
    return process.env.REACT_APP_API_URL;
  }
  // Default: use relative URL for Vite dev proxy, or same-origin for production
  // If running on port 3000 (dev), use backend directly
  if (typeof window !== 'undefined' && window.location.port === '3000') {
    return 'http://localhost:8000';
  }
  // Production: assume API is on same host or use backend service name
  return 'http://localhost:8000';
};

const API_BASE_URL = getApiBaseUrl();

// ============================================================
// MinIO Folder Selector Component
// ============================================================

interface MinioFolderSelectorProps {
  onFolderSelect: (bucket: string, folder: string) => void;
  loading: boolean;
}

const MinioFolderSelector: React.FC<MinioFolderSelectorProps> = ({ onFolderSelect, loading }) => {
  const [buckets, setBuckets] = useState<BucketInfo[]>([]);
  const [selectedBucket, setSelectedBucket] = useState<string>('');
  const [folders, setFolders] = useState<FolderInfo[]>([]);
  const [selectedFolder, setSelectedFolder] = useState<string>('');
  const [loadingBuckets, setLoadingBuckets] = useState(false);
  const [loadingFolders, setLoadingFolders] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fetch buckets on mount
  useEffect(() => {
    fetchBuckets();
  }, []);

  // Fetch folders when bucket changes
  useEffect(() => {
    if (selectedBucket) {
      fetchFolders(selectedBucket);
    } else {
      setFolders([]);
    }
  }, [selectedBucket]);

  const fetchBuckets = async () => {
    setLoadingBuckets(true);
    setError(null);
    try {
      const response = await fetch(`${API_BASE_URL}/api/v1/storage/buckets`);
      if (!response.ok) throw new Error('Failed to fetch buckets');
      const data = await response.json();
      setBuckets(data.buckets || []);
      
      // Auto-select first bucket or common ones
      if (data.buckets?.length > 0) {
        const defaultBucket = data.buckets.find((b: BucketInfo) => 
          b.name === 'pipeline-outputs' || b.name === 'vera-results' || b.name === 'pipeline-data'
        ) || data.buckets[0];
        setSelectedBucket(defaultBucket.name);
      }
    } catch (err: any) {
      setError(err.message || 'Failed to connect to storage');
    } finally {
      setLoadingBuckets(false);
    }
  };

  const fetchFolders = async (bucket: string) => {
    setLoadingFolders(true);
    setError(null);
    setSelectedFolder('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/v1/storage/folders/${bucket}`);
      if (!response.ok) throw new Error('Failed to fetch folders');
      const data = await response.json();
      setFolders(data.folders || []);
    } catch (err: any) {
      setError(err.message || 'Failed to list folders');
    } finally {
      setLoadingFolders(false);
    }
  };

  const handleLoadResults = () => {
    if (selectedBucket && selectedFolder) {
      onFolderSelect(selectedBucket, selectedFolder);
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
      <div className="flex items-center space-x-2 mb-4">
        <Database className="w-5 h-5 text-green-600" />
        <span className="text-lg font-medium text-gray-800">Select Results from MinIO Storage</span>
      </div>

      {/* Error Display */}
      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg flex items-center space-x-2">
          <AlertCircle className="w-5 h-5 text-red-500 flex-shrink-0" />
          <span className="text-red-700 text-sm">{error}</span>
          <button 
            onClick={fetchBuckets}
            className="ml-auto text-red-600 hover:text-red-800 text-sm underline"
          >
            Retry
          </button>
        </div>
      )}

      {/* Bucket Selector */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-2">
            S3 Bucket
          </label>
          <div className="flex space-x-2">
            <select
              value={selectedBucket}
              onChange={(e) => setSelectedBucket(e.target.value)}
              disabled={loadingBuckets}
              className="flex-1 border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:border-green-500 disabled:bg-gray-100"
            >
              <option value="">Select a bucket...</option>
              {buckets.map((bucket) => (
                <option key={bucket.name} value={bucket.name}>
                  {bucket.name}
                </option>
              ))}
            </select>
            <button
              onClick={fetchBuckets}
              disabled={loadingBuckets}
              className="p-2 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors disabled:opacity-50"
              title="Refresh buckets"
            >
              <RefreshCw className={`w-5 h-5 text-gray-600 ${loadingBuckets ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-2">
            Results Folder
          </label>
          <div className="flex space-x-2">
            <select
              value={selectedFolder}
              onChange={(e) => setSelectedFolder(e.target.value)}
              disabled={!selectedBucket || loadingFolders}
              className="flex-1 border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:border-green-500 disabled:bg-gray-100"
            >
              <option value="">Select a folder...</option>
              {folders.map((folder) => (
                <option key={folder.name} value={folder.name}>
                  {folder.name} {folder.has_report && folder.has_lca ? '✓' : folder.has_report ? '(report only)' : '(lca only)'}
                </option>
              ))}
            </select>
            <button
              onClick={() => selectedBucket && fetchFolders(selectedBucket)}
              disabled={!selectedBucket || loadingFolders}
              className="p-2 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors disabled:opacity-50"
              title="Refresh folders"
            >
              <RefreshCw className={`w-5 h-5 text-gray-600 ${loadingFolders ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </div>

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
                <div className="flex items-center space-x-3">
                  <FolderOpen className={`w-5 h-5 ${selectedFolder === folder.name ? 'text-green-600' : 'text-gray-400'}`} />
                  <div>
                    <div className="font-medium text-gray-800">{folder.name}</div>
                    <div className="text-xs text-gray-500">
                      {folder.has_report && <span className="text-green-600 mr-2">✓ Report</span>}
                      {folder.has_lca && <span className="text-blue-600">✓ LCA</span>}
                      {!folder.has_report && !folder.has_lca && <span className="text-gray-400">No results</span>}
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
      {selectedBucket && !loadingFolders && folders.length === 0 && (
        <div className="text-center py-8 text-gray-500 bg-gray-50 rounded-lg">
          <FolderOpen className="w-12 h-12 mx-auto mb-3 text-gray-400" />
          <p>No Vera pipeline results found in this bucket</p>
          <p className="text-sm mt-1">Results should contain sample1_report and sample1_lca.tsv files</p>
        </div>
      )}

      {/* Load Button */}
      <div className="flex justify-end">
        <button
          onClick={handleLoadResults}
          disabled={!selectedBucket || !selectedFolder || loading}
          className={`flex items-center space-x-2 px-6 py-2.5 rounded-lg font-medium transition-colors ${
            !selectedBucket || !selectedFolder || loading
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

      {/* Connection Info */}
      <div className="text-xs text-gray-400 flex items-center space-x-1">
        <Info className="w-3 h-3" />
        <span>Connected to MinIO at port 9001</span>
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
      label: 'Total Reads', 
      value: summary.totalReads.toLocaleString(),
      color: 'bg-blue-500'
    },
    { 
      label: 'Classified', 
      value: `${summary.classifiedPercentage.toFixed(1)}%`,
      subValue: `${summary.classifiedReads.toLocaleString()} reads`,
      color: 'bg-green-500'
    },
    { 
      label: 'Unclassified', 
      value: `${(100 - summary.classifiedPercentage).toFixed(1)}%`,
      subValue: `${summary.unclassifiedReads.toLocaleString()} reads`,
      color: 'bg-gray-500'
    },
    { 
      label: 'Unique Taxa', 
      value: summary.uniqueTaxa.toLocaleString(),
      color: 'bg-purple-500'
    },
    { 
      label: 'Dominant Domain', 
      value: summary.dominantDomain,
      color: 'bg-indigo-500'
    },
    { 
      label: 'Viruses Detected', 
      value: summary.virusesDetected.toLocaleString(),
      color: 'bg-red-500'
    },
  ];

  return (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4 mb-6">
      {stats.map((stat, idx) => (
        <div key={idx} className="bg-white rounded-lg shadow p-4 border-l-4" style={{ borderLeftColor: stat.color.replace('bg-', '#') }}>
          <div className={`text-xs font-medium text-gray-500 uppercase tracking-wide`}>
            {stat.label}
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

type TabType = 'tree' | 'sunburst' | 'report' | 'lca';

const Results: React.FC = () => {
  // State
  const [results, setResults] = useState<VeraPipelineResults | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<TabType>('tree');
  const [error, setError] = useState<string | null>(null);
  const [selectedRank, setSelectedRank] = useState('all');
  const [minPercentage, setMinPercentage] = useState(0);
  const [currentFolder, setCurrentFolder] = useState<{ bucket: string; folder: string } | null>(null);

  // Handle folder selection from MinIO
  const handleFolderSelect = useCallback(async (bucket: string, folder: string) => {
    setLoading(true);
    setError(null);
    
    try {
      const response = await fetch(`${API_BASE_URL}/api/v1/storage/vera-results/${bucket}/${folder}`);
      
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.detail || 'Failed to fetch results');
      }
      
      const data = await response.json();
      
      let krakenReport: KrakenReportEntry[] = [];
      let lcaResults: LcaEntry[] = [];
      
      if (data.report_content) {
        krakenReport = parseKrakenReport(data.report_content);
      }
      
      if (data.lca_content) {
        lcaResults = parseLcaResults(data.lca_content);
      }
      
      if (krakenReport.length === 0 && lcaResults.length === 0) {
        throw new Error('No valid data found in the selected folder');
      }
      
      const taxonomyTree = buildTaxonomyTree(krakenReport);
      const summary = calculateSummary(krakenReport, lcaResults);
      
      setResults({
        krakenReport,
        lcaResults,
        taxonomyTree,
        summary
      });
      
      setCurrentFolder({ bucket, folder });
      
    } catch (err: any) {
      setError(err.message || 'Failed to load results');
      setResults(null);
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
  }, []);

  // Tab configuration
  const tabs: { id: TabType; label: string; icon: React.ReactNode }[] = [
    { id: 'tree', label: 'Taxonomic Tree', icon: <TreeDeciduous className="w-4 h-4" /> },
    { id: 'sunburst', label: 'Sunburst Chart', icon: <PieChart className="w-4 h-4" /> },
    { id: 'report', label: 'Report Table', icon: <Table className="w-4 h-4" /> },
    { id: 'lca', label: 'LCA Results', icon: <FileText className="w-4 h-4" /> },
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
                <div className="mb-4 flex items-center justify-between text-sm">
                  <div className="flex items-center space-x-2 text-gray-600">
                    <FolderOpen className="w-4 h-4 text-green-500" />
                    <span>
                      Loaded from: <span className="font-medium">{currentFolder.bucket}/{currentFolder.folder}</span>
                    </span>
                    <Check className="w-4 h-4 text-green-500" />
                  </div>
                  <button
                    onClick={handleClearResults}
                    className="text-red-500 hover:text-red-700 underline"
                  >
                    Select Different Folder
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
                  <LcaResultsTable entries={results.lcaResults} />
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
