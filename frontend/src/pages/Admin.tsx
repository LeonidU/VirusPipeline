// frontend/src/pages/Admin.tsx
import React, { useCallback, useEffect, useState } from 'react';
import {
  Users,
  UserCheck,
  Trash2,
  RefreshCw,
  Loader2,
  AlertCircle,
  ShieldCheck,
  ShieldOff,
  Clock,
} from 'lucide-react';
import { authService, User } from '../services/auth';

const API_BASE_URL =
  (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_API_URL) || '';

const Admin: React.FC = () => {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const me = authService.getUser();

  // Token is attached automatically by the http interceptor.
  const fetchUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/users`);
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || 'Failed to load users');
      }
      setUsers(await res.json());
    } catch (e: any) {
      setError(e.message || 'Failed to load users');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchUsers();
  }, [fetchUsers]);

  const approve = async (user: User) => {
    setBusyId(user.id);
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/users/${user.id}/approve`, {
        method: 'POST',
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || 'Approval failed');
      }
      await fetchUsers();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (user: User) => {
    if (
      !confirm(
        `Delete user "${user.username}"?\n\nThis also permanently deletes all of ` +
          `their jobs and result files from storage. This cannot be undone.`
      )
    )
      return;
    setBusyId(user.id);
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/users/${user.id}?purge_data=true`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || 'Delete failed');
      }
      await fetchUsers();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusyId(null);
    }
  };

  const setAdmin = async (user: User, isAdmin: boolean) => {
    const question = isAdmin
      ? `Make "${user.username}" an administrator?\n\nThey will be able to approve, ` +
        `delete and promote users, and see every job on the platform.`
      : `Revoke administrator rights from "${user.username}"?`;
    if (!confirm(question)) return;
    setBusyId(user.id);
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/users/${user.id}/admin`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_admin: isAdmin }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || 'Failed to update admin status');
      }
      await fetchUsers();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusyId(null);
    }
  };

  const pending = users.filter((u) => !u.is_active);
  const active = users.filter((u) => u.is_active);

  const Row: React.FC<{ user: User; showApprove: boolean }> = ({ user, showApprove }) => (
    <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100 last:border-b-0">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="font-medium text-gray-900">{user.username}</span>
          {user.is_admin && (
            <span className="inline-flex items-center gap-1 text-xs bg-green-100 text-green-700 px-1.5 py-0.5 rounded">
              <ShieldCheck className="w-3 h-3" /> admin
            </span>
          )}
        </div>
        <div className="text-sm text-gray-600 truncate">
          {user.first_name} {user.last_name} · {user.affiliation}
        </div>
        <div className="text-xs text-gray-400">{user.email}</div>
      </div>
      <div className="flex items-center gap-2 flex-shrink-0">
        {showApprove && (
          <button
            onClick={() => approve(user)}
            disabled={busyId === user.id}
            className="flex items-center gap-1 px-3 py-1.5 text-sm bg-green-600 text-white rounded hover:bg-green-700 disabled:opacity-50"
          >
            {busyId === user.id ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <UserCheck className="w-4 h-4" />
            )}
            Approve
          </button>
        )}
        {!showApprove && me?.id !== user.id && (
          <button
            onClick={() => setAdmin(user, !user.is_admin)}
            disabled={busyId === user.id}
            title={user.is_admin ? 'Revoke administrator rights' : 'Grant administrator rights'}
            className={
              'flex items-center gap-1 px-3 py-1.5 text-sm border rounded disabled:opacity-50 ' +
              (user.is_admin
                ? 'border-gray-300 text-gray-700 hover:bg-gray-50'
                : 'border-green-600 text-green-700 hover:bg-green-50')
            }
          >
            {user.is_admin ? (
              <ShieldOff className="w-4 h-4" />
            ) : (
              <ShieldCheck className="w-4 h-4" />
            )}
            {user.is_admin ? 'Revoke admin' : 'Make admin'}
          </button>
        )}
        {me?.id !== user.id && (
          <button
            onClick={() => remove(user)}
            disabled={busyId === user.id}
            className="flex items-center gap-1 px-3 py-1.5 text-sm border border-red-300 text-red-700 rounded hover:bg-red-50 disabled:opacity-50"
          >
            <Trash2 className="w-4 h-4" />
            Delete
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-gradient-to-br from-green-50 to-green-100 py-8">
      <div className="max-w-4xl mx-auto px-4">
        <div className="bg-white rounded-lg shadow-lg p-6">
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center gap-2">
              <Users className="w-6 h-6 text-green-600" />
              <h2 className="text-2xl font-bold text-gray-900">User Administration</h2>
            </div>
            <button
              onClick={fetchUsers}
              disabled={loading}
              className="flex items-center gap-2 px-3 py-1.5 border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              <span className="text-sm">Refresh</span>
            </button>
          </div>

          {error && (
            <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg flex items-center gap-2">
              <AlertCircle className="w-5 h-5 text-red-500" />
              <span className="text-red-700 text-sm">{error}</span>
            </div>
          )}

          {/* Pending approvals */}
          <div className="mb-8">
            <h3 className="flex items-center gap-2 text-lg font-semibold text-gray-800 mb-2">
              <Clock className="w-5 h-5 text-amber-500" />
              Pending Approval ({pending.length})
            </h3>
            <div className="border border-gray-200 rounded-lg overflow-hidden">
              {pending.length === 0 ? (
                <div className="px-4 py-6 text-center text-gray-500 text-sm">
                  No pending registrations.
                </div>
              ) : (
                pending.map((u) => <Row key={u.id} user={u} showApprove />)
              )}
            </div>
          </div>

          {/* Active users */}
          <div>
            <h3 className="flex items-center gap-2 text-lg font-semibold text-gray-800 mb-2">
              <UserCheck className="w-5 h-5 text-green-600" />
              Active Users ({active.length})
            </h3>
            <div className="border border-gray-200 rounded-lg overflow-hidden">
              {active.length === 0 ? (
                <div className="px-4 py-6 text-center text-gray-500 text-sm">No active users.</div>
              ) : (
                active.map((u) => <Row key={u.id} user={u} showApprove={false} />)
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Admin;
