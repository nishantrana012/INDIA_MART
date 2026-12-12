"use client";

import React, { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Copy, ShieldAlert, ShieldCheck, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { NotificationSettingsCard } from "@/components/notification-settings";
import { Textarea } from "@/components/ui/input";
import { apiFetch, propertyImageUrl } from "@/lib/api";
import { formatINR, riskBadgeStyles } from "@/lib/utils";
import type { ApprovalRecord, DuplicateGroup, PropertyListing } from "@/types";

export default function AnalysisPage() {
  const [listings, setListings] = useState<PropertyListing[]>([]);
  const [dupGroups, setDupGroups] = useState<DuplicateGroup[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRecord[]>([]);
  const [draftEdits, setDraftEdits] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);
  const [approvalFeedback, setApprovalFeedback] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const [listRes, apprRes] = await Promise.all([
        apiFetch<{ listings: PropertyListing[]; duplicate_groups: DuplicateGroup[] }>("/api/listings"),
        apiFetch<{ approvals: ApprovalRecord[] }>("/api/approvals"),
      ]);
      setListings(listRes.listings);
      setDupGroups(listRes.duplicate_groups);
      setApprovals(apprRes.approvals);
    } catch (err) {
      setApprovalFeedback(err instanceof Error ? err.message : "Failed to load diagnostics.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [listRes, apprRes] = await Promise.all([
          apiFetch<{ listings: PropertyListing[]; duplicate_groups: DuplicateGroup[] }>("/api/listings"),
          apiFetch<{ approvals: ApprovalRecord[] }>("/api/approvals"),
        ]);
        if (!cancelled) {
          setListings(listRes.listings);
          setDupGroups(listRes.duplicate_groups);
          setApprovals(apprRes.approvals);
        }
      } catch (err) {
        if (!cancelled) {
          setApprovalFeedback(err instanceof Error ? err.message : "Failed to load diagnostics.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const decideApproval = async (a: ApprovalRecord, decision: "approved" | "rejected") => {
    try {
      const edited = draftEdits[a.id] ?? (typeof a.payload?.draft_reply === "string" ? a.payload.draft_reply : undefined);
      const res = await apiFetch<{
        id: number;
        decision: string;
        delivery?: { status?: string; detail?: string; channel?: string } | null;
      }>("/api/approvals", {
        method: "POST",
        body: JSON.stringify({
          approval_id: a.id,
          decision,
          edited_text: decision === "approved" ? edited : undefined,
          reviewer_note:
            decision === "rejected"
              ? "Tenant blocked unverified action."
              : "Tenant explicitly reviewed and approved.",
        }),
      });
      if (res.delivery) {
        setApprovalFeedback(
          `Approval #${a.id} (${res.delivery.channel || "message"}): ${res.delivery.status || "processed"} — ${res.delivery.detail || ""}`
        );
      } else {
        setApprovalFeedback(`Recorded decision '${res.decision}' for Approval #${a.id}.`);
      }
      await loadData();
    } catch (err) {
      setApprovalFeedback(err instanceof Error ? err.message : "Approval update failed.");
    }
  };

  const byCode = Object.fromEntries(listings.map((l) => [l.code, l]));

  if (loading) {
    return <div className="py-16 text-center text-sm text-slate-500">Loading AI diagnostics...</div>;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">AI Analysis & Human-in-the-Loop Safety</h1>
        <p className="text-sm text-slate-500 mt-1">
          Duplicate photo forensics, missing disclosure audits, evidence-based broker credibility, and payment approval gates.
        </p>
      </div>

      {approvalFeedback && (
        <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs font-medium text-indigo-900">
          {approvalFeedback}
        </div>
      )}

      <NotificationSettingsCard />

      {/* Human-in-the-Loop Approvals & Audit Log */}
      <Card className="border-amber-200">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-amber-600" />
            Human-in-the-Loop Approval Gate & Audit Log
          </CardTitle>
          <CardDescription>
            FlatHunt AI never transfers tokens, sends messages, or accepts agreements without your explicit decision.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {approvals.map((a) => (
            <div
              key={a.id}
              className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
            >
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-sm text-slate-900">{a.title}</span>
                  <Badge
                    className={
                      a.decision === "pending"
                        ? "bg-amber-50 text-amber-800 border-amber-200"
                        : a.decision === "approved"
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-rose-50 text-rose-700 border-rose-200"
                    }
                  >
                    {a.decision.toUpperCase()}
                  </Badge>
                </div>
                <p className="text-xs text-slate-600">{a.description}</p>
                {a.recommended_steps.length > 0 && (
                  <ul className="text-xs text-slate-700 list-disc pl-4 pt-1 space-y-0.5">
                    {a.recommended_steps.map((step, i) => (
                      <li key={i}>{step}</li>
                    ))}
                  </ul>
                )}
                {typeof a.payload?.draft_reply === "string" && a.decision === "pending" && (
                  <div className="pt-2">
                    <label className="text-[11px] font-medium text-slate-600">
                      Editable Outbound Message Draft:
                    </label>
                    <Textarea
                      value={draftEdits[a.id] ?? a.payload.draft_reply}
                      onChange={(e) => setDraftEdits((prev) => ({ ...prev, [a.id]: e.target.value }))}
                      rows={3}
                      className="mt-1 text-xs bg-white"
                    />
                  </div>
                )}
              </div>

              {a.decision === "pending" ? (
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => decideApproval(a, "rejected")}
                  >
                    <XCircle className="h-4 w-4" />
                    Reject / Block
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => decideApproval(a, "approved")}
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    {a.action_type === "send_broker_message" ? "Approve & Send" : "Mark Verified"}
                  </Button>
                </div>
              ) : (
                <div className="text-xs text-slate-500 shrink-0">
                  Recorded: {a.reviewer_note || a.decision}
                </div>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      {/* Duplicate Detection Forensics */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Copy className="h-5 w-5 text-indigo-600" />
            Suspected Duplicate Listings (ImageHash + RapidFuzz)
          </CardTitle>
          <CardDescription>
            Identical photographs never prove which listing is genuine — both listings are flagged side-by-side for owner verification.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {dupGroups.length === 0 ? (
            <p className="text-xs text-slate-500">No suspected duplicates detected.</p>
          ) : (
            dupGroups.map((dg) => (
              <div key={dg.id} className="rounded-xl border border-amber-200 bg-amber-50/40 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-sm text-slate-900">
                    Group {dg.group_key}: Listings {dg.member_codes.join(" & ")}
                  </div>
                  <div className="flex gap-1.5">
                    {dg.matched_by.map((m) => (
                      <Badge key={m} className="bg-white border-amber-200 text-amber-800">
                        {m}
                      </Badge>
                    ))}
                    <Badge className="bg-indigo-50 border-indigo-200 text-indigo-700">
                      Similarity {Math.round(dg.similarity_score * 100)}%
                    </Badge>
                  </div>
                </div>
                <p className="text-xs text-slate-700">{dg.reason}</p>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {dg.member_codes.map((code) => {
                    const p = byCode[code];
                    if (!p) return null;
                    const img = propertyImageUrl(p.signed_image_url, p.image_path);
                    return (
                      <div key={code} className="rounded-lg border border-slate-200 bg-white p-3 flex gap-3">
                        {img && (
                          <img
                            src={img}
                            alt={p.title}
                            className="w-24 h-20 object-cover rounded-md border border-slate-200 shrink-0"
                          />
                        )}
                        <div className="text-xs space-y-1">
                          <div className="font-semibold text-slate-900">
                            [{p.code}] {p.title}
                          </div>
                          <div className="text-slate-500">
                            Source: {p.source} · Contact: {p.contact_name}
                          </div>
                          <div className="text-slate-700">
                            Rent: {formatINR(p.monthly_rent)} · Deposit: {formatINR(p.deposit)} · Brokerage:{" "}
                            {formatINR(p.brokerage)}
                          </div>
                          <div className="font-mono text-[10px] text-slate-400">
                            pHash: {p.image_phash || "n/a"}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {/* Evidence-Based Broker Credibility & Risk Explanations */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-indigo-600" />
            Evidence-Based Risk, Missing Info & Contact Credibility Audit
          </CardTitle>
          <CardDescription>
            Every indicator is grounded strictly in listing evidence (no fabricated verification badges).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {listings.map((p) => (
            <div key={p.id} className="rounded-xl border border-slate-200 p-4 bg-white">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-sm text-slate-900">
                    [{p.code}] {p.title}
                  </span>
                  <span className="text-xs text-slate-500 ml-2">
                    ({p.contact_type.toUpperCase()} · {p.contact_name || "Unknown"})
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Badge className={riskBadgeStyles(p.risk_level)}>{p.risk_level}</Badge>
                  <span className="text-xs font-bold text-slate-700">Suitability {p.suitability_score}/100</span>
                </div>
              </div>

              <p className="text-xs text-slate-600 mt-2">{p.analysis_explanation}</p>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3 text-xs">
                <div className="rounded-lg bg-slate-50 p-2.5 border border-slate-200">
                  <div className="font-medium text-slate-800 mb-1 flex items-center gap-1">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
                    Missing Information ({p.missing_info.length})
                  </div>
                  {p.missing_info.length === 0 ? (
                    <span className="text-emerald-700">All core terms disclosed.</span>
                  ) : (
                    <ul className="list-disc pl-4 text-slate-600 space-y-0.5">
                      {p.missing_info.map((m, i) => (
                        <li key={i}>{m}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="rounded-lg bg-slate-50 p-2.5 border border-slate-200">
                  <div className="font-medium text-slate-800 mb-1">Evidence & Credibility Signals</div>
                  <ul className="list-disc pl-4 text-slate-600 space-y-0.5">
                    <li>Listing age: {p.posted_days_ago ?? 0} days</li>
                    <li>
                      Role claim: {p.contact_type}{" "}
                      {p.description.toLowerCase().includes("one owner flat") && p.contact_type === "broker"
                        ? "— WARNING: Claims 'owner flat' while charging brokerage"
                        : ""}
                    </li>
                    {p.restrictions.length > 0 && (
                      <li>Restrictions (not auto-excluded): {p.restrictions.join(", ")}</li>
                    )}
                    {p.token_demanded > 0 && (
                      <li className="text-rose-700 font-semibold">
                        Token pressure: Demands {formatINR(p.token_demanded)} today
                      </li>
                    )}
                  </ul>
                </div>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
