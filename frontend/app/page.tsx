"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CalendarDays,
  CheckCircle2,
  Copy,
  IndianRupee,
  MapPin,
  RefreshCw,
  Settings2,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PreferencesModal } from "@/components/preferences-modal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiFetch } from "@/lib/api";
import { cn, formatINR, riskBadgeStyles } from "@/lib/utils";
import type { DashboardResponse } from "@/types";

const RISK_COLORS: Record<string, string> = {
  LOW: "#10b981",
  MEDIUM: "#f59e0b",
  HIGH: "#ef4444",
  UNKNOWN: "#94a3b8",
};

export default function DashboardPage() {
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [analysing, setAnalysing] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<DashboardResponse>("/api/dashboard");
      setData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to reach FastAPI backend.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    const fetchFresh = async () => {
      try {
        const res = await apiFetch<DashboardResponse>("/api/dashboard");
        if (!cancelled) setData(res);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Unable to reach FastAPI backend.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void fetchFresh();
    const onPrefsSaved = () => {
      void fetchFresh();
    };
    window.addEventListener("flathunt:preferences-saved", onPrefsSaved);
    return () => {
      cancelled = true;
      window.removeEventListener("flathunt:preferences-saved", onPrefsSaved);
    };
  }, []);

  const handleReanalyse = async () => {
    setAnalysing(true);
    try {
      await apiFetch("/api/listings/analyse", {
        method: "POST",
        body: JSON.stringify({ run_duplicate_detection: true, run_financials: true, run_commute: true }),
      });
      await loadDashboard();
    } finally {
      setAnalysing(false);
    }
  };

  const handleLoadSampleData = async () => {
    setAnalysing(true);
    try {
      await apiFetch("/api/auth/seed-demo", { method: "POST" });
      await loadDashboard();
    } finally {
      setAnalysing(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="py-16 text-center text-sm text-slate-500">
        Loading FlatHunt AI relocation workspace...
      </div>
    );
  }

  if (error || !data) {
    return (
      <Card className="border-rose-200 bg-rose-50">
        <CardContent className="p-6">
          <div className="font-semibold text-rose-900">Backend Connection Error</div>
          <p className="text-sm text-rose-700 mt-1">{error || "Could not load dashboard."}</p>
          <Button onClick={loadDashboard} className="mt-4" size="sm">
            Retry
          </Button>
        </CardContent>
      </Card>
    );
  }

  const m = data.metrics;

  return (
    <div className="space-y-6">
      <PreferencesModal
        open={prefsOpen}
        onClose={() => setPrefsOpen(false)}
        onSaved={() => void loadDashboard()}
      />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Relocation Command Center
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            {data.user.name} · {data.user.origin_city} → {data.user.destination_city} ·{" "}
            {data.user.total_saved_context} raw listings distilled into an actionable shortlist
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1 rounded-md bg-white border border-slate-200 px-2 py-0.5">
              <MapPin className="h-3 w-3 text-indigo-600" />
              {data.user.office_location || "Set office location"}
            </span>
            <span className="rounded-md bg-white border border-slate-200 px-2 py-0.5">
              {data.user.preferred_bhk} · Budget {formatINR(data.user.budget)}/mo
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setPrefsOpen(true)}>
            <Settings2 className="h-4 w-4" />
            Edit Profile &amp; Office Pin
          </Button>
          <Button variant="outline" size="sm" onClick={handleReanalyse} disabled={analysing}>
            <RefreshCw className={cn("h-4 w-4", analysing && "animate-spin")} />
            {analysing ? "Re-running Agents..." : "Run All Agents"}
          </Button>
          <Link href="/chat">
            <Button size="sm">
              <Sparkles className="h-4 w-4" />
              Ask FlatHunt AI
            </Button>
          </Link>
        </div>
      </div>

      {/* Empty Workspace Banner for Newly Registered Users */}
      {m.total_listings_analysed === 0 && (
        <Card className="border-indigo-200 bg-indigo-50/60">
          <CardContent className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="text-base font-semibold text-indigo-950">
                Welcome to your private FlatHunt AI workspace, {data.user.name}!
              </div>
              <p className="text-xs text-indigo-900 mt-1">
                Your account is completely isolated from other users. Upload your own CSV/JSON/WhatsApp listings, or load sample Bengaluru listings into your workspace to explore.
              </p>
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              <Link href="/listings">
                <Button size="sm" variant="outline" className="bg-white">
                  Upload Listings
                </Button>
              </Link>
              <Button size="sm" onClick={handleLoadSampleData} disabled={analysing}>
                {analysing ? "Loading..." : "Load Sample Data"}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Pending HITL Safety Alert Banner */}
      {m.pending_approvals > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-semibold text-amber-950">
                {m.pending_approvals} Action(s) Awaiting Human Approval (HITL Safety Gate)
              </div>
              <div className="text-xs text-amber-800 mt-0.5">
                FlatHunt AI blocked unverified token payments and held broker drafts until you review them.
              </div>
            </div>
          </div>
          <Link href="/analysis">
            <Button size="sm" variant="outline" className="border-amber-300 bg-white text-amber-900 hover:bg-amber-100">
              Review Approvals
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </Link>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Analysed</span>
              <Building2 className="h-4 w-4 text-indigo-500" />
            </div>
            <div className="text-2xl font-bold text-slate-900 mt-1">{m.total_listings_analysed}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">From {data.user.total_saved_context} saved</div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Suitable</span>
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
            </div>
            <div className="text-2xl font-bold text-emerald-700 mt-1">{m.suitable_properties}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">Max 6 shortlisted</div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Duplicates</span>
              <Copy className="h-4 w-4 text-amber-500" />
            </div>
            <div className="text-2xl font-bold text-amber-700 mt-1">{m.suspected_duplicates}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">pHash + text pairs</div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>High Risk</span>
              <ShieldAlert className="h-4 w-4 text-rose-500" />
            </div>
            <div className="text-2xl font-bold text-rose-700 mt-1">{m.high_risk_listings}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">Red flags caught</div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Avg Rent</span>
              <IndianRupee className="h-4 w-4 text-blue-500" />
            </div>
            <div className="text-xl xl:text-2xl font-bold text-slate-900 mt-1 whitespace-nowrap">
              {formatINR(m.average_monthly_rent)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">Budget {formatINR(data.user.budget)}</div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Avg Upfront</span>
              <IndianRupee className="h-4 w-4 text-indigo-500" />
            </div>
            <div className="text-xl xl:text-2xl font-bold text-slate-900 mt-1 whitespace-nowrap">
              {formatINR(m.estimated_avg_upfront)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">Deposit + 1st mo</div>
          </CardContent>
        </Card>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Base Rent vs True Effective Monthly Cost (11-Month Amortized)</CardTitle>
            <CardDescription>
              Deterministic Python breakdown including brokerage, maintenance & painting deductions
            </CardDescription>
          </CardHeader>
          <CardContent className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.rent_chart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="code" tick={{ fontSize: 12, fill: "#475569" }} />
                <YAxis tick={{ fontSize: 12, fill: "#475569" }} />
                <Tooltip
                  formatter={(v) => formatINR(Number(v))}
                  contentStyle={{ borderRadius: 10, borderColor: "#e2e8f0" }}
                />
                <Bar dataKey="rent" name="Advertised Rent" fill="#6366f1" radius={[4, 4, 0, 0]} />
                <Bar dataKey="effective" name="True Effective / mo" fill="#0ea5e9" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Risk Classification Breakdown</CardTitle>
            <CardDescription>Listing Detective risk distribution across portfolio</CardDescription>
          </CardHeader>
          <CardContent className="h-72 flex flex-col items-center justify-center">
            <ResponsiveContainer width="100%" height={200}>
              <PieChart>
                <Pie
                  data={data.risk_distribution.filter((d) => d.count > 0)}
                  dataKey="count"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={48}
                  outerRadius={78}
                  paddingAngle={3}
                >
                  {data.risk_distribution
                    .filter((d) => d.count > 0)
                    .map((entry) => (
                      <Cell key={entry.name} fill={RISK_COLORS[entry.name] || "#94a3b8"} />
                    ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
            <div className="flex flex-wrap justify-center gap-3 text-xs mt-1">
              {data.risk_distribution.map((r) => (
                <div key={r.name} className="flex items-center gap-1.5">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: RISK_COLORS[r.name] }}
                  />
                  <span className="text-slate-600">
                    {r.name}: <strong>{r.count}</strong>
                  </span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Important Warnings & Upcoming Visits */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>Critical Warnings & Red Flags</CardTitle>
              <CardDescription>Detected automatically by Listing Detective & Commute Agent</CardDescription>
            </div>
            <Link href="/analysis" className="text-xs font-medium text-indigo-600 hover:underline whitespace-nowrap shrink-0">
              Full Audit →
            </Link>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {data.important_warnings.slice(0, 6).map((item, idx) => (
              <div
                key={`${item.code}-${idx}`}
                className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="font-semibold text-slate-900">
                    Listing {item.code}: {item.title}
                  </span>
                  <Badge className={riskBadgeStyles(item.risk_level)}>{item.risk_level}</Badge>
                </div>
                <p className="text-slate-600 leading-relaxed">{item.warning}</p>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>Weekend Visit Plan ({data.upcoming_visits.length} Slots)</CardTitle>
              <CardDescription>
                {data.user.destination_city || "Target City"} geographically clustered viewing itinerary
              </CardDescription>
            </div>
            <Link href="/visits" className="text-xs font-medium text-indigo-600 hover:underline whitespace-nowrap shrink-0">
              Manage Visits →
            </Link>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {data.upcoming_visits.map((v) => (
              <div
                key={v.visit_id}
                className="flex items-center justify-between rounded-lg border border-slate-200 p-3 text-xs bg-white"
              >
                <div className="flex items-start gap-2.5">
                  <CalendarDays className="h-4 w-4 text-indigo-600 mt-0.5 shrink-0" />
                  <div>
                    <div className="font-semibold text-slate-900">
                      [{v.code}] {v.title}
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      {v.day_label} · {v.start_time} – {v.end_time} · {v.locality}
                    </div>
                  </div>
                </div>
                <Badge
                  className={
                    v.visited
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : "bg-slate-100 text-slate-700 border-slate-200"
                  }
                >
                  {v.visited ? "Visited" : "Planned"}
                </Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {/* Recently Analysed Shortlist Table */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Recently Analysed Properties</CardTitle>
            <CardDescription>Click through to inspect full financials, duplicates, and comparisons</CardDescription>
          </div>
          <Link href="/listings" className="text-xs font-medium text-indigo-600 hover:underline">
            View All Listings →
          </Link>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-2.5 pr-3 font-medium">Code</th>
                  <th className="py-2.5 pr-3 font-medium">Property</th>
                  <th className="py-2.5 pr-3 font-medium">Rent / mo</th>
                  <th className="py-2.5 pr-3 font-medium">Upfront Cash</th>
                  <th className="py-2.5 pr-3 font-medium">Peak Commute</th>
                  <th className="py-2.5 pr-3 font-medium">Risk</th>
                  <th className="py-2.5 font-medium text-right">Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.recent_properties.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="py-3 pr-3 font-semibold text-indigo-700">{p.code}</td>
                    <td className="py-3 pr-3">
                      <div className="font-medium text-slate-900">{p.title}</div>
                      <div className="text-xs text-slate-500">
                        {p.bhk} · {p.locality} · {p.source}
                      </div>
                    </td>
                    <td className="py-3 pr-3 font-medium">{formatINR(p.monthly_rent)}</td>
                    <td className="py-3 pr-3">
                      {formatINR(p.financial_breakdown?.initial_payment)}
                    </td>
                    <td className="py-3 pr-3 text-xs text-slate-600">
                      {p.commute_summary?.morning_minutes
                        ? `~${p.commute_summary.morning_minutes}m (${p.commute_summary.is_mock ? "Est." : "Live"})`
                        : "Unknown"}
                    </td>
                    <td className="py-3 pr-3">
                      <Badge className={riskBadgeStyles(p.risk_level)}>{p.risk_level}</Badge>
                    </td>
                    <td className="py-3 text-right font-semibold text-slate-900">
                      {p.suitability_score}/100
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
