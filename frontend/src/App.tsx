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
  const [globalTaskId, setGlobalTaskId] = useState('');

  const renderPage = () => {
    switch (currentPage) {
      case 'home':
        return <HomePage setCurrentPage={setCurrentPage} />;
      case 'pipeline':
        return <SubmitPipeline setCurrentPage={setCurrentPage} setGlobalTaskId={setGlobalTaskId} />;
      case 'monitor':
        return <JobMonitoring globalTaskId={globalTaskId} />;
      case 'results':
        return <Results />;
      default:
        return <HomePage setCurrentPage={setCurrentPage} />;
    }
  };

  return (
    <div className="min-h-screen">
      <Navigation currentPage={currentPage} setCurrentPage={setCurrentPage} />
      {renderPage()}
    </div>
  );
}

export default App;