// frontend/src/components/common/Navigation.tsx
import React from 'react';
import { Home, Upload, Activity, BarChart3, FileText } from 'lucide-react';

interface NavigationProps {
  currentPage: string;
  setCurrentPage: (page: string) => void;
}

export const Navigation: React.FC<NavigationProps> = ({ currentPage, setCurrentPage }) => {
  const menuItems = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'pipeline', label: 'Submit Pipeline', icon: Upload },
    { id: 'monitor', label: 'Monitor Task', icon: Activity },
    { id: 'results', label: 'View Results', icon: BarChart3 }
  ];

  return (
    <nav className="bg-black text-white p-4 shadow-lg">
      <div className="max-w-7xl mx-auto flex items-center justify-between">
        <div className="flex items-center space-x-2">
          <FileText className="w-8 h-8 text-green-400" />
          <span className="text-xl font-bold">Virus Genome Pipeline</span>
        </div>
        <div className="flex space-x-6">
          {menuItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                onClick={() => setCurrentPage(item.id)}
                className={`flex items-center space-x-2 px-4 py-2 rounded transition-colors ${
                  currentPage === item.id
                    ? 'bg-green-700 text-white'
                    : 'hover:bg-gray-800 text-gray-300'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </nav>
  );
};