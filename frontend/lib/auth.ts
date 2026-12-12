import type { AuthUser } from "@/types";

let inMemoryAccessToken: string | null = null;
let inMemoryUser: AuthUser | null = null;

export function getAuthToken(): string | null {
  return inMemoryAccessToken;
}

export function getStoredUser(): AuthUser | null {
  return inMemoryUser;
}

export function saveAuthSession(token: string, user: AuthUser): void {
  inMemoryAccessToken = token;
  inMemoryUser = user;
}

export function clearAuthSession(): void {
  inMemoryAccessToken = null;
  inMemoryUser = null;
}

export function getCsrfCookie(): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(/(?:^|;\s*)flathunt_csrf_token=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}
