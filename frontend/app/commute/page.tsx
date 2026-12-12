"use client";

import React, { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { AlertTriangle, MapPin, Train } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { MapMarkerItem } from "@/components/location-map";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiFetch } from "@/lib/api";
import { formatINR } from "@/lib/utils";
import type { CommuteSummary, PropertyListing } from "@/types";

const LocationMap = dynamic(
  () => import("@/components/location-map").then((m) => m.LocationMap),
  {
    ssr: false,
    loading: () => (
      <div className="h-72 rounded-xl border border-slate-200 bg-slate-100 flex items-center justify-center text-xs text-slate-500">
        Loading interactive map...
      </div>
    ),
  }
);

interface CommuteRow extends CommuteSummary {
  property_id: number;
  code: string;
  title: string;
  locality: string;
  geocode_status?: string;
  claimed_commute_text: string | null;
  status?: string;
  slot_times?: { morning: string; evening: string; off_peak: string } | null;
}

export default function CommutePage() {
  const [office, setOffice] = useState<{ name: string; lat: number | null; lng: number | null }>({
    name: "",
    lat: null,
    lng: null,
  });
  const [isLive, setIsLive] = useState(false);
  const [results, setResults] = useState<CommuteRow[]>([]);
  const [listings, setListings] = useState<PropertyListing[]>([]);

  useEffect(() => {
    void (async () => {
      const [comRes, listRes] = await Promise.all([
        apiFetch<{
          office: { name: string; lat: number | null; lng: number | null };
          google_maps_live: boolean;
          results: CommuteRow[];
        }>("/api/commute/analyse", {
          method: "POST",
          body: JSON.stringify({}),
        }),
        apiFetch<{ listings: PropertyListing[] }>("/api/listings"),
      ]);
      setOffice(comRes.office);
      setIsLive(comRes.google_maps_live);
      setResults(comRes.results);
      setListings(listRes.listings);
    })();
  }, []);

  const chartData = results
    .filter((r) => r.morning_minutes !== null)
    .map((r) => ({
      code: r.code,
      "Off-Peak (min)": r.off_peak_minutes || 0,
      "Morning Peak (min)": r.morning_minutes || 0,
      "Evening Peak (min)": r.evening_minutes || 0,
    }));

  const mapMarkers: MapMarkerItem[] = [
    ...(office.lat !== null && office.lng !== null
      ? [
          {
            id: "office",
            label: "Your Office",
            sublabel: office.name,
            lat: office.lat,
            lng: office.lng,
            kind: "office" as const,
          },
        ]
      : []),
    ...listings
      .filter((p) => p.lat !== null && p.lng !== null)
      .map((p) => ({
        id: p.code,
        label: `[${p.code}] ${p.title}`,
        sublabel: `${p.locality ?? ""} · ${formatINR(p.monthly_rent)}/mo`,
        lat: Number(p.lat),
        lng: Number(p.lng),
        kind: p.risk_level,
      })),
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Commute Planner</h1>
          <p className="text-sm text-slate-500 mt-1">
            Peak-hour travel evaluation to <strong>{office.name || "Your Workplace"}</strong>
          </p>
        </div>
        <Badge
          className={
            isLive
              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
              : "bg-slate-100 text-slate-700 border-slate-200"
          }
        >
          {isLive
            ? "Live Google Maps Routes API (09:00 / 18:30 / 14:00)"
            : "Commute Routing Unavailable (GOOGLE_MAPS_SERVER_KEY unset)"}
        </Badge>
      </div>

      {office.lat !== null && office.lng !== null ? (
        <Card>
          <CardHeader>
            <CardTitle>Office & Property Locations Map</CardTitle>
            <CardDescription>
              Displays your pinned workplace and geocoded listings colored by risk
            </CardDescription>
          </CardHeader>
          <CardContent>
            <LocationMap
              centerLat={office.lat}
              centerLng={office.lng}
              zoom={12}
              heightClassName="h-72"
              markers={mapMarkers}
            />
          </CardContent>
        </Card>
      ) : (
        <Card className="border-amber-200 bg-amber-50">
          <CardContent className="p-4 text-xs text-amber-900">
            Office location is unresolved. Update your workplace location in preferences so commute pins can be displayed.
          </CardContent>
        </Card>
      )}

      {chartData.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Off-Peak vs Morning Peak vs Evening Peak Commute (Minutes)</CardTitle>
            <CardDescription>
              Measured at next weekday 09:00 AM, 18:30 PM, and 14:00 PM in city local time
            </CardDescription>
          </CardHeader>
          <CardContent className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="code" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip />
                <Bar dataKey="Off-Peak (min)" fill="#94a3b8" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Morning Peak (min)" fill="#6366f1" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Evening Peak (min)" fill="#ef4444" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-6 text-sm text-slate-600">
            Live commute times are <strong>unavailable</strong> without a configured Google Maps server key. FlatHunt AI refuses to show fabricated traffic estimates.
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {results.map((r) => (
          <Card key={r.property_id} className={r.claimed_mismatch ? "border-rose-300" : ""}>
            <CardHeader className="pb-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <CardTitle className="text-sm">
                    [{r.code}] {r.title}
                  </CardTitle>
                  <CardDescription>
                    {r.locality || "Unresolved locality"} ·{" "}
                    {r.distance_km !== null ? `${r.distance_km} km` : "Distance unavailable"}
                  </CardDescription>
                </div>
                {r.geocode_status === "unresolved" ? (
                  <Badge className="bg-amber-50 text-amber-800 border-amber-200 shrink-0">
                    Set Location
                  </Badge>
                ) : r.claimed_mismatch ? (
                  <Badge className="bg-rose-50 text-rose-700 border-rose-200 shrink-0">
                    Claim Mismatch
                  </Badge>
                ) : null}
              </div>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="grid grid-cols-3 gap-2 bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-center">
                <div>
                  <div className="text-slate-500">Morning (09:00)</div>
                  <div className="font-bold text-slate-900">
                    {r.morning_minutes !== null ? `${r.morning_minutes} mins` : "Unavailable"}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Evening (18:30)</div>
                  <div className="font-bold text-rose-700">
                    {r.evening_minutes !== null ? `${r.evening_minutes} mins` : "Unavailable"}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Off-Peak (14:00)</div>
                  <div className="font-bold text-indigo-700">
                    {r.off_peak_minutes !== null ? `${r.off_peak_minutes} mins` : "Unavailable"}
                  </div>
                </div>
              </div>

              {r.claimed_commute_text && (
                <div className="text-slate-600">
                  <MapPin className="h-3.5 w-3.5 inline mr-1 text-slate-400" />
                  Claimed: <em>&ldquo;{r.claimed_commute_text}&rdquo;</em>
                </div>
              )}

              {r.public_transport && r.public_transport !== "unavailable" && (
                <div className="text-slate-700 bg-indigo-50/50 border border-indigo-100 rounded-md p-2">
                  <Train className="h-3.5 w-3.5 inline mr-1 text-indigo-600" />
                  <strong>Transit:</strong> {r.public_transport}
                </div>
              )}

              {r.routes && r.routes.length > 0 && (
                <div className="space-y-1">
                  <div className="font-medium text-slate-700">Modes & Routes:</div>
                  {r.routes.map((rt, i) => (
                    <div key={i} className="flex justify-between text-slate-600 border-b border-slate-100 pb-1">
                      <span>{rt.name}</span>
                      <span>
                        {rt.distance_km} km · {rt.duration_minutes}m
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {r.warnings?.length > 0 && (
                <div className="text-rose-700 flex items-start gap-1.5 pt-1">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                  <span>{r.warnings[0]}</span>
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
