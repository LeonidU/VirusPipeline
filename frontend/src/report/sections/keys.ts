// frontend/src/report/sections/keys.ts — enum → translation-key helpers
import type { TranslationKey } from '../../i18n';
import type { DivergenceClass, Tier } from '../types';

export type { DivergenceClass, Tier };

export const divKey = (c: DivergenceClass): TranslationKey => `report.div.${c}` as TranslationKey;
export const tierKey = (t: Tier): TranslationKey => `report.tier.${t}` as TranslationKey;
export const tierDescKey = (t: Tier): TranslationKey => `report.tierDesc.${t}` as TranslationKey;
export const statusKey = (s: string): TranslationKey => `report.var.status.${s}` as TranslationKey;

// Flags are an open set on the server side; unknown ones fall back to the raw name
// (makeTranslator returns the key itself when it is not in the dictionary).
export const flagKey = (f: string): TranslationKey => `report.flag.${f}` as TranslationKey;
export const flagLabel = (t: (k: TranslationKey) => string, f: string): string => {
  const s = t(flagKey(f));
  return s === `report.flag.${f}` ? f.replace(/_/g, ' ') : s;
};
