"use client";

import React, { useEffect, useState } from "react";
import { CalendarDays, Camera, CheckCircle2, Clock, Download, ExternalLink, RefreshCw, Share2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { API_BASE_URL, apiFetch } from "@/lib/api";
import { getAuthToken } from "@/lib/auth";
import { formatINR, riskBadgeStyles } from "@/lib/utils";
import type { VisitSlot } from "@/types";

export default function VisitsPage() {
  const [saturday, setSaturday] = useState<VisitSlot[]>([]);
  const [sunday, setSunday] = useState<VisitSlot[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [notesMap, setNotesMap] = useState<Record<number, string>>({});
  const [offlineNotice, setOfflineNotice] = useState<string | null>(null);

  const loadVisits = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ saturday: VisitSlot[]; sunday: VisitSlot[]; note?: string }>("/api/visits");
      setSaturday(res.saturday);
      setSunday(res.sunday);
      if (res.note) setNote(res.note);
      if (typeof window !== "undefined") {
        window.localStorage.setItem("flathunt_offline_visits", JSON.stringify(res));
      }
    } catch {
      if (typeof window !== "undefined") {
        const cached = window.localStorage.getItem("flathunt_offline_visits");
        if (cached) {
          const parsed = JSON.parse(cached) as { saturday: VisitSlot[]; sunday: VisitSlot[]; note?: string };
          setSaturday(parsed.saturday || []);
          setSunday(parsed.sunday || []);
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
        const res = await apiFetch<{ saturday: VisitSlot[]; sunday: VisitSlot[]; note?: string }>("/api/visits");
        if (!cancelled) {
          setSaturday(res.saturday);
          setSunday(res.sunday);
          if (res.note) setNote(res.note);
          if (typeof window !== "undefined") {
            window.localStorage.setItem("flathunt_offline_visits", JSON.stringify(res));
          }
        }
      } catch {
        if (!cancelled && typeof window !== "undefined") {
          const cached = window.localStorage.getItem("flathunt_offline_visits");
          if (cached) {
            const parsed = JSON.parse(cached) as { saturday: VisitSlot[]; sunday: VisitSlot[]; note?: string };
            setSaturday(parsed.saturday || []);
            setSunday(parsed.sunday || []);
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
      }
    };
    window.addEventListener("online", flushOfflineQueue);
    return () => {
      cancelled = true;
      window.removeEventListener("online", flushOfflineQueue);
    };
  }, []);

  const regeneratePlan = async () => {
    const res = await apiFetch<{ saturday: VisitSlot[]; sunday: VisitSlot[]; note: string }>("/api/visits/generate", {
      method: "POST",
      body: JSON.stringify({ max_properties: 8 }),
    });
    setSaturday(res.saturday);
    setSunday(res.sunday);
    setNote(res.note);
  };

  const downloadIcs = async () => {
    const token = getAuthToken();
    const res = await fetch(`${API_BASE_URL}/api/visits/export.ics`, {
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) return;
    const text = await res.text();
    const blob = new Blob([text], { type: "text/calendar;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "flathunt_visits.ics";
    a.click();
    URL.revokeObjectURL(url);
  };

  const submitFeedbackOrQueue = async (visitId: number, payload: Record<string, unknown>) => {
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
        setOfflineNotice("Saved feedback offline; it will sync when back online.");
      }
    }
  };

  const toggleVisited = async (slot: VisitSlot) => {
    await submitFeedbackOrQueue(slot.id, {
      visited: !slot.visited,
      notes: notesMap[slot.id] ?? slot.feedback?.notes ?? "",
      rating: 4,
    });
  };

  const saveNote = async (slot: VisitSlot) => {
    await submitFeedbackOrQueue(slot.id, {
      visited: true,
      notes: notesMap[slot.id] ?? "",
      rating: 5,
    });
  };

  const handleRoomPhoto = async (slot: VisitSlot, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    fd.append("caption", `Visit photo (${slot.code})`);
    await apiFetch(`/api/properties/${slot.property_id}/photos`, { method: "POST", body: fd });
    setOfflineNotice(`Uploaded inspection photo for [${slot.code}].`);
  };

  const shareItinerary = async () => {
    const lines = [...saturday, ...sunday].map(
      (s) => `${s.day_label} ${s.visit_date || ""} ${s.start_time}: [${s.code}] ${s.title} (${s.cluster_zone}) ${s.navigation_url || ""}`
    );
    const summary = `FlatHunt AI Visit Itinerary\n\n${lines.join("\n")}`;
    if (typeof navigator !== "undefined" && navigator.share) {
      await navigator.share({ title: "FlatHunt AI Visit Plan", text: summary }).catch(() => {});
    } else if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(summary);
      setOfflineNotice("Visit itinerary copied to clipboard to share with your flatmate or friend.");
    }
  };

  const renderDay = (title: string, slots: VisitSlot[]) => (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <CalendarDays className="h-5 w-5 text-indigo-600" />
          {title} ({slots.length} visits)
        </CardTitle>
        <CardDescription>Travel-time optimised order with realistic transit buffers and offline checklist support</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {slots.length === 0 ? (
          <p className="text-xs text-slate-500">No visits scheduled for {title}.</p>
        ) : (
          slots.map((slot) => (
            <div key={slot.id} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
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
                  <ul className="space-y-1 list-disc pl-4 text-slate-600">
                    {slot.inspection_checklist.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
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
          ))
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
            Route-optimised 2-day visit schedule with travel buffers, one-tap navigation, and offline checklist support.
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
