"use client";

import React, { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { Loader2, MapPin, Search, X } from "lucide-react";
import { CityAutocompleteInput } from "@/components/city-autocomplete-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/components/auth-provider";
import { apiFetch } from "@/lib/api";
import type { AuthUser } from "@/types";

const LocationMap = dynamic(
  () => import("@/components/location-map").then((m) => m.LocationMap),
  { ssr: false }
);

interface Suggestion {
  place_id: string;
  formatted_address: string;
  lat?: number;
  lng?: number;
  postcode?: string | null;
  provider?: string;
}

function PreferencesModalBody({
  user,
  token,
  setSession,
  onClose,
  onSaved,
}: {
  user: AuthUser | null;
  token: string | null;
  setSession: (token: string, user: AuthUser) => void;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const prefs = user?.preferences;
  const initialPin = (prefs?.office_location || "").match(/\b(\d{6})\b/)?.[1] || "";

  const [originCity, setOriginCity] = useState(user?.origin_city || "");
  const [destinationCity, setDestinationCity] = useState(user?.destination_city || "Bengaluru");
  const [monthlyBudget, setMonthlyBudget] = useState(String(prefs?.monthly_budget || 30000));
  const [preferredBhk, setPreferredBhk] = useState(prefs?.preferred_bhk || "2BHK");
  const [leaseMonths, setLeaseMonths] = useState(String(prefs?.lease_months || 11));
  const [moveInDays, setMoveInDays] = useState(String(user?.move_in_days || 18));
  const [sharingWith, setSharingWith] = useState(prefs?.sharing_with || "Flatmate joins Month 2");
  const [tenantType, setTenantType] = useState(prefs?.tenant_type || "Bachelor");
  const [dietaryPreference, setDietaryPreference] = useState(prefs?.dietary_preference || "Non-vegetarian");
  const [officeLocation, setOfficeLocation] = useState(prefs?.office_location || "");
  const [pincode, setPincode] = useState(initialPin);
  const [officeLat, setOfficeLat] = useState<number>(prefs?.office_lat ?? 12.9784);
  const [officeLng, setOfficeLng] = useState<number>(prefs?.office_lng ?? 77.6946);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [searching, setSearching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const q = officeLocation.trim();
    const cleanPin = pincode.replace(/\D/g, "");
    if (q.length < 2 && cleanPin.length !== 6) {
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        setSearching(true);
        try {
          const params = new URLSearchParams();
          if (q) params.set("q", q);
          if (destinationCity.trim()) params.set("city", destinationCity.trim());
          if (cleanPin.length === 6) params.set("pincode", cleanPin);
          const res = await apiFetch<{ suggestions: Suggestion[] }>(`/api/maps/autocomplete?${params.toString()}`);
          if (!cancelled) {
            setSuggestions(res.suggestions || []);
          }
        } catch {
          if (!cancelled) setSuggestions([]);
        } finally {
          if (!cancelled) setSearching(false);
        }
      })();
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [officeLocation, pincode, destinationCity]);

  const manualSearchPlace = async () => {
    const cleanPin = pincode.replace(/\D/g, "");
    if (officeLocation.trim().length < 2 && cleanPin.length !== 6) return;
    setSearching(true);
    try {
      const params = new URLSearchParams();
      if (officeLocation.trim()) params.set("q", officeLocation.trim());
      if (destinationCity.trim()) params.set("city", destinationCity.trim());
      if (cleanPin.length === 6) params.set("pincode", cleanPin);
      const res = await apiFetch<{ suggestions: Suggestion[] }>(`/api/maps/autocomplete?${params.toString()}`);
      setSuggestions(res.suggestions || []);
      if ((res.suggestions || []).length === 0 && cleanPin.length === 6) {
        const geo = await apiFetch<{ results: Array<{ formatted_address: string; lat: number; lng: number; postcode?: string }> }>(
          `/api/maps/geocode?${params.toString()}`
        );
        if (geo.results?.[0]) {
          setOfficeLocation(geo.results[0].formatted_address);
          setOfficeLat(geo.results[0].lat);
          setOfficeLng(geo.results[0].lng);
        }
      }
    } catch {
      setSuggestions([]);
    } finally {
      setSearching(false);
    }
  };

  const pickSuggestion = async (s: Suggestion) => {
    setOfficeLocation(s.formatted_address);
    if (s.postcode) {
      setPincode(s.postcode);
    } else {
      const m = s.formatted_address.match(/\b(\d{6})\b/);
      if (m) setPincode(m[1]);
    }
    setSuggestions([]);
    if (s.lat != null && s.lng != null) {
      setOfficeLat(s.lat);
      setOfficeLng(s.lng);
      return;
    }
    try {
      const params = new URLSearchParams({ q: s.formatted_address });
      if (destinationCity.trim()) params.set("city", destinationCity.trim());
      const cleanPin = (s.postcode || pincode).replace(/\D/g, "");
      if (cleanPin.length === 6) params.set("pincode", cleanPin);
      const geo = await apiFetch<{ results: Array<{ lat: number; lng: number }> }>(`/api/maps/geocode?${params.toString()}`);
      if (geo.results?.[0]) {
        setOfficeLat(geo.results[0].lat);
        setOfficeLng(geo.results[0].lng);
      }
    } catch {
      // Keep manual coords
    }
  };

  const handleMapPick = async (lat: number, lng: number) => {
    setOfficeLat(lat);
    setOfficeLng(lng);
    try {
      const rev = await apiFetch<{ formatted_address: string; postcode?: string | null }>(
        `/api/maps/reverse?lat=${lat}&lng=${lng}`
      );
      if (rev.formatted_address) setOfficeLocation(rev.formatted_address);
      if (rev.postcode) setPincode(rev.postcode);
    } catch {
      // Keep coordinates even if reverse lookup fails
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    try {
      const cleanPin = pincode.replace(/\D/g, "");
      const locationWithPin =
        cleanPin.length === 6 && !officeLocation.includes(cleanPin)
          ? `${officeLocation.trim()}${officeLocation.trim() ? ", " : ""}${cleanPin}`
          : officeLocation.trim();
      const res = await apiFetch<{ user: AuthUser }>("/api/auth/preferences", {
        method: "PATCH",
        body: JSON.stringify({
          origin_city: originCity,
          destination_city: destinationCity,
          move_in_days: Number(moveInDays) || 18,
          monthly_budget: Number(monthlyBudget) || 30000,
          preferred_bhk: preferredBhk,
          lease_months: Number(leaseMonths) || 11,
          sharing_with: sharingWith,
          tenant_type: tenantType,
          dietary_preference: dietaryPreference,
          office_location: locationWithPin,
          office_lat: officeLat,
          office_lng: officeLng,
        }),
      });
      if (token && res.user) {
        setSession(token, res.user);
      }
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("flathunt:preferences-saved"));
      }
      onSaved?.();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save preferences.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
      <div className="w-full max-w-2xl rounded-2xl bg-white border border-slate-200 shadow-xl p-5 space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Edit Profile, Preferences &amp; Workplace Pin</h2>
            <p className="text-xs text-slate-500">
              Updates trigger automatic re-ranking of your shortlist, deposit norms, and commute routes.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
            aria-label="Close preferences"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {errorMsg && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="font-medium text-slate-700">Origin City</label>
              <CityAutocompleteInput
                value={originCity}
                onChange={setOriginCity}
                placeholder="e.g. Chandigarh"
                className="mt-1 h-8 text-xs"
                ariaLabel="Origin City"
              />
            </div>
            <div>
              <label className="font-medium text-slate-700">Target City</label>
              <CityAutocompleteInput
                value={destinationCity}
                onChange={setDestinationCity}
                placeholder="e.g. Bengaluru"
                className="mt-1 h-8 text-xs"
                ariaLabel="Target City"
              />
            </div>
            <div>
              <label className="font-medium text-slate-700">Move-in (Days)</label>
              <Input type="number" value={moveInDays} onChange={(e) => setMoveInDays(e.target.value)} className="mt-1 h-8 text-xs" />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="font-medium text-slate-700">Budget (₹/mo)</label>
              <Input type="number" value={monthlyBudget} onChange={(e) => setMonthlyBudget(e.target.value)} className="mt-1 h-8 text-xs" />
            </div>
            <div>
              <label className="font-medium text-slate-700">BHK</label>
              <select
                value={preferredBhk}
                onChange={(e) => setPreferredBhk(e.target.value)}
                className="mt-1 h-8 w-full rounded-md border border-slate-200 px-2 text-xs"
              >
                <option value="1BHK">1BHK</option>
                <option value="2BHK">2BHK</option>
                <option value="3BHK">3BHK</option>
              </select>
            </div>
            <div>
              <label className="font-medium text-slate-700">Lease Months</label>
              <Input type="number" value={leaseMonths} onChange={(e) => setLeaseMonths(e.target.value)} className="mt-1 h-8 text-xs" />
            </div>
            <div>
              <label className="font-medium text-slate-700">Sharing Setup</label>
              <select
                value={sharingWith}
                onChange={(e) => setSharingWith(e.target.value)}
                className="mt-1 h-8 w-full rounded-md border border-slate-200 px-2 text-xs"
              >
                <option value="Solo">Solo</option>
                <option value="Flatmate joins Month 2">Flatmate joins Month 2</option>
                <option value="2 Flatmates from Day 1">2 Flatmates from Day 1</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="font-medium text-slate-700">Tenant Profile</label>
              <select
                value={tenantType}
                onChange={(e) => setTenantType(e.target.value)}
                className="mt-1 h-8 w-full rounded-md border border-slate-200 px-2 text-xs"
              >
                <option value="Bachelor">Bachelor / Working Professional</option>
                <option value="Family">Family</option>
                <option value="Student">Student</option>
              </select>
            </div>
            <div>
              <label className="font-medium text-slate-700">Dietary Preference</label>
              <select
                value={dietaryPreference}
                onChange={(e) => setDietaryPreference(e.target.value)}
                className="mt-1 h-8 w-full rounded-md border border-slate-200 px-2 text-xs"
              >
                <option value="Non-vegetarian">Non-vegetarian</option>
                <option value="Vegetarian">Vegetarian</option>
              </select>
            </div>
          </div>

          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="font-medium text-slate-700 flex flex-wrap items-center gap-1">
                <MapPin className="h-3.5 w-3.5 text-indigo-600" /> Office / Campus Location &amp; PIN Code{" "}
                <span className="text-[11px] font-normal text-slate-500">(choose target city first)</span>
              </label>
              <span className="text-[11px] font-mono text-slate-500">
                {officeLat.toFixed(5)}, {officeLng.toFixed(5)}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <div className="sm:col-span-3 flex gap-2">
                <Input
                  value={officeLocation}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setOfficeLocation(nextVal);
                    if (nextVal.trim().length < 2 && pincode.replace(/\D/g, "").length !== 6) {
                      setSuggestions([]);
                    }
                  }}
                  placeholder="Type office, tech park, or area (matching list appears below)..."
                  className="h-8 text-xs bg-white"
                />
              </div>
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
                  placeholder="PIN (e.g. 560048)"
                  maxLength={6}
                  inputMode="numeric"
                  className="h-8 text-xs bg-white font-mono"
                  aria-label="PIN Code"
                />
                <Button type="button" size="sm" variant="outline" onClick={() => void manualSearchPlace()} className="h-8 px-2.5 shrink-0">
                  {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
                </Button>
              </div>
            </div>

            {suggestions.length > 0 && (
              <div className="rounded-lg border border-indigo-200 bg-white divide-y divide-slate-100 shadow-sm max-h-44 overflow-y-auto">
                {suggestions.map((s) => (
                  <button
                    key={s.place_id + s.formatted_address}
                    type="button"
                    onClick={() => void pickSuggestion(s)}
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
              centerLat={officeLat}
              centerLng={officeLng}
              zoom={14}
              heightClassName="h-48"
              markers={[
                {
                  id: "office",
                  label: "Pinned Workplace",
                  sublabel: officeLocation || `${officeLat.toFixed(4)}, ${officeLng.toFixed(4)}`,
                  lat: officeLat,
                  lng: officeLng,
                  kind: "office",
                },
              ]}
              onPickLocation={(lat, lng) => void handleMapPick(lat, lng)}
            />
            <p className="text-[11px] text-slate-500">
              Select a matching place from the dropdown, enter a 6-digit Indian PIN code, or click anywhere on the map to pin your exact workplace.
            </p>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={saving}>
              {saving ? "Saving & Re-analysing..." : "Save Profile & Office Pin"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function PreferencesModal({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const { user, setSession, token } = useAuth();
  if (!open) return null;

  return (
    <PreferencesModalBody
      key={`${user?.id ?? "anon"}-${user?.preferences?.office_location ?? ""}-${user?.preferences?.monthly_budget ?? ""}`}
      user={user}
      token={token}
      setSession={setSession}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
}
