"use client";

import React, { useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiFetch } from "@/lib/api";
import { formatINR, riskBadgeStyles } from "@/lib/utils";
import type { PropertyListing } from "@/types";

export default function ComparePage() {
  const [allListings, setAllListings] = useState<PropertyListing[]>([]);
  const [selectedCodes, setSelectedCodes] = useState<string[]>(["B", "E"]);
  const [compared, setCompared] = useState<Array<PropertyListing & { agreement_risk?: string }>>([]);

  useEffect(() => {
    void (async () => {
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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Property Comparison</h1>
        <p className="text-sm text-slate-500 mt-1">
          Compare two or more properties side-by-side across true cost, upfront cash, commute, restrictions, and agreement risks.
        </p>
      </div>

      {/* Selector Chips */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Select 2–4 Properties to Compare</CardTitle>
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
        <CardHeader>
          <CardTitle>Side-by-Side Matrix ({compared.map((c) => c.code).join(" vs ")})</CardTitle>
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
              <tr>
                <td className="py-3 pr-4 font-medium text-slate-600">Peak Office Commute</td>
                {compared.map((p) => (
                  <td key={p.id} className="py-3 px-4">
                    {p.commute_summary?.morning_minutes
                      ? `${p.commute_summary.morning_minutes}m AM / ${p.commute_summary.evening_minutes}m PM (${p.commute_summary.distance_km} km)`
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

      {/* Visual Comparison Chart */}
      <Card>
        <CardHeader>
          <CardTitle>Upfront Cash vs 11-Month Effective Cost</CardTitle>
          <CardDescription>Visualizes deposit lock-up alongside effective monthly outflow</CardDescription>
        </CardHeader>
        <CardContent className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="name" tick={{ fontSize: 12 }} />
              <YAxis tick={{ fontSize: 12 }} />
              <Tooltip formatter={(v) => formatINR(Number(v))} />
              <Bar dataKey="Upfront Cash" fill="#6366f1" radius={[4, 4, 0, 0]} />
              <Bar dataKey="Effective / Mo" fill="#0ea5e9" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>
    </div>
  );
}
