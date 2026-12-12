"use client";

import React, { useEffect, useState } from "react";
import { Check, Copy, FileText, Scale, Send, Trash2, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/input";
import { apiFetch } from "@/lib/api";
import { riskBadgeStyles } from "@/lib/utils";
import type { PropertyListing, RentalAgreement } from "@/types";

export default function AgreementsPage() {
  const [agreements, setAgreements] = useState<RentalAgreement[]>([]);
  const [listings, setListings] = useState<PropertyListing[]>([]);
  const [linkedPropertyId, setLinkedPropertyId] = useState<string>("");
  const [selected, setSelected] = useState<RentalAgreement | null>(null);
  const [customText, setCustomText] = useState("");
  const [uploading, setUploading] = useState(false);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAgreements = async () => {
    try {
      const res = await apiFetch<{ agreements: RentalAgreement[] }>("/api/agreements");
      setAgreements(res.agreements);
      if (res.agreements.length > 0 && !selected) {
        setSelected(res.agreements[0]);
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Failed to load agreements.");
    }
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [res, listRes] = await Promise.all([
          apiFetch<{ agreements: RentalAgreement[] }>("/api/agreements"),
          apiFetch<{ listings: PropertyListing[] }>("/api/listings"),
        ]);
        if (!cancelled) {
          setAgreements(res.agreements);
          setListings(listRes.listings);
          setSelected((prev) => prev ?? (res.agreements[0] || null));
        }
      } catch (err) {
        if (!cancelled) setNotice(err instanceof Error ? err.message : "Failed to load agreements.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handlePdfUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("title", file.name);
      if (linkedPropertyId) fd.append("property_id", linkedPropertyId);
      const res = await apiFetch<{ agreement: RentalAgreement }>("/api/agreements/upload", {
        method: "POST",
        body: fd,
      });
      setSelected(res.agreement);
      await loadAgreements();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Failed to upload agreement.");
    } finally {
      setUploading(false);
    }
  };

  const handleAnalysePaste = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customText.trim()) return;
    setUploading(true);
    setNotice(null);
    try {
      const res = await apiFetch<RentalAgreement>("/api/agreements/analyse", {
        method: "POST",
        body: JSON.stringify({
          title: "Pasted Rental Agreement Draft",
          raw_text: customText,
          property_id: linkedPropertyId ? Number(linkedPropertyId) : null,
        }),
      });
      setSelected(res);
      setCustomText("");
      await loadAgreements();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Failed to analyse agreement.");
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteAgreement = async (id: number) => {
    try {
      await apiFetch(`/api/agreements/${id}`, { method: "DELETE" });
      setSelected(null);
      await loadAgreements();
      setNotice("Deleted agreement.");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Failed to delete agreement.");
    }
  };

  const handleQueueNegotiation = async (ag: RentalAgreement) => {
    try {
      const res = await apiFetch<{ approval_id: number; draft_text: string }>("/api/messages/draft", {
        method: "POST",
        body: JSON.stringify({
          property_id: ag.property_id || null,
          scenario: "negotiate_agreement",
          custom_context: ag.questions_for_landlord?.slice(0, 3).join("; "),
        }),
      });
      setNotice(
        `Queued landlord negotiation draft (Approval #${res.approval_id}). Review and approve in AI Analysis & Safety before sending.`
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Failed to draft negotiation message.");
    }
  };

  const copyWording = (idx: number, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedIdx(idx);
    setTimeout(() => setCopiedIdx(null), 1500);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Rental Agreement Analyser</h1>
        <p className="text-sm text-slate-500 mt-1">
          PyMuPDF extraction + Agreement Reader subagent for lock-in traps, rent escalations, painting deductions, and negotiation wording.
        </p>
      </div>

      {notice && (
        <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2 text-xs text-indigo-900">
          {notice}
        </div>
      )}

      {/* Upload & Paste */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Upload className="h-4 w-4 text-indigo-600" />
              Upload Rental Agreement (PDF / Image OCR / TXT)
            </CardTitle>
            <CardDescription>
              Extracts text via PyMuPDF + OCR and links clause risks directly to a shortlisted property
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div>
              <label className="text-xs font-medium text-slate-600">Link to Property (Optional)</label>
              <select
                value={linkedPropertyId}
                onChange={(e) => setLinkedPropertyId(e.target.value)}
                className="mt-1 h-8 w-full rounded-md border border-slate-200 px-2 text-xs"
              >
                <option value="">Unlinked / Standalone Agreement</option>
                {listings.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    [{p.code}] {p.title}
                  </option>
                ))}
              </select>
            </div>
            <input
              type="file"
              accept=".pdf,.txt,.md,.jpg,.jpeg,.png,.webp"
              onChange={handlePdfUpload}
              disabled={uploading}
              className="block text-sm text-slate-700 file:mr-4 file:rounded-lg file:border-0 file:bg-indigo-50 file:px-4 file:py-2 file:text-xs file:font-semibold file:text-indigo-700 hover:file:bg-indigo-100"
            />
            {agreements.length > 0 && (
              <div className="pt-2">
                <div className="text-xs font-medium text-slate-500 mb-1.5">Saved Agreements:</div>
                <div className="flex flex-wrap gap-2">
                  {agreements.map((ag) => (
                    <Button
                      key={ag.id}
                      size="sm"
                      variant={selected?.id === ag.id ? "default" : "outline"}
                      onClick={() => setSelected(ag)}
                      className="max-w-[260px]"
                    >
                      <FileText className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">
                        {ag.code ? `[${ag.code}] ` : ""}
                        {ag.title}
                      </span>
                    </Button>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Or Paste Draft Clauses</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleAnalysePaste} className="space-y-2.5">
              <Textarea
                value={customText}
                onChange={(e) => setCustomText(e.target.value)}
                placeholder="Paste rental agreement clauses here..."
              />
              <Button type="submit" size="sm" disabled={uploading}>
                {uploading ? "Analysing..." : "Analyse Clauses"}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>

      {selected && (
        <>
          {/* Non-Lawyer Disclaimer */}
          <div className="rounded-xl border border-slate-300 bg-slate-100 p-4 flex items-start gap-3">
            <Scale className="h-5 w-5 text-slate-700 shrink-0 mt-0.5" />
            <div className="text-xs text-slate-700 leading-relaxed">
              <strong>Important Notice:</strong> {selected.legal_disclaimer}
            </div>
          </div>

          {/* Summary Card */}
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>{selected.title}</CardTitle>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge className={riskBadgeStyles(selected.overall_risk)}>
                    {selected.overall_risk} RISK
                  </Badge>
                  <Badge className="bg-slate-100 text-slate-700 border-slate-200">
                    Mode: {selected.analysis_mode}
                  </Badge>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void handleQueueNegotiation(selected)}
                    className="h-7 text-xs"
                  >
                    <Send className="h-3.5 w-3.5" /> Queue Negotiation Draft
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void handleDeleteAgreement(selected.id)}
                    className="h-7 text-xs text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Delete
                  </Button>
                </div>
              </div>
              <CardDescription className="text-sm text-slate-700 mt-1">{selected.summary}</CardDescription>
            </CardHeader>
          </Card>

          {/* Extracted Clauses */}
          <div className="space-y-4">
            {selected.clauses.map((cl, idx) => (
              <Card key={idx}>
                <CardHeader>
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-base">{cl.category}</CardTitle>
                    <Badge className={riskBadgeStyles(cl.risk_level)}>{cl.risk_level}</Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 font-mono text-[11px] text-slate-700">
                    &ldquo;{cl.original_clause}&rdquo;
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <div className="font-semibold text-slate-900 mb-1">Plain-Language Explanation</div>
                      <p className="text-slate-700 leading-relaxed">{cl.plain_explanation}</p>
                    </div>
                    <div>
                      <div className="font-semibold text-slate-900 mb-1">Why It Matters</div>
                      <p className="text-slate-700 leading-relaxed">{cl.why_it_matters}</p>
                    </div>
                  </div>
                  <div className="rounded-lg border border-indigo-200 bg-indigo-50/60 p-3 space-y-2">
                    <div>
                      <span className="font-semibold text-indigo-950">Suggested Clarification: </span>
                      <span className="text-indigo-900">{cl.suggested_clarification}</span>
                    </div>
                    <div className="flex items-start justify-between gap-3 pt-1 border-t border-indigo-200/70">
                      <div>
                        <span className="font-semibold text-indigo-950">Negotiation Wording: </span>
                        <span className="text-indigo-900 italic">{cl.suggested_negotiation_wording}</span>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        className="shrink-0 h-7 px-2.5 text-[11px]"
                        onClick={() => copyWording(idx, cl.suggested_negotiation_wording)}
                      >
                        {copiedIdx === idx ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        {copiedIdx === idx ? "Copied" : "Copy"}
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Questions for Landlord */}
          {selected.questions_for_landlord?.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Questions to Ask the Landlord Before Signing</CardTitle>
              </CardHeader>
              <CardContent>
                <ol className="list-decimal pl-5 space-y-2 text-sm text-slate-700">
                  {selected.questions_for_landlord.map((q, i) => (
                    <li key={i}>{q}</li>
                  ))}
                </ol>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
