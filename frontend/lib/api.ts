import { clearAuthSession, getAuthToken, getCsrfCookie, saveAuthSession } from "@/lib/auth";
import type { AuthUser } from "@/types";

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") || "http://127.0.0.1:8000";

let refreshInFlight: Promise<string | null> | null = null;

export async function tryRefreshToken(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const csrf = getCsrfCookie();
      const res = await fetch(`${API_BASE_URL}/api/auth/refresh`, {
        method: "POST",
        credentials: "include",
        headers: csrf ? { "X-CSRF-Token": csrf } : {},
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { token: string; user: AuthUser };
      saveAuthSession(data.token, data.user);
      return data.token;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

export async function apiFetch<T>(path: string, init?: RequestInit, retryAuth = true): Promise<T> {
  const isFormData = typeof FormData !== "undefined" && init?.body instanceof FormData;
  const token = getAuthToken();
  const baseHeaders: Record<string, string> = isFormData
    ? {}
    : { "Content-Type": "application/json" };

  if (token) {
    baseHeaders.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      ...baseHeaders,
      ...(init?.headers as Record<string, string> | undefined),
    },
    cache: "no-store",
  });

  if (res.status === 401 && retryAuth && !path.startsWith("/api/auth/")) {
    const newToken = await tryRefreshToken();
    if (newToken) {
      return apiFetch<T>(path, init, false);
    }
    clearAuthSession();
    if (typeof window !== "undefined") {
      window.location.assign("/login");
    }
    throw new Error("Session expired. Redirecting to login.");
  }

  if (!res.ok) {
    let detail = res.statusText;
    try {
      const json = (await res.json()) as { detail?: string };
      if (json.detail) detail = json.detail;
    } catch {
      const errText = await res.text().catch(() => "");
      if (errText) detail = errText;
    }
    throw new Error(detail || `Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

export function propertyImageUrl(
  signedUrl: string | null | undefined,
  legacyPath?: string | null
): string | null {
  if (signedUrl) {
    return signedUrl.startsWith("http") ? signedUrl : `${API_BASE_URL}${signedUrl}`;
  }
  if (!legacyPath) return null;
  return null;
}
