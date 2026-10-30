// frontend/src/report/ReportApp.tsx — the standalone report page, section by section
import React from 'react';
import { ReportProvider } from './context';
import type { ReportData } from './types';
import { TopBar, TitleBlock } from './sections/Header';
import { AiSummary } from './sections/AiSummary';
import { Qc } from './sections/Qc';
import { Classification } from './sections/Classification';
import { Taxonomy } from './sections/Taxonomy';
import { Viruses } from './sections/Viruses';
import { Coverage } from './sections/Coverage';
import { Variants } from './sections/Variants';
import { Novel } from './sections/Novel';
import { Methods } from './sections/Methods';

export const ReportApp: React.FC<{ data: ReportData }> = ({ data }) => (
  <ReportProvider data={data}>
    <div className="min-h-screen bg-gradient-to-br from-green-50 to-green-100">
      <TopBar />
      <main className="max-w-7xl mx-auto px-4 py-6">
        <TitleBlock />
        <AiSummary />
        <Qc />
        <Classification />
        <Taxonomy />
        <Viruses />
        <Coverage />
        <Variants />
        <Novel />
        <Methods />
      </main>
    </div>
  </ReportProvider>
);
