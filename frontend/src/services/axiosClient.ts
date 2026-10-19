// frontend/src/services/axiosClient.ts
/**
 * The one axios instance every service shares. Lives in its own module so
 * services/upload.ts and services/api.ts can both use it without importing
 * each other. Interceptors are attached here, once (axios.create instances
 * do not inherit anything from the global axios — nor from the window.fetch
 * interceptor in services/http.ts, which only covers plain fetch() calls).
 */
import axios, { AxiosInstance } from 'axios';

// ── API Base URL ───────────────────────────────────────────────
// Priority:
//   1. VITE_API_URL env var (if set at build time)
//   2. Relative URL "/api/v1" (works with nginx proxy on any host)
function getApiBaseUrl(): string {
  // Build-time env var override
  if (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_URL) {
    const url = import.meta.env.VITE_API_URL;
    // Ensure it ends with /api/v1
    return url.endsWith('/api/v1') ? url : `${url}/api/v1`;
  }

  // Dev server on port 3000 (Vite proxy handles /api)
  // Production nginx handles /api proxy
  // Both cases: use relative URL
  return '/api/v1';
}

const API_BASE_URL = getApiBaseUrl();

// Create axios instance
const axiosInstance: AxiosInstance = axios.create({
  baseURL: API_BASE_URL,
  timeout: 60000,
  headers: {
    'Content-Type': 'application/json',
  },
});

axiosInstance.interceptors.request.use((config) => {
  const token = localStorage.getItem('authToken');
  if (token) {
    config.headers = config.headers || {};
    (config.headers as any).Authorization = `Bearer ${token}`;
  }
  return config;
});

axiosInstance.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error?.response?.status === 401) {
      localStorage.removeItem('authToken');
      localStorage.removeItem('user');
      window.location.reload();
    }
    return Promise.reject(error);
  }
);

export default axiosInstance;
