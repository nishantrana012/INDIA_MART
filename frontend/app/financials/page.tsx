"use client";

import React, { useEffect, useState } from "react";
import { Calculator } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/api";
import { formatINR } from "@/lib/utils";
import type { FinancialBreakdown, PropertyListing } from "@/types";

export default function FinancialsPage() {
  const [listings, setListings] = useState<PropertyListing[]>([]);
  const [rent, setRent] = useState("27000");
  const [depositMonths, setDepositMonths] = useState("5");
  const [maintenance, setMaintenance] = useState("");
  const [brokerage, setBrokerage] = useState("0");
  const [paintingMonths, setPaintingMonths] = useState("2");
  const [commuteCost, setCommuteCost] = useState("2500");
  const [flatmateCount, setFlatmateCount] = useState("2");
  const [flatmateJoinsMonth, setFlatmateJoinsMonth] = useState("2");
  const [simResult, setSimResult] = useState<FinancialBreakdown | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const res = await apiFetch<{ listings: PropertyListing[] }>("/api/listings");
        setListings(res.listings);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to load listings.");
      }
    })();
  }, []);

  const runCalculator = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      const res = await apiFetch<FinancialBreakdown>("/api/finance/calculate", {
        method: "POST",
        body: JSON.stringify({
          monthly_rent: Number(rent) || 0,
          deposit_months: Number(depositMonths) || 0,
          maintenance: maintenance.trim() ? Number(maintenance) : null,
          maintenance_specified: Boolean(maintenance.trim()),
          brokerage: brokerage.trim() ? Number(brokerage) : null,
          painting_deduction_months: paintingMonths.trim() ? Number(paintingMonths) : null,
          monthly_commute_cost: commuteCost.trim() ? Number(commuteCost) : null,
          flatmate_count: Number(flatmateCount) || 1,
          flatmate_joins_month: Number(flatmateJoinsMonth) || 1,
        }),
      });
      setSimResult(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Calculation failed.");
    }
  };

  const chartData = listings.map((p) => ({
    code: p.code,
    "11-Mo Base Rent": (p.monthly_rent || 0) * 11,
    "Non-Refundable Costs": p.financial_breakdown?.non_refundable_costs || 0,
    "Security Deposit": p.financial_breakdown?.security_deposit || 0,
  }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Financial Analysis</h1>
        <p className="text-sm text-slate-500 mt-1">
          Deterministic Python calculations of upfront cash, refundable deposits, exit deductions, commute costs, and staggered flatmate splits.
        </p>
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-800">
          {errorMsg}
        </div>
      )}

      {/* Stacked Cost Chart */}
      <Card>
        <CardHeader>
          <CardTitle>11-Month Cost & Upfront Capital Lock-Up by Property</CardTitle>
          <CardDescription>
            Highlights deposit distortion (e.g., 10-month deposits) and hidden non-refundable fees
          </CardDescription>
        </CardHeader>
        <CardContent className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="code" tick={{ fontSize: 12 }} />
              <YAxis tick={{ fontSize: 12 }} />
              <Tooltip formatter={(v) => formatINR(Number(v))} />
              <Bar dataKey="11-Mo Base Rent" stackId="a" fill="#4f46e5" />
              <Bar dataKey="Non-Refundable Costs" stackId="a" fill="#f59e0b" />
              <Bar dataKey="Security Deposit" fill="#0ea5e9" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>

      {/* Property-wise Financial Table */}
      <Card>
        <CardHeader>
          <CardTitle>Property-Wise True Cost Breakdown</CardTitle>
          <CardDescription>Missing values are shown explicitly as Unknown rather than invented</CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2.5 pr-3">Flat</th>
                <th className="py-2.5 pr-3">Rent / mo</th>
                <th className="py-2.5 pr-3">Deposit</th>
                <th className="py-2.5 pr-3">Maintenance</th>
                <th className="py-2.5 pr-3">Brokerage</th>
                <th className="py-2.5 pr-3">Initial Cash</th>
                <th className="py-2.5 pr-3">Exit Ded.</th>
                <th className="py-2.5 pr-3">Refundable</th>
                <th className="py-2.5 pr-3">11-Mo Cost</th>
                <th className="py-2.5">Eff / mo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {listings.map((p) => {
                const fb = p.financial_breakdown;
                return (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="py-3 pr-3 font-semibold text-indigo-700">
                      [{p.code}] {p.locality}
                    </td>
                    <td className="py-3 pr-3">{formatINR(fb?.monthly_rent)}</td>
                    <td className="py-3 pr-3">{formatINR(fb?.security_deposit)}</td>
                    <td className="py-3 pr-3">
                      {fb?.maintenance_unknown ? (
                        <Badge className="bg-amber-50 text-amber-700 border-amber-200">Unknown</Badge>
                      ) : (
                        formatINR(fb?.monthly_maintenance)
                      )}
                    </td>
                    <td className="py-3 pr-3">{formatINR(fb?.brokerage)}</td>
                    <td className="py-3 pr-3 font-semibold text-slate-900">
                      {formatINR(fb?.initial_payment)}
                    </td>
                    <td className="py-3 pr-3 text-rose-700">{formatINR(fb?.potential_exit_deductions)}</td>
                    <td className="py-3 pr-3 text-emerald-700">{formatINR(fb?.refundable_deposit)}</td>
                    <td className="py-3 pr-3 font-semibold">{formatINR(fb?.total_11_month_cost)}</td>
                    <td className="py-3 font-bold text-indigo-700">
                      {formatINR(fb?.effective_monthly_expense)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </CardContent>
      </Card>

      {/* Interactive Python What-If Calculator */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Calculator className="h-4 w-4 text-indigo-600" />
            Interactive Lease Cost Calculator (Deterministic Python Engine)
          </CardTitle>
          <CardDescription>Leave maintenance blank to see how unknown fees are flagged cleanly</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={runCalculator} className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-3 items-end">
            <div>
              <label className="text-xs text-slate-600">Rent (₹)</label>
              <Input value={rent} onChange={(e) => setRent(e.target.value)} className="mt-1" />
            </div>
            <div>
              <label className="text-xs text-slate-600">Deposit (Mo)</label>
              <Input value={depositMonths} onChange={(e) => setDepositMonths(e.target.value)} className="mt-1" />
            </div>
            <div>
              <label className="text-xs text-slate-600">Maint (blank=unk)</label>
              <Input value={maintenance} onChange={(e) => setMaintenance(e.target.value)} placeholder="Unknown" className="mt-1" />
            </div>
            <div>
              <label className="text-xs text-slate-600">Brokerage (₹)</label>
              <Input value={brokerage} onChange={(e) => setBrokerage(e.target.value)} className="mt-1" />
            </div>
            <div>
              <label className="text-xs text-slate-600">Painting (Mo)</label>
              <Input value={paintingMonths} onChange={(e) => setPaintingMonths(e.target.value)} className="mt-1" />
            </div>
            <div>
              <label className="text-xs text-slate-600">Commute (₹/mo)</label>
              <Input value={commuteCost} onChange={(e) => setCommuteCost(e.target.value)} className="mt-1" />
            </div>
            <div>
              <label className="text-xs text-slate-600">Flatmates</label>
              <Input value={flatmateCount} onChange={(e) => setFlatmateCount(e.target.value)} className="mt-1" />
            </div>
            <div>
              <label className="text-xs text-slate-600">Joins Month #</label>
              <Input value={flatmateJoinsMonth} onChange={(e) => setFlatmateJoinsMonth(e.target.value)} className="mt-1" />
            </div>
            <div className="col-span-full flex justify-end">
              <Button type="submit">Calculate Total & Split Cost</Button>
            </div>
          </form>

          {simResult && (
            <div className="mt-4 space-y-3 rounded-xl bg-slate-50 border border-slate-200 p-4 text-xs">
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <div>
                  <div className="text-slate-500">Initial Cash</div>
                  <div className="text-base font-bold text-slate-900">{formatINR(simResult.initial_payment)}</div>
                </div>
                <div>
                  <div className="text-slate-500">Refundable Deposit</div>
                  <div className="text-base font-bold text-emerald-700">{formatINR(simResult.refundable_deposit)}</div>
                </div>
                <div>
                  <div className="text-slate-500">Non-Refundable</div>
                  <div className="text-base font-bold text-rose-700">{formatINR(simResult.non_refundable_costs)}</div>
                </div>
                <div>
                  <div className="text-slate-500">11-Month Cost</div>
                  <div className="text-base font-bold text-slate-900">{formatINR(simResult.total_11_month_cost)}</div>
                </div>
                <div>
                  <div className="text-slate-500">Effective / mo</div>
                  <div className="text-base font-bold text-indigo-700">{formatINR(simResult.effective_monthly_expense)}</div>
                </div>
              </div>
              {simResult.flatmate_breakdown && simResult.flatmate_breakdown.flatmate_count > 1 && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-lg bg-indigo-50 border border-indigo-200 p-3 text-indigo-950">
                  <div>
                    <div className="text-[11px] text-indigo-700">Month-1 Solo Out-of-Pocket</div>
                    <div className="font-bold text-sm">{formatINR(simResult.flatmate_breakdown.month_1_out_of_pocket)}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-indigo-700">
                      Post-Join Monthly / Person (Month {simResult.flatmate_breakdown.flatmate_joins_month}+)
                    </div>
                    <div className="font-bold text-sm">{formatINR(simResult.flatmate_breakdown.post_join_monthly_per_person)}/mo</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-indigo-700">Your Total Lease Share</div>
                    <div className="font-bold text-sm">
                      {formatINR(simResult.flatmate_breakdown.total_lease_per_person)} ({formatINR(simResult.flatmate_breakdown.effective_monthly_per_person)}/mo)
                    </div>
                  </div>
                </div>
              )}
              {simResult.unknown_fields.length > 0 && (
                <div className="text-amber-800">
                  Explicitly Unknown Fields: {simResult.unknown_fields.join(", ")}
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
