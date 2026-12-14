import { createContext, useContext, useState, useCallback, useEffect, useRef, type ReactNode } from 'react';
import { api, registerUnauthorizedHandler, setApiKey } from '../api/client';
import { getMe } from '../api/auth';
import type { Developer } from '../api/types';

interface AuthState {
  apiKey: string | null;
  developer: Developer | null;
  loading: boolean;
  login: (key: string) => Promise<void>;
  replaceApiKey: (key: string) => void;
  updateDeveloper: (updates: Partial<Developer>) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

const STORAGE_KEY = 'grantex_api_key';
const SESSION_KEYS_TO_CLEAR = [
  STORAGE_KEY,
  'gx_admin_key',
  'grantex_principal_sso_token',
  'grantex_sso_login_state',
  'grantex_sso_return',
] as const;

function clearAllSessionSecrets() {
  for (const key of SESSION_KEYS_TO_CLEAR) {
    sessionStorage.removeItem(key);
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [apiKey, setKey] = useState<string | null>(() => sessionStorage.getItem(STORAGE_KEY));
  const [developer, setDeveloper] = useState<Developer | null>(null);
  const [loading, setLoading] = useState(!!sessionStorage.getItem(STORAGE_KEY));
  const apiKeyRef = useRef<string | null>(apiKey);
  apiKeyRef.current = apiKey;

  const replaceApiKey = useCallback((key: string) => {
    setApiKey(key);
    sessionStorage.setItem(STORAGE_KEY, key);
    setKey(key);
  }, []);

  const updateDeveloper = useCallback((updates: Partial<Developer>) => {
    setDeveloper((current) => current ? { ...current, ...updates } : current);
  }, []);

  const clearLocalSession = useCallback(() => {
    clearAllSessionSecrets();
    setApiKey(null);
    setKey(null);
    setDeveloper(null);
  }, []);

  const login = useCallback(async (key: string) => {
    const previousKey = apiKeyRef.current;
    setApiKey(key);
    try {
      const dev = await getMe();
      if (dev.ssoEnforced && !dev.humanSession) {
        throw new Error('SSO_REQUIRED');
      }
      replaceApiKey(key);
      setDeveloper(dev);
    } catch (error) {
      setApiKey(previousKey);
      throw error;
    }
  }, [replaceApiKey]);

  const logout = useCallback(() => {
    const currentKey = apiKeyRef.current;
    if (currentKey?.startsWith('gx_sso_')) {
      // Best-effort server-side revocation before clearing local credentials.
      setApiKey(currentKey);
      void api.del('/v1/sso/sessions/current').catch(() => {});
    }
    clearLocalSession();
  }, [clearLocalSession]);

  useEffect(() => {
    registerUnauthorizedHandler(() => {
      if (apiKeyRef.current) {
        clearLocalSession();
      }
    });
    return () => {
      registerUnauthorizedHandler(null);
    };
  }, [clearLocalSession]);

  // Restore session on mount
  useEffect(() => {
    const stored = sessionStorage.getItem(STORAGE_KEY);
    if (!stored) return;
    setApiKey(stored);
    getMe()
      .then((dev) => {
        if (dev.ssoEnforced && !dev.humanSession) throw new Error('SSO_REQUIRED');
        setDeveloper(dev);
      })
      .catch(() => {
        clearAllSessionSecrets();
        setApiKey(null);
        setKey(null);
      })
      .finally(() => setLoading(false));
  }, []);

  return (
    <AuthContext.Provider value={{ apiKey, developer, loading, login, replaceApiKey, updateDeveloper, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
