"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/api";

const INDIAN_CITIES = [
  "Bengaluru",
  "Mumbai",
  "Pune",
  "Hyderabad",
  "Chennai",
  "Delhi",
  "Gurugram",
  "Noida",
  "Chandigarh",
  "Kolkata",
  "Ahmedabad",
  "Jaipur",
  "Kochi",
  "Indore",
  "Coimbatore",
  "Mysuru",
  "Nagpur",
  "Surat",
  "Lucknow",
  "Bhopal",
  "Bhubaneswar",
  "Thiruvananthapuram",
  "Visakhapatnam",
  "Vadodara",
  "Nashik",
  "Navi Mumbai",
  "Thane",
  "Mohali",
  "Panchkula",
  "Faridabad",
  "Ghaziabad",
  "Mangaluru",
  "Patna",
  "Guwahati",
  "Dehradun",
  "Ranchi",
];

interface CityAutocompleteInputProps {
  value: string;
  onChange: (nextValue: string) => void;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
}

export function CityAutocompleteInput({
  value,
  onChange,
  placeholder = "Start typing city...",
  className = "",
  ariaLabel,
}: CityAutocompleteInputProps) {
  const [focused, setFocused] = useState(false);
  const [remoteCities, setRemoteCities] = useState<string[]>([]);

  const localMatches = useMemo(() => {
    const q = value.trim().toLowerCase();
    if (!q) return INDIAN_CITIES.slice(0, 8);
    return INDIAN_CITIES.filter((c) => c.toLowerCase().includes(q)).slice(0, 8);
  }, [value]);

  useEffect(() => {
    const q = value.trim();
    if (!focused || q.length < 3 || localMatches.length >= 3) {
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const res = await apiFetch<{ suggestions: Array<{ formatted_address: string }> }>(
            `/api/maps/suggest?q=${encodeURIComponent(q)}`
          );
          if (cancelled) return;
          const names = (res.suggestions || [])
            .map((s) => s.formatted_address.split(",")[0].trim())
            .filter(Boolean);
          setRemoteCities(Array.from(new Set(names)).slice(0, 5));
        } catch {
          if (!cancelled) setRemoteCities([]);
        }
      })();
    }, 280);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [focused, value, localMatches.length]);

  const options = useMemo(() => {
    const merged = [...localMatches];
    for (const r of remoteCities) {
      if (!merged.some((m) => m.toLowerCase() === r.toLowerCase())) {
        merged.push(r);
      }
    }
    return merged.slice(0, 8);
  }, [localMatches, remoteCities]);

  return (
    <div className="relative">
      <Input
        value={value}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v);
          if (v.trim().length < 3) setRemoteCities([]);
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          window.setTimeout(() => setFocused(false), 150);
        }}
        placeholder={placeholder}
        className={className}
        aria-label={ariaLabel}
        autoComplete="off"
      />
      {focused && options.length > 0 && (
        <div className="absolute left-0 right-0 top-full mt-1 z-30 rounded-lg border border-indigo-200 bg-white shadow-lg divide-y divide-slate-100 max-h-44 overflow-y-auto text-xs">
          {options.map((city) => (
            <button
              key={city}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                onChange(city);
                setFocused(false);
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-indigo-50 text-slate-800 cursor-pointer"
            >
              {city}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
