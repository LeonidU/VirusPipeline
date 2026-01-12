// frontend/src/components/monitoring/PhylogeneticTree.tsx
import React from 'react';
import { PhylogeneticData } from '../../types/job';

interface PhylogeneticTreeProps {
  data: PhylogeneticData;
}

export const PhylogeneticTree: React.FC<PhylogeneticTreeProps> = ({ data }) => {
  if (!data) return null;
  
  return (
    <div>
      <h3 className="text-lg font-semibold text-gray-900 mb-4">
        Phylogenetic Relationship
      </h3>
      <div className="p-4 bg-gray-50 rounded-lg">
        <svg width="100%" height="400" viewBox="0 0 600 400">
          {/* Root node */}
          <circle cx="300" cy="50" r="5" fill="#059669" />
          <text x="300" y="40" textAnchor="middle" className="text-sm font-medium">
            Common Ancestor
          </text>
          
          {/* Draw branches to each virus */}
          {data.edges.map((edge, index) => {
            const angle = (index * 60) - 90;
            const length = edge.distance * 500;
            const endX = 300 + Math.cos(angle * Math.PI / 180) * length;
            const endY = 50 + Math.sin(angle * Math.PI / 180) * length + 150;
            
            return (
              <g key={index}>
                <line
                  x1="300"
                  y1="50"
                  x2={endX}
                  y2={endY}
                  stroke="#059669"
                  strokeWidth="2"
                />
                <circle cx={endX} cy={endY} r="8" fill="#10b981" />
                <text
                  x={endX}
                  y={endY + 25}
                  textAnchor="middle"
                  className="text-xs"
                >
                  {edge.to}
                </text>
                <text
                  x={(300 + endX) / 2}
                  y={(50 + endY) / 2}
                  textAnchor="middle"
                  className="text-xs text-gray-500"
                >
                  {edge.distance.toFixed(2)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <p className="text-sm text-gray-500 mt-4">
        Distance values represent evolutionary divergence between species
      </p>
    </div>
  );
};