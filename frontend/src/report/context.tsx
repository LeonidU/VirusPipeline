// frontend/src/report/context.tsx
// Report-wide context: the data, the UI language and a translator bound to it.
// The language of the UI labels can be switched inside the report; the LLM text
// stays in the language it was generated in (data.generation.language).
import React, { createContext, useContext, useMemo, useState } from 'react';
import { makeTranslator, htmlLang, type Lang, type TranslationKey } from '../i18n';
import type { ReportData } from './types';

type Params = Record<string, string | number>;

interface ReportCtx {
  data: ReportData;
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (key: TranslationKey, params?: Params) => string;
}

const Ctx = createContext<ReportCtx | null>(null);

export const ReportProvider: React.FC<{ data: ReportData; children: React.ReactNode }> = ({ data, children }) => {
  const [lang, setLang] = useState<Lang>(data.generation?.language ?? 'en');
  const value = useMemo(() => {
    document.documentElement.lang = htmlLang(lang);
    return { data, lang, setLang, t: makeTranslator(lang) };
  }, [data, lang]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
};

export function useReport(): ReportCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useReport outside <ReportProvider>');
  return ctx;
}
