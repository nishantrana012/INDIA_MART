"use client";

import React, { useEffect, useState } from "react";
import { Check, Share2 } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiFetch } from "@/lib/api";
import { formatINR, riskBadgeStyles } from "@/lib/utils";
import type { PropertyListing } from "@/types";

export default function ComparePage() {
  const [allListings, setAllListings] = useState<PropertyListing[]>([]);
  const [selectedCodes, setSelectedCodes] = useState<string[]>([]);
  const [compared, setCompared] = useState<Array<PropertyListing & { agreement_risk?: string }>>([]);
  const [splitWithFlatmate, setSplitWithFlatmate] = useState(true);
  const [friendJoinsMonth2, setFriendJoinsMonth2] = useState(true);
  const [copiedBrief, setCopiedBrief] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const res = await apiFetch<{ listings: PropertyListing[] }>("/api/listings");
        setAllListings(res.listings);
        const urlIds = new URLSearchParams(window.location.search).get("ids");
        if (urlIds) {
          const idSet = new Set(urlIds.split(",").map(Number));
          const codes = res.listings.filter((l) => idSet.has(l.id)).map((l) => l.code);
          if (codes.length >= 2) {
            setSelectedCodes(codes);
            return;
          }
        }
        if (res.listings.length >= 2) {
          const codes = res.listings.map((l) => l.code);
          if (codes.includes("B") && codes.includes("E")) {
            setSelectedCodes(["B", "E"]);
          } else {
            setSelectedCodes(codes.slice(0, 2));
          }
        } else {
          setSelectedCodes([]);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to load listings.");
      }
    })();
  }, []);

  useEffect(() => {
    if (selectedCodes.length < 2) {
      return;
    }
    void (async () => {
      try {
        const res = await apiFetch<{ properties: Array<PropertyListing & { agreement_risk?: string }> }>(
          "/api/listings/compare",
          {
            method: "POST",
            body: JSON.stringify({ codes: selectedCodes }),
          }
        );
        setCompared(res.properties);
      } catch {
        setCompared([]);
      }
    })();
  }, [selectedCodes]);

  const toggleCode = (code: string) => {
    setSelectedCodes((prev) => {
      if (prev.includes(code)) {
        return prev.length <= 2 ? prev : prev.filter((c) => c !== code);
      }
      return [...prev, code].slice(-4);
    });
  };

  const chartData = compared.map((p) => ({
    name: `[${p.code}] ${p.locality}`,
    "Monthly Rent": p.monthly_rent || 0,
    "Effective / Mo": p.financial_breakdown?.effective_monthly_expense || 0,
    "Upfront Cash": p.financial_breakdown?.initial_payment || 0,
  }));

  const computeSplitView = (p: PropertyListing) => {
    const rent = p.monthly_rent || 0;
    const maint = p.maintenance_specified ? p.maintenance || 0 : 0;
    const monthlyPool = rent + maint;
    const upfront = p.financial_breakdown?.initial_payment || 0;
    const total11 = p.financial_breakdown?.total_11_month_cost || rent * 11;
    const oneTimeNonRef = (p.brokerage || 0) + (p.financial_breakdown?.potential_exit_deductions || 0);

    if (!splitWithFlatmate) {
      return {
        perPersonMonthly: monthlyPool,
        dayOneCash: upfront,
        primary11MoShare: total11,
        label: "Solo monthly outflow",
      };
    }
    const perPersonMonthly = Math.round(monthlyPool / 2);
    if (!friendJoinsMonth2) {
      return {
        perPersonMonthly,
        dayOneCash: Math.round(upfront / 2),
        primary11MoShare: Math.round(total11 / 2),
        label: `Day-1 cash/person (Deposit split: ${formatINR(Math.round((p.deposit || 0) / 2))})`,
      };
    }
    const primary11MoShare = Math.round(monthlyPool + 10 * (monthlyPool / 2) + oneTimeNonRef / 2);
    return {
      perPersonMonthly,
      dayOneCash: upfront,
      primary11MoShare,
      label: `Month-1 solo outlay: ${formatINR(upfront)} (Deposit split later: ${formatINR(Math.round((p.deposit || 0) / 2))})`,
    };
  };

  const copyFlatmateBrief = async () => {
    if (compared.length === 0) return;
    const modeLabel = !splitWithFlatmate
      ? "Solo"
      : friendJoinsMonth2
        ? "2 Flatmates (Partner joins Month 2)"
        : "2 Flatmates (Split Day 1)";
    const lines = compared.map((p) => {
      const sp = computeSplitView(p);
      const commute = p.commute_summary?.morning_minutes
        ? `${p.commute_summary.morning_minutes}m AM / ${p.commute_summary.evening_minutes}m PM`
        : p.distance_to_office_km
          ? `${p.distance_to_office_km} km`
          : "Unknown";
      const restr = p.restrictions.length > 0 ? p.restrictions.join(", ") : "None listed";
      return (
        `• [${p.code}] ${p.title} (${p.locality})\n` +
        `  Rent: ${formatINR(p.monthly_rent)} | Maint: ${p.maintenance_specified ? formatINR(p.maintenance) : "Unspecified"} | Brokerage: ${p.brokerage !== null ? formatINR(p.brokerage) : "Unknown"}\n` +
        `  Your Monthly Split: ${formatINR(sp.perPersonMonthly)}/mo | Day-1 Cash: ${formatINR(sp.dayOneCash)} | 11-Mo Share: ${formatINR(sp.primary11MoShare)}\n` +
        `  Peak Commute: ${commute} | Restrictions: ${restr} | Risk: ${p.risk_level} (${p.suitability_score}/100)`
      );
    });
    const brief = `FlatHunt AI — Flatmate Decision Brief (${modeLabel})\n\n${lines.join("\n\n")}`;
    await navigator.clipboard.writeText(brief);
    setCopiedBrief(true);
    setTimeout(() => setCopiedBrief(false), 1800);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Property Comparison</h1>
        <p className="text-sm text-slate-500 mt-1">
          Compare two or more properties side-by-side across true cost, upfront cash, commute, restrictions, and agreement risks.
        </p>
      </div>

      {/* Selector Chips */}
      {errorMsg && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-800">
          {errorMsg}
        </div>
      )}
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <CardTitle className="text-sm">Select 2–4 Properties to Compare</CardTitle>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700">
              <input
                type="checkbox"
                checked={splitWithFlatmate}
                onChange={(e) => setSplitWithFlatmate(e.target.checked)}
              />
              Split with Flatmate (2 people)
            </label>
            {splitWithFlatmate && (
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700">
                <input
                  type="checkbox"
                  checked={friendJoinsMonth2}
                  onChange={(e) => setFriendJoinsMonth2(e.target.checked)}
                />
                Flatmate joins Month 2
              </label>
            )}
          </div>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {allListings.map((p) => {
            const active = selectedCodes.includes(p.code);
            return (
              <button
                key={p.id}
                onClick={() => toggleCode(p.code)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? "bg-indigo-600 text-white border-indigo-600"
                    : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                }`}
              >
                [{p.code}] {p.locality} · {formatINR(p.monthly_rent)}
              </button>
            );
          })}
        </CardContent>
      </Card>

      {/* Side-by-Side Comparison Matrix */}
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <CardTitle>Side-by-Side Matrix ({compared.map((c) => c.code).join(" vs ")})</CardTitle>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={compared.length === 0}
            onClick={() => void copyFlatmateBrief()}
          >
            {copiedBrief ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Share2 className="h-3.5 w-3.5" />}
            {copiedBrief ? "Copied Flatmate Brief" : "Copy Flatmate Brief (WhatsApp/Slack)"}
          </Button>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead>
              <tr className="border-b border-slate-200 text-xs text-slate-500">
                <th className="py-3 pr-4 font-medium w-44">Dimension</th>
                {compared.map((p) => (
                  <th key={p.id} className="py-3 px-4 font-semibold text-slate-900">
                    [{p.code}] {p.title}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              <tr>
                <td className="py-3 pr-4 font-medium text-slate-600">BHK & Locality</td>
                {compared.map((p) => (
                  <td key={p.id} className="py-3 px-4">
                    {p.bhk} · {p.locality}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3 pr-4 font-medium text-slate-600">Monthly Rent</td>
                {compared.map((p) => (
                  <td key={p.id} className="py-3 px-4 font-semibold">
                    {formatINR(p.monthly_rent)}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3 pr-4 font-medium text-slate-600">Security Deposit</td>
                {compared.map((p) => (
                  <td key={p.id} className="py-3 px-4">
                    {formatINR(p.deposit)} ({p.deposit_months ?? "?"} mo)
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3 pr-4 font-medium text-slate-600">Maintenance</td>
                {compared.map((p) => (
                  <td key={p.id} className="py-3 px-4">
                    {p.maintenance_specified ? formatINR(p.maintenance) : "Unspecified (Unknown)"}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3 pr-4 font-medium text-slate-600">Brokerage</td>
                {compared.map((p) => (
                  <td key={p.id} className="py-3 px-4">
                    {p.brokerage !== null ? formatINR(p.brokerage) : "Unknown"}
                  </td>
                ))}
              </tr>
              <tr className="bg-indigo-50/40">
                <td className="py-3 pr-4 font-semibold text-indigo-900">Upfront Cash Required</td>
                {compared.map((p) => (
                  <td key={p.id} className="py-3 px-4 font-bold text-indigo-900">
                    {formatINR(p.financial_breakdown?.initial_payment)}
                  </td>
                ))}
              </tr>
              <tr className="bg-indigo-50/40">
                <td className="py-3 pr-4 font-semibold text-indigo-900">11-Month Total Cost</td>
                {compared.map((p) => (
                  <td key={p.id} className="py-3 px-4 font-bold text-indigo-900">
                    {formatINR(p.financial_breakdown?.total_11_month_cost)} (Eff.{" "}
                    {formatINR(p.financial_breakdown?.effective_monthly_expense)}/mo)
                  </td>
                ))}
              </tr>
              <tr className="bg-emerald-50/40">
                <td className="py-3 pr-4 font-semibold text-emerald-950">
                  {splitWithFlatmate
                    ? `Flatmate Split ${friendJoinsMonth2 ? "(Joins Month 2)" : "(Day 1)"}`
                    : "Solo Lease Outflow"}
                </td>
                {compared.map((p) => {
                  const sp = computeSplitView(p);
                  return (
                    <td key={p.id} className="py-3 px-4 text-xs">
                      <div className="font-bold text-emerald-900">
                        {formatINR(sp.perPersonMonthly)}/mo {splitWithFlatmate ? "per person" : "(solo)"}
                      </div>
                      <div className="text-slate-600 mt-0.5">{sp.label}</div>
                      <div className="text-indigo-700 font-medium mt-0.5">
                        11-Mo Primary Share: {formatINR(sp.primary11MoShare)}
                      </div>
                    </td>
                  );
                })}
              </tr>
              <tr>
                <td className="py-3 pr-4 font-medium text-slate-600">Peak Office Commute</td>
                {compared.map((p) => (
                  <td key={p.id} className="py-3 px-4">
                    {p.commute_summary?.morning_minutes
                      ? `${p.commute_summary.morning_minutes}m AM / ${p.commute_summary.evening_minutes}m PM (${p.commute_summary.distance_km} km)`
                      : p.distance_to_office_km
                      ? `${p.distance_to_office_km} km (Live Google traffic off)`
                      : "Unknown"}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3 pr-4 font-medium text-slate-600">Restrictions</td>
                {compared.map((p) => (
                  <td key={p.id} className="py-3 px-4">
                    {p.restrictions.length > 0 ? p.restrictions.join(", ") : "None listed"}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3 pr-4 font-medium text-slate-600">Agreement Risk</td>
                {compared.map((p) => (
                  <td key={p.id} className="py-3 px-4">
                    {p.agreement_risk || "Not uploaded"}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3 pr-4 font-medium text-slate-600">Overall Risk & Suitability</td>
                {compared.map((p) => (
                  <td key={p.id} className="py-3 px-4">
                    <div className="flex items-center gap-2">
                      <Badge className={riskBadgeStyles(p.risk_level)}>{p.risk_level}</Badge>
                      <span className="font-bold">{p.suitability_score}/100</span>
                    </div>
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </CardContent>
      </Card>

      {/* Visual Comparison Charts (separate scales so monthly cost isn't flattened by deposit) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Monthly Rent vs Effective Monthly Cost</CardTitle>
            <CardDescription>True recurring monthly cost including maintenance, brokerage, and exit deductions</CardDescription>
          </CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v) => formatINR(Number(v))} />
                <Bar dataKey="Monthly Rent" fill="#94a3b8" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Effective / Mo" fill="#0ea5e9" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Initial Upfront Cash Lock-up</CardTitle>
            <CardDescription>Month 1 rent + security deposit + brokerage required on move-in</CardDescription>
          </CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v) => formatINR(Number(v))} />
                <Bar dataKey="Upfront Cash" fill="#6366f1" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
