"use client";

import React, { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { Lock, Mail, MapPin, Search, Sparkles, UserCheck, UserPlus } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { CityAutocompleteInput } from "@/components/city-autocomplete-input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/api";
import type { AuthUser } from "@/types";

const LocationMap = dynamic(
  () => import("@/components/location-map").then((m) => m.LocationMap),
  {
    ssr: false,
    loading: () => (
      <div className="h-48 rounded-xl border border-slate-200 bg-slate-100 flex items-center justify-center text-xs text-slate-500">
        Loading map...
      </div>
    ),
  }
);

const IS_DEV = process.env.NEXT_PUBLIC_ENVIRONMENT !== "production";

export default function LoginPage() {
  const router = useRouter();
  const { setSession } = useAuth();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const [name, setName] = useState("");
  const [originCity, setOriginCity] = useState("");
  const [destinationCity, setDestinationCity] = useState("");
  const [budget, setBudget] = useState("30000");
  const [preferredBhk, setPreferredBhk] = useState("2BHK");
  const [officeLocation, setOfficeLocation] = useState("");
  const [pincode, setPincode] = useState("");
  const [officeLat, setOfficeLat] = useState<number | null>(null);
  const [officeLng, setOfficeLng] = useState<number | null>(null);
  const [suggestions, setSuggestions] = useState<
    Array<{ place_id: string; formatted_address: string; lat?: number; lng?: number; postcode?: string | null }>
  >([]);
  const [dpdpConsent, setDpdpConsent] = useState(false);

  useEffect(() => {
    if (mode !== "register") return;
    const q = officeLocation.trim();
    const cleanPin = pincode.replace(/\D/g, "");
    if (q.length < 2 && cleanPin.length !== 6) {
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const params = new URLSearchParams();
          if (q) params.set("q", q);
          if (destinationCity.trim()) params.set("city", destinationCity.trim());
          if (cleanPin.length === 6) params.set("pincode", cleanPin);
          const res = await apiFetch<{
            suggestions: Array<{ place_id: string; formatted_address: string; lat?: number; lng?: number; postcode?: string | null }>;
          }>(`/api/maps/suggest?${params.toString()}`);
          if (!cancelled) setSuggestions(res.suggestions || []);
        } catch {
          if (!cancelled) setSuggestions([]);
        }
      })();
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [mode, officeLocation, pincode, destinationCity]);

  const handleLogin = async (loginEmail: string, loginPass: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: loginEmail, password: loginPass }),
      });
      setSession(res.token, res.user);
      router.replace("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign in failed.");
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>("/api/auth/register", {
        method: "POST",
        body: JSON.stringify({
          name,
          email,
          password,
          origin_city: originCity,
          destination_city: destinationCity,
          monthly_budget: Number(budget) || 30000,
          preferred_bhk: preferredBhk,
          office_location:
            pincode.replace(/\D/g, "").length === 6 && !officeLocation.includes(pincode.replace(/\D/g, ""))
              ? `${officeLocation.trim()}${officeLocation.trim() ? ", " : ""}${pincode.replace(/\D/g, "")}`
              : officeLocation,
          office_lat: officeLat,
          office_lng: officeLng,
        }),
      });
      setSession(res.token, res.user);
      router.replace("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className={`w-full space-y-5 ${mode === "register" ? "max-w-2xl" : "max-w-md"}`}>
        <div className="text-center space-y-2">
          <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-600 text-white shadow-sm">
            <Sparkles className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">FlatHunt AI</h1>
          <p className="text-sm text-slate-500">
            Private, tenant-first relocation workspace — isolated per user account.
          </p>
        </div>

        <Card className="shadow-sm">
          <CardHeader className="pb-4">
            <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => {
                  setMode("login");
                  setError(null);
                }}
                className={`rounded-md py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  mode === "login" ? "bg-white text-slate-900 shadow-xs" : "text-slate-600"
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("register");
                  setError(null);
                }}
                className={`rounded-md py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  mode === "register" ? "bg-white text-slate-900 shadow-xs" : "text-slate-600"
                }`}
              >
                Create Account
              </button>
            </div>
            <CardTitle className="pt-3 text-lg">
              {mode === "login" ? "Sign in to your workspace" : "Create your personal workspace"}
            </CardTitle>
            <CardDescription>
              {mode === "login"
                ? "Your listings, agreements, visits, and approvals are private to your account."
                : "Enter your destination city and workplace. Coordinates are resolved automatically on registration."}
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            {error && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {error}
              </div>
            )}

            {mode === "login" ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleLogin(email, password);
                }}
                className="space-y-3"
              >
                <div>
                  <label className="text-xs font-medium text-slate-700">Email</label>
                  <div className="relative mt-1">
                    <Mail className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
                    <Input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="pl-9"
                    />
                  </div>
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">Password</label>
                  <div className="relative mt-1">
                    <Lock className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
                    <Input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••••"
                      className="pl-9"
                    />
                  </div>
                </div>
                <div className="flex items-start gap-2 text-[11px] text-slate-600">
                  <input
                    id="dpdp-consent"
                    type="checkbox"
                    required
                    checked={dpdpConsent}
                    onChange={(e) => setDpdpConsent(e.target.checked)}
                    className="mt-0.5"
                  />
                  <label htmlFor="dpdp-consent">
                    I agree to FlatHunt AI&apos;s Privacy Policy & Terms and consent to processing my listings and rental agreements with one-click export/deletion rights (DPDP Act).
                  </label>
                </div>

                <Button type="submit" className="w-full" disabled={loading || !dpdpConsent}>
                  {loading ? "Signing in..." : "Sign In"}
                </Button>

                {IS_DEV && (
                  <>
                    <div className="relative py-2">
                      <div className="absolute inset-0 flex items-center">
                        <span className="w-full border-t border-slate-200" />
                      </div>
                      <div className="relative flex justify-center text-[11px] uppercase">
                        <span className="bg-white px-2 text-slate-400">local development demo</span>
                      </div>
                    </div>

                    <Button
                      type="button"
                      variant="outline"
                      className="w-full"
                      disabled={loading}
                      onClick={() => void handleLogin("arjun@flathunt.ai", "arjun123")}
                    >
                      <UserCheck className="h-4 w-4 text-indigo-600" />
                      Sign in as Dev Demo User
                    </Button>
                  </>
                )}
              </form>
            ) : (
              <form onSubmit={handleRegister} className="space-y-3">
                <div>
                  <label className="text-xs font-medium text-slate-700">Full Name</label>
                  <Input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Priya Sharma"
                    className="mt-1"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-medium text-slate-700">Email</label>
                    <Input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="priya@example.com"
                      className="mt-1"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-slate-700">Password (min 10 chars)</label>
                    <Input
                      type="password"
                      required
                      minLength={10}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••••"
                      className="mt-1"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="text-xs font-medium text-slate-700">Moving From</label>
                    <CityAutocompleteInput
                      value={originCity}
                      onChange={setOriginCity}
                      placeholder="e.g. Chandigarh"
                      className="mt-1"
                      ariaLabel="Moving From"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-slate-700">Moving To</label>
                    <CityAutocompleteInput
                      value={destinationCity}
                      onChange={setDestinationCity}
                      placeholder="e.g. Bengaluru"
                      className="mt-1"
                      ariaLabel="Moving To"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-slate-700">Budget (₹/mo)</label>
                    <Input type="number" value={budget} onChange={(e) => setBudget(e.target.value)} className="mt-1" />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-slate-700">Preferred BHK</label>
                    <select
                      value={preferredBhk}
                      onChange={(e) => setPreferredBhk(e.target.value)}
                      className="mt-1 flex h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm"
                    >
                      <option value="1BHK">1BHK</option>
                      <option value="2BHK">2BHK</option>
                      <option value="3BHK">3BHK</option>
                    </select>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-slate-800 flex flex-wrap items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5 text-indigo-600" />
                      Office / Campus Location &amp; PIN Code{" "}
                      <span className="text-[11px] font-normal text-slate-500">(choose target city first)</span>
                    </label>
                    <Badge className="bg-white border-slate-200 text-slate-600 text-[10px]">
                      {officeLat !== null && officeLng !== null
                        ? `${officeLat.toFixed(4)}, ${officeLng.toFixed(4)} (pinned)`
                        : "Auto-geocoded on registration"}
                    </Badge>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                    <Input
                      required
                      value={officeLocation}
                      onChange={(e) => {
                        const nextVal = e.target.value;
                        setOfficeLocation(nextVal);
                        setOfficeLat(null);
                        setOfficeLng(null);
                        if (nextVal.trim().length < 2 && pincode.replace(/\D/g, "").length !== 6) {
                          setSuggestions([]);
                        }
                      }}
                      placeholder="e.g. Hinjewadi Phase 1, Pune or Whitefield"
                      className="sm:col-span-3"
                    />
                    <div className="flex gap-1.5">
                      <Input
                        value={pincode}
                        onChange={(e) => {
                          const nextPin = e.target.value.replace(/\D/g, "").slice(0, 6);
                          setPincode(nextPin);
                          if (officeLocation.trim().length < 2 && nextPin.length !== 6) {
                            setSuggestions([]);
                          }
                        }}
                        placeholder="PIN Code"
                        maxLength={6}
                        inputMode="numeric"
                        className="font-mono text-xs"
                        aria-label="PIN Code"
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          const cleanPin = pincode.replace(/\D/g, "");
                          if (officeLocation.trim().length < 2 && cleanPin.length !== 6) return;
                          const params = new URLSearchParams();
                          if (officeLocation.trim()) params.set("q", officeLocation.trim());
                          if (destinationCity.trim()) params.set("city", destinationCity.trim());
                          if (cleanPin.length === 6) params.set("pincode", cleanPin);
                          try {
                            const res = await apiFetch<{
                              suggestions: Array<{ place_id: string; formatted_address: string; lat?: number; lng?: number; postcode?: string | null }>;
                            }>(`/api/maps/suggest?${params.toString()}`);
                            setSuggestions(res.suggestions || []);
                          } catch {
                            setSuggestions([]);
                          }
                        }}
                        title="Find matching locations"
                      >
                        <Search className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>

                  {suggestions.length > 0 && (
                    <div className="rounded-lg border border-indigo-200 bg-white divide-y divide-slate-100 max-h-40 overflow-y-auto text-xs">
                      {suggestions.map((s) => (
                        <button
                          key={s.place_id + s.formatted_address}
                          type="button"
                          onClick={() => {
                            setOfficeLocation(s.formatted_address);
                            if (s.postcode) setPincode(s.postcode);
                            if (s.lat != null && s.lng != null) {
                              setOfficeLat(s.lat);
                              setOfficeLng(s.lng);
                            }
                            setSuggestions([]);
                          }}
                          className="w-full text-left px-3 py-2 hover:bg-indigo-50 text-slate-800 flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <span className="truncate">{s.formatted_address}</span>
                          {s.postcode && (
                            <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                              {s.postcode}
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  )}

                  <LocationMap
                    centerLat={officeLat ?? 20.5937}
                    centerLng={officeLng ?? 78.9629}
                    zoom={officeLat !== null ? 13 : 4}
                    heightClassName="h-44"
                    onPickLocation={(lat, lng) => {
                      setOfficeLat(lat);
                      setOfficeLng(lng);
                    }}
                    markers={
                      officeLat !== null && officeLng !== null
                        ? [
                            {
                              id: "office",
                              label: "Pinned Workplace",
                              sublabel: officeLocation,
                              lat: officeLat,
                              lng: officeLng,
                              kind: "office",
                            },
                          ]
                        : []
                    }
                  />
                  <p className="text-[11px] text-slate-500">
                    Optional: click the map to pin coordinates directly, or let registration geocode your workplace address.
                  </p>
                </div>

                <div className="flex items-start gap-2 text-[11px] text-slate-600">
                  <input
                    id="dpdp-consent"
                    type="checkbox"
                    required
                    checked={dpdpConsent}
                    onChange={(e) => setDpdpConsent(e.target.checked)}
                    className="mt-0.5"
                  />
                  <label htmlFor="dpdp-consent">
                    I agree to FlatHunt AI&apos;s Privacy Policy & Terms and consent to processing my listings and rental agreements with one-click export/deletion rights (DPDP Act).
                  </label>
                </div>

                <Button type="submit" className="w-full" disabled={loading || !dpdpConsent}>
                  <UserPlus className="h-4 w-4" />
                  {loading ? "Creating account..." : "Create Isolated Workspace"}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
