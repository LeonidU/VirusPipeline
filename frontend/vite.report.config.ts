// frontend/vite.report.config.ts
//
// Second build: the downloadable, self-contained HTML report template.
//
//   npx vite build --config vite.report.config.ts
//
// Produces dist/report.html with every script and stylesheet inlined (no
// external requests — the file must open offline, years from now). The main
// app fetches this template at run time, injects the report JSON into the
// <script id="pandora-report-data"> placeholder and hands the result to the
// user as a download (src/report/buildReport.ts). Runs after the main build;
// emptyOutDir is off so dist/ keeps the application.

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import path from 'path';

export default defineConfig({
  plugins: [react(), viteSingleFile()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@components': path.resolve(__dirname, './src/components'),
      '@utils': path.resolve(__dirname, './src/utils'),
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    sourcemap: false,
    minify: 'terser',
    terserOptions: { compress: { drop_console: true, drop_debugger: true } },
    rollupOptions: {
      input: path.resolve(__dirname, 'report.html'),
    },
  },
  define: {
    // Keep the bundle free of the dev-server environment.
    'process.env': {},
  },
});
