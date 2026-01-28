// frontend/src/components/monitoring/TaxonomicTree.tsx
import React, { useRef, useEffect, useState, useCallback } from 'react';
import * as d3 from 'd3';
import { ZoomIn, ZoomOut, RotateCcw, Download, ChevronRight, ChevronDown } from 'lucide-react';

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

interface TaxonomicTreeProps {
  data: TaxonomyNode;
}

interface D3Node extends d3.HierarchyPointNode<TaxonomyNode> {
  x0?: number;
  y0?: number;
  _children?: D3Node[];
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
  'superkingdom': '#F43F5E',
  'superorder': '#10B981',
  'suborder': '#0EA5E9',
  'infraorder': '#6366F1',
  'parvorder': '#8B5CF6',
  'superfamily': '#A855F7',
  'subfamily': '#D946EF',
  'subphylum': '#F97316',
  'subclass': '#FBBF24',
};

const getRankColor = (rank: string): string => {
  return RANK_COLORS[rank.toLowerCase()] || RANK_COLORS['no rank'];
};

// ============================================================
// Tree Legend Component
// ============================================================

const TreeLegend: React.FC = () => {
  const mainRanks = ['domain', 'kingdom', 'phylum', 'class', 'order', 'family', 'genus', 'species'];
  
  return (
    <div className="flex flex-wrap gap-2 p-3 bg-gray-50 rounded-lg mb-4">
      <span className="text-sm font-medium text-gray-700 mr-2">Taxonomic Ranks:</span>
      {mainRanks.map(rank => (
        <div key={rank} className="flex items-center space-x-1">
          <div 
            className="w-3 h-3 rounded-full"
            style={{ backgroundColor: getRankColor(rank) }}
          />
          <span className="text-xs text-gray-600 capitalize">{rank}</span>
        </div>
      ))}
    </div>
  );
};

// ============================================================
// Node Info Panel Component
// ============================================================

interface NodeInfoPanelProps {
  node: TaxonomyNode | null;
  onClose: () => void;
}

const NodeInfoPanel: React.FC<NodeInfoPanelProps> = ({ node, onClose }) => {
  if (!node) return null;

  return (
    <div className="absolute top-4 right-4 bg-white rounded-lg shadow-lg p-4 w-72 border border-gray-200 z-10">
      <div className="flex items-center justify-between mb-3">
        <h3 className="font-bold text-gray-900 truncate" title={node.name}>{node.name}</h3>
        <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
          ×
        </button>
      </div>
      
      <div className="space-y-2 text-sm">
        <div className="flex justify-between">
          <span className="text-gray-500">Tax ID:</span>
          <span className="font-medium">{node.taxId}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-gray-500">Rank:</span>
          <span 
            className="font-medium px-2 py-0.5 rounded-full text-white text-xs"
            style={{ backgroundColor: getRankColor(node.rank) }}
          >
            {node.rank}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-gray-500">Abundance:</span>
          <span className="font-medium">{node.percentage.toFixed(2)}%</span>
        </div>
        <div className="flex justify-between">
          <span className="text-gray-500">Clade Reads:</span>
          <span className="font-medium">{node.cladeCounts.toLocaleString()}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-gray-500">Direct Reads:</span>
          <span className="font-medium">{node.taxonCounts.toLocaleString()}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-gray-500">Children:</span>
          <span className="font-medium">{node.children.length}</span>
        </div>
      </div>
      
      {/* Abundance bar */}
      <div className="mt-3">
        <div className="text-xs text-gray-500 mb-1">Relative Abundance</div>
        <div className="h-2 bg-gray-200 rounded-full overflow-hidden">
          <div 
            className="h-full rounded-full transition-all"
            style={{ 
              width: `${Math.min(node.percentage, 100)}%`,
              backgroundColor: getRankColor(node.rank)
            }}
          />
        </div>
      </div>
    </div>
  );
};

// ============================================================
// Main TaxonomicTree Component
// ============================================================

export const TaxonomicTree: React.FC<TaxonomicTreeProps> = ({ data }) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [selectedNode, setSelectedNode] = useState<TaxonomyNode | null>(null);
  const [dimensions, setDimensions] = useState({ width: 1000, height: 800 });
  const [treeOrientation, setTreeOrientation] = useState<'horizontal' | 'vertical'>('horizontal');

  // Track zoom transform
  const zoomRef = useRef<d3.ZoomBehavior<SVGSVGElement, unknown>>();

  // Update dimensions on resize
  useEffect(() => {
    const updateDimensions = () => {
      if (containerRef.current) {
        const { width, height } = containerRef.current.getBoundingClientRect();
        setDimensions({ 
          width: Math.max(width, 800), 
          height: Math.max(height, 600) 
        });
      }
    };

    updateDimensions();
    window.addEventListener('resize', updateDimensions);
    return () => window.removeEventListener('resize', updateDimensions);
  }, []);

  // Render tree
  useEffect(() => {
    if (!svgRef.current || !data) return;

    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();

    const { width, height } = dimensions;
    const margin = { top: 40, right: 120, bottom: 40, left: 120 };
    const innerWidth = width - margin.left - margin.right;
    const innerHeight = height - margin.top - margin.bottom;

    // Create hierarchy
    const root = d3.hierarchy(data) as D3Node;
    
    // Set initial positions
    root.x0 = innerHeight / 2;
    root.y0 = 0;

    // Calculate node size based on children count
    const nodeCount = root.descendants().length;
    const nodeSpacing = Math.max(20, Math.min(40, innerHeight / nodeCount));

    // Create tree layout
    const treeLayout = treeOrientation === 'horizontal'
      ? d3.tree<TaxonomyNode>().size([innerHeight, innerWidth])
      : d3.tree<TaxonomyNode>().size([innerWidth, innerHeight]);

    // Set up zoom
    const zoom = d3.zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.3, 3])
      .on('zoom', (event) => {
        g.attr('transform', event.transform);
      });

    zoomRef.current = zoom;
    svg.call(zoom);

    // Main group with margin
    const g = svg.append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    // Collapse function for initial state
    const collapse = (d: D3Node) => {
      if (d.children) {
        // Keep first 2 levels expanded initially
        if (d.depth < 2) {
          d.children.forEach(collapse);
        } else {
          d._children = d.children;
          d._children.forEach(collapse);
          d.children = undefined as any;
        }
      }
    };

    // Apply initial collapse
    root.children?.forEach(collapse);

    // Update function for interactions
    const update = (source: D3Node) => {
      // Compute tree layout
      const treeData = treeLayout(root);
      const nodes = treeData.descendants() as D3Node[];
      const links = treeData.links();

      // Normalize depth
      nodes.forEach(d => {
        if (treeOrientation === 'horizontal') {
          d.y = d.depth * 180;
        } else {
          d.x = d.x;
          d.y = d.depth * 80;
        }
      });

      // Duration for transitions
      const duration = 300;

      // ==================== NODES ====================
      const node = g.selectAll<SVGGElement, D3Node>('g.node')
        .data(nodes, d => d.data.id);

      // Enter nodes
      const nodeEnter = node.enter().append('g')
        .attr('class', 'node')
        .attr('transform', d => {
          const x = source.x0 ?? 0;
          const y = source.y0 ?? 0;
          return treeOrientation === 'horizontal' 
            ? `translate(${y},${x})` 
            : `translate(${x},${y})`;
        })
        .style('cursor', 'pointer')
        .on('click', (event, d) => {
          event.stopPropagation();
          
          // Toggle children
          if (d.children) {
            d._children = d.children;
            d.children = undefined as any;
          } else if (d._children) {
            d.children = d._children;
            d._children = undefined;
          }
          
          update(d);
        })
        .on('contextmenu', (event, d) => {
          event.preventDefault();
          setSelectedNode(d.data);
        })
        .on('mouseenter', function(event, d) {
          d3.select(this).select('circle')
            .transition()
            .duration(100)
            .attr('r', d => Math.max(8, Math.min(15, Math.sqrt(d.data.percentage) * 3)));
        })
        .on('mouseleave', function(event, d) {
          d3.select(this).select('circle')
            .transition()
            .duration(100)
            .attr('r', d => Math.max(5, Math.min(12, Math.sqrt(d.data.percentage) * 2)));
        });

      // Add circles
      nodeEnter.append('circle')
        .attr('r', 1e-6)
        .style('fill', d => d._children ? getRankColor(d.data.rank) : '#fff')
        .style('stroke', d => getRankColor(d.data.rank))
        .style('stroke-width', 2);

      // Add labels
      nodeEnter.append('text')
        .attr('dy', '.35em')
        .attr('x', d => treeOrientation === 'horizontal'
          ? (d.children || d._children ? -13 : 13)
          : 0)
        .attr('y', d => treeOrientation === 'horizontal' ? 0 : -15)
        .attr('text-anchor', d => {
          if (treeOrientation === 'vertical') return 'middle';
          return d.children || d._children ? 'end' : 'start';
        })
        .style('font-size', '11px')
        .style('fill', '#374151')
        .text(d => {
          const name = d.data.name;
          return name.length > 20 ? name.substring(0, 17) + '...' : name;
        })
        .style('fill-opacity', 1e-6);

      // Add percentage labels
      nodeEnter.append('text')
        .attr('class', 'percentage-label')
        .attr('dy', '.35em')
        .attr('x', d => treeOrientation === 'horizontal'
          ? (d.children || d._children ? -13 : 13)
          : 15)
        .attr('y', d => treeOrientation === 'horizontal' ? 12 : 0)
        .attr('text-anchor', d => {
          if (treeOrientation === 'vertical') return 'start';
          return d.children || d._children ? 'end' : 'start';
        })
        .style('font-size', '9px')
        .style('fill', '#6B7280')
        .text(d => `${d.data.percentage.toFixed(1)}%`)
        .style('fill-opacity', 1e-6);

      // Update nodes
      const nodeUpdate = nodeEnter.merge(node);

      nodeUpdate.transition()
        .duration(duration)
        .attr('transform', d => treeOrientation === 'horizontal'
          ? `translate(${d.y},${d.x})`
          : `translate(${d.x},${d.y})`);

      nodeUpdate.select('circle')
        .attr('r', d => Math.max(5, Math.min(12, Math.sqrt(d.data.percentage) * 2)))
        .style('fill', d => d._children ? getRankColor(d.data.rank) : '#fff')
        .style('stroke', d => getRankColor(d.data.rank));

      nodeUpdate.select('text')
        .style('fill-opacity', 1);

      nodeUpdate.select('.percentage-label')
        .style('fill-opacity', 1);

      // Exit nodes
      const nodeExit = node.exit()
        .transition()
        .duration(duration)
        .attr('transform', d => {
          return treeOrientation === 'horizontal'
            ? `translate(${source.y ?? 0},${source.x ?? 0})`
            : `translate(${source.x ?? 0},${source.y ?? 0})`;
        })
        .remove();

      nodeExit.select('circle').attr('r', 1e-6);
      nodeExit.select('text').style('fill-opacity', 1e-6);

      // ==================== LINKS ====================
      const link = g.selectAll<SVGPathElement, d3.HierarchyPointLink<TaxonomyNode>>('path.link')
        .data(links, d => (d.target as D3Node).data.id);

      // Link generator
      const diagonal = (s: { x: number; y: number }, d: { x: number; y: number }) => {
        if (treeOrientation === 'horizontal') {
          return `M ${s.y} ${s.x}
                  C ${(s.y + d.y) / 2} ${s.x},
                    ${(s.y + d.y) / 2} ${d.x},
                    ${d.y} ${d.x}`;
        } else {
          return `M ${s.x} ${s.y}
                  C ${s.x} ${(s.y + d.y) / 2},
                    ${d.x} ${(s.y + d.y) / 2},
                    ${d.x} ${d.y}`;
        }
      };

      // Enter links
      const linkEnter = link.enter().insert('path', 'g')
        .attr('class', 'link')
        .style('fill', 'none')
        .style('stroke', '#CBD5E1')
        .style('stroke-width', 1.5)
        .style('stroke-opacity', 0.6)
        .attr('d', d => {
          const o = { x: source.x0 ?? 0, y: source.y0 ?? 0 };
          return diagonal(o, o);
        });

      // Update links
      linkEnter.merge(link)
        .transition()
        .duration(duration)
        .attr('d', d => diagonal(
          { x: (d.source as D3Node).x ?? 0, y: (d.source as D3Node).y ?? 0 },
          { x: (d.target as D3Node).x ?? 0, y: (d.target as D3Node).y ?? 0 }
        ))
        .style('stroke-width', d => Math.max(1, Math.min(4, (d.target as D3Node).data.percentage / 10)));

      // Exit links
      link.exit()
        .transition()
        .duration(duration)
        .attr('d', d => {
          const o = { x: source.x ?? 0, y: source.y ?? 0 };
          return diagonal(o, o);
        })
        .remove();

      // Store positions for next transition
      nodes.forEach(d => {
        d.x0 = d.x;
        d.y0 = d.y;
      });
    };

    // Initial render
    update(root);

    // Center the tree initially
    const initialTransform = d3.zoomIdentity
      .translate(margin.left, margin.top)
      .scale(0.8);
    svg.call(zoom.transform, initialTransform);

  }, [data, dimensions, treeOrientation]);

  // Zoom controls
  const handleZoom = (factor: number) => {
    if (svgRef.current && zoomRef.current) {
      const svg = d3.select(svgRef.current);
      svg.transition().duration(300).call(
        zoomRef.current.scaleBy,
        factor
      );
    }
  };

  const handleReset = () => {
    if (svgRef.current && zoomRef.current) {
      const svg = d3.select(svgRef.current);
      svg.transition().duration(500).call(
        zoomRef.current.transform,
        d3.zoomIdentity.translate(dimensions.width / 4, 40).scale(0.8)
      );
    }
  };

  const handleExportSVG = () => {
    if (!svgRef.current) return;
    
    const svgData = new XMLSerializer().serializeToString(svgRef.current);
    const blob = new Blob([svgData], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'taxonomic_tree.svg';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="relative">
      {/* Legend */}
      <TreeLegend />

      {/* Controls */}
      <div className="absolute top-16 left-4 flex flex-col space-y-2 z-10">
        <button
          onClick={() => handleZoom(1.3)}
          className="p-2 bg-white rounded-lg shadow hover:bg-gray-50 transition-colors"
          title="Zoom In"
        >
          <ZoomIn className="w-5 h-5 text-gray-700" />
        </button>
        <button
          onClick={() => handleZoom(0.7)}
          className="p-2 bg-white rounded-lg shadow hover:bg-gray-50 transition-colors"
          title="Zoom Out"
        >
          <ZoomOut className="w-5 h-5 text-gray-700" />
        </button>
        <button
          onClick={handleReset}
          className="p-2 bg-white rounded-lg shadow hover:bg-gray-50 transition-colors"
          title="Reset View"
        >
          <RotateCcw className="w-5 h-5 text-gray-700" />
        </button>
        <button
          onClick={handleExportSVG}
          className="p-2 bg-white rounded-lg shadow hover:bg-gray-50 transition-colors"
          title="Export SVG"
        >
          <Download className="w-5 h-5 text-gray-700" />
        </button>
        <button
          onClick={() => setTreeOrientation(o => o === 'horizontal' ? 'vertical' : 'horizontal')}
          className="p-2 bg-white rounded-lg shadow hover:bg-gray-50 transition-colors"
          title="Toggle Orientation"
        >
          <ChevronRight className={`w-5 h-5 text-gray-700 transform ${treeOrientation === 'vertical' ? 'rotate-90' : ''}`} />
        </button>
      </div>

      {/* Node Info Panel */}
      <NodeInfoPanel node={selectedNode} onClose={() => setSelectedNode(null)} />

      {/* Tree Container */}
      <div ref={containerRef} className="border border-gray-200 rounded-lg overflow-hidden bg-white" style={{ height: '700px' }}>
        <svg
          ref={svgRef}
          width={dimensions.width}
          height={dimensions.height}
          style={{ cursor: 'grab' }}
        />
      </div>

      {/* Instructions */}
      <div className="mt-4 text-sm text-gray-500 flex flex-wrap gap-4">
        <span>• Click nodes to expand/collapse</span>
        <span>• Right-click for details</span>
        <span>• Scroll to zoom</span>
        <span>• Drag to pan</span>
        <span>• Circle size indicates abundance</span>
      </div>
    </div>
  );
};

export default TaxonomicTree;
