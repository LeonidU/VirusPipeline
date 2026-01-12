// frontend/src/components/monitoring/VirusTable.tsx
import React from 'react';
import { VirusResult } from '../../types/job';
import { FileText } from 'lucide-react';

interface VirusTableProps {
  viruses: VirusResult[];
}

export const VirusTable: React.FC<VirusTableProps> = ({ viruses }) => {
  const getConfidenceColor = (confidence: number) => {
    if (confidence > 90) return 'bg-green-500';
    if (confidence > 70) return 'bg-yellow-500';
    return 'bg-red-500';
  };

  const getMatchLabel = (confidence: number) => {
    if (confidence > 90) return 'High Match';
    if (confidence > 70) return 'Moderate Match';
    return 'Low Match';
  };

  const getMatchBadgeColor = (confidence: number) => {
    if (confidence > 90) return 'bg-green-100 text-green-800';
    if (confidence > 70) return 'bg-yellow-100 text-yellow-800';
    return 'bg-red-100 text-red-800';
  };

  return (
    <div className="overflow-x-auto">
      <table className="min-w-full divide-y divide-gray-200">
        <thead className="bg-gray-50">
          <tr>
            <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
              Virus Species
            </th>
            <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
              Confidence (%)
            </th>
            <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
              Coverage (%)
            </th>
            <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
              Mutations Detected
            </th>
            <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
              Status
            </th>
          </tr>
        </thead>
        <tbody className="bg-white divide-y divide-gray-200">
          {viruses.map((virus, index) => (
            <tr key={index} className="hover:bg-gray-50">
              <td className="px-6 py-4 whitespace-nowrap">
                <div className="flex items-center">
                  <div className="flex-shrink-0 h-10 w-10 bg-green-100 rounded-full flex items-center justify-center">
                    <FileText className="h-5 w-5 text-green-600" />
                  </div>
                  <div className="ml-4">
                    <div className="text-sm font-medium text-gray-900">
                      {virus.species}
                    </div>
                    {virus.accessionNumber && (
                      <div className="text-xs text-gray-500">
                        {virus.accessionNumber}
                      </div>
                    )}
                  </div>
                </div>
              </td>
              <td className="px-6 py-4 whitespace-nowrap">
                <div className="flex items-center">
                  <div className="text-sm text-gray-900">{virus.confidence.toFixed(1)}</div>
                  <div className="ml-2 flex-1 max-w-[100px]">
                    <div className="bg-gray-200 rounded-full h-2">
                      <div
                        className={`h-2 rounded-full ${getConfidenceColor(virus.confidence)}`}
                        style={{ width: `${virus.confidence}%` }}
                      />
                    </div>
                  </div>
                </div>
              </td>
              <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                {virus.coverage.toFixed(1)}
              </td>
              <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                {virus.mutations}
              </td>
              <td className="px-6 py-4 whitespace-nowrap">
                <span className={`px-2 inline-flex text-xs leading-5 font-semibold rounded-full ${getMatchBadgeColor(virus.confidence)}`}>
                  {getMatchLabel(virus.confidence)}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};