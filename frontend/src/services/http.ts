// frontend/src/services/http.ts
// Installs a one-time fetch interceptor so EVERY same-origin /api request
// carries the bearer token. This lets existing pages (e.g. Results.tsx) keep
// using plain fetch() unchanged while still hitting the now-protected
// endpoints. On a 401 it clears the session and reloads to the login screen.

let installed = false;

export function installHttpInterceptor(): void {
  if (installed) return;
  installed = true;

  const originalFetch = window.fetch.bind(window);

  window.fetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
        ? input.toString()
        : (input as Request).url;

    const isApi = url.includes('/api/');
    const token = localStorage.getItem('authToken');

    if (isApi && token) {
      const headers = new Headers(init.headers || (input instanceof Request ? input.headers : undefined));
      if (!headers.has('Authorization')) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      init = { ...init, headers };
    }

    const response = await originalFetch(input as any, init);

    // Don't bounce on the auth endpoints themselves (login returns 401 on bad
    // credentials, which the form handles locally).
    if (response.status === 401 && isApi && !url.includes('/api/v1/auth/')) {
      localStorage.removeItem('authToken');
      localStorage.removeItem('user');
      window.location.reload();
    }

    return response;
  };
}
