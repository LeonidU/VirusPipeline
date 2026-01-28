// frontend/src/pages/Results.tsx
import React, { useState, useCallback, useMemo } from 'react';
import { TaxonomicTree } from '../components/monitoring/TaxonomicTree';
import { KrakenReportTable } from '../components/monitoring/KrakenReportTable';
import { LcaResultsTable } from '../components/monitoring/LcaResultsTable';
import { TaxonomySunburst } from '../components/monitoring/TaxonomySunburst';
import api from '../services/api';
import { validators } from '../services/validation';
import { 
  Loader2, Download, Upload, TreeDeciduous, Table, 
  PieChart, FileText, Filter, BarChart3, AlertCircle, Info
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

// ============================================================
// Kraken Report Parser
// ============================================================

function parseKrakenReport(reportText: string): KrakenReportEntry[] {
  const lines = reportText.trim().split('\n');
  const entries: KrakenReportEntry[] = [];

  for (const line of lines) {
    if (!line.trim()) continue;
    
    // Split by tab
    const parts = line.split('\t');
    if (parts.length < 6) continue;

    const [percentage, cladeCounts, taxonCounts, rank, taxId, rawName] = parts;
    
    // Calculate depth from leading spaces in name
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

    // Find parent based on depth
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

  // Find dominant domain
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
// File Upload Component
// ============================================================

interface FileUploadProps {
  label: string;
  onFileContent: (content: string, filename: string) => void;
  accept?: string;
  icon?: React.ReactNode;
}

const FileUpload: React.FC<FileUploadProps> = ({ label, onFileContent, accept = '*', icon }) => {
  const [isDragging, setIsDragging] = useState(false);
  const [filename, setFilename] = useState<string | null>(null);

  const handleFile = useCallback((file: File) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const content = e.target?.result as string;
      onFileContent(content, file.name);
      setFilename(file.name);
    };
    reader.readAsText(file);
  }, [onFileContent]);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  }, [handleFile]);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback(() => {
    setIsDragging(false);
  }, []);

  return (
    <div
      onDrop={handleDrop}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      className={`border-2 border-dashed rounded-lg p-4 text-center transition-colors cursor-pointer ${
        isDragging
          ? 'border-green-500 bg-green-50'
          : filename
          ? 'border-green-300 bg-green-50'
          : 'border-gray-300 hover:border-green-400'
      }`}
    >
      <input
        type="file"
        accept={accept}
        onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0])}
        className="hidden"
        id={`file-${label}`}
      />
      <label htmlFor={`file-${label}`} className="cursor-pointer">
        <div className="flex flex-col items-center space-y-2">
          {icon || <Upload className="w-8 h-8 text-gray-400" />}
          <span className="text-sm font-medium text-gray-700">{label}</span>
          {filename ? (
            <span className="text-xs text-green-600 font-medium">{filename}</span>
          ) : (
            <span className="text-xs text-gray-500">Drop file or click to upload</span>
          )}
        </div>
      </label>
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
  const [reportFilename, setReportFilename] = useState<string | null>(null);
  const [lcaFilename, setLcaFilename] = useState<string | null>(null);

  // Handle Kraken report upload
  const handleReportUpload = useCallback((content: string, filename: string) => {
    try {
      const krakenReport = parseKrakenReport(content);
      setReportFilename(filename);
      
      setResults(prev => {
        const lcaResults = prev?.lcaResults || [];
        const taxonomyTree = buildTaxonomyTree(krakenReport);
        const summary = calculateSummary(krakenReport, lcaResults);
        
        return {
          krakenReport,
          lcaResults,
          taxonomyTree,
          summary
        };
      });
      setError(null);
    } catch (e) {
      setError('Failed to parse Kraken report file');
    }
  }, []);

  // Handle LCA results upload
  const handleLcaUpload = useCallback((content: string, filename: string) => {
    try {
      const lcaResults = parseLcaResults(content);
      setLcaFilename(filename);
      
      setResults(prev => {
        if (!prev) {
          return {
            krakenReport: [],
            lcaResults,
            taxonomyTree: { id: 'root', name: 'root', taxId: 0, rank: 'root', percentage: 0, cladeCounts: 0, taxonCounts: 0, children: [], depth: -1 },
            summary: {
              totalReads: 0,
              classifiedReads: 0,
              unclassifiedReads: 0,
              classifiedPercentage: 0,
              uniqueTaxa: 0,
              dominantDomain: 'Unknown',
              virusesDetected: 0
            }
          };
        }
        
        return {
          ...prev,
          lcaResults,
          summary: calculateSummary(prev.krakenReport, lcaResults)
        };
      });
      setError(null);
    } catch (e) {
      setError('Failed to parse LCA results file');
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
    
    // For tree view, we need to maintain hierarchy but can filter by percentage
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
    a.download = 'vera_results.json';
    a.click();
    URL.revokeObjectURL(url);
  }, [results]);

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
    a.download = 'vera_taxonomy_report.csv';
    a.click();
    URL.revokeObjectURL(url);
  }, [results]);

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

          {/* File Upload Section */}
          {!results && (
            <div className="mb-8">
              <div className="flex items-center space-x-2 mb-4">
                <Info className="w-5 h-5 text-blue-500" />
                <span className="text-sm text-gray-600">
                  Upload Vera pipeline output files to visualize taxonomic classification results
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <FileUpload
                  label="Kraken Report File"
                  onFileContent={handleReportUpload}
                  accept=".txt,.report,.tsv"
                  icon={<BarChart3 className="w-8 h-8 text-green-500" />}
                />
                <FileUpload
                  label="LCA Results File (Optional)"
                  onFileContent={handleLcaUpload}
                  accept=".tsv,.txt"
                  icon={<FileText className="w-8 h-8 text-blue-500" />}
                />
              </div>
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

              {/* Loaded Files Info */}
              <div className="mb-4 flex items-center space-x-4 text-sm text-gray-600">
                {reportFilename && (
                  <span className="flex items-center">
                    <FileText className="w-4 h-4 mr-1 text-green-500" />
                    Report: <span className="font-medium ml-1">{reportFilename}</span>
                  </span>
                )}
                {lcaFilename && (
                  <span className="flex items-center">
                    <FileText className="w-4 h-4 mr-1 text-blue-500" />
                    LCA: <span className="font-medium ml-1">{lcaFilename}</span>
                  </span>
                )}
                <button
                  onClick={() => {
                    setResults(null);
                    setReportFilename(null);
                    setLcaFilename(null);
                  }}
                  className="text-red-500 hover:text-red-700 underline"
                >
                  Clear & Upload New
                </button>
              </div>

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
              <span className="ml-3 text-gray-600">Loading results...</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default Results;
