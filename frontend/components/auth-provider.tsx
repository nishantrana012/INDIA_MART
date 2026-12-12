"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { API_BASE_URL, apiFetch, tryRefreshToken } from "@/lib/api";
import { clearAuthSession, getAuthToken, getStoredUser, saveAuthSession } from "@/lib/auth";
import type { AuthUser } from "@/types";

interface AuthContextValue {
  user: AuthUser | null;
  token: string | null;
  ready: boolean;
  setSession: (token: string, user: AuthUser) => void;
  refreshUser: () => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let activeToken = getAuthToken();
      if (!activeToken) {
        activeToken = await tryRefreshToken();
      }
      if (!activeToken) {
        if (!cancelled) {
          setUser(null);
          setToken(null);
          setReady(true);
        }
        return;
      }

      const cachedUser = getStoredUser();
      if (!cancelled && cachedUser) {
        setUser(cachedUser);
        setToken(activeToken);
      }

      try {
        const res = await apiFetch<{ user: AuthUser }>("/api/auth/me");
        if (!cancelled) {
          saveAuthSession(activeToken, res.user);
          setUser(res.user);
          setToken(activeToken);
          setReady(true);
        }
      } catch {
        clearAuthSession();
        if (!cancelled) {
          setUser(null);
          setToken(null);
          setReady(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    if (!token && pathname !== "/login") {
      router.replace("/login");
    } else if (token && pathname === "/login") {
      router.replace("/");
    }
  }, [ready, token, pathname, router]);

  const setSession = (newToken: string, newUser: AuthUser) => {
    saveAuthSession(newToken, newUser);
    setToken(newToken);
    setUser(newUser);
  };

  const logout = () => {
    void fetch(`${API_BASE_URL}/api/auth/logout`, {
      method: "POST",
      credentials: "include",
    }).catch(() => {});
    clearAuthSession();
    setToken(null);
    setUser(null);
    router.replace("/login");
  };

  const refreshUser = async () => {
    const activeToken = getAuthToken();
    if (!activeToken) return;
    const res = await apiFetch<{ user: AuthUser }>("/api/auth/me");
    saveAuthSession(activeToken, res.user);
    setUser(res.user);
  };

  return (
    <AuthContext.Provider value={{ user, token, ready, setSession, refreshUser, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
