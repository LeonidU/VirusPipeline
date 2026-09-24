// frontend/src/pages/HomePage.tsx
import React from 'react';
import { FileText, Upload, Activity, BarChart3, ChevronRight, CheckCircle } from 'lucide-react';
import { useI18n, TranslationKey } from '../i18n';

interface HomePageProps {
  setCurrentPage: (page: string) => void;
}

interface CardDef {
  page: string;
  icon: React.ComponentType<{ className?: string }>;
  title: TranslationKey;
  text: TranslationKey;
  cta: TranslationKey;
}

const CARDS: CardDef[] = [
  {
    page: 'pipeline',
    icon: Upload,
    title: 'home.card.upload.title',
    text: 'home.card.upload.text',
    cta: 'home.card.upload.cta',
  },
  {
    page: 'monitor',
    icon: Activity,
    title: 'home.card.monitor.title',
    text: 'home.card.monitor.text',
    cta: 'home.card.monitor.cta',
  },
  {
    page: 'results',
    icon: BarChart3,
    title: 'home.card.results.title',
    text: 'home.card.results.text',
    cta: 'home.card.results.cta',
  },
];

const FEATURES: { title: TranslationKey; text: TranslationKey }[] = [
  { title: 'home.features.throughput.title', text: 'home.features.throughput.text' },
  { title: 'home.features.accuracy.title', text: 'home.features.accuracy.text' },
  { title: 'home.features.phylo.title', text: 'home.features.phylo.text' },
  { title: 'home.features.mutation.title', text: 'home.features.mutation.text' },
];

const HomePage: React.FC<HomePageProps> = ({ setCurrentPage }) => {
  const { t } = useI18n();

  return (
    <div className="min-h-screen bg-gradient-to-br from-green-50 to-green-100">
      <div className="max-w-4xl mx-auto px-4 py-16">
        <div className="text-center mb-12">
          <div className="inline-flex items-center justify-center w-24 h-24 bg-green-600 rounded-full mb-6">
            <FileText className="w-12 h-12 text-white" />
          </div>
          <h1 className="text-5xl font-bold text-gray-900 mb-4">{t('home.title')}</h1>
          <p className="text-xl text-gray-700 mb-8">{t('home.subtitle')}</p>
        </div>

        <div className="grid md:grid-cols-3 gap-6 mb-12">
          {CARDS.map((card) => {
            const Icon = card.icon;
            return (
              <div
                key={card.page}
                className="bg-white rounded-lg shadow-lg p-6 hover:shadow-xl transition-shadow"
              >
                <div className="flex items-center justify-center w-12 h-12 bg-green-100 rounded-lg mb-4">
                  <Icon className="w-6 h-6 text-green-600" />
                </div>
                <h3 className="text-lg font-semibold text-gray-900 mb-2">{t(card.title)}</h3>
                <p className="text-gray-600 mb-4">{t(card.text)}</p>
                <button
                  onClick={() => setCurrentPage(card.page)}
                  className="text-green-600 font-medium flex items-center hover:text-green-700"
                >
                  {t(card.cta)} <ChevronRight className="w-4 h-4 ml-1" />
                </button>
              </div>
            );
          })}
        </div>

        <div className="bg-green-600 text-white rounded-lg p-8">
          <h2 className="text-2xl font-bold mb-4">{t('home.features.title')}</h2>
          <div className="grid md:grid-cols-2 gap-4">
            {FEATURES.map((f) => (
              <div key={f.title} className="flex items-start">
                <CheckCircle className="w-5 h-5 mr-3 mt-1 flex-shrink-0" />
                <div>
                  <h4 className="font-semibold">{t(f.title)}</h4>
                  <p className="text-green-100">{t(f.text)}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

export default HomePage;
