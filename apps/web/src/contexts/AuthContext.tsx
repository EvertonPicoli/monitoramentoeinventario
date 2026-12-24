import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, getAccessToken, getStoredUser, onUnauthorized, setAccessToken, setStoredUser } from '@/lib/api';
import type { AuthResponse, AuthUser } from '@/types/api';

const REFRESH_TOKEN_KEY = 'infrawatch_refresh_token';

function getStoredRefreshToken(): string | null {
  try {
    return localStorage.getItem(REFRESH_TOKEN_KEY) || sessionStorage.getItem(REFRESH_TOKEN_KEY);
  } catch {
    return null;
  }
}

function setStoredRefreshToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(REFRESH_TOKEN_KEY, token);
      sessionStorage.setItem(REFRESH_TOKEN_KEY, token);
    } else {
      localStorage.removeItem(REFRESH_TOKEN_KEY);
      sessionStorage.removeItem(REFRESH_TOKEN_KEY);
    }
  } catch {
    // ignora erro de storage
  }
}

interface AuthContextValue {
  user: AuthUser | null;
  isAuthenticated: boolean;
  selectedCompanyId: string;
  setSelectedCompanyId: (companyId: string) => void;
  hasPermission: (permission: string) => boolean;
  isClientPortal: boolean;
  loginSuccess: (response: AuthResponse) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(() => {
    const token = getAccessToken();
    if (!token) return null;
    return getStoredUser<AuthUser>();
  });

  const [selectedCompanyId, setSelectedCompanyIdState] = useState<string>(() => {
    const token = getAccessToken();
    if (!token) return '';
    const stored = getStoredUser<AuthUser>();
    if (stored && !stored.isSuperAdmin && stored.companyId) {
      return stored.companyId;
    }
    return '';
  });

  const hasPermission = useCallback(
    (permission: string): boolean => {
      if (!user) return false;
      if (user.isSuperAdmin) return true;
      return Boolean(user.permissions?.includes(permission));
    },
    [user]
  );

  const isClientPortal = useMemo(() => {
    return Boolean(
      user &&
        !user.isSuperAdmin &&
        (user.roles?.includes('CLIENT_PORTAL') ||
          (user.companyId && !hasPermission('companies.manage') && !hasPermission('agents.manage')))
    );
  }, [user, hasPermission]);

  const setSelectedCompanyId = useCallback(
    (companyId: string) => {
      if (user && !user.isSuperAdmin && user.companyId) {
        setSelectedCompanyIdState(user.companyId);
        return;
      }
      setSelectedCompanyIdState(companyId);
    },
    [user]
  );

  useEffect(() => {
    if (user && !user.isSuperAdmin && user.companyId) {
      setSelectedCompanyIdState(user.companyId);
    }
  }, [user]);

  const logout = useCallback(() => {
    const token = getAccessToken();
    const refreshToken = getStoredRefreshToken();
    if (token) {
      void api
        .post('/api/v1/auth/logout', { refreshToken }, { skipAuthRedirect: true })
        .catch(() => {
          // fire-and-forget seguro
        });
    }
    setAccessToken(null);
    setStoredRefreshToken(null);
    setStoredUser(null);
    setUser(null);
    setSelectedCompanyIdState('');
  }, []);

  const loginSuccess = useCallback((response: AuthResponse) => {
    setAccessToken(response.accessToken);
    if (response.refreshToken) {
      setStoredRefreshToken(response.refreshToken);
    }
    setStoredUser(response.user);
    setUser(response.user);
    if (!response.user.isSuperAdmin && response.user.companyId) {
      setSelectedCompanyIdState(response.user.companyId);
    } else {
      setSelectedCompanyIdState('');
    }
  }, []);

  useEffect(() => {
    return onUnauthorized(() => {
      setStoredRefreshToken(null);
      setUser(null);
      setSelectedCompanyIdState('');
    });
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: Boolean(user && getAccessToken()),
        selectedCompanyId,
        setSelectedCompanyId,
        hasPermission,
        isClientPortal,
        loginSuccess,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth deve ser utilizado dentro de AuthProvider.');
  }
  return ctx;
}
