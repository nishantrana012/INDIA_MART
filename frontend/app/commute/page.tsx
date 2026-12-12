"use client";

import React, { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { AlertTriangle, Bike, Car, Clock, Footprints, MapPin, Navigation, Radar, Train } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { MapMarkerItem, MapPoiItem, MapRingItem, MapRouteItem } from "@/components/location-map";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiFetch } from "@/lib/api";
import { formatINR } from "@/lib/utils";
import type { CommuteSummary, PropertyListing } from "@/types";

const LocationMap = dynamic(
  () => import("@/components/location-map").then((m) => m.LocationMap),
  {
    ssr: false,
    loading: () => (
      <div className="h-96 rounded-xl border border-slate-200 bg-slate-100 flex items-center justify-center text-xs text-slate-500">
        Loading delivery-style route map...
      </div>
    ),
  }
);

interface CommuteRow extends CommuteSummary {
  property_id: number;
  code: string;
  title: string;
  locality: string;
  lat?: number | null;
  lng?: number | null;
  geocode_status?: string;
  claimed_commute_text: string | null;
  status?: string;
  slot_times?: { morning: string; evening: string; off_peak: string } | null;
}

type TravelModeKey = "DRIVE" | "TWO_WHEELER" | "TRANSIT" | "WALK";
type SlotKey = "morning" | "evening" | "off_peak";

interface NearbyPoiRaw {
  name: string;
  address: string;
  lat?: number | null;
  lng?: number | null;
  walk_minutes?: number | null;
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
  const [selectedCode, setSelectedCode] = useState<string | null>(null);
  const [travelMode, setTravelMode] = useState<TravelModeKey>("DRIVE");
  const [slotKey, setSlotKey] = useState<SlotKey>("morning");
  const [showRings, setShowRings] = useState(true);
  const [showPois, setShowPois] = useState(true);
  const [pois, setPois] = useState<MapPoiItem[]>([]);
  const [nearbyStatus, setNearbyStatus] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const [comRes, listRes] = await Promise.all([
          apiFetch<{
            office: { name: string; lat: number | null; lng: number | null };
            google_maps_live: boolean;
            results: CommuteRow[];
          }>("/api/commute/analyse", {
            method: "POST",
            body: JSON.stringify({ include_road_geometry: true }),
          }),
          apiFetch<{ listings: PropertyListing[] }>("/api/listings"),
        ]);
        setOffice(comRes.office);
        setIsLive(comRes.google_maps_live);
        setResults(comRes.results);
        setListings(listRes.listings);
        const firstGeo = comRes.results.find((r) => r.lat != null && r.lng != null);
        if (firstGeo) {
          setSelectedCode(firstGeo.code);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to load commute analysis.");
      }
    })();
  }, []);

  const listingByCode = useMemo(() => {
    const map: Record<string, PropertyListing> = {};
    for (const p of listings) map[p.code] = p;
    return map;
  }, [listings]);

  const activeRow = useMemo(
    () => results.find((r) => r.code === selectedCode) || results.find((r) => r.lat != null && r.lng != null) || null,
    [results, selectedCode]
  );

  useEffect(() => {
    if (!activeRow?.property_id || !showPois) {
      return;
    }
    let cancelled = false;
    const pid = activeRow.property_id;
    void (async () => {
      try {
        const res = await apiFetch<{
          nearby: {
            status: string;
            categories: Record<string, NearbyPoiRaw[]>;
          };
        }>(`/api/maps/nearby?property_id=${pid}`);
        if (cancelled) return;
        setNearbyStatus(res.nearby?.status || "unavailable");
        const cats = res.nearby?.categories || {};
        const mapped: MapPoiItem[] = [];
        for (const catKey of ["transit", "groceries", "healthcare"] as const) {
          for (const item of cats[catKey] || []) {
            if (item.lat != null && item.lng != null) {
              mapped.push({
                id: `${catKey}-${item.name}-${item.lat}`,
                name: item.name,
                category: catKey,
                lat: Number(item.lat),
                lng: Number(item.lng),
                walk_minutes: item.walk_minutes,
              });
            }
          }
        }
        setPois(mapped);
      } catch {
        if (!cancelled) setPois([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeRow?.property_id, showPois]);

  const chartData = results
    .filter((r) => r.morning_minutes !== null)
    .map((r) => ({
      code: r.code,
      "Off-Peak (min)": r.off_peak_minutes || 0,
      "Morning Peak (min)": r.morning_minutes || 0,
      "Evening Peak (min)": r.evening_minutes || 0,
    }));

  const mapMarkers: MapMarkerItem[] = useMemo(
    () => [
      ...(office.lat !== null && office.lng !== null
        ? [
            {
              id: "office",
              label: "Your Workplace",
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
    ],
    [office, listings]
  );

  const mapRoutes: MapRouteItem[] = useMemo(() => {
    const out: MapRouteItem[] = [];
    for (const r of results) {
      const modePreview = r.road_preview?.by_mode?.[travelMode];
      const pts = modePreview?.points?.length ? modePreview.points : r.road_preview?.points || r.route_points || [];
      if (pts.length < 2) continue;
      const isSelected = activeRow?.code === r.code;
      const mins =
        travelMode === "DRIVE" && r.status === "ok"
          ? slotKey === "morning"
            ? r.morning_minutes
            : slotKey === "evening"
            ? r.evening_minutes
            : r.off_peak_minutes
          : modePreview?.duration_minutes;
      const dist = modePreview?.distance_km ?? r.distance_km;
      out.push({
        id: `route-${r.code}`,
        points: pts,
        active: isSelected,
        dashed: !isSelected,
        color: isSelected ? "#4f46e5" : "#94a3b8",
        etaLabel: isSelected && mins ? `${mins} min · ${dist ?? "?"} km` : undefined,
      });
    }
    return out;
  }, [results, travelMode, slotKey, activeRow]);

  const rings: MapRingItem[] = useMemo(() => {
    if (!showRings || office.lat === null || office.lng === null) return [];
    return [
      { lat: office.lat, lng: office.lng, radiusMeters: 2000, color: "#10b981", label: "2 km" },
      { lat: office.lat, lng: office.lng, radiusMeters: 5000, color: "#6366f1", label: "5 km" },
      { lat: office.lat, lng: office.lng, radiusMeters: 10000, color: "#f59e0b", label: "10 km" },
    ];
  }, [showRings, office]);

  const activeListing = activeRow ? listingByCode[activeRow.code] : null;
  const activeModePreview = activeRow?.road_preview?.by_mode?.[travelMode];
  const activeTravelCost =
    activeRow?.estimated_monthly_travel_by_mode?.[travelMode.toLowerCase()] ??
    activeModePreview?.estimated_monthly_travel_inr ??
    activeRow?.estimated_monthly_travel_inr;

  const activeEta =
    travelMode === "DRIVE" && activeRow?.status === "ok"
      ? slotKey === "morning"
        ? activeRow.morning_minutes
        : slotKey === "evening"
        ? activeRow.evening_minutes
        : activeRow.off_peak_minutes
      : activeModePreview?.duration_minutes;

  const gmapsNavUrl =
    activeRow?.lat && activeRow?.lng && office.lat && office.lng
      ? `https://www.google.com/maps/dir/?api=1&origin=${activeRow.lat},${activeRow.lng}&destination=${office.lat},${office.lng}&travelmode=${
          travelMode === "WALK" ? "walking" : travelMode === "TRANSIT" ? "transit" : "driving"
        }`
      : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Delivery-Style Commute Navigator</h1>
          <p className="text-sm text-slate-500 mt-1">
            Interactive road polylines, peak-hour ETAs, commute rings, and nearby essentials to{" "}
            <strong>{office.name || "Your Workplace"}</strong>
          </p>
        </div>
        <Badge
          className={
            isLive
              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
              : "bg-indigo-50 text-indigo-700 border-indigo-200"
          }
        >
          {isLive
            ? "Live Google Routes + Traffic (09:00 / 18:30 / 14:00)"
            : "Road Geometry Active (Set GOOGLE_MAPS_SERVER_KEY for Live Traffic)"}
        </Badge>
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-800">
          {errorMsg}
        </div>
      )}

      {office.lat !== null && office.lng !== null ? (
        <Card className="overflow-hidden">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle className="text-base">Live Route & Neighbourhood Radar</CardTitle>
                <CardDescription>
                  Click any property pin or pill to trace its road route to office and inspect nearby Metro & groceries
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  size="sm"
                  variant={showRings ? "default" : "outline"}
                  onClick={() => setShowRings((v) => !v)}
                  className="h-7 text-xs"
                >
                  <Radar className="h-3.5 w-3.5" /> 2/5/10 km Rings
                </Button>
                <Button
                  size="sm"
                  variant={showPois ? "default" : "outline"}
                  onClick={() => setShowPois((v) => !v)}
                  className="h-7 text-xs"
                >
                  <Train className="h-3.5 w-3.5" /> Nearby Metro & Shops
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2">
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                {(
                  [
                    { key: "DRIVE", label: "Cab/Car", icon: Car },
                    { key: "TWO_WHEELER", label: "2-Wheeler", icon: Bike },
                    { key: "TRANSIT", label: "Metro/Bus", icon: Train },
                    { key: "WALK", label: "Walk", icon: Footprints },
                  ] as const
                ).map(({ key, label, icon: Icon }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setTravelMode(key)}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                      travelMode === key ? "bg-white text-indigo-700 shadow-sm" : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" /> {label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                {(
                  [
                    { key: "morning", label: "09:00 Peak" },
                    { key: "evening", label: "18:30 Peak" },
                    { key: "off_peak", label: "14:00 Off-Peak" },
                  ] as const
                ).map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => setSlotKey(s.key)}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition ${
                      slotKey === s.key ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
                    }`}
                  >
                    <Clock className="h-3 w-3" /> {s.label}
                  </button>
                ))}
              </div>
            </div>
          </CardHeader>

          <CardContent className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {results
                .filter((r) => r.lat != null && r.lng != null)
                .map((r) => (
                  <button
                    key={r.code}
                    type="button"
                    onClick={() => setSelectedCode(r.code)}
                    className={`rounded-full px-2.5 py-1 text-xs font-medium border transition ${
                      activeRow?.code === r.code
                        ? "bg-indigo-600 text-white border-indigo-600"
                        : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                    }`}
                  >
                    [{r.code}] {r.locality || r.title}
                  </button>
                ))}
            </div>

            <div className="relative">
              <LocationMap
                centerLat={office.lat}
                centerLng={office.lng}
                zoom={12}
                heightClassName="h-96"
                markers={mapMarkers}
                routes={mapRoutes}
                rings={rings}
                pois={showPois ? pois : []}
                selectedMarkerId={activeRow?.code ?? null}
                onSelectMarker={(m) => {
                  if (m.kind !== "office") setSelectedCode(String(m.id));
                }}
                showTraffic={isLive}
              />

              {activeRow && (
                <div className="mt-3 sm:mt-0 sm:absolute sm:bottom-3 sm:left-3 sm:right-3 z-10 rounded-xl border border-slate-200 bg-white/95 backdrop-blur p-3 shadow-lg flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Badge className="bg-indigo-600 text-white border-indigo-600">
                        [{activeRow.code}] {travelMode.replace("_", " ")}
                      </Badge>
                      <span className="text-sm font-bold text-slate-900">
                        {activeEta ? `${activeEta} min` : "Traffic ETA unavailable"}
                      </span>
                      <span className="text-xs text-slate-500">
                        · {activeModePreview?.distance_km ?? activeRow.distance_km ?? "?"} km (
                        {activeModePreview?.provider || activeRow.road_preview?.provider || "road"})
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 mt-1 flex flex-wrap gap-x-4 gap-y-1">
                      <span>
                        Rent: <strong>{formatINR(activeListing?.monthly_rent)}</strong>/mo
                      </span>
                      <span>
                        Est. Commute: <strong>{activeTravelCost != null ? `${formatINR(activeTravelCost)}/mo` : "N/A"}</strong>
                      </span>
                      {activeListing?.monthly_rent && activeTravelCost != null && (
                        <span className="text-indigo-700 font-semibold">
                          Rent + Travel: {formatINR(activeListing.monthly_rent + activeTravelCost)}/mo
                        </span>
                      )}
                      {showPois && pois.length > 0 && (
                        <span className="text-emerald-700">
                          {pois.filter((p) => p.category === "transit").length} transit ·{" "}
                          {pois.filter((p) => p.category === "groceries").length} grocery ·{" "}
                          {pois.filter((p) => p.category === "healthcare").length} health ({nearbyStatus})
                        </span>
                      )}
                    </div>
                  </div>
                  {gmapsNavUrl && (
                    <a
                      href={gmapsNavUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 shrink-0"
                    >
                      <Navigation className="h-3.5 w-3.5" /> Open Turn-by-Turn
                    </a>
                  )}
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      ) : (
        <Card className="border-amber-200 bg-amber-50">
          <CardContent className="p-4 text-xs text-amber-900">
            Office location is unresolved. Use <strong>Workspace Preferences</strong> in the sidebar to search or pin your workplace on the map.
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
          <CardContent className="p-4 text-xs text-slate-600">
            Live Google traffic bar charts require <code>GOOGLE_MAPS_SERVER_KEY</code>. Road-following geometry and free-flow distances are shown on the interactive map above via{" "}
            <strong>{results[0]?.road_preview?.provider || "OSRM / Geoapify"}</strong> without fabricating peak traffic delays.
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {results.map((r) => {
          const listing = listingByCode[r.code];
          const roadDist = r.distance_km ?? r.road_preview?.distance_km ?? null;
          const monthlyTravel =
            r.estimated_monthly_travel_by_mode?.[travelMode.toLowerCase()] ??
            r.road_preview?.by_mode?.[travelMode]?.estimated_monthly_travel_inr ??
            r.estimated_monthly_travel_inr;
          return (
            <Card
              key={r.property_id}
              onClick={() => r.lat != null && r.lng != null && setSelectedCode(r.code)}
              className={`cursor-pointer transition ${
                activeRow?.code === r.code
                  ? "ring-2 ring-indigo-500"
                  : r.claimed_mismatch
                  ? "border-rose-300"
                  : "hover:border-slate-300"
              }`}
            >
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <CardTitle className="text-sm">
                      [{r.code}] {r.title}
                    </CardTitle>
                    <CardDescription>
                      {r.locality || "Unresolved locality"} · {roadDist !== null ? `${roadDist} km road` : "Distance unavailable"}
                    </CardDescription>
                  </div>
                  {r.geocode_status === "unresolved" ? (
                    <Badge className="bg-amber-50 text-amber-800 border-amber-200 shrink-0">Set Location</Badge>
                  ) : r.claimed_mismatch ? (
                    <Badge className="bg-rose-50 text-rose-700 border-rose-200 shrink-0">Claim Mismatch</Badge>
                  ) : null}
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="grid grid-cols-3 gap-2 bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-center">
                  <div>
                    <div className="text-slate-500">Morning (09:00)</div>
                    <div className="font-bold text-slate-900">
                      {r.morning_minutes !== null
                        ? `${r.morning_minutes} mins`
                        : r.road_preview?.free_flow_minutes
                        ? `~${r.road_preview.free_flow_minutes}m base`
                        : "Unavailable"}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Evening (18:30)</div>
                    <div className="font-bold text-rose-700">
                      {r.evening_minutes !== null ? `${r.evening_minutes} mins` : "Live Traffic Off"}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Est. Travel/Mo</div>
                    <div className="font-bold text-indigo-700">
                      {monthlyTravel != null ? formatINR(monthlyTravel) : "N/A"}
                    </div>
                  </div>
                </div>

                {listing?.monthly_rent != null && monthlyTravel != null && (
                  <div className="rounded-md bg-indigo-50/70 border border-indigo-100 px-2.5 py-1.5 text-indigo-950 flex justify-between">
                    <span>True Rent + Commute ({travelMode.replace("_", " ")})</span>
                    <strong>{formatINR(listing.monthly_rent + monthlyTravel)}/mo</strong>
                  </div>
                )}

                {r.claimed_commute_text && (
                  <div className="text-slate-600">
                    <MapPin className="h-3.5 w-3.5 inline mr-1 text-slate-400" />
                    Claimed: <em>&ldquo;{r.claimed_commute_text}&rdquo;</em>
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
          );
        })}
      </div>
    </div>
  );
}
