"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  Building2,
  Download,
  GitCompare,
  ImagePlus,
  MessageSquarePlus,
  Plus,
  Search,
  Send,
  Star,
  Trash2,
  Upload,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";
import { apiFetch, propertyImageUrl } from "@/lib/api";
import { formatINR, riskBadgeStyles } from "@/lib/utils";
import type { PropertyListing } from "@/types";

const manualSchema = z.object({
  title: z.string().min(3, "Title is required"),
  bhk: z.string().min(1),
  monthly_rent: z.coerce.number().positive("Enter monthly rent"),
  deposit: z.coerce.number().nonnegative().optional(),
  maintenance: z.coerce.number().nonnegative().optional(),
  brokerage: z.coerce.number().nonnegative().optional(),
  locality: z.string().min(2, "Locality is required"),
  contact_type: z.enum(["owner", "broker", "unknown"]),
  contact_name: z.string().optional(),
  description: z.string().min(5, "Description is required"),
});

type ManualFormValues = z.infer<typeof manualSchema>;

interface ThreadMessage {
  id: number;
  direction: "outbound" | "inbound";
  channel: string;
  recipient_name: string | null;
  draft_text: string;
  status: string;
  created_at: string | null;
}

interface ParsedDraftState {
  title: string;
  bhk: string;
  monthly_rent: string;
  deposit: string;
  maintenance: string;
  brokerage: string;
  locality: string;
  city: string;
  contact_type: "owner" | "broker" | "unknown";
  token_demanded: string;
  description: string;
  source: string;
  uncertain_fields: string[];
  analysis_mode?: string;
}

export default function ListingsPage() {
  const router = useRouter();
  const [listings, setListings] = useState<PropertyListing[]>([]);
  const [search, setSearch] = useState("");
  const [riskFilter, setRiskFilter] = useState("ALL");
  const [shortlistedOnly, setShortlistedOnly] = useState(false);
  const [sortBy, setSortBy] = useState("suitability");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [activeListing, setActiveListing] = useState<PropertyListing | null>(null);
  const [whatsappText, setWhatsappText] = useState("");
  const [parsedDraft, setParsedDraft] = useState<ParsedDraftState | null>(null);
  const [uploadTab, setUploadTab] = useState<"none" | "whatsapp" | "screenshot" | "file" | "manual" | "image">("none");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [jobProgress, setJobProgress] = useState<{ progress: number; total: number; status: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [propertyThread, setPropertyThread] = useState<ThreadMessage[]>([]);

  const form = useForm<ManualFormValues>({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    resolver: zodResolver(manualSchema) as any,
    defaultValues: {
      bhk: "2BHK",
      contact_type: "owner",
      locality: "Mahadevapura",
    },
  });

  const loadListings = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (search) params.set("search", search);
      if (riskFilter !== "ALL") params.set("risk", riskFilter);
      params.set("sort_by", sortBy);
      const res = await apiFetch<{ listings: PropertyListing[] }>(`/api/listings?${params.toString()}`);
      setListings(res.listings);
      setActiveListing((prev) =>
        prev ? res.listings.find((x) => x.id === prev.id) || res.listings[0] || null : res.listings[0] || null
      );
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : "Failed to load listings.");
    }
  }, [search, riskFilter, sortBy]);

  const pollBackgroundJob = async (jobId: string, createdCount: number) => {
    setJobProgress({ progress: 0, total: createdCount, status: "queued" });
    for (let attempt = 0; attempt < 45; attempt++) {
      await new Promise((r) => setTimeout(r, 1200));
      try {
        const job = await apiFetch<{ status: string; progress: number; total: number; error?: string }>(
          `/api/jobs/${jobId}`
        );
        setJobProgress({ progress: job.progress, total: job.total, status: job.status });
        if (job.status === "completed") {
          setJobProgress(null);
          setStatusMessage(`Background triage complete: analysed all ${job.total} listings and updated your top shortlist.`);
          await loadListings();
          return;
        }
        if (job.status === "failed") {
          setJobProgress(null);
          setStatusMessage(job.error || "Background analysis failed.");
          return;
        }
      } catch {
        break;
      }
    }
    setJobProgress(null);
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const params = new URLSearchParams();
        if (search) params.set("search", search);
        if (riskFilter !== "ALL") params.set("risk", riskFilter);
        params.set("sort_by", sortBy);
        const res = await apiFetch<{ listings: PropertyListing[] }>(`/api/listings?${params.toString()}`);
        if (!cancelled) {
          setListings(res.listings);
          setActiveListing((prev) => prev ?? (res.listings[0] || null));
        }
      } catch (err) {
        if (!cancelled) setStatusMessage(err instanceof Error ? err.message : "Failed to load listings.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [search, riskFilter, sortBy]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSubmitting(true);
    setStatusMessage(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("source", file.name.endsWith(".csv") ? "CSV Upload" : "JSON Upload");
      const res = await apiFetch<{ created_count: number; job_id?: string }>("/api/listings/upload", {
        method: "POST",
        body: fd,
      });
      setUploadTab("none");
      if (res.job_id) {
        setStatusMessage(`Uploaded ${res.created_count} listings from ${file.name}; running background AI triage...`);
        await loadListings();
        void pollBackgroundJob(res.job_id, res.created_count);
      } else {
        setStatusMessage(`Uploaded and analysed ${res.created_count} listing(s) from ${file.name}.`);
        await loadListings();
      }
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleBulkWhatsappImport = async () => {
    if (!whatsappText.trim()) return;
    setSubmitting(true);
    setStatusMessage(null);
    try {
      const res = await apiFetch<{ created_count: number; job_id?: string }>("/api/listings/bulk-whatsapp", {
        method: "POST",
        body: JSON.stringify({ raw_text: whatsappText, source: "Broker WhatsApp", save_directly: true }),
      });
      setWhatsappText("");
      setUploadTab("none");
      if (res.job_id) {
        setStatusMessage(`Parsed ${res.created_count} WhatsApp/portal listings; running background triage...`);
        await loadListings();
        void pollBackgroundJob(res.job_id, res.created_count);
      } else {
        setStatusMessage(`Imported and analysed ${res.created_count} WhatsApp listing(s).`);
        await loadListings();
      }
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : "Bulk WhatsApp import failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleShortlist = async (item: PropertyListing) => {
    try {
      await apiFetch(`/api/listings/${item.id}/shortlist`, {
        method: "PATCH",
        body: JSON.stringify({ is_shortlisted: !item.is_shortlisted }),
      });
      await loadListings();
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : "Failed to update shortlist.");
    }
  };

  const handleDraftMessageForListing = async (item: PropertyListing) => {
    try {
      const scenario = item.token_demanded > 0 ? "token_pushback" : "verify_owner";
      const res = await apiFetch<{ approval_id: number }>("/api/messages/draft", {
        method: "POST",
        body: JSON.stringify({
          property_id: item.id,
          scenario,
          recipient_phone: item.contact_phone,
        }),
      });
      setStatusMessage(
        `Queued ${scenario.replace("_", " ")} draft for [${item.code}] (Approval #${res.approval_id}). Review & approve in AI Analysis & Safety.`
      );
      const threadRes = await apiFetch<{ messages: ThreadMessage[] }>(`/api/messages?property_id=${item.id}`);
      setPropertyThread(threadRes.messages);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : "Failed to draft message.");
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>, targetPropId?: number) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSubmitting(true);
    setStatusMessage(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      if (targetPropId) {
        await apiFetch(`/api/properties/${targetPropId}/photos`, { method: "POST", body: fd });
      } else {
        await apiFetch("/api/listings/upload", { method: "POST", body: fd });
      }
      setStatusMessage(`Uploaded photo ${file.name} and updated multi-photo perceptual hash duplicate scan.`);
      setUploadTab("none");
      await loadListings();
    } finally {
      setSubmitting(false);
    }
  };

  const toDraftState = (raw: Record<string, unknown>, fallbackSource: string): ParsedDraftState => ({
    title: String(raw.title || ""),
    bhk: String(raw.bhk || "2BHK"),
    monthly_rent: raw.monthly_rent != null ? String(raw.monthly_rent) : "",
    deposit: raw.deposit != null ? String(raw.deposit) : "",
    maintenance: raw.maintenance != null ? String(raw.maintenance) : "",
    brokerage: raw.brokerage != null ? String(raw.brokerage) : "",
    locality: String(raw.locality || ""),
    city: String(raw.city || ""),
    contact_type: (raw.contact_type === "owner" || raw.contact_type === "broker" ? raw.contact_type : "unknown"),
    token_demanded: raw.token_demanded != null ? String(raw.token_demanded) : "0",
    description: String(raw.description || ""),
    source: String(raw.source || fallbackSource),
    uncertain_fields: Array.isArray(raw.uncertain_fields) ? raw.uncertain_fields.map(String) : [],
    analysis_mode: raw.analysis_mode ? String(raw.analysis_mode) : undefined,
  });

  const handleWhatsappSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!whatsappText.trim()) return;
    setSubmitting(true);
    setStatusMessage(null);
    try {
      const res = await apiFetch<{ parsed: Record<string, unknown> }>("/api/listings/parse-preview", {
        method: "POST",
        body: JSON.stringify({ raw_text: whatsappText, source: "Broker WhatsApp" }),
      });
      setParsedDraft(toDraftState(res.parsed, "Broker WhatsApp"));
      setStatusMessage("Review extracted fields below before saving to your workspace.");
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : "Could not parse text.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleScreenshotUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSubmitting(true);
    setStatusMessage(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("source", "Screenshot Upload");
      const res = await apiFetch<{ status: string; reason?: string; extracted?: Record<string, unknown> | null }>(
        "/api/listings/parse-screenshot",
        { method: "POST", body: fd }
      );
      if (res.status !== "ok" || !res.extracted) {
        setStatusMessage(res.reason || "Screenshot extraction unavailable.");
      } else {
        setParsedDraft(toDraftState(res.extracted, "Screenshot Upload"));
        setStatusMessage("Screenshot extracted — verify highlighted fields below before saving.");
      }
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : "Screenshot upload failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmParsedDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!parsedDraft) return;
    setSubmitting(true);
    setStatusMessage(null);
    try {
      const res = await apiFetch<{ listing: PropertyListing }>("/api/listings/manual", {
        method: "POST",
        body: JSON.stringify({
          title: parsedDraft.title || `${parsedDraft.bhk} in ${parsedDraft.locality || parsedDraft.city || "Listing"}`,
          bhk: parsedDraft.bhk,
          monthly_rent: parsedDraft.monthly_rent ? Number(parsedDraft.monthly_rent) : null,
          deposit: parsedDraft.deposit ? Number(parsedDraft.deposit) : null,
          maintenance: parsedDraft.maintenance ? Number(parsedDraft.maintenance) : null,
          maintenance_specified: Boolean(parsedDraft.maintenance),
          brokerage: parsedDraft.brokerage ? Number(parsedDraft.brokerage) : null,
          locality: parsedDraft.locality,
          city: parsedDraft.city,
          contact_type: parsedDraft.contact_type,
          token_demanded: parsedDraft.token_demanded ? Number(parsedDraft.token_demanded) : 0,
          description: parsedDraft.description,
          source: parsedDraft.source,
        }),
      });
      setStatusMessage(`Confirmed and saved [${res.listing.code}] — Risk: ${res.listing.risk_level}.`);
      setParsedDraft(null);
      setWhatsappText("");
      setUploadTab("none");
      await loadListings();
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : "Could not save confirmed listing.");
    } finally {
      setSubmitting(false);
    }
  };

  const onManualSubmit = async (values: ManualFormValues) => {
    setSubmitting(true);
    try {
      const res = await apiFetch<{ listing: PropertyListing }>("/api/listings/manual", {
        method: "POST",
        body: JSON.stringify({ ...values, source: "Manual Entry" }),
      });
      setStatusMessage(`Added listing [${res.listing.code}] and ran Listing Detective.`);
      form.reset();
      setUploadTab("none");
      await loadListings();
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    if (!activeListing) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch<{ messages: ThreadMessage[] }>(
          `/api/messages?property_id=${activeListing.id}`
        );
        if (!cancelled) {
          setPropertyThread(res.messages);
        }
      } catch {
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeListing]);
  const toggleCompare = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleDeleteListing = async (id: number) => {
    await apiFetch(`/api/listings/${id}`, { method: "DELETE" });
    setActiveListing(null);
    setStatusMessage("Listing removed from your workspace.");
    await loadListings();
  };

  const downloadCsvTemplate = () => {
    const csv =
      "title,bhk,monthly_rent,deposit,maintenance,brokerage,locality,city,contact_type,description\n" +
      '"2BHK Sunlit Flat in Indiranagar",2BHK,29500,120000,2000,0,Indiranagar,Bengaluru,owner,"Spacious 2BHK near Metro, bachelors welcome"';
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "flathunt_listings_template.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Property Listings</h1>
          <p className="text-sm text-slate-500 mt-1">
            Import CSV/JSON exports, parse WhatsApp forwards, upload photos for pHash deduplication, or add manually.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setUploadTab(uploadTab === "file" ? "none" : "file")}>
            <Upload className="h-4 w-4" />
            CSV / JSON
          </Button>
          <Button variant="outline" size="sm" onClick={() => setUploadTab(uploadTab === "whatsapp" ? "none" : "whatsapp")}>
            <MessageSquarePlus className="h-4 w-4" />
            Paste WhatsApp
          </Button>
          <Button variant="outline" size="sm" onClick={() => setUploadTab(uploadTab === "screenshot" ? "none" : "screenshot")}>
            <ImagePlus className="h-4 w-4" />
            Screenshot OCR
          </Button>
          <Button variant="outline" size="sm" onClick={() => setUploadTab(uploadTab === "image" ? "none" : "image")}>
            <ImagePlus className="h-4 w-4" />
            Photo pHash
          </Button>
          <Button size="sm" onClick={() => setUploadTab(uploadTab === "manual" ? "none" : "manual")}>
            <Plus className="h-4 w-4" />
            Add Manual
          </Button>
        </div>
      </div>

      {statusMessage && (
        <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs font-medium text-indigo-900">
          {statusMessage}
        </div>
      )}

      {/* Upload / Add Panels */}
      {uploadTab === "file" && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle>Upload CSV or JSON Property Export</CardTitle>
              <Button type="button" size="sm" variant="outline" onClick={downloadCsvTemplate}>
                <Download className="h-3.5 w-3.5" />
                CSV Template
              </Button>
            </div>
            <CardDescription>
              Columns/keys: title, bhk, monthly_rent, deposit, maintenance, brokerage, locality, city, description, source
            </CardDescription>
          </CardHeader>
          <CardContent>
            <input
              type="file"
              accept=".csv,.json"
              onChange={handleFileUpload}
              disabled={submitting}
              className="block text-sm text-slate-700 file:mr-4 file:rounded-lg file:border-0 file:bg-indigo-50 file:px-4 file:py-2 file:text-xs file:font-semibold file:text-indigo-700 hover:file:bg-indigo-100"
            />
          </CardContent>
        </Card>
      )}

      {uploadTab === "whatsapp" && (
        <Card>
          <CardHeader>
            <CardTitle>Paste Broker WhatsApp Message</CardTitle>
            <CardDescription>
              FlatHunt AI extracts rent, deposit, token pressure, restrictions, and compares against existing listings.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleWhatsappSubmit} className="space-y-3">
              <Textarea
                value={whatsappText}
                onChange={(e) => setWhatsappText(e.target.value)}
                placeholder='e.g. "Sir one owner flat 2BHK in Brookefield Rs 27,500, 10 mins from tech park, 1 month brokerage, pay ₹10,000 token today"'
              />
              <div className="flex flex-wrap gap-2">
                <Button type="submit" size="sm" disabled={submitting}>
                  Preview Single Listing
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={submitting || !whatsappText.trim()}
                  onClick={() => void handleBulkWhatsappImport()}
                >
                  Bulk Split & Import Multi-Listing Dump
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {uploadTab === "screenshot" && (
        <Card>
          <CardHeader>
            <CardTitle>Upload Listing Screenshot</CardTitle>
            <CardDescription>
              Uses vision extraction to parse rent, deposit, locality, and restrictions from forwarded screenshots for confirmation.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <input
              type="file"
              accept="image/*"
              onChange={handleScreenshotUpload}
              disabled={submitting}
              className="block text-sm text-slate-700 file:mr-4 file:rounded-lg file:border-0 file:bg-indigo-50 file:px-4 file:py-2 file:text-xs file:font-semibold file:text-indigo-700 hover:file:bg-indigo-100"
            />
          </CardContent>
        </Card>
      )}

      {parsedDraft && (
        <Card className="border-amber-300 bg-amber-50/40">
          <CardHeader>
            <CardTitle>Confirm Parsed Fields ({parsedDraft.analysis_mode || "extracted"})</CardTitle>
            <CardDescription>
              Verify extracted numbers before saving. Highlighted fields could not be confirmed with high confidence.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleConfirmParsedDraft} className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Title</label>
                <Input value={parsedDraft.title} onChange={(e) => setParsedDraft({ ...parsedDraft, title: e.target.value })} />
              </div>
              <div>
                <label className="block font-medium mb-1">
                  BHK {parsedDraft.uncertain_fields.includes("bhk") && <span className="text-amber-700">(check)</span>}
                </label>
                <Input value={parsedDraft.bhk} onChange={(e) => setParsedDraft({ ...parsedDraft, bhk: e.target.value })} />
              </div>
              <div>
                <label className="block font-medium mb-1">
                  Monthly Rent (INR) {parsedDraft.uncertain_fields.includes("monthly_rent") && <span className="text-amber-700">(check)</span>}
                </label>
                <Input value={parsedDraft.monthly_rent} onChange={(e) => setParsedDraft({ ...parsedDraft, monthly_rent: e.target.value })} />
              </div>
              <div>
                <label className="block font-medium mb-1">
                  Deposit (INR) {parsedDraft.uncertain_fields.includes("deposit") && <span className="text-amber-700">(check)</span>}
                </label>
                <Input value={parsedDraft.deposit} onChange={(e) => setParsedDraft({ ...parsedDraft, deposit: e.target.value })} />
              </div>
              <div>
                <label className="block font-medium mb-1">
                  Maintenance {parsedDraft.uncertain_fields.includes("maintenance") && <span className="text-amber-700">(unspecified)</span>}
                </label>
                <Input value={parsedDraft.maintenance} onChange={(e) => setParsedDraft({ ...parsedDraft, maintenance: e.target.value })} />
              </div>
              <div>
                <label className="block font-medium mb-1">Token Demanded (INR)</label>
                <Input value={parsedDraft.token_demanded} onChange={(e) => setParsedDraft({ ...parsedDraft, token_demanded: e.target.value })} />
              </div>
              <div>
                <label className="block font-medium mb-1">
                  Locality {parsedDraft.uncertain_fields.includes("locality") && <span className="text-amber-700">(check)</span>}
                </label>
                <Input value={parsedDraft.locality} onChange={(e) => setParsedDraft({ ...parsedDraft, locality: e.target.value })} />
              </div>
              <div>
                <label className="block font-medium mb-1">
                  City {parsedDraft.uncertain_fields.includes("city") && <span className="text-amber-700">(check)</span>}
                </label>
                <Input value={parsedDraft.city} onChange={(e) => setParsedDraft({ ...parsedDraft, city: e.target.value })} />
              </div>
              <div>
                <label className="block font-medium mb-1">Contact Type</label>
                <select
                  value={parsedDraft.contact_type}
                  onChange={(e) => setParsedDraft({ ...parsedDraft, contact_type: e.target.value as "owner" | "broker" | "unknown" })}
                  className="w-full h-9 rounded-lg border border-slate-200 bg-white px-2"
                >
                  <option value="owner">Owner</option>
                  <option value="broker">Broker</option>
                  <option value="unknown">Unknown</option>
                </select>
              </div>
              <div className="sm:col-span-3 flex gap-2 pt-1">
                <Button type="submit" size="sm" disabled={submitting}>Confirm & Save Listing</Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setParsedDraft(null)}>Cancel</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {uploadTab === "image" && (
        <Card>
          <CardHeader>
            <CardTitle>Upload Property Photograph (ImageHash Check)</CardTitle>
            <CardDescription>
              Computes perceptual hash (pHash) and compares against all existing listings to detect recycled photos.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <input
              type="file"
              accept="image/*"
              onChange={(e) => handleImageUpload(e)}
              disabled={submitting}
              className="block text-sm text-slate-700 file:mr-4 file:rounded-lg file:border-0 file:bg-indigo-50 file:px-4 file:py-2 file:text-xs file:font-semibold file:text-indigo-700 hover:file:bg-indigo-100"
            />
          </CardContent>
        </Card>
      )}

      {uploadTab === "manual" && (
        <Card>
          <CardHeader>
            <CardTitle>Manually Add Property Listing</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={form.handleSubmit(onManualSubmit)} className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="text-xs font-medium text-slate-700">Title</label>
                <Input {...form.register("title")} placeholder="2BHK in Mahadevapura" className="mt-1" />
                {form.formState.errors.title && (
                  <p className="text-[11px] text-rose-600 mt-0.5">{form.formState.errors.title.message}</p>
                )}
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">BHK</label>
                <Input {...form.register("bhk")} placeholder="2BHK" className="mt-1" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">Monthly Rent (₹)</label>
                <Input type="number" {...form.register("monthly_rent")} placeholder="28000" className="mt-1" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">Security Deposit (₹)</label>
                <Input type="number" {...form.register("deposit")} placeholder="120000" className="mt-1" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">Maintenance (₹)</label>
                <Input type="number" {...form.register("maintenance")} placeholder="2000" className="mt-1" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">Locality</label>
                <Input {...form.register("locality")} placeholder="Brookefield" className="mt-1" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">Contact Type</label>
                <select
                  {...form.register("contact_type")}
                  className="mt-1 flex h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm"
                >
                  <option value="owner">Owner</option>
                  <option value="broker">Broker</option>
                  <option value="unknown">Unknown</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">Contact Name</label>
                <Input {...form.register("contact_name")} placeholder="Owner / Broker Name" className="mt-1" />
              </div>
              <div className="md:col-span-3">
                <label className="text-xs font-medium text-slate-700">Description</label>
                <Textarea {...form.register("description")} placeholder="Listing description, lock-in, restrictions..." className="mt-1" />
              </div>
              <div className="md:col-span-3">
                <Button type="submit" size="sm" disabled={submitting}>
                  Save & Analyse Listing
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Search, Filter & Compare Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl p-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search locality, listing code, or keyword..."
              className="pl-9"
            />
          </div>
          <button
            type="button"
            onClick={() => setShortlistedOnly((v) => !v)}
            className={`h-9 rounded-lg border px-3 text-xs font-medium cursor-pointer ${
              shortlistedOnly
                ? "bg-indigo-600 text-white border-indigo-600"
                : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
            }`}
          >
            ★ Shortlisted Only
          </button>
          <select
            value={riskFilter}
            onChange={(e) => setRiskFilter(e.target.value)}
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-sm"
          >
            <option value="ALL">All Risks</option>
            <option value="LOW">LOW Risk</option>
            <option value="MEDIUM">MEDIUM Risk</option>
            <option value="HIGH">HIGH Risk</option>
          </select>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-sm"
          >
            <option value="suitability">Sort: Suitability</option>
            <option value="rent_asc">Sort: Rent (Low → High)</option>
            <option value="rent_desc">Sort: Rent (High → Low)</option>
            <option value="risk">Sort: Highest Risk First</option>
          </select>
        </div>

        {selectedIds.length >= 2 && (
          <Button
            size="sm"
            onClick={() => router.push(`/compare?ids=${selectedIds.join(",")}`)}
          >
            <GitCompare className="h-4 w-4" />
            Compare ({selectedIds.length})
          </Button>
        )}
      </div>

      {jobProgress && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-xs text-indigo-900 space-y-1.5">
          <div className="flex justify-between font-medium">
            <span>Background Bulk Triage ({jobProgress.status})</span>
            <span>
              {jobProgress.progress} / {jobProgress.total}
            </span>
          </div>
          <div className="h-2 rounded-full bg-indigo-100 overflow-hidden">
            <div
              className="h-full bg-indigo-600 transition-all"
              style={{
                width: `${jobProgress.total ? Math.min(100, Math.round((jobProgress.progress / jobProgress.total) * 100)) : 20}%`,
              }}
            />
          </div>
        </div>
      )}

      {/* Listings Grid + Details Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-3">
          {listings
            .filter((item) => !shortlistedOnly || item.is_shortlisted)
            .map((item) => {
            const imgUrl = propertyImageUrl(item.signed_image_url, item.image_path);
            const isSelected = selectedIds.includes(item.id);
            const isActive = activeListing?.id === item.id;
            return (
              <Card
                key={item.id}
                className={`transition-all cursor-pointer ${
                  isActive ? "ring-2 ring-indigo-500 border-indigo-300" : "hover:border-slate-300"
                }`}
                onClick={() => setActiveListing(item)}
              >
                <CardContent className="p-4 flex flex-col sm:flex-row gap-4">
                  {imgUrl ? (
                    <img
                      src={imgUrl}
                      alt={item.title}
                      className="w-full sm:w-36 h-28 object-cover rounded-lg border border-slate-200 shrink-0"
                    />
                  ) : (
                    <div className="w-full sm:w-36 h-28 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                      <Building2 className="h-8 w-8 text-slate-400" />
                    </div>
                  )}

                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="inline-flex items-center justify-center h-6 px-2 rounded-md bg-indigo-50 text-indigo-700 font-bold text-xs">
                            {item.code}
                          </span>
                          <h3 className="font-semibold text-slate-900 text-sm">{item.title}</h3>
                        </div>
                        <div className="text-xs text-slate-500 mt-1">
                          {item.bhk} · {item.locality} · {item.source} ({item.contact_type})
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge className={riskBadgeStyles(item.risk_level)}>{item.risk_level}</Badge>
                        <span className="text-xs font-bold text-slate-700">{item.suitability_score}/100</span>
                      </div>
                    </div>

                    <div className="mt-2.5 flex flex-wrap gap-4 text-xs">
                      <span>
                        Rent: <strong>{formatINR(item.monthly_rent)}</strong>
                      </span>
                      <span>
                        Deposit: <strong>{formatINR(item.deposit)}</strong>
                      </span>
                      <span>
                        Maint:{" "}
                        <strong>
                          {item.maintenance_specified ? formatINR(item.maintenance) : "Unspecified"}
                        </strong>
                      </span>
                      <span>
                        11-mo Eff:{" "}
                        <strong>{formatINR(item.financial_breakdown?.effective_monthly_expense)}</strong>
                      </span>
                    </div>

                    {item.warnings.length > 0 && (
                      <p className="text-xs text-rose-700 bg-rose-50/70 border border-rose-100 rounded-md px-2.5 py-1.5 mt-2.5">
                        {item.warnings[0]}
                      </p>
                    )}

                    <div className="mt-3 flex items-center justify-between">
                      <label
                        className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleCompare(item.id)}
                          className="rounded border-slate-300 text-indigo-600"
                        />
                        Select to compare
                      </label>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleToggleShortlist(item);
                        }}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium border cursor-pointer ${
                          item.is_shortlisted
                            ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                            : "bg-white text-slate-500 border-slate-200 hover:bg-slate-50"
                        }`}
                      >
                        <Star className={`h-3 w-3 ${item.is_shortlisted ? "fill-indigo-600 text-indigo-600" : ""}`} />
                        {item.is_shortlisted ? "Shortlisted" : "Shortlist"}
                      </button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>

        {/* Detail Drawer */}
        <div className="lg:col-span-1">
          {activeListing ? (
            <Card className="sticky top-6">
              <CardHeader>
                <div className="flex items-center justify-between">
                  <Badge className={riskBadgeStyles(activeListing.risk_level)}>
                    {activeListing.risk_level} RISK
                  </Badge>
                  <span className="text-xs text-slate-500">
                    Posted {activeListing.posted_days_ago ?? 0}d ago
                  </span>
                </div>
                <CardTitle className="mt-2">
                  [{activeListing.code}] {activeListing.title}
                </CardTitle>
                <CardDescription>
                  {activeListing.contact_name || "Contact"} · {activeListing.contact_phone || "No phone"}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 text-xs">
                <p className="text-slate-700 leading-relaxed bg-slate-50 p-3 rounded-lg border border-slate-200">
                  {activeListing.description}
                </p>

                {activeListing.rent_fairness && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 flex items-center justify-between">
                    <span className="font-medium text-slate-700">Locality Rent Fairness:</span>
                    <span className="text-slate-900 font-semibold">
                      {activeListing.rent_fairness.label}
                      {activeListing.rent_fairness.sample_count > 0 ? ` (${activeListing.rent_fairness.sample_count} samples)` : ""}
                    </span>
                  </div>
                )}

                {activeListing.photos && activeListing.photos.length > 0 && (
                  <div className="text-[11px] text-slate-600">
                    Attached photos for pHash deduplication: <strong>{activeListing.photos.length}</strong>
                  </div>
                )}

                <div>
                  <div className="font-semibold text-slate-900 mb-1.5">Financial Breakdown</div>
                  <div className="grid grid-cols-2 gap-2 bg-white border border-slate-200 rounded-lg p-3">
                    <span className="text-slate-500">Initial Upfront:</span>
                    <span className="font-semibold text-right">
                      {formatINR(activeListing.financial_breakdown?.initial_payment)}
                    </span>
                    <span className="text-slate-500">11-Month Total:</span>
                    <span className="font-semibold text-right">
                      {formatINR(activeListing.financial_breakdown?.total_11_month_cost)}
                    </span>
                    <span className="text-slate-500">Refundable Deposit:</span>
                    <span className="font-semibold text-right">
                      {formatINR(activeListing.financial_breakdown?.refundable_deposit)}
                    </span>
                    <span className="text-slate-500">Exit Deductions:</span>
                    <span className="font-semibold text-right">
                      {formatINR(activeListing.financial_breakdown?.potential_exit_deductions)}
                    </span>
                  </div>
                </div>

                {activeListing.warnings.length > 0 && (
                  <div>
                    <div className="font-semibold text-rose-800 mb-1">Detected Risks & Warnings</div>
                    <ul className="space-y-1.5 list-disc pl-4 text-rose-700">
                      {activeListing.warnings.map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {activeListing.missing_info.length > 0 && (
                  <div>
                    <div className="font-semibold text-amber-800 mb-1">Missing Information</div>
                    <ul className="space-y-1 list-disc pl-4 text-amber-700">
                      {activeListing.missing_info.map((m, idx) => (
                        <li key={idx}>{m}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {activeListing.duplicate_matches.length > 0 && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900">
                    <div className="font-semibold mb-1">Suspected Duplicate Match</div>
                    <p>{activeListing.duplicate_matches[0].reason}</p>
                  </div>
                )}

                {propertyThread.length > 0 && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                    <div className="font-semibold text-slate-900">Message Thread ({propertyThread.length})</div>
                    <div className="space-y-1.5 max-h-40 overflow-y-auto">
                      {propertyThread.map((msg) => (
                        <div
                          key={msg.id}
                          className={`rounded px-2.5 py-1.5 text-[11px] border ${
                            msg.direction === "inbound"
                              ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                              : "bg-white border-slate-200 text-slate-800"
                          }`}
                        >
                          <div className="font-semibold flex justify-between">
                            <span>
                              {msg.direction === "inbound" ? "Broker/Owner Reply" : `Sent/Draft (${msg.channel})`}
                            </span>
                            <span className="text-[10px] uppercase text-slate-500">{msg.status}</span>
                          </div>
                          <p className="mt-0.5 whitespace-pre-wrap">{msg.draft_text}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-2">
                  <div className="flex-1 min-w-0">
                    <label className="text-[11px] font-medium text-slate-600 block mb-1">
                      Attach / Replace Photo for pHash check:
                    </label>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => handleImageUpload(e, activeListing.id)}
                      className="block w-full text-[11px] text-slate-600"
                    />
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handleDraftMessageForListing(activeListing)}
                    title="Draft HITL inquiry or refusal message"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Draft Reply
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    onClick={() => void handleDeleteListing(activeListing.id)}
                    title="Delete listing"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardContent className="p-6 text-xs text-slate-500">
                Select a property listing to view detailed AI diagnostics.
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
