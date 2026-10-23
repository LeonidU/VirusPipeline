// frontend/src/components/monitoring/KrakenReportTable.tsx
import React, { useState, useMemo } from 'react';
import { 
  ChevronUp, ChevronDown, Search, ChevronLeft, ChevronRight,
  ArrowUpDown, FileText, ExternalLink
} from 'lucide-react';

// ============================================================
// Types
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

interface KrakenReportTableProps {
  entries: KrakenReportEntry[];
}

type SortField = 'percentage' | 'cladeCounts' | 'taxonCounts' | 'rank' | 'name';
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
  'clade': 'bg-pink-100 text-pink-800',
};

const getRankBadgeClass = (rank: string): string => {
  return RANK_COLORS[rank.toLowerCase()] || RANK_COLORS['no rank'];
};

// ============================================================
// Abundance Bar Component
// ============================================================

const AbundanceBar: React.FC<{ percentage: number; maxPercentage: number }> = ({ 
  percentage, 
  maxPercentage 
}) => {
  const width = maxPercentage > 0 ? (percentage / maxPercentage) * 100 : 0;
  
  const getBarColor = (pct: number) => {
    if (pct > 50) return 'bg-green-500';
    if (pct > 20) return 'bg-green-400';
    if (pct > 5) return 'bg-green-300';
    if (pct > 1) return 'bg-green-200';
    return 'bg-gray-200';
  };

  return (
    <div className="flex items-center space-x-2">
      <div className="w-24 h-2 bg-gray-100 rounded-full overflow-hidden">
        <div 
          className={`h-full rounded-full transition-all ${getBarColor(percentage)}`}
          style={{ width: `${width}%` }}
        />
      </div>
      <span className="text-sm font-medium text-gray-700 w-16 text-right">
        {percentage.toFixed(2)}%
      </span>
    </div>
  );
};

// ============================================================
// Main KrakenReportTable Component
// ============================================================

export const KrakenReportTable: React.FC<KrakenReportTableProps> = ({ entries }) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [sortField, setSortField] = useState<SortField>('percentage');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  // Filter entries based on search
  const filteredEntries = useMemo(() => {
    if (!searchTerm) return entries;
    
    const term = searchTerm.toLowerCase();
    return entries.filter(entry => 
      entry.name.toLowerCase().includes(term) ||
      entry.rank.toLowerCase().includes(term) ||
      entry.taxId.toString().includes(term)
    );
  }, [entries, searchTerm]);

  // Sort entries
  const sortedEntries = useMemo(() => {
    return [...filteredEntries].sort((a, b) => {
      let comparison = 0;
      
      switch (sortField) {
        case 'percentage':
          comparison = a.percentage - b.percentage;
          break;
        case 'cladeCounts':
          comparison = a.cladeCounts - b.cladeCounts;
          break;
        case 'taxonCounts':
          comparison = a.taxonCounts - b.taxonCounts;
          break;
        case 'rank':
          comparison = a.rank.localeCompare(b.rank);
          break;
        case 'name':
          comparison = a.name.localeCompare(b.name);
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

  // Calculate max percentage for scaling bars
  const maxPercentage = useMemo(() => {
    return Math.max(...filteredEntries.map(e => e.percentage), 0.1);
  }, [filteredEntries]);

  // Total pages
  const totalPages = Math.ceil(sortedEntries.length / pageSize);

  // Handle sort
  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDirection('desc');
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
        <p>No Kraken report data available</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Search and Page Size */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-gray-400" />
          <input
            type="text"
            placeholder="Search by name, rank, or tax ID..."
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
              setCurrentPage(1);
            }}
            className="pl-10 pr-4 py-2 border border-gray-300 rounded-lg w-64 focus:outline-none focus:border-green-500"
          />
        </div>
        
        <div className="flex items-center space-x-4">
          <span className="text-sm text-gray-600">
            Showing {paginatedEntries.length} of {sortedEntries.length} entries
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
              <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider w-12">
                #
              </th>
              <th 
                className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100"
                onClick={() => handleSort('name')}
              >
                <div className="flex items-center space-x-1">
                  <span>Taxon Name</span>
                  <SortIndicator field="name" />
                </div>
              </th>
              <th 
                className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100"
                onClick={() => handleSort('rank')}
              >
                <div className="flex items-center space-x-1">
                  <span>Rank</span>
                  <SortIndicator field="rank" />
                </div>
              </th>
              <th 
                className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100"
                onClick={() => handleSort('percentage')}
              >
                <div className="flex items-center space-x-1">
                  <span>Abundance</span>
                  <SortIndicator field="percentage" />
                </div>
              </th>
              <th 
                className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100"
                onClick={() => handleSort('cladeCounts')}
              >
                <div className="flex items-center justify-end space-x-1">
                  <span>Clade Contigs</span>
                  <SortIndicator field="cladeCounts" />
                </div>
              </th>
              <th 
                className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100"
                onClick={() => handleSort('taxonCounts')}
              >
                <div className="flex items-center justify-end space-x-1">
                  <span>Direct Contigs</span>
                  <SortIndicator field="taxonCounts" />
                </div>
              </th>
              <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider">
                Tax ID
              </th>
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-gray-200">
            {paginatedEntries.map((entry, index) => (
              <tr key={`${entry.taxId}-${index}`} className="hover:bg-gray-50">
                <td className="px-4 py-3 text-sm text-gray-500">
                  {(currentPage - 1) * pageSize + index + 1}
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center">
                    <span 
                      className="text-sm font-medium text-gray-900"
                      style={{ paddingLeft: `${entry.depth * 12}px` }}
                    >
                      {entry.depth > 0 && (
                        <span className="text-gray-400 mr-1">{'└'}</span>
                      )}
                      {entry.name}
                    </span>
                  </div>
                </td>
                <td className="px-4 py-3">
                  <span className={`px-2 py-1 text-xs font-medium rounded-full ${getRankBadgeClass(entry.rank)}`}>
                    {entry.rank}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <AbundanceBar percentage={entry.percentage} maxPercentage={maxPercentage} />
                </td>
                <td className="px-4 py-3 text-sm text-gray-900 text-right font-mono">
                  {entry.cladeCounts.toLocaleString()}
                </td>
                <td className="px-4 py-3 text-sm text-gray-900 text-right font-mono">
                  {entry.taxonCounts.toLocaleString()}
                </td>
                <td className="px-4 py-3 text-center">
                  <a
                    href={`https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi?id=${entry.taxId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center text-sm text-blue-600 hover:text-blue-800 font-mono"
                  >
                    {entry.taxId}
                    <ExternalLink className="w-3 h-3 ml-1" />
                  </a>
                </td>
              </tr>
            ))}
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
            
            {/* Page numbers */}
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

export default KrakenReportTable;
