"use client";

import React, { useEffect, useState } from "react";
import { Bell, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiFetch } from "@/lib/api";

interface NotificationPrefState {
  whatsapp_opt_in: boolean;
  email_opt_in: boolean;
  push_opt_in: boolean;
  quiet_start_hour: number;
  quiet_end_hour: number;
}

export function NotificationSettingsCard() {
  const [prefs, setPrefs] = useState<NotificationPrefState>({
    whatsapp_opt_in: true,
    email_opt_in: true,
    push_opt_in: false,
    quiet_start_hour: 22,
    quiet_end_hour: 8,
  });
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch<NotificationPrefState>("/api/notifications/preferences");
        if (!cancelled) {
          setPrefs(res);
        }
      } catch {
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const savePrefs = async () => {
    setSaving(true);
    setSaved(false);
    try {
      const updated = await apiFetch<NotificationPrefState>("/api/notifications/preferences", {
        method: "PATCH",
        body: JSON.stringify(prefs),
      });
      setPrefs(updated);
      setSaved(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Bell className="h-4 w-4 text-indigo-600" />
          Notification Channels & Quiet Hours
        </CardTitle>
        <CardDescription>
          Control broker reply alerts, visit reminders, and daily listing digests while respecting quiet hours.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-xs">
        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={prefs.whatsapp_opt_in}
              onChange={(e) => setPrefs({ ...prefs, whatsapp_opt_in: e.target.checked })}
            />
            <span>WhatsApp Alerts</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={prefs.email_opt_in}
              onChange={(e) => setPrefs({ ...prefs, email_opt_in: e.target.checked })}
            />
            <span>Email Summaries</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={prefs.push_opt_in}
              onChange={(e) => setPrefs({ ...prefs, push_opt_in: e.target.checked })}
            />
            <span>Web Push (PWA)</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="text-slate-600 font-medium">Quiet Hours (IST):</span>
          <select
            value={prefs.quiet_start_hour}
            onChange={(e) => setPrefs({ ...prefs, quiet_start_hour: Number(e.target.value) })}
            className="h-8 rounded border border-slate-200 bg-white px-2"
          >
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>
                {String(h).padStart(2, "0")}:00
              </option>
            ))}
          </select>
          <span className="text-slate-500">to</span>
          <select
            value={prefs.quiet_end_hour}
            onChange={(e) => setPrefs({ ...prefs, quiet_end_hour: Number(e.target.value) })}
            className="h-8 rounded border border-slate-200 bg-white px-2"
          >
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>
                {String(h).padStart(2, "0")}:00
              </option>
            ))}
          </select>
          <Button type="button" size="sm" onClick={() => void savePrefs()} disabled={saving}>
            {saved ? <Check className="h-3.5 w-3.5" /> : null}
            {saved ? "Preferences Saved" : saving ? "Saving..." : "Save Notification Rules"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
