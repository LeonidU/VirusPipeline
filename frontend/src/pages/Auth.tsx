// frontend/src/pages/Auth.tsx
import React, { useState } from 'react';
import { LogIn, UserPlus, Loader2, AlertCircle, CheckCircle2 } from 'lucide-react';
import { authService, User } from '../services/auth';
import { LanguageSwitcher } from '../components/common/LanguageSwitcher';
import { useI18n } from '../i18n';

interface AuthProps {
  onAuthed: (user: User) => void;
}

type Mode = 'login' | 'register';

const MIN_PASSWORD_LENGTH = 8;

const inputClass =
  'w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-green-500';

const Auth: React.FC<AuthProps> = ({ onAuthed }) => {
  const { t } = useI18n();

  const [mode, setMode] = useState<Mode>('login');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // login fields
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  // register fields
  const [email, setEmail] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [affiliation, setAffiliation] = useState('');

  const reset = () => {
    setError(null);
    setNotice(null);
  };

  const switchMode = (m: Mode) => {
    reset();
    setMode(m);
  };

  const handleLogin = async () => {
    reset();
    if (!username || !password) {
      setError(t('auth.errMissingCredentials'));
      return;
    }
    setLoading(true);
    try {
      const user = await authService.login(username, password);
      onAuthed(user);
    } catch (e: any) {
      // Backend `detail` messages are passed through as-is (English).
      setError(e.message || t('auth.errLoginFailed'));
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async () => {
    reset();
    if (!username || !email || !firstName || !lastName || !affiliation || !password) {
      setError(t('auth.errAllFieldsRequired'));
      return;
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(t('auth.errPasswordLength', { min: MIN_PASSWORD_LENGTH }));
      return;
    }
    setLoading(true);
    try {
      const message = await authService.register({
        username,
        email,
        first_name: firstName,
        last_name: lastName,
        affiliation,
        password,
      });
      setNotice(message);
      setMode('login');
      setPassword('');
    } catch (e: any) {
      setError(e.message || t('auth.errRegisterFailed'));
    } finally {
      setLoading(false);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      mode === 'login' ? handleLogin() : handleRegister();
    }
  };

  return (
    <div className="relative min-h-screen bg-gradient-to-br from-green-50 to-green-100 flex items-center justify-center px-4">
      {/* Language toggle — top-right, same position as in the account bar */}
      <div className="absolute top-3 right-4">
        <LanguageSwitcher />
      </div>

      <div className="w-full max-w-md bg-white rounded-lg shadow-lg p-8">
        <div className="text-center mb-6">
          <h1 className="text-2xl font-bold text-gray-900">{t('auth.brand')}</h1>
          <p className="text-gray-600 mt-1">
            {mode === 'login' ? t('auth.signInSubtitle') : t('auth.registerSubtitle')}
          </p>
        </div>

        {/* Mode toggle */}
        <div className="flex mb-6 bg-gray-100 rounded-lg p-1">
          <button
            onClick={() => switchMode('login')}
            className={`flex-1 flex items-center justify-center space-x-2 py-2 rounded-md text-sm font-medium transition-colors ${
              mode === 'login' ? 'bg-white text-green-700 shadow' : 'text-gray-600'
            }`}
          >
            <LogIn className="w-4 h-4" />
            <span>{t('auth.tabLogin')}</span>
          </button>
          <button
            onClick={() => switchMode('register')}
            className={`flex-1 flex items-center justify-center space-x-2 py-2 rounded-md text-sm font-medium transition-colors ${
              mode === 'register' ? 'bg-white text-green-700 shadow' : 'text-gray-600'
            }`}
          >
            <UserPlus className="w-4 h-4" />
            <span>{t('auth.tabRegister')}</span>
          </button>
        </div>

        {notice && (
          <div className="mb-4 p-3 bg-green-50 border border-green-200 rounded-lg flex items-start space-x-2">
            <CheckCircle2 className="w-5 h-5 text-green-600 flex-shrink-0 mt-0.5" />
            <span className="text-green-800 text-sm">{notice}</span>
          </div>
        )}
        {error && (
          <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg flex items-start space-x-2">
            <AlertCircle className="w-5 h-5 text-red-500 flex-shrink-0 mt-0.5" />
            <span className="text-red-700 text-sm">{error}</span>
          </div>
        )}

        <div className="space-y-4" onKeyDown={onKeyDown}>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">{t('auth.username')}</label>
            <input
              className={inputClass}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
            />
          </div>

          {mode === 'register' && (
            <>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('auth.email')}</label>
                <input
                  type="email"
                  className={inputClass}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('auth.firstName')}</label>
                  <input
                    className={inputClass}
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('auth.lastName')}</label>
                  <input
                    className={inputClass}
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('auth.affiliation')}</label>
                <input
                  className={inputClass}
                  value={affiliation}
                  onChange={(e) => setAffiliation(e.target.value)}
                />
              </div>
            </>
          )}

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">{t('auth.password')}</label>
            <input
              type="password"
              className={inputClass}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            />
          </div>

          <button
            onClick={mode === 'login' ? handleLogin : handleRegister}
            disabled={loading}
            className="w-full flex items-center justify-center space-x-2 bg-green-600 text-white py-2.5 rounded-lg font-medium hover:bg-green-700 transition-colors disabled:opacity-50"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{mode === 'login' ? t('auth.submitLogin') : t('auth.submitRegister')}</span>
          </button>

          {mode === 'register' && (
            <p className="text-xs text-gray-500 text-center">{t('auth.approvalNotice')}</p>
          )}
        </div>
      </div>
    </div>
  );
};

export default Auth;
