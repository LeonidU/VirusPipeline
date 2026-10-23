// frontend/src/components/monitoring/LcaResultsTable.tsx
import React, { useState, useMemo } from 'react';
import { 
  Search, ChevronLeft, ChevronRight, ArrowUpDown, ChevronUp, ChevronDown,
  FileText, ExternalLink, Copy, Check, Filter
} from 'lucide-react';
import { HintTooltip } from '../common/HintTooltip';
// ============================================================
// Types
// ============================================================
import { ContigFastaButton, ContigSource, hasContig } from './ContigFastaButton';

interface LcaResultsTableProps {
  entries: LcaEntry[];
  source?: ContigSource;
}



export interface LcaEntry {
  sequenceId: string;
  taxId: number;
  rank: string;
  taxonName: string;
  lineage: string;
  fullLineage?: string;
}

interface LcaResultsTableProps {
  entries: LcaEntry[];
}

type SortField = 'sequenceId' | 'taxId' | 'rank' | 'taxonName';
type SortDirection = 'asc' | 'desc';

// ============================================================
// Color Palette for Ranks
// ============================================================

const RANK_COLORS: Record<string, string> = {
  'domain': 'bg-red-100 text-red-800',
  'kingdom': 'bg-orange-100 text-orange-800',
  'phylum': 'bg-amber-100 text-amber-800',
  'class': 'bg-yellow-100 text-yellow-800',
  'order': 'bg-lime-100 text-lime-800',
  'family': 'bg-green-100 text-green-800',
  'genus': 'bg-teal-100 text-teal-800',
  'species': 'bg-cyan-100 text-cyan-800',
  'subspecies': 'bg-blue-100 text-blue-800',
  'strain': 'bg-purple-100 text-purple-800',
  'no rank': 'bg-gray-100 text-gray-800',
  'unclassified': 'bg-slate-100 text-slate-800',
  'clade': 'bg-pink-100 text-pink-800',
  'cellular root': 'bg-indigo-100 text-indigo-800',
  'superorder': 'bg-emerald-100 text-emerald-800',
  'suborder': 'bg-sky-100 text-sky-800',
  'infraorder': 'bg-violet-100 text-violet-800',
  'parvorder': 'bg-fuchsia-100 text-fuchsia-800',
  'superfamily': 'bg-rose-100 text-rose-800',
  'subfamily': 'bg-pink-100 text-pink-800',
};

const LCA_HEADER_HINTS = {
  sequenceId:
    'Contig (or ORF fragment) identifier from the SPAdes assembly. Length and Cov are the contig length and k-mer coverage reported by SPAdes; Pos is the ORF position within the contig for protein-level hits.',
  classification:
    'Lowest common ancestor (LCA) of all database hits for this sequence, assigned by MMseqs2 taxonomy. "unclassified" means no hit passed the search thresholds.',
  rank:
    'Taxonomic rank of the assigned LCA (species, genus, family…). A high rank such as order or "no rank" means the hits disagree or the sequence is divergent from known references.',
  lineage:
    'Path from the top-level taxon down to the LCA at the ranks superkingdom › order › family › genus. Ranks that are missing in the NCBI taxonomy are hidden.',
  taxId: 'NCBI Taxonomy identifier of the assigned taxon; 0 means unclassified.',
};

const getRankBadgeClass = (rank: string): string => {
  return RANK_COLORS[rank.toLowerCase()] || RANK_COLORS['no rank'];
};

// ============================================================
// Sequence ID Parser
// ============================================================

interface ParsedSequenceId {
  node: string;
  length: number;
  coverage: number;
  frame: number;
  begin: number;
  end: number;
}

const parseSequenceId = (seqId: string): ParsedSequenceId | null => {
  // Format: NODE_3_length_5771_cov_3.982438_frame=1_begin=3211_end=3408
  const match = seqId.match(/NODE_(\d+)_length_(\d+)_cov_([\d.]+)_frame=(\d)_begin=(\d+)_end=(\d+)/);
  
  if (match) {
    return {
      node: `NODE_${match[1]}`,
      length: parseInt(match[2]),
      coverage: parseFloat(match[3]),
      frame: parseInt(match[4]),
      begin: parseInt(match[5]),
      end: parseInt(match[6]),
    };
  }
  
  return null;
};

// ============================================================
// Viral check
// ============================================================

const VIRUSES_TAXID = 10239;

// full_lineage items look like "-_Viruses" / "g_Enterovirus"; the 4-rank lineage
// has bare names ("Viruses;Picornavirales;..."), but its first field is "unknown"
// since the 2025 NCBI taxonomy update, so full_lineage is checked first.
export const isViralEntry = (e: LcaEntry): boolean => {
  if (e.taxId === VIRUSES_TAXID) return true;
  for (const lin of [e.fullLineage, e.lineage]) {
    if (!lin) continue;
    for (const item of lin.split(';')) {
      const i = item.indexOf('_');
      const name = (i >= 0 ? item.slice(i + 1) : item).trim();
      if (name === 'Viruses') return true;
    }
  }
  return false;
};

// ============================================================
// Copy Button Component
// ============================================================

const CopyButton: React.FC<{ text: string }> = ({ text }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <button
      onClick={handleCopy}
      className="p-1 text-gray-400 hover:text-gray-600 transition-colors"
      title="Copy sequence ID"
    >
      {copied ? <Check className="w-4 h-4 text-green-500" /> : <Copy className="w-4 h-4" />}
    </button>
  );
};

// ============================================================
// Lineage Display Component
// ============================================================

const LineageDisplay: React.FC<{ lineage: string }> = ({ lineage }) => {
  if (!lineage || lineage === 'unknown' || lineage === '') {
    return <span className="text-gray-400 italic">No lineage data</span>;
  }

  const parts = lineage.split(';').filter(p => p && p !== 'unknown' && !p.startsWith('uc_'));
  
  if (parts.length === 0) {
    return <span className="text-gray-400 italic">No lineage data</span>;
  }

  return (
    <div className="flex flex-wrap gap-1">
      {parts.map((part, idx) => (
        <React.Fragment key={idx}>
          {idx > 0 && <span className="text-gray-400">›</span>}
          <span className="text-xs text-gray-600">{part}</span>
        </React.Fragment>
      ))}
    </div>
  );
};

// ============================================================
// Statistics Summary Component
// ============================================================

interface StatsSummaryProps {
  entries: LcaEntry[];
}

const StatsSummary: React.FC<StatsSummaryProps> = ({ entries }) => {
  const stats = useMemo(() => {
    const total = entries.length;
    const classified = entries.filter(e => e.taxId !== 0).length;
    const unclassified = total - classified;
    
    // Count by rank
    const rankCounts: Record<string, number> = {};
    entries.forEach(e => {
      const rank = e.rank || 'unknown';
      rankCounts[rank] = (rankCounts[rank] || 0) + 1;
    });

    // Top taxa
    const taxaCounts: Record<string, number> = {};
    entries.filter(e => e.taxId !== 0).forEach(e => {
      const key = e.taxonName;
      taxaCounts[key] = (taxaCounts[key] || 0) + 1;
    });
    const topTaxa = Object.entries(taxaCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);

    return {
      total,
      classified,
      unclassified,
      classificationRate: total > 0 ? (classified / total) * 100 : 0,
      rankCounts,
      topTaxa,
    };
  }, [entries]);

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6 p-4 bg-gray-50 rounded-lg">
      <div>
        <div className="text-sm text-gray-500">Total Assembled Contigs</div>
        <div className="text-2xl font-bold text-gray-900">{stats.total.toLocaleString()}</div>
      </div>
      <div>
        <div className="text-sm text-gray-500">Classified</div>
        <div className="text-2xl font-bold text-green-600">
          {stats.classified.toLocaleString()}
          <span className="text-sm font-normal text-gray-500 ml-2">
            ({stats.classificationRate.toFixed(1)}%)
          </span>
        </div>
      </div>
      <div>
        <div className="text-sm text-gray-500">Unclassified</div>
        <div className="text-2xl font-bold text-gray-500">{stats.unclassified.toLocaleString()}</div>
      </div>
    </div>
  );
};

// ============================================================
// Main LcaResultsTable Component
// ============================================================

export const LcaResultsTable: React.FC<LcaResultsTableProps> = ({ entries, source }) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [sortField, setSortField] = useState<SortField>('sequenceId');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [showOnlyClassified, setShowOnlyClassified] = useState(false);
  const [showOnlyViral, setShowOnlyViral] = useState(false);

  // Filter entries
  const filteredEntries = useMemo(() => {
    let result = entries;
    
    if (showOnlyClassified) {
      result = result.filter(e => e.taxId !== 0);
    }
    if (showOnlyViral) {
      result = result.filter(isViralEntry);
    }    
    if (searchTerm) {
      const term = searchTerm.toLowerCase();
      result = result.filter(entry => 
        entry.sequenceId.toLowerCase().includes(term) ||
        entry.taxonName.toLowerCase().includes(term) ||
        entry.rank.toLowerCase().includes(term) ||
        entry.taxId.toString().includes(term) ||
        entry.lineage.toLowerCase().includes(term)
      );
    }
    
    return result;
    }, [entries, searchTerm, showOnlyClassified, showOnlyViral]);

  // Sort entries
  const sortedEntries = useMemo(() => {
    return [...filteredEntries].sort((a, b) => {
      let comparison = 0;
      
      switch (sortField) {
        case 'sequenceId':
          comparison = a.sequenceId.localeCompare(b.sequenceId);
          break;
        case 'taxId':
          comparison = a.taxId - b.taxId;
          break;
        case 'rank':
          comparison = a.rank.localeCompare(b.rank);
          break;
        case 'taxonName':
          comparison = a.taxonName.localeCompare(b.taxonName);
          break;
      }
      
      return sortDirection === 'asc' ? comparison : -comparison;
    });
  }, [filteredEntries, sortField, sortDirection]);

  // Paginate
  const paginatedEntries = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return sortedEntries.slice(start, start + pageSize);
  }, [sortedEntries, currentPage, pageSize]);

  const totalPages = Math.ceil(sortedEntries.length / pageSize);

  // Handle sort
  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
    setCurrentPage(1);
  };

  // Sort indicator
  const SortIndicator: React.FC<{ field: SortField }> = ({ field }) => {
    if (sortField !== field) {
      return <ArrowUpDown className="w-4 h-4 text-gray-400" />;
    }
    return sortDirection === 'asc' 
      ? <ChevronUp className="w-4 h-4 text-green-600" />
      : <ChevronDown className="w-4 h-4 text-green-600" />;
  };

  if (entries.length === 0) {
    return (
      <div className="text-center py-12 text-gray-500">
        <FileText className="w-12 h-12 mx-auto mb-4 text-gray-400" />
        <p>No LCA results available</p>
        <p className="text-sm mt-2">Upload an LCA results file to view per-sequence classifications</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Statistics Summary */}
      <StatsSummary entries={entries} />

      {/* Search and Filters */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center space-x-4">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              type="text"
              placeholder="Search sequences, taxa, lineage..."
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setCurrentPage(1);
              }}
              className="pl-10 pr-4 py-2 border border-gray-300 rounded-lg w-72 focus:outline-none focus:border-green-500"
            />
          </div>
          
          <label className="flex items-center space-x-2 text-sm">
            <input
              type="checkbox"
              checked={showOnlyClassified}
              onChange={(e) => {
                setShowOnlyClassified(e.target.checked);
                setCurrentPage(1);
              }}
              className="rounded border-gray-300 text-green-600 focus:ring-green-500"
            />
            <span className="text-gray-700">Show only classified</span>
          </label>
          <label className="flex items-center space-x-2 text-sm">
          <input
            type="checkbox"
            checked={showOnlyViral}
            onChange={(e) => {
              setShowOnlyViral(e.target.checked);
              setCurrentPage(1);
            }}
            className="rounded border-gray-300 text-green-600 focus:ring-green-500"
          />
          <span className="text-gray-700">Show only viral contigs</span>
          </label>
        </div>
        
        <div className="flex items-center space-x-4">
          <span className="text-sm text-gray-600">
            Showing {paginatedEntries.length} of {sortedEntries.length} sequences
          </span>
          <select
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setCurrentPage(1);
            }}
            className="border border-gray-300 rounded px-2 py-1 text-sm focus:outline-none focus:border-green-500"
          >
            <option value={10}>10 per page</option>
            <option value={25}>25 per page</option>
            <option value={50}>50 per page</option>
            <option value={100}>100 per page</option>
          </select>
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto border border-gray-200 rounded-lg">
        <table className="min-w-full divide-y divide-gray-200">
          <thead className="bg-gray-50">
            <tr>
              <th 
                className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100"
                onClick={() => handleSort('sequenceId')}
              >
                <div className="flex items-center space-x-1">
                  <span><HintTooltip text={LCA_HEADER_HINTS.sequenceId}>Sequence ID</HintTooltip></span>
                  <SortIndicator field="sequenceId" />
                </div>
              </th>
              <th 
                className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100"
                onClick={() => handleSort('taxonName')}
              >
                <div className="flex items-center space-x-1">
                  <span><HintTooltip text={LCA_HEADER_HINTS.classification}>Classification</HintTooltip></span>
                  <SortIndicator field="taxonName" />
                </div>
              </th>
              <th 
                className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100"
                onClick={() => handleSort('rank')}
              >
                <div className="flex items-center space-x-1">
                  <span><HintTooltip text={LCA_HEADER_HINTS.rank}>Rank</HintTooltip></span>
                  <SortIndicator field="rank" />
                </div>
              </th>
              <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                <HintTooltip text={LCA_HEADER_HINTS.lineage}>Lineage</HintTooltip>
              </th>
              <th 
                className="px-4 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100"
                onClick={() => handleSort('taxId')}
              >
                <div className="flex items-center justify-center space-x-1">
                  <span><HintTooltip text={LCA_HEADER_HINTS.taxId} align="right">Tax ID</HintTooltip></span>
                  <SortIndicator field="taxId" />
                </div>
              </th>
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-gray-200">
            {paginatedEntries.map((entry, index) => {
              const parsed = parseSequenceId(entry.sequenceId);
              const isUnclassified = entry.taxId === 0;
              
              return (
                <tr key={`${entry.sequenceId}-${index}`} className={`hover:bg-gray-50 ${isUnclassified ? 'bg-gray-50' : ''}`}>
                  <td className="px-4 py-3">
                    <div className="flex items-center space-x-2">
                      <div>
                        <div className="text-sm font-medium text-gray-900 font-mono">
                          {parsed ? parsed.node : entry.sequenceId.substring(0, 30)}
                        </div>
                        {parsed && (
                          <div className="text-xs text-gray-500">
                            Length: {parsed.length.toLocaleString()} | Cov: {parsed.coverage.toFixed(2)} | 
                            Pos: {parsed.begin}-{parsed.end}
                          </div>
                        )}
                      </div>
                      <CopyButton text={entry.sequenceId} />
                      {source && hasContig(entry.sequenceId) && (
                      <ContigFastaButton source={source} entry={entry} />
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`text-sm font-medium ${isUnclassified ? 'text-gray-400 italic' : 'text-gray-900'}`}>
                      {entry.taxonName}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-1 text-xs font-medium rounded-full ${getRankBadgeClass(entry.rank)}`}>
                      {entry.rank}
                    </span>
                  </td>
                  <td className="px-4 py-3 max-w-xs">
                    <LineageDisplay lineage={entry.lineage} />
                  </td>
                  <td className="px-4 py-3 text-center">
                    {entry.taxId !== 0 ? (
                      <a
                        href={`https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi?id=${entry.taxId}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center text-sm text-blue-600 hover:text-blue-800 font-mono"
                      >
                        {entry.taxId}
                        <ExternalLink className="w-3 h-3 ml-1" />
                      </a>
                    ) : (
                      <span className="text-gray-400">-</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between">
          <div className="text-sm text-gray-600">
            Page {currentPage} of {totalPages}
          </div>
          <div className="flex items-center space-x-2">
            <button
              onClick={() => setCurrentPage(1)}
              disabled={currentPage === 1}
              className={`px-3 py-1 rounded border ${
                currentPage === 1
                  ? 'border-gray-200 text-gray-400 cursor-not-allowed'
                  : 'border-gray-300 text-gray-700 hover:bg-gray-50'
              }`}
            >
              First
            </button>
            <button
              onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className={`p-1 rounded border ${
                currentPage === 1
                  ? 'border-gray-200 text-gray-400 cursor-not-allowed'
                  : 'border-gray-300 text-gray-700 hover:bg-gray-50'
              }`}
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            
            <div className="flex items-center space-x-1">
              {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                let pageNum: number;
                if (totalPages <= 5) {
                  pageNum = i + 1;
                } else if (currentPage <= 3) {
                  pageNum = i + 1;
                } else if (currentPage >= totalPages - 2) {
                  pageNum = totalPages - 4 + i;
                } else {
                  pageNum = currentPage - 2 + i;
                }
                
                return (
                  <button
                    key={pageNum}
                    onClick={() => setCurrentPage(pageNum)}
                    className={`px-3 py-1 rounded ${
                      currentPage === pageNum
                        ? 'bg-green-600 text-white'
                        : 'border border-gray-300 text-gray-700 hover:bg-gray-50'
                    }`}
                  >
                    {pageNum}
                  </button>
                );
              })}
            </div>
            
            <button
              onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              className={`p-1 rounded border ${
                currentPage === totalPages
                  ? 'border-gray-200 text-gray-400 cursor-not-allowed'
                  : 'border-gray-300 text-gray-700 hover:bg-gray-50'
              }`}
            >
              <ChevronRight className="w-5 h-5" />
            </button>
            <button
              onClick={() => setCurrentPage(totalPages)}
              disabled={currentPage === totalPages}
              className={`px-3 py-1 rounded border ${
                currentPage === totalPages
                  ? 'border-gray-200 text-gray-400 cursor-not-allowed'
                  : 'border-gray-300 text-gray-700 hover:bg-gray-50'
              }`}
            >
              Last
            </button>
          </div>
        </div>
      )}
    </div>
  );
};


export default LcaResultsTable;
