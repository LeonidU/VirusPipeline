// frontend/src/services/auth.ts
// Real authentication service backed by /api/v1/auth/*.

export interface User {
  id: number;
  username: string;
  email: string;
  first_name: string;
  last_name: string;
  affiliation: string;
  is_active: boolean;
  is_admin: boolean;
  created_at?: string;
}

export interface RegisterPayload {
  username: string;
  email: string;
  first_name: string;
  last_name: string;
  affiliation: string;
  password: string;
}

// Relative URLs — nginx proxies /api to the backend.
const API_BASE_URL =
  (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_API_URL) || '';

const TOKEN_KEY = 'authToken';
const USER_KEY = 'user';

async function postJson(path: string, body: unknown): Promise<{ ok: boolean; data: any }> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
}

class AuthService {
  getToken(): string | null {
    return localStorage.getItem(TOKEN_KEY);
  }

  getUser(): User | null {
    const raw = localStorage.getItem(USER_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as User;
    } catch {
      return null;
    }
  }

  isAuthenticated(): boolean {
    return !!this.getToken();
  }

  isAdmin(): boolean {
    return !!this.getUser()?.is_admin;
  }

  private store(token: string, user: User): void {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  }

  async login(username: string, password: string): Promise<User> {
    const res = await fetch(`${API_BASE_URL}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Login failed');
    }
    const data = await res.json();
    this.store(data.access_token, data.user);
    return data.user as User;
  }

  async register(payload: RegisterPayload): Promise<string> {
    const { ok, data } = await postJson('/api/v1/auth/register', payload);
    if (!ok) {
      throw new Error(data.detail || 'Registration failed');
    }
    return data.message as string;
  }

  // ── Password reset ────────────────────────────────────────────────────────
  // The backend answers the same way whether the e-mail exists or not, so the
  // UI never learns (and never shows) whether an account is registered.
  async requestPasswordReset(email: string): Promise<void> {
    const { ok, data } = await postJson('/api/v1/auth/password-reset/request', { email });
    if (!ok) {
      throw new Error(typeof data.detail === 'string' ? data.detail : 'Request failed');
    }
  }

  async verifyResetToken(token: string): Promise<boolean> {
    const { ok } = await postJson('/api/v1/auth/password-reset/verify', { token });
    return ok;
  }

  // Returns false if the link is invalid / used / expired.
  async confirmPasswordReset(token: string, newPassword: string): Promise<boolean> {
    const { ok } = await postJson('/api/v1/auth/password-reset/confirm', {
      token,
      new_password: newPassword,
    });
    return ok;
  }

  // Validate the stored token and refresh the cached user. Returns null if
  // the token is missing/expired/invalid.
  async me(): Promise<User | null> {
    const token = this.getToken();
    if (!token) return null;
    const res = await fetch(`${API_BASE_URL}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      this.logout();
      return null;
    }
    const user = (await res.json()) as User;
    localStorage.setItem(USER_KEY, JSON.stringify(user));
    return user;
  }

  logout(): void {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  }
}

export const authService = new AuthService();
