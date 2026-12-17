import axios from 'axios';

export const api = axios.create({
  baseURL: '/api/v1',
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
});

let csrfToken = '';
let csrfPromise;
let refreshPromise;
const pendingIdempotencyKeys = new Map();

function createIdempotencyKey() {
  return crypto.randomUUID();
}

function idempotencyCacheKey(config) {
  return `${config.method}:${config.url}:${JSON.stringify(config.data ?? null)}`;
}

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
  if (method === 'post' && config.url?.startsWith('/workspaces/')) {
    const cacheKey = idempotencyCacheKey(config);
    if (!config.headers.get('Idempotency-Key')) {
      let key = pendingIdempotencyKeys.get(cacheKey);
      if (!key) {
        key = createIdempotencyKey();
        pendingIdempotencyKeys.set(cacheKey, key);
        if (pendingIdempotencyKeys.size > 1000) {
          pendingIdempotencyKeys.delete(pendingIdempotencyKeys.keys().next().value);
        }
      }
      config.headers.set('Idempotency-Key', key);
      config._idempotencyCacheKey = cacheKey;
    }
  }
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
  (response) => {
    if (response.config?._idempotencyCacheKey) {
      pendingIdempotencyKeys.delete(response.config._idempotencyCacheKey);
    }
    return response;
  },
  async (error) => {
    const config = error.config;
    const code = error.response?.data?.error?.code;
    if (error.response?.status === 403 && code === 'CSRF_INVALID' && config && !config._csrfRetry) {
      config._csrfRetry = true;
      await initializeCsrf(true);
      config.headers.set('X-CSRF-Token', csrfToken);
      return api.request(config);
    }
    if (error.response && config?._idempotencyCacheKey) {
      pendingIdempotencyKeys.delete(config._idempotencyCacheKey);
    }
    return Promise.reject(error);
  },
);
