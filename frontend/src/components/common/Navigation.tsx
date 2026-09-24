// frontend/src/components/common/Navigation.tsx
import React from 'react';
import { Home, Upload, Activity, BarChart3, FileText, ArrowLeft } from 'lucide-react';
import { useI18n, TranslationKey } from '../../i18n';

interface NavigationProps {
  currentPage: string;
  setCurrentPage: (page: string) => void;
  goBack: () => void;
  canGoBack: boolean;
}

const MENU_ITEMS: { id: string; labelKey: TranslationKey; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'home', labelKey: 'nav.home', icon: Home },
  { id: 'pipeline', labelKey: 'nav.pipeline', icon: Upload },
  { id: 'monitor', labelKey: 'nav.monitor', icon: Activity },
  { id: 'results', labelKey: 'nav.results', icon: BarChart3 },
];

export const Navigation: React.FC<NavigationProps> = ({
  currentPage,
  setCurrentPage,
  goBack,
  canGoBack,
}) => {
  const { t } = useI18n();

  return (
    <nav className="bg-black text-white p-4 shadow-lg">
      <div className="max-w-7xl mx-auto flex items-center justify-between">
        <div className="flex items-center space-x-4">
          <button
            onClick={goBack}
            disabled={!canGoBack}
            title={t('nav.backTitle')}
            className={`flex items-center space-x-2 px-4 py-2 rounded transition-colors ${
              canGoBack
                ? 'hover:bg-gray-800 text-gray-300'
                : 'text-gray-600 cursor-not-allowed'
            }`}
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t('nav.back')}</span>
          </button>
          <div className="flex items-center space-x-2">
            <FileText className="w-8 h-8 text-green-400" />
            <span className="text-xl font-bold">{t('app.title')}</span>
          </div>
        </div>
        <div className="flex space-x-6">
          {MENU_ITEMS.map((item) => {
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
                <span>{t(item.labelKey)}</span>
              </button>
            );
          })}
        </div>
      </div>
    </nav>
  );
};
