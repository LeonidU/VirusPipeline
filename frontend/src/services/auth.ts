// frontend/src/services/auth.ts
// Authentication service for future implementation
interface User {
  id: string;
  email: string;
  name: string;
  role?: string;
}

interface LoginCredentials {
  email: string;
  password: string;
}

interface AuthToken {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
}

class AuthService {
  private user: User | null = null;
  private token: string | null = null;

  constructor() {
    // Initialize from localStorage if available
    this.loadAuthFromStorage();
  }

  private loadAuthFromStorage(): void {
    const token = localStorage.getItem('authToken');
    const userStr = localStorage.getItem('user');
    
    if (token) {
      this.token = token;
    }
    
    if (userStr) {
      try {
        this.user = JSON.parse(userStr);
      } catch (error) {
        console.error('Failed to parse stored user data:', error);
      }
    }
  }

  async login(credentials: LoginCredentials): Promise<User> {
    // Mock login for development
    // Replace with actual API call in production
    const mockUser: User = {
      id: '1',
      email: credentials.email,
      name: credentials.email.split('@')[0],
      role: 'user'
    };
    
    const mockToken = 'mock-jwt-token-' + Date.now();
    
    this.user = mockUser;
    this.token = mockToken;
    
    // Store in localStorage
    localStorage.setItem('authToken', mockToken);
    localStorage.setItem('user', JSON.stringify(mockUser));
    
    return mockUser;
  }

  async logout(): Promise<void> {
    this.user = null;
    this.token = null;
    localStorage.removeItem('authToken');
    localStorage.removeItem('user');
  }

  async refreshToken(): Promise<string | null> {
    // Implement token refresh logic
    // For now, return existing token
    return this.token;
  }

  getUser(): User | null {
    return this.user;
  }

  getToken(): string | null {
    return this.token;
  }

  isAuthenticated(): boolean {
    return this.token !== null;
  }

  setAuthHeader(config: any): any {
    if (this.token) {
      config.headers = config.headers || {};
      config.headers.Authorization = `Bearer ${this.token}`;
    }
    return config;
  }
}

export const authService = new AuthService();