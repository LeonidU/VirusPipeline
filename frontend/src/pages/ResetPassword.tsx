// frontend/src/pages/ResetPassword.tsx
// Landing page for the one-time link from the reset e-mail:
//   https://pandoradb.org/reset-password?token=...
import React, { useEffect, useState } from 'react';
import { Loader2, AlertCircle, CheckCircle2, ArrowLeft } from 'lucide-react';
import { authService } from '../services/auth';
import { LanguageSwitcher } from '../components/common/LanguageSwitcher';
import { useI18n } from '../i18n';

interface ResetPasswordProps {
  token: string;
  // 'login' after success / back; 'forgot' to request a fresh link.
  onDone: (next: 'login' | 'forgot') => void;
}

type Stage = 'checking' | 'invalid' | 'form' | 'done';

const MIN_PASSWORD_LENGTH = 8;

const inputClass =
  'w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-green-500';

const ResetPassword: React.FC<ResetPasswordProps> = ({ token, onDone }) => {
  const { t } = useI18n();

  const [stage, setStage] = useState<Stage>(token ? 'checking' : 'invalid');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    let alive = true;
    authService
      .verifyResetToken(token)
      .then((ok) => alive && setStage(ok ? 'form' : 'invalid'))
      .catch(() => alive && setStage('invalid'));
    return () => {
      alive = false;
    };
  }, [token]);

  const submit = async () => {
    setError(null);
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(t('auth.errPasswordLength', { min: MIN_PASSWORD_LENGTH }));
      return;
    }
    if (password !== password2) {
      setError(t('reset.errMismatch'));
      return;
    }
    setLoading(true);
    try {
      const ok = await authService.confirmPasswordReset(token, password);
      setStage(ok ? 'done' : 'invalid');
    } catch {
      setError(t('reset.errFailed'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-gradient-to-br from-green-50 to-green-100 flex items-center justify-center px-4">
      <div className="absolute top-3 right-4">
        <LanguageSwitcher />
      </div>

      <div className="w-full max-w-md bg-white rounded-lg shadow-lg p-8">
        <div className="text-center mb-6">
          <h1 className="text-2xl font-bold text-gray-900">{t('auth.brand')}</h1>
          <p className="text-gray-600 mt-1">{t('reset.title')}</p>
        </div>

        {stage === 'checking' && (
          <div className="flex items-center justify-center gap-2 text-gray-600 py-6">
            <Loader2 className="w-5 h-5 animate-spin text-green-600" />
            <span className="text-sm">{t('reset.checking')}</span>
          </div>
        )}

        {stage === 'invalid' && (
          <div className="space-y-4">
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg flex items-start space-x-2">
              <AlertCircle className="w-5 h-5 text-red-500 flex-shrink-0 mt-0.5" />
              <span className="text-red-700 text-sm">{t('reset.errInvalidLink')}</span>
            </div>
            <button
              onClick={() => onDone('forgot')}
              className="w-full bg-green-600 text-white py-2.5 rounded-lg font-medium hover:bg-green-700 transition-colors"
            >
              {t('reset.requestNew')}
            </button>
            <button
              onClick={() => onDone('login')}
              className="w-full flex items-center justify-center gap-1 text-sm text-gray-600 hover:text-gray-900"
            >
              <ArrowLeft className="w-4 h-4" />
              {t('auth.backToLogin')}
            </button>
          </div>
        )}

        {stage === 'done' && (
          <div className="space-y-4">
            <div className="p-3 bg-green-50 border border-green-200 rounded-lg flex items-start space-x-2">
              <CheckCircle2 className="w-5 h-5 text-green-600 flex-shrink-0 mt-0.5" />
              <span className="text-green-800 text-sm">{t('reset.success')}</span>
            </div>
            <button
              onClick={() => onDone('login')}
              className="w-full bg-green-600 text-white py-2.5 rounded-lg font-medium hover:bg-green-700 transition-colors"
            >
              {t('reset.goToLogin')}
            </button>
          </div>
        )}

        {stage === 'form' && (
          <div
            className="space-y-4"
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit();
            }}
          >
            {error && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg flex items-start space-x-2">
                <AlertCircle className="w-5 h-5 text-red-500 flex-shrink-0 mt-0.5" />
                <span className="text-red-700 text-sm">{error}</span>
              </div>
            )}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">{t('reset.newPassword')}</label>
              <input
                type="password"
                className={inputClass}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                autoFocus
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">{t('reset.repeatPassword')}</label>
              <input
                type="password"
                className={inputClass}
                value={password2}
                onChange={(e) => setPassword2(e.target.value)}
                autoComplete="new-password"
              />
            </div>
            <button
              onClick={submit}
              disabled={loading}
              className="w-full flex items-center justify-center space-x-2 bg-green-600 text-white py-2.5 rounded-lg font-medium hover:bg-green-700 transition-colors disabled:opacity-50"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{t('reset.submit')}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default ResetPassword;
