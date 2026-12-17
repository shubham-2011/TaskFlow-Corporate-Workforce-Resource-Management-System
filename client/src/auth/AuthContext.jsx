import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, initializeCsrf, refreshSession } from '../services/api';

const AuthContext = createContext(null);

function responseMessage(error) {
  const apiError = error.response?.data?.error;
  if (apiError?.code === 'VALIDATION_ERROR' && Array.isArray(apiError.details)) {
    return apiError.details
      .map((issue) => {
        const field = Array.isArray(issue.path) && issue.path.length
          ? issue.path.join('.')
          : 'Form';
        return `${field}: ${issue.message}`;
      })
      .join(' ');
  }
  if (!error.response) {
    return 'TaskFlow server is unavailable. Start the API and MongoDB, then try again.';
  }
  return apiError?.message ?? 'The request could not be completed.';
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const interceptorId = api.interceptors.response.use(
      (response) => response,
      (error) => {
        if (error.response?.status === 401) setUser(null);
        return Promise.reject(error);
      },
    );
    return () => api.interceptors.response.eject(interceptorId);
  }, []);

  useEffect(() => {
    let active = true;
    async function restoreSession() {
      try {
        await initializeCsrf();
        let response;
        try {
          response = await api.get('/auth/me');
        } catch (error) {
          if (error.response?.status !== 401) throw error;
          await refreshSession();
          response = await api.get('/auth/me');
        }
        if (active) setUser(response.data.data.user);
      } catch {
        if (active) setUser(null);
      } finally {
        if (active) setLoading(false);
      }
    }
    restoreSession();
    return () => {
      active = false;
    };
  }, []);

  async function login(credentials) {
    try {
      const { data } = await api.post('/auth/login', credentials);
      setUser(data.data.user);
    } catch (error) {
      throw new Error(responseMessage(error));
    }
  }

  async function register(details) {
    try {
      const { data } = await api.post('/auth/register', details);
      setUser(data.data.user);
    } catch (error) {
      throw new Error(responseMessage(error));
    }
  }

  async function logout() {
    try {
      await api.post('/auth/logout');
    } finally {
      setUser(null);
    }
  }

  const updateUser = useCallback((updatedUser) => {
    setUser(updatedUser);
  }, []);

  const value = useMemo(
    () => ({ user, loading, login, register, logout, updateUser }),
    [user, loading, updateUser],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
