import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { setApiToken } from '../api/access';
import { pbAuth, PbUser } from '../api/pocketbase';
import { HttpError } from '../api/http';
import { BACKEND } from '../constants/backend';

const TOKEN_KEY = '@streamflow_pb_token';
const SECURE_TOKEN_KEY = 'streamflow_pb_token';
const USER_KEY = '@streamflow_pb_user';

interface AuthContextValue {
  user: PbUser | null;
  token: string | null;
  loading: boolean;
  /** True when no backend is configured: the app runs as a local guest. */
  backendEnabled: boolean;
  error: string | null;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, name: string) => Promise<void>;
  logout: () => Promise<void>;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function friendlyError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (e instanceof HttpError && e.status === 400) {
    return e.path.endsWith('/records')
      ? 'Inscription impossible (email déjà utilisé ou mot de passe trop court — 8 caractères min).'
      : 'Email ou mot de passe invalide.';
  }
  if (msg.includes('Failed to create record') || msg.includes('validation'))
    return 'Inscription impossible (email déjà utilisé ou mot de passe trop court — 8 caractères min).';
  if (/network|fetch|abort|timeout/i.test(msg))
    return 'Serveur injoignable. Vérifie ta connexion et que le serveur configuré répond.';
  return 'Une erreur est survenue. Réessaie.';
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<PbUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(BACKEND.enabled);
  const [error, setError] = useState<string | null>(null);

  // Restauration de session au démarrage (refresh du token).
  // Sans backend configuré, l'app reste en mode invité local.
  useEffect(() => {
    if (!BACKEND.enabled) return;
    (async () => {
      try {
        const [savedToken, savedUser] = await Promise.all([
          SecureStore.getItemAsync(SECURE_TOKEN_KEY).then(async value => {
            if (value) { await AsyncStorage.removeItem(TOKEN_KEY); return value; }
            const legacy = await AsyncStorage.getItem(TOKEN_KEY);
            if (legacy) { await SecureStore.setItemAsync(SECURE_TOKEN_KEY, legacy); await AsyncStorage.removeItem(TOKEN_KEY); }
            return legacy;
          }),
          AsyncStorage.getItem(USER_KEY),
        ]);
        if (savedToken && savedUser) {
          try {
            const fresh = await pbAuth.refresh(savedToken);
            setToken(fresh.token);
            setApiToken(fresh.token);
            setUser(fresh.record);
            await Promise.all([
              SecureStore.setItemAsync(SECURE_TOKEN_KEY, fresh.token),
              AsyncStorage.setItem(USER_KEY, JSON.stringify(fresh.record)),
            ]);
          } catch (e) {
            if (e instanceof HttpError && (e.status === 401 || e.status === 403)) {
              await AsyncStorage.multiRemove([TOKEN_KEY, USER_KEY]);
              await SecureStore.deleteItemAsync(SECURE_TOKEN_KEY);
            } else {
              // Une panne réseau / serveur conserve la session locale pour le hors-ligne.
              const cached = JSON.parse(savedUser) as PbUser;
              if (cached && typeof cached.id === 'string' && cached.id) {
                setToken(savedToken);
                setApiToken(savedToken);
                setUser(cached);
              }
            }
          }
        }
      } catch (e) {
        console.warn('Session restoration failed:', e);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const persist = async (t: string, u: PbUser) => {
    await SecureStore.setItemAsync(SECURE_TOKEN_KEY, t);
    await AsyncStorage.setItem(USER_KEY, JSON.stringify(u));
    await AsyncStorage.removeItem(TOKEN_KEY);
    setApiToken(t);
    setToken(t);
    setUser(u);
  };

  const login = useCallback(async (email: string, password: string) => {
    setError(null);
    try {
      const res = await pbAuth.login(email, password);
      await persist(res.token, res.record);
    } catch (e) {
      setError(friendlyError(e));
      throw e;
    }
  }, []);

  const register = useCallback(async (email: string, password: string, name: string) => {
    setError(null);
    try {
      await pbAuth.createAccount(email, password, name);
      const res = await pbAuth.login(email, password);
      await persist(res.token, res.record);
    } catch (e) {
      setError(friendlyError(e));
      throw e;
    }
  }, []);

  const logout = useCallback(async () => {
    setUser(null);
    setToken(null);
    setApiToken(null);
    setError(null);
    await Promise.all([
      AsyncStorage.removeItem(TOKEN_KEY),
      SecureStore.deleteItemAsync(SECURE_TOKEN_KEY),
      AsyncStorage.removeItem(USER_KEY),
    ]);
  }, []);

  const clearError = useCallback(() => setError(null), []);

  const value = useMemo(
    () => ({ user, token, loading, backendEnabled: BACKEND.enabled, error, login, register, logout, clearError }),
    [user, token, loading, error, login, register, logout, clearError]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth hors AuthProvider');
  return ctx;
}
