import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, getAccessToken, getStoredUser, onUnauthorized, setAccessToken, setStoredUser } from '@/lib/api';
import type { AuthResponse, AuthUser } from '@/types/api';

const REFRESH_TOKEN_KEY = 'infrawatch_refresh_token';

function getStoredRefreshToken(): string | null {
  try {
    return sessionStorage.getItem(REFRESH_TOKEN_KEY);
  } catch {
    return null;
  }
}

function setStoredRefreshToken(token: string | null): void {
  try {
    if (token) {
      sessionStorage.setItem(REFRESH_TOKEN_KEY, token);
    } else {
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

  const [selectedCompanyId, setSelectedCompanyId] = useState<string>('');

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
    setSelectedCompanyId('');
  }, []);

  const loginSuccess = useCallback((response: AuthResponse) => {
    setAccessToken(response.accessToken);
    if (response.refreshToken) {
      setStoredRefreshToken(response.refreshToken);
    }
    setStoredUser(response.user);
    setUser(response.user);
  }, []);

  useEffect(() => {
    return onUnauthorized(() => {
      setStoredRefreshToken(null);
      setUser(null);
      setSelectedCompanyId('');
    });
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: Boolean(user && getAccessToken()),
        selectedCompanyId,
        setSelectedCompanyId,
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
