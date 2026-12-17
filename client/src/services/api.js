import axios from 'axios';

export const api = axios.create({
  baseURL: '/api/v1',
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
});

let csrfToken = '';
let csrfPromise;
let refreshPromise;

export function initializeCsrf(force = false) {
  if (force) csrfToken = '';
  if (!csrfPromise) {
    const request = api.get('/auth/csrf')
      .then(({ data }) => {
        csrfToken = data.data.csrfToken;
      });
    const pending = request.finally(() => {
      if (csrfPromise === pending) csrfPromise = undefined;
    });
    csrfPromise = pending;
  }
  return csrfPromise;
}

export function refreshSession() {
  if (!refreshPromise) {
    refreshPromise = api.post('/auth/refresh').finally(() => {
      refreshPromise = undefined;
    });
  }
  return refreshPromise;
}

api.interceptors.request.use((config) => {
  const method = (config.method ?? 'get').toLowerCase();
  if (!['get', 'head', 'options'].includes(method)) {
    if (!csrfToken) {
      return initializeCsrf().then(() => {
        config.headers.set('X-CSRF-Token', csrfToken);
        return config;
      });
    }
    config.headers.set('X-CSRF-Token', csrfToken);
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const config = error.config;
    const code = error.response?.data?.error?.code;
    if (error.response?.status === 403 && code === 'CSRF_INVALID' && config && !config._csrfRetry) {
      config._csrfRetry = true;
      await initializeCsrf(true);
      config.headers.set('X-CSRF-Token', csrfToken);
      return api.request(config);
    }
    return Promise.reject(error);
  },
);
