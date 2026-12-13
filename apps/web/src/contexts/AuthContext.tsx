import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { getAccessToken, getStoredUser, onUnauthorized, setAccessToken, setStoredUser } from '@/lib/api';
import type { AuthResponse, AuthUser } from '@/types/api';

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
    setAccessToken(null);
    setStoredUser(null);
    setUser(null);
    setSelectedCompanyId('');
  }, []);

  const loginSuccess = useCallback((response: AuthResponse) => {
    setAccessToken(response.accessToken);
    setStoredUser(response.user);
    setUser(response.user);
  }, []);

  useEffect(() => {
    return onUnauthorized(() => {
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
