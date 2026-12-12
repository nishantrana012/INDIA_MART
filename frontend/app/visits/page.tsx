"use client";

import React, { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import {
  CalendarDays,
  Camera,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Navigation,
  RefreshCw,
  Share2,
  Star,
} from "lucide-react";
import type { MapMarkerItem, MapRouteItem } from "@/components/location-map";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { API_BASE_URL, apiFetch } from "@/lib/api";
import { getAuthToken } from "@/lib/auth";
import { formatINR, riskBadgeStyles } from "@/lib/utils";
import type { VisitRouteLeg, VisitSlot } from "@/types";

const LocationMap = dynamic(
  () => import("@/components/location-map").then((m) => m.LocationMap),
  {
    ssr: false,
    loading: () => (
      <div className="h-80 rounded-xl border border-slate-200 bg-slate-100 flex items-center justify-center text-xs text-slate-500">
        Loading visit route map...
      </div>
    ),
  }
);

interface VisitsPayload {
  office?: { name: string; lat: number | null; lng: number | null };
  saturday: VisitSlot[];
  sunday: VisitSlot[];
  saturday_route_legs?: VisitRouteLeg[];
  sunday_route_legs?: VisitRouteLeg[];
  note?: string;
}

export default function VisitsPage() {
  const [office, setOffice] = useState<{ name: string; lat: number | null; lng: number | null }>({
    name: "",
    lat: null,
    lng: null,
  });
  const [saturday, setSaturday] = useState<VisitSlot[]>([]);
  const [sunday, setSunday] = useState<VisitSlot[]>([]);
  const [satLegs, setSatLegs] = useState<VisitRouteLeg[]>([]);
  const [sunLegs, setSunLegs] = useState<VisitRouteLeg[]>([]);
  const [activeMapDay, setActiveMapDay] = useState<"Saturday" | "Sunday">("Saturday");
  const [note, setNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [notesMap, setNotesMap] = useState<Record<number, string>>({});
  const [ratingMap, setRatingMap] = useState<Record<number, number>>({});
  const [checksMap, setChecksMap] = useState<
    Record<number, { water: boolean; signal: boolean; owner: boolean }>
  >({});
  const [checklistTicked, setChecklistTicked] = useState<Record<string, boolean>>({});
  const [offlineNotice, setOfflineNotice] = useState<string | null>(null);

  const applyPayload = (res: VisitsPayload) => {
    setSaturday(res.saturday || []);
    setSunday(res.sunday || []);
    setSatLegs(res.saturday_route_legs || []);
    setSunLegs(res.sunday_route_legs || []);
    if (res.office) setOffice(res.office);
    if (res.note) setNote(res.note);
  };

  const loadVisits = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<VisitsPayload>("/api/visits");
      applyPayload(res);
      if (typeof window !== "undefined") {
        window.localStorage.setItem("flathunt_offline_visits", JSON.stringify(res));
      }
    } catch {
      if (typeof window !== "undefined") {
        const cached = window.localStorage.getItem("flathunt_offline_visits");
        if (cached) {
          applyPayload(JSON.parse(cached) as VisitsPayload);
          setOfflineNotice("Showing cached visit itinerary (offline mode). Feedback will queue locally.");
        }
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch<VisitsPayload>("/api/visits");
        if (!cancelled) {
          applyPayload(res);
          if (typeof window !== "undefined") {
            window.localStorage.setItem("flathunt_offline_visits", JSON.stringify(res));
          }
        }
      } catch {
        if (!cancelled && typeof window !== "undefined") {
          const cached = window.localStorage.getItem("flathunt_offline_visits");
          if (cached) {
            applyPayload(JSON.parse(cached) as VisitsPayload);
            setOfflineNotice("Showing cached visit itinerary (offline mode).");
          }
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    const flushOfflineQueue = async () => {
      if (typeof window === "undefined") return;
      const raw = window.localStorage.getItem("flathunt_offline_visit_feedback");
      if (!raw) return;
      try {
        const queue = JSON.parse(raw) as Array<{ visit_id: number; body: Record<string, unknown> }>;
        for (const item of queue) {
          await apiFetch(`/api/visits/${item.visit_id}/feedback`, {
            method: "POST",
            body: JSON.stringify(item.body),
          });
        }
        window.localStorage.removeItem("flathunt_offline_visit_feedback");
        setOfflineNotice("Synced offline visit feedback.");
      } catch {
        // Keep queue intact if retry fails
      }
    };
    window.addEventListener("online", flushOfflineQueue);
    return () => {
      cancelled = true;
      window.removeEventListener("online", flushOfflineQueue);
    };
  }, []);

  const regeneratePlan = async () => {
    try {
      const res = await apiFetch<VisitsPayload>("/api/visits/generate", {
        method: "POST",
        body: JSON.stringify({ max_properties: 8 }),
      });
      applyPayload(res);
      setOfflineNotice(null);
    } catch (err) {
      setOfflineNotice(err instanceof Error ? err.message : "Failed to regenerate itinerary.");
    }
  };

  const downloadIcs = async () => {
    try {
      const token = getAuthToken();
      const res = await fetch(`${API_BASE_URL}/api/visits/export.ics`, {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        setOfflineNotice("Generate a weekend visit schedule before exporting .ics.");
        return;
      }
      const text = await res.text();
      const blob = new Blob([text], { type: "text/calendar;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "flathunt_visits.ics";
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setOfflineNotice("Unable to download calendar file.");
    }
  };

  const submitFeedbackOrQueue = async (visitId: number, payload: Record<string, unknown>) => {
    // Optimistically update local state so offline/online feels immediate
    const updateList = (list: VisitSlot[]) =>
      list.map((s) =>
        s.id === visitId
          ? {
              ...s,
              visited: Boolean(payload.visited),
              feedback: {
                rating: (payload.rating as number) ?? s.feedback?.rating ?? null,
                notes: (payload.notes as string) ?? s.feedback?.notes ?? null,
                water_pressure_ok: (payload.water_pressure_ok as boolean) ?? s.feedback?.water_pressure_ok ?? null,
                mobile_signal_ok: (payload.mobile_signal_ok as boolean) ?? s.feedback?.mobile_signal_ok ?? null,
                owner_verified: (payload.owner_verified as boolean) ?? s.feedback?.owner_verified ?? null,
              },
            }
          : s
      );
    setSaturday(updateList);
    setSunday(updateList);

    try {
      await apiFetch(`/api/visits/${visitId}/feedback`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      await loadVisits();
    } catch {
      if (typeof window !== "undefined") {
        const raw = window.localStorage.getItem("flathunt_offline_visit_feedback");
        const existing = raw ? (JSON.parse(raw) as Array<{ visit_id: number; body: Record<string, unknown> }>) : [];
        existing.push({ visit_id: visitId, body: payload });
        window.localStorage.setItem("flathunt_offline_visit_feedback", JSON.stringify(existing));
        setOfflineNotice("Saved feedback offline; it will sync automatically when back online.");
      }
    }
  };

  const getSlotChecks = (slot: VisitSlot) =>
    checksMap[slot.id] ?? {
      water: Boolean(slot.feedback?.water_pressure_ok),
      signal: Boolean(slot.feedback?.mobile_signal_ok),
      owner: Boolean(slot.feedback?.owner_verified),
    };

  const toggleVisited = async (slot: VisitSlot) => {
    const ch = getSlotChecks(slot);
    await submitFeedbackOrQueue(slot.id, {
      visited: !slot.visited,
      notes: notesMap[slot.id] ?? slot.feedback?.notes ?? "",
      rating: ratingMap[slot.id] ?? slot.feedback?.rating ?? 4,
      water_pressure_ok: ch.water,
      mobile_signal_ok: ch.signal,
      owner_verified: ch.owner,
    });
  };

  const saveNote = async (slot: VisitSlot) => {
    const ch = getSlotChecks(slot);
    await submitFeedbackOrQueue(slot.id, {
      visited: true,
      notes: notesMap[slot.id] ?? slot.feedback?.notes ?? "",
      rating: ratingMap[slot.id] ?? slot.feedback?.rating ?? 5,
      water_pressure_ok: ch.water,
      mobile_signal_ok: ch.signal,
      owner_verified: ch.owner,
    });
  };

  const handleRoomPhoto = async (slot: VisitSlot, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("caption", `Visit photo (${slot.code})`);
      await apiFetch(`/api/properties/${slot.property_id}/photos`, { method: "POST", body: fd });
      setOfflineNotice(`Uploaded inspection photo for [${slot.code}].`);
    } catch {
      setOfflineNotice("Failed to upload photo. Reconnect and try again.");
    }
  };

  const shareItinerary = async () => {
    const lines = [...saturday, ...sunday].map(
      (s) =>
        `${s.day_label} ${s.visit_date || ""} ${s.start_time}: [${s.code}] ${s.title} (${s.cluster_zone}) ${s.navigation_url || ""}`
    );
    const summary = `FlatHunt AI Visit Itinerary\n\n${lines.join("\n")}`;
    if (typeof navigator !== "undefined" && navigator.share) {
      await navigator.share({ title: "FlatHunt AI Visit Plan", text: summary }).catch(() => {});
    } else if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(summary);
      setOfflineNotice("Visit itinerary copied to clipboard to share with your flatmate or friend.");
    }
  };

  const daySlots = activeMapDay === "Saturday" ? saturday : sunday;
  const dayLegs = activeMapDay === "Saturday" ? satLegs : sunLegs;

  const visitMapMarkers: MapMarkerItem[] = useMemo(() => {
    const items: MapMarkerItem[] = [];
    if (office.lat != null && office.lng != null) {
      items.push({
        id: "office",
        label: "Start / Workplace",
        sublabel: office.name,
        lat: office.lat,
        lng: office.lng,
        kind: "office",
      });
    }
    daySlots
      .filter((s) => s.lat != null && s.lng != null)
      .forEach((s) => {
        items.push({
          id: s.code,
          label: `Stop ${s.slot_order}: [${s.code}] ${s.title}`,
          sublabel: `${s.start_time} – ${s.end_time} · ${s.locality}`,
          lat: Number(s.lat),
          lng: Number(s.lng),
          kind: "stop",
          stepNumber: s.slot_order,
        });
      });
    return items;
  }, [office, daySlots]);

  const visitMapRoutes: MapRouteItem[] = useMemo(
    () =>
      dayLegs.map((leg, i) => ({
        id: `leg-${activeMapDay}-${i}`,
        points: leg.points,
        active: true,
        color: i % 2 === 0 ? "#4f46e5" : "#0ea5e9",
        etaLabel: leg.duration_minutes
          ? `Leg ${i + 1}: ${leg.duration_minutes}m${leg.distance_km ? ` (${leg.distance_km} km)` : ""}`
          : undefined,
      })),
    [dayLegs, activeMapDay]
  );

  const multiStopGoogleUrl = useMemo(() => {
    const geo = daySlots.filter((s) => s.lat != null && s.lng != null);
    if (geo.length === 0) return null;
    const origin =
      office.lat != null && office.lng != null
        ? `${office.lat},${office.lng}`
        : `${geo[0].lat},${geo[0].lng}`;
    const dest = `${geo[geo.length - 1].lat},${geo[geo.length - 1].lng}`;
    const waypoints = (office.lat != null ? geo.slice(0, -1) : geo.slice(1, -1))
      .map((s) => `${s.lat},${s.lng}`)
      .join("|");
    return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(dest)}${
      waypoints ? `&waypoints=${encodeURIComponent(waypoints)}` : ""
    }&travelmode=driving`;
  }, [daySlots, office]);

  const renderDay = (title: string, slots: VisitSlot[]) => (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <CalendarDays className="h-5 w-5 text-indigo-600" />
          {title} ({slots.length} visits)
        </CardTitle>
        <CardDescription>
          Travel-time optimised order with realistic transit buffers and offline checklist support
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {slots.length === 0 ? (
          <p className="text-xs text-slate-500">No visits scheduled for {title}.</p>
        ) : (
          slots.map((slot) => {
            const ch = getSlotChecks(slot);
            const currRating = ratingMap[slot.id] ?? slot.feedback?.rating ?? 4;
            return (
              <div key={slot.id} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-slate-900 text-white text-[10px] font-bold">
                        {slot.slot_order}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-700">
                        <Clock className="h-3 w-3" />
                        {slot.visit_date ? `${slot.visit_date} · ` : ""}
                        {slot.start_time} – {slot.end_time}
                      </span>
                      <span className="text-xs text-slate-500">+{slot.travel_buffer_minutes}m travel</span>
                      {slot.navigation_url && (
                        <a
                          href={slot.navigation_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline"
                        >
                          Directions <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                    <h3 className="font-semibold text-slate-900 text-sm mt-2">
                      [{slot.code}] {slot.title}
                    </h3>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {slot.cluster_zone} · Rent {formatINR(slot.monthly_rent)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge className={riskBadgeStyles(slot.risk_level)}>{slot.risk_level}</Badge>
                    <Button
                      size="sm"
                      variant={slot.visited ? "secondary" : "outline"}
                      onClick={() => toggleVisited(slot)}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {slot.visited ? "Visited" : "Mark Visited"}
                    </Button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                    <div className="font-semibold text-slate-800 mb-1.5">On-Site Inspection Checklist</div>
                    <div className="space-y-1.5">
                      {slot.inspection_checklist.map((item, i) => {
                        const key = `${slot.id}-${i}`;
                        return (
                          <label key={key} className="flex items-start gap-2 text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(checklistTicked[key])}
                              onChange={(e) =>
                                setChecklistTicked((prev) => ({ ...prev, [key]: e.target.checked }))
                              }
                              className="mt-0.5 rounded border-slate-300"
                            />
                            <span className={checklistTicked[key] ? "line-through text-slate-400" : ""}>
                              {item}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                  <div className="rounded-lg bg-indigo-50/40 border border-indigo-100 p-3">
                    <div className="font-semibold text-indigo-950 mb-1.5">Questions for Owner / Broker</div>
                    <ul className="space-y-1 list-disc pl-4 text-indigo-900">
                      {slot.questions_to_ask.map((q, i) => (
                        <li key={i}>{q}</li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs pt-1 border-t border-slate-100">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700">
                    <input
                      type="checkbox"
                      checked={ch.water}
                      onChange={(e) =>
                        setChecksMap((p) => ({ ...p, [slot.id]: { ...ch, water: e.target.checked } }))
                      }
                    />
                    Water Pressure OK
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700">
                    <input
                      type="checkbox"
                      checked={ch.signal}
                      onChange={(e) =>
                        setChecksMap((p) => ({ ...p, [slot.id]: { ...ch, signal: e.target.checked } }))
                      }
                    />
                    Mobile Signal OK
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700">
                    <input
                      type="checkbox"
                      checked={ch.owner}
                      onChange={(e) =>
                        setChecksMap((p) => ({ ...p, [slot.id]: { ...ch, owner: e.target.checked } }))
                      }
                    />
                    Owner ID Verified
                  </label>
                  <div className="inline-flex items-center gap-1 ml-auto">
                    <span className="text-slate-500">Rating:</span>
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        onClick={() => setRatingMap((p) => ({ ...p, [slot.id]: star }))}
                        className={star <= currRating ? "text-amber-500" : "text-slate-300"}
                        aria-label={`Rate ${star} stars`}
                      >
                        <Star className="h-3.5 w-3.5 fill-current" />
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Input
                    value={notesMap[slot.id] ?? slot.feedback?.notes ?? ""}
                    onChange={(e) => setNotesMap((prev) => ({ ...prev, [slot.id]: e.target.value }))}
                    placeholder="Record visit feedback (water pressure, sunlight, noise, owner check)..."
                    className="text-xs h-8 flex-1 min-w-[200px]"
                    aria-label={`Visit feedback for ${slot.code}`}
                  />
                  <label className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 h-8 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer">
                    <Camera className="h-3.5 w-3.5" />
                    Room Photo
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={(e) => void handleRoomPhoto(slot, e)}
                      className="hidden"
                    />
                  </label>
                  <Button size="sm" variant="outline" onClick={() => saveNote(slot)}>
                    Save Feedback
                  </Button>
                </div>
              </div>
            );
          })
        )}
      </CardContent>
    </Card>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Weekend Visit Planner</h1>
          <p className="text-sm text-slate-500 mt-1">
            Delivery-style multi-stop visit route with travel buffers, live polylines, and offline inspection checklists.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => void shareItinerary()}>
            <Share2 className="h-4 w-4" />
            Share Plan
          </Button>
          <Button size="sm" variant="outline" onClick={() => void downloadIcs()}>
            <Download className="h-4 w-4" />
            Export .ics
          </Button>
          <Button size="sm" onClick={regeneratePlan}>
            <RefreshCw className="h-4 w-4" />
            Regenerate Itinerary
          </Button>
        </div>
      </div>

      {offlineNotice && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-xs font-medium text-amber-900">
          {offlineNotice}
        </div>
      )}

      {note && (
        <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs text-indigo-900">
          {note}
        </div>
      )}

      {visitMapMarkers.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle className="text-base">Multi-Stop Weekend Route Map</CardTitle>
                <CardDescription>
                  Stop-by-stop viewing sequence starting from {office.name || "First Property"}
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex rounded-lg bg-slate-100 p-1 text-xs">
                  {(["Saturday", "Sunday"] as const).map((day) => (
                    <button
                      key={day}
                      type="button"
                      onClick={() => setActiveMapDay(day)}
                      className={`px-3 py-1 rounded-md font-medium ${
                        activeMapDay === day ? "bg-white text-indigo-700 shadow-sm" : "text-slate-600"
                      }`}
                    >
                      {day} ({day === "Saturday" ? saturday.length : sunday.length})
                    </button>
                  ))}
                </div>
                {multiStopGoogleUrl && (
                  <a
                    href={multiStopGoogleUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    <Navigation className="h-3.5 w-3.5" /> Open Multi-Stop Route
                  </a>
                )}
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <LocationMap
              centerLat={visitMapMarkers[0].lat}
              centerLng={visitMapMarkers[0].lng}
              zoom={12}
              heightClassName="h-80"
              markers={visitMapMarkers}
              routes={visitMapRoutes}
            />
            {dayLegs.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
                {dayLegs.map((leg, i) => (
                  <div key={i} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                    <div className="font-semibold text-slate-900">
                      Leg {i + 1}: {leg.from_label} → {leg.to_label}
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      {leg.distance_km ?? "?"} km · ~{leg.duration_minutes ?? "?"} mins
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {loading ? (
        <div className="py-12 text-center text-sm text-slate-500">Loading weekend itinerary...</div>
      ) : (
        <div className="space-y-6">
          {renderDay("Saturday", saturday)}
          {renderDay("Sunday", sunday)}
        </div>
      )}
    </div>
  );
}
