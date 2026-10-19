// frontend/src/App.tsx
import React, { useEffect, useState } from 'react';
import { LogOut, ShieldCheck, Loader2 } from 'lucide-react';
import { Navigation } from './components/common/Navigation';
import { LanguageSwitcher } from './components/common/LanguageSwitcher';
import HomePage from './pages/HomePage';
import SubmitPipeline from './pages/SubmitPipeline';
import JobMonitoring from './pages/JobMonitoring';
import Results from './pages/Results';
import Auth, { AuthMode } from './pages/Auth';
import ResetPassword from './pages/ResetPassword';
import Admin from './pages/Admin';
import { authService, User } from './services/auth';
import { installHttpInterceptor } from './services/http';
import { I18nProvider, useI18n } from './i18n';
import './styles/globals.css';

// Attach the bearer token to every /api request (and bounce on 401).
installHttpInterceptor();

// The reset e-mail links to /reset-password?token=... (nginx serves
// index.html for any path). Returns the token, '' if the path matches but the
// token is missing, or null if this is not the reset page.
function readResetToken(): string | null {
  const path = window.location.pathname.replace(/\/+$/, '');
  if (path !== '/reset-password') return null;
  return new URLSearchParams(window.location.search).get('token') || '';
}

// Inner component so that useI18n() is called under the provider.
function AppShell() {
  const { t } = useI18n();

  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  const [resetToken, setResetToken] = useState<string | null>(readResetToken);
  const [authMode, setAuthMode] = useState<AuthMode>('login');

  const [currentPage, setCurrentPage] = useState('home');
  const [history, setHistory] = useState<string[]>([]);
  const [globalTaskId, setGlobalTaskId] = useState('');

  // On load, validate any stored token.
  useEffect(() => {
    authService
      .me()
      .then((u) => setUser(u))
      .finally(() => setAuthChecked(true));
  }, []);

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

  const handleLogout = () => {
    authService.logout();
    setUser(null);
    setAuthMode('login');
    setCurrentPage('home');
    setHistory([]);
  };

  // Leaving the reset page: drop the token from the address bar and go to
  // the login screen (signed out — the user should sign in with the new
  // password).
  const finishReset = (next: 'login' | 'forgot') => {
    window.history.replaceState(null, '', '/');
    authService.logout();
    setUser(null);
    setAuthMode(next);
    setResetToken(null);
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
      case 'admin':
        return user?.is_admin ? <Admin /> : <HomePage setCurrentPage={navigateTo} />;
      default:
        return <HomePage setCurrentPage={navigateTo} />;
    }
  };

  // The reset page is public and takes precedence over everything else.
  if (resetToken !== null) {
    return <ResetPassword token={resetToken} onDone={finishReset} />;
  }

  // Block the app until we know whether the session is valid.
  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-green-50">
        <Loader2 className="w-8 h-8 animate-spin text-green-600" />
      </div>
    );
  }

  if (!user) {
    // key forces a fresh form when we arrive with a different initial mode
    return <Auth key={authMode} onAuthed={setUser} initialMode={authMode} />;
  }

  return (
    <div className="min-h-screen">
      {/* Account bar */}
      <div className="bg-white border-b border-gray-200 px-4 py-2 flex items-center justify-end gap-3 text-sm">
        <span className="text-gray-600">
          {t('app.signedInAs')}{' '}
          <span className="font-medium text-gray-900">{user.username}</span>
        </span>
        {user.is_admin && (
          <button
            onClick={() => navigateTo('admin')}
            className="flex items-center gap-1 px-2.5 py-1 rounded text-green-700 hover:bg-green-50"
          >
            <ShieldCheck className="w-4 h-4" />
            {t('app.admin')}
          </button>
        )}
        <button
          onClick={handleLogout}
          className="flex items-center gap-1 px-2.5 py-1 rounded text-gray-700 hover:bg-gray-100"
        >
          <LogOut className="w-4 h-4" />
          {t('app.logout')}
        </button>
        <LanguageSwitcher className="ml-1" />
      </div>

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

function App() {
  return (
    <I18nProvider>
      <AppShell />
    </I18nProvider>
  );
}

export default App;
