// frontend/src/components/monitoring/TaxonomySunburst.tsx
import React, { useRef, useEffect, useState, useMemo } from 'react';
import * as d3 from 'd3';
import { ZoomIn, ZoomOut, RotateCcw, Download, Home } from 'lucide-react';

// ============================================================
// Types
// ============================================================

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

interface TaxonomySunburstProps {
  data: TaxonomyNode;
  minPercentage?: number;
}

// ============================================================
// Color Palette for Ranks
// ============================================================

const RANK_COLORS: Record<string, string> = {
  'root': '#6B7280',
  'domain': '#EF4444',
  'kingdom': '#F97316',
  'phylum': '#F59E0B',
  'class': '#EAB308',
  'order': '#84CC16',
  'family': '#22C55E',
  'genus': '#14B8A6',
  'species': '#06B6D4',
  'subspecies': '#3B82F6',
  'strain': '#8B5CF6',
  'no rank': '#9CA3AF',
  'clade': '#EC4899',
  'cellular root': '#6366F1',
};

const getRankColor = (rank: string, opacity: number = 1): string => {
  const baseColor = RANK_COLORS[rank.toLowerCase()] || RANK_COLORS['no rank'];
  // Convert hex to rgba for opacity support
  const r = parseInt(baseColor.slice(1, 3), 16);
  const g = parseInt(baseColor.slice(3, 5), 16);
  const b = parseInt(baseColor.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${opacity})`;
};

// ============================================================
// Breadcrumb Component
// ============================================================

interface BreadcrumbProps {
  path: TaxonomyNode[];
  onNavigate: (index: number) => void;
}

const Breadcrumb: React.FC<BreadcrumbProps> = ({ path, onNavigate }) => {
  return (
    <div className="flex items-center space-x-2 text-sm mb-4 flex-wrap">
      {path.map((node, index) => (
        <React.Fragment key={node.id}>
          {index > 0 && <span className="text-gray-400">›</span>}
          <button
            onClick={() => onNavigate(index)}
            className={`px-2 py-1 rounded transition-colors ${
              index === path.length - 1
                ? 'bg-green-100 text-green-700 font-medium'
                : 'text-gray-600 hover:bg-gray-100'
            }`}
          >
            {node.name}
            <span className="text-xs text-gray-400 ml-1">({node.rank})</span>
          </button>
        </React.Fragment>
      ))}
    </div>
  );
};

// ============================================================
// Tooltip Component
// ============================================================

interface TooltipData {
  name: string;
  rank: string;
  percentage: number;
  cladeCounts: number;
  taxonCounts: number;
  x: number;
  y: number;
}

const Tooltip: React.FC<{ data: TooltipData | null }> = ({ data }) => {
  if (!data) return null;

  return (
    <div
      className="absolute pointer-events-none bg-gray-900 text-white rounded-lg p-3 shadow-lg z-50 text-sm"
      style={{
        left: data.x + 10,
        top: data.y - 10,
        maxWidth: '250px',
      }}
    >
      <div className="font-bold truncate" title={data.name}>{data.name}</div>
      <div className="text-gray-300 text-xs capitalize mb-2">{data.rank}</div>
      <div className="space-y-1">
        <div className="flex justify-between">
          <span className="text-gray-400">Abundance:</span>
          <span className="font-medium">{data.percentage.toFixed(2)}%</span>
        </div>
        <div className="flex justify-between">
          <span className="text-gray-400">Clade Reads:</span>
          <span className="font-medium">{data.cladeCounts.toLocaleString()}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-gray-400">Direct Reads:</span>
          <span className="font-medium">{data.taxonCounts.toLocaleString()}</span>
        </div>
      </div>
    </div>
  );
};

// ============================================================
// Main TaxonomySunburst Component
// ============================================================

export const TaxonomySunburst: React.FC<TaxonomySunburstProps> = ({ data, minPercentage = 0 }) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [tooltip, setTooltip] = useState<TooltipData | null>(null);
  const [navigationPath, setNavigationPath] = useState<TaxonomyNode[]>([data]);
  const [dimensions, setDimensions] = useState({ width: 800, height: 700 });

  // Current root for zoom/navigation
  const currentRoot = navigationPath[navigationPath.length - 1];

  // Filter data based on minPercentage
  const filteredData = useMemo(() => {
    const filterNode = (node: TaxonomyNode): TaxonomyNode | null => {
      if (node.percentage < minPercentage && node.id !== currentRoot.id) {
        return null;
      }
      
      const filteredChildren = node.children
        .map(child => filterNode(child))
        .filter((child): child is TaxonomyNode => child !== null);
      
      return { ...node, children: filteredChildren };
    };
    
    return filterNode(currentRoot) || currentRoot;
  }, [currentRoot, minPercentage]);

  // Update dimensions on resize
  useEffect(() => {
    const updateDimensions = () => {
      if (containerRef.current) {
        const { width } = containerRef.current.getBoundingClientRect();
        const size = Math.min(width, 700);
        setDimensions({ width: size, height: size });
      }
    };

    updateDimensions();
    window.addEventListener('resize', updateDimensions);
    return () => window.removeEventListener('resize', updateDimensions);
  }, []);

  // Render sunburst
  useEffect(() => {
    if (!svgRef.current || !filteredData) return;

    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();

    const { width, height } = dimensions;
    const radius = Math.min(width, height) / 2;

    // Create hierarchy
    const hierarchy = d3.hierarchy(filteredData)
      .sum(d => d.taxonCounts || 0.1)  // Use taxonCounts for sizing, min 0.1 to show all
      .sort((a, b) => (b.value || 0) - (a.value || 0));

    // Create partition layout
    const partition = d3.partition<TaxonomyNode>()
      .size([2 * Math.PI, radius]);

    const root = partition(hierarchy);

    // Create arc generator
    const arc = d3.arc<d3.HierarchyRectangularNode<TaxonomyNode>>()
      .startAngle(d => d.x0)
      .endAngle(d => d.x1)
      .padAngle(d => Math.min((d.x1 - d.x0) / 2, 0.005))
      .padRadius(radius / 2)
      .innerRadius(d => d.y0)
      .outerRadius(d => d.y1 - 1);

    // Main group centered
    const g = svg.append('g')
      .attr('transform', `translate(${width / 2},${height / 2})`);

    // Draw arcs
    const path = g.selectAll('path')
      .data(root.descendants().filter(d => d.depth > 0))  // Skip root
      .join('path')
      .attr('fill', d => getRankColor(d.data.rank, 0.8 + d.depth * 0.05))
      .attr('d', arc)
      .style('cursor', d => d.children ? 'pointer' : 'default')
      .style('stroke', '#fff')
      .style('stroke-width', 1)
      .on('click', (event, d) => {
        if (d.children) {
          // Zoom into this node
          setNavigationPath(prev => [...prev, d.data]);
        }
      })
      .on('mouseenter', function(event, d) {
        d3.select(this)
          .transition()
          .duration(100)
          .attr('fill', getRankColor(d.data.rank, 1));
        
        setTooltip({
          name: d.data.name,
          rank: d.data.rank,
          percentage: d.data.percentage,
          cladeCounts: d.data.cladeCounts,
          taxonCounts: d.data.taxonCounts,
          x: event.pageX,
          y: event.pageY,
        });
      })
      .on('mousemove', (event) => {
        setTooltip(prev => prev ? { ...prev, x: event.pageX, y: event.pageY } : null);
      })
      .on('mouseleave', function(event, d) {
        d3.select(this)
          .transition()
          .duration(100)
          .attr('fill', getRankColor(d.data.rank, 0.8 + d.depth * 0.05));
        
        setTooltip(null);
      });

    // Add labels for larger segments
    const labels = g.selectAll('text')
      .data(root.descendants().filter(d => {
        // Only show labels for segments with enough angle
        const angle = d.x1 - d.x0;
        return d.depth > 0 && angle > 0.1;
      }))
      .join('text')
      .attr('transform', d => {
        const x = (d.x0 + d.x1) / 2 * 180 / Math.PI;
        const y = (d.y0 + d.y1) / 2;
        return `rotate(${x - 90}) translate(${y},0) rotate(${x < 180 ? 0 : 180})`;
      })
      .attr('dy', '0.35em')
      .attr('text-anchor', 'middle')
      .style('font-size', '10px')
      .style('fill', '#374151')
      .style('pointer-events', 'none')
      .text(d => {
        const maxLength = Math.floor(((d.x1 - d.x0) * (d.y1 - d.y0)) / 20);
        const name = d.data.name;
        return name.length > maxLength ? name.substring(0, maxLength - 2) + '..' : name;
      });

    // Center circle with info
    const centerGroup = g.append('g')
      .attr('class', 'center-info');

    centerGroup.append('circle')
      .attr('r', root.y1 * 0.2)
      .attr('fill', '#f9fafb')
      .attr('stroke', '#e5e7eb')
      .attr('stroke-width', 2);

    centerGroup.append('text')
      .attr('text-anchor', 'middle')
      .attr('dy', '-0.5em')
      .style('font-size', '14px')
      .style('font-weight', 'bold')
      .style('fill', '#374151')
      .text(filteredData.name.length > 15 ? filteredData.name.substring(0, 12) + '...' : filteredData.name);

    centerGroup.append('text')
      .attr('text-anchor', 'middle')
      .attr('dy', '1em')
      .style('font-size', '11px')
      .style('fill', '#6B7280')
      .text(`${filteredData.percentage.toFixed(1)}%`);

    centerGroup.append('text')
      .attr('text-anchor', 'middle')
      .attr('dy', '2.5em')
      .style('font-size', '10px')
      .style('fill', '#9CA3AF')
      .text(`${filteredData.cladeCounts.toLocaleString()} reads`);

  }, [filteredData, dimensions]);

  // Navigation handlers
  const handleNavigate = (index: number) => {
    setNavigationPath(prev => prev.slice(0, index + 1));
  };

  const handleReset = () => {
    setNavigationPath([data]);
  };

  const handleExportSVG = () => {
    if (!svgRef.current) return;
    
    const svgData = new XMLSerializer().serializeToString(svgRef.current);
    const blob = new Blob([svgData], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'taxonomy_sunburst.svg';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="relative">
      {/* Breadcrumb Navigation */}
      <Breadcrumb path={navigationPath} onNavigate={handleNavigate} />

      {/* Legend */}
      <div className="flex flex-wrap gap-2 p-3 bg-gray-50 rounded-lg mb-4">
        <span className="text-sm font-medium text-gray-700 mr-2">Rings (inside → out):</span>
        {['domain', 'kingdom', 'phylum', 'class', 'order', 'family', 'genus', 'species'].map((rank, idx) => (
          <div key={rank} className="flex items-center space-x-1">
            <div 
              className="w-3 h-3 rounded-sm"
              style={{ backgroundColor: getRankColor(rank) }}
            />
            <span className="text-xs text-gray-600 capitalize">{rank}</span>
          </div>
        ))}
      </div>

      {/* Controls */}
      <div className="absolute top-24 left-4 flex flex-col space-y-2 z-10">
        <button
          onClick={handleReset}
          className="p-2 bg-white rounded-lg shadow hover:bg-gray-50 transition-colors"
          title="Reset to Root"
        >
          <Home className="w-5 h-5 text-gray-700" />
        </button>
        <button
          onClick={handleExportSVG}
          className="p-2 bg-white rounded-lg shadow hover:bg-gray-50 transition-colors"
          title="Export SVG"
        >
          <Download className="w-5 h-5 text-gray-700" />
        </button>
      </div>

      {/* Tooltip */}
      <Tooltip data={tooltip} />

      {/* Sunburst Container */}
      <div 
        ref={containerRef} 
        className="flex justify-center items-center border border-gray-200 rounded-lg overflow-hidden bg-white"
        style={{ minHeight: '700px' }}
      >
        <svg
          ref={svgRef}
          width={dimensions.width}
          height={dimensions.height}
        />
      </div>

      {/* Instructions */}
      <div className="mt-4 text-sm text-gray-500 flex flex-wrap gap-4">
        <span>• Click segments to zoom in</span>
        <span>• Hover for details</span>
        <span>• Use breadcrumb to navigate back</span>
        <span>• Segment size reflects read abundance</span>
      </div>
    </div>
  );
};

export default TaxonomySunburst;
