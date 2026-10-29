// frontend/src/components/common/LanguageSwitcher.tsx
import React from 'react';
import { Lang, LANGS, useI18n } from '../../i18n';

const LABELS: Record<Lang, string> = { en: 'EN', ru: 'RU', zh: 'CH' };

interface LanguageSwitcherProps {
  className?: string;
}

// Segmented EN | RU | CH toggle. Sized to sit in the account bar (text-sm).
export const LanguageSwitcher: React.FC<LanguageSwitcherProps> = ({ className = '' }) => {
  const { lang, setLang, t } = useI18n();

  return (
    <div
      role="group"
      aria-label={t('app.language')}
      className={`inline-flex rounded border border-gray-300 overflow-hidden text-xs font-medium ${className}`}
    >
      {LANGS.map((l) => (
        <button
          key={l}
          type="button"
          onClick={() => setLang(l)}
          aria-pressed={lang === l}
          className={`px-2 py-1 transition-colors ${
            lang === l
              ? 'bg-green-600 text-white'
              : 'bg-white text-gray-600 hover:bg-gray-100'
          }`}
        >
          {LABELS[l]}
        </button>
      ))}
    </div>
  );
};

export default LanguageSwitcher;
