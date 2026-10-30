// frontend/src/i18n/index.tsx
// Minimal i18n: React context + typed dictionaries. No external dependencies.
//
// Usage:
//   const { t, lang, setLang } = useI18n();
//   <h1>{t('app.title')}</h1>
//   t('auth.errPasswordLength', { min: 8 })   // "{min}" interpolation

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { en, TranslationKey } from './en';
import { ru } from './ru';
import { zh } from './zh';

export type Lang = 'en' | 'ru' | 'zh';

export const LANGS: Lang[] = ['en', 'ru', 'zh'];

// BCP-47 tags for <html lang>; 'zh' is rendered as Simplified Chinese.
const HTML_LANG: Record<Lang, string> = { en: 'en', ru: 'ru', zh: 'zh-CN' };

const DICTS: Record<Lang, Record<TranslationKey, string>> = { en, ru, zh };

const STORAGE_KEY = 'lang';

type Params = Record<string, string | number>;

interface I18nContextValue {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (key: TranslationKey, params?: Params) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

function detectInitialLang(): Lang {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored && (LANGS as string[]).includes(stored)) return stored as Lang;
  } catch {
    /* localStorage unavailable (SSR / privacy mode) */
  }
  const nav = (typeof navigator !== 'undefined' && navigator.language) || 'en';
  const navLc = nav.toLowerCase();
  if (navLc.startsWith('ru')) return 'ru';
  if (navLc.startsWith('zh')) return 'zh';
  return 'en';
}

function interpolate(template: string, params?: Params): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_, k: string) =>
    k in params ? String(params[k]) : `{${k}}`,
  );
}

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<Lang>(detectInitialLang);

  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    try {
      localStorage.setItem(STORAGE_KEY, l);
    } catch {
      /* ignore */
    }
  }, []);

  // Keep <html lang> in sync for screen readers / hyphenation.
  useEffect(() => {
    document.documentElement.lang = HTML_LANG[lang];
  }, [lang]);

  const t = useCallback(
    (key: TranslationKey, params?: Params) => {
      const dict = DICTS[lang];
      // Fall back to English, then to the key itself, so a missing string
      // never renders as an empty node.
      const raw = dict[key] ?? en[key] ?? key;
      return interpolate(raw, params);
    },
    [lang],
  );

  const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

/**
 * Translator bound to a fixed language, for code that runs outside the React
 * provider (the standalone HTML report sets its language from the report data).
 */
export function makeTranslator(lang: Lang): (key: TranslationKey, params?: Params) => string {
  const dict = DICTS[lang] ?? en;
  return (key, params) => interpolate(dict[key] ?? en[key] ?? key, params);
}

export function htmlLang(lang: Lang): string {
  return HTML_LANG[lang];
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used inside <I18nProvider>');
  }
  return ctx;
}

export type { TranslationKey };
