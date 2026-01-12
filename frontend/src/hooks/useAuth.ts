import { useState, useEffect, useCallback } from 'react';

interface User {
  id: string;
  email: string;
  name: string;
}

export const useAuth = () => {
  const [user, setUser] = useState<User | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Check for existing auth token
    const token = localStorage.getItem('authToken');
    if (token) {
      // Validate token and get user info
      setIsAuthenticated(true);
      // Mock user data - replace with actual API call
      setUser({
        id: '1',
        email: 'user@example.com',
        name: 'User',
      });
    }
    setLoading(false);
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    // Mock login - replace with actual API call
    const token = 'mock-jwt-token';
    localStorage.setItem('authToken', token);
    setIsAuthenticated(true);
    setUser({
      id: '1',
      email,
      name: email.split('@')[0],
    });
    return true;
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem('authToken');
    setIsAuthenticated(false);
    setUser(null);
  }, []);

  return {
    user,
    isAuthenticated,
    loading,
    login,
    logout,
  };
};