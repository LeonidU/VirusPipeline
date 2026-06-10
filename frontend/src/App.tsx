// frontend/src/App.tsx
import React, { useState } from 'react';
import { Navigation } from './components/common/Navigation';
import HomePage from './pages/HomePage';
import SubmitPipeline from './pages/SubmitPipeline';
import JobMonitoring from './pages/JobMonitoring';
import Results from './pages/Results';
import './styles/globals.css';

function App() {
  const [currentPage, setCurrentPage] = useState('home');
  const [history, setHistory] = useState<string[]>([]);
  const [globalTaskId, setGlobalTaskId] = useState('');

  // Wrapped navigation: records where we came from so "Back" can return there.
  // Every page already calls setCurrentPage, so routing them through this
  // keeps the history without touching any page component.
  const navigateTo = (page: string) => {
    if (page === currentPage) return;
    setHistory((prev) => [...prev, currentPage]);
    setCurrentPage(page);
  };

  const goBack = () => {
    setHistory((prev) => {
      if (prev.length === 0) return prev;
      setCurrentPage(prev[prev.length - 1]);
      return prev.slice(0, -1);
    });
  };

  const renderPage = () => {
    switch (currentPage) {
      case 'home':
        return <HomePage setCurrentPage={navigateTo} />;
      case 'pipeline':
        return <SubmitPipeline setCurrentPage={navigateTo} setGlobalTaskId={setGlobalTaskId} />;
      case 'monitor':
        return <JobMonitoring globalTaskId={globalTaskId} />;
      case 'results':
        return <Results />;
      default:
        return <HomePage setCurrentPage={navigateTo} />;
    }
  };

  return (
    <div className="min-h-screen">
      <Navigation
        currentPage={currentPage}
        setCurrentPage={navigateTo}
        goBack={goBack}
        canGoBack={history.length > 0}
      />
      {renderPage()}
    </div>
  );
}

export default App;
