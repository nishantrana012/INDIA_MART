"use client";

import React, { useEffect, useState } from "react";
import { Building2, CheckCircle2, Download, LifeBuoy, Palette, ShieldCheck, Trash2, UserPlus, Users } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";
import { apiFetch } from "@/lib/api";
import type { OrgMembership, PropertyListing } from "@/types";

interface CustomerQueueRow {
  customer_id: number;
  name: string;
  email: string;
  destination_city: string;
  consent_granted: boolean;
  shortlist_count: number;
  pending_drafts: number;
}

interface OrgMetrics {
  organization_id: number;
  total_customers: number;
  chat_votes_count: number;
  chat_positive_pct: number | null;
  avg_visit_rating: number | null;
  nps_score: number | null;
  open_tickets: number;
}

interface SupportTicketRow {
  id: number;
  user_id: number;
  subject: string;
  details: string;
  status: string;
  agent_paused: boolean;
  created_at: string | null;
}

export default function ConsolePage() {
  const { refreshUser, logout } = useAuth();
  const [memberships, setMemberships] = useState<OrgMembership[]>([]);
  const [customers, setCustomers] = useState<CustomerQueueRow[]>([]);
  const [metrics, setMetrics] = useState<OrgMetrics | null>(null);
  const [tickets, setTickets] = useState<SupportTicketRow[]>([]);
  const [selectedWorkspace, setSelectedWorkspace] = useState<{
    customer_id: number;
    customer_name: string;
    shortlisted: PropertyListing[];
    drafts: Array<{ id: number; recipient_name: string | null; channel: string; draft_text: string; status: string }>;
  } | null>(null);
  const [orgName, setOrgName] = useState("");
  const [brandDisplayName, setBrandDisplayName] = useState("");
  const [brandColor, setBrandColor] = useState("#4f46e5");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"customer" | "agent">("customer");
  const [npsScore, setNpsScore] = useState("9");
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [usageStats, setUsageStats] = useState<Record<string, { calls: number; estimated_cost_inr: number }>>({});

  const loadConsole = async () => {
    const orgRes = await apiFetch<{ memberships: OrgMembership[] }>("/api/orgs/current");
    setMemberships(orgRes.memberships);
    const active = orgRes.memberships[0];
    if (active) {
      setBrandDisplayName(active.display_name);
      setBrandColor(active.primary_color || "#4f46e5");
    }
    const isStaff = orgRes.memberships.some((m) => m.role === "owner" || m.role === "agent");
    if (isStaff) {
      const [custRes, metRes, tickRes, useRes] = await Promise.all([
        apiFetch<{ customers: CustomerQueueRow[] }>("/api/console/customers"),
        apiFetch<OrgMetrics>("/api/console/metrics"),
        apiFetch<{ tickets: SupportTicketRow[] }>("/api/support/tickets?scope=org"),
        apiFetch<{ providers: Record<string, { calls: number; estimated_cost_inr: number }> }>("/api/console/usage"),
      ]);
      setCustomers(custRes.customers);
      setMetrics(metRes);
      setTickets(tickRes.tickets);
      setUsageStats(useRes.providers || {});
    } else {
      const tickRes = await apiFetch<{ tickets: SupportTicketRow[] }>("/api/support/tickets?scope=self");
      setTickets(tickRes.tickets);
    }
  };

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const orgRes = await apiFetch<{ memberships: OrgMembership[] }>("/api/orgs/current");
        if (!active) return;
        setMemberships(orgRes.memberships);
        const first = orgRes.memberships[0];
        if (first) {
          setBrandDisplayName(first.display_name);
          setBrandColor(first.primary_color || "#4f46e5");
        }
        const isStaff = orgRes.memberships.some((m) => m.role === "owner" || m.role === "agent");
        if (isStaff) {
          const [custRes, metRes, tickRes, useRes] = await Promise.all([
            apiFetch<{ customers: CustomerQueueRow[] }>("/api/console/customers"),
            apiFetch<OrgMetrics>("/api/console/metrics"),
            apiFetch<{ tickets: SupportTicketRow[] }>("/api/support/tickets?scope=org"),
            apiFetch<{ providers: Record<string, { calls: number; estimated_cost_inr: number }> }>("/api/console/usage"),
          ]);
          if (active) {
            setCustomers(custRes.customers);
            setMetrics(metRes);
            setTickets(tickRes.tickets);
            setUsageStats(useRes.providers || {});
          }
        } else {
          const tickRes = await apiFetch<{ tickets: SupportTicketRow[] }>("/api/support/tickets?scope=self");
          if (active) setTickets(tickRes.tickets);
        }
      } catch {
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const activeStaff = memberships.find((m) => m.role === "owner" || m.role === "agent");
  const customerMembership = memberships.find((m) => m.role === "customer");

  const handleCreateOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgName.trim()) return;
    await apiFetch("/api/orgs", {
      method: "POST",
      body: JSON.stringify({ name: orgName, display_name: orgName, primary_color: brandColor }),
    });
    setOrgName("");
    setStatusNotice("Organization created. You are now Owner with staff console access.");
    await refreshUser();
    await loadConsole();
  };

  const handleSaveBranding = async () => {
    await apiFetch("/api/orgs/branding", {
      method: "PATCH",
      body: JSON.stringify({ display_name: brandDisplayName, primary_color: brandColor }),
    });
    setStatusNotice("Updated organization branding.");
    await refreshUser();
    await loadConsole();
  };

  const handleInviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    try {
      await apiFetch("/api/orgs/members", {
        method: "POST",
        body: JSON.stringify({ email: inviteEmail, role: inviteRole }),
      });
      setInviteEmail("");
      setStatusNotice(`Added ${inviteEmail} as ${inviteRole}.`);
      await loadConsole();
    } catch (err) {
      setStatusNotice(err instanceof Error ? err.message : "Could not invite user.");
    }
  };

  const handleToggleConsent = async (granted: boolean) => {
    await apiFetch("/api/orgs/consent", {
      method: "PATCH",
      body: JSON.stringify({ granted }),
    });
    setStatusNotice(granted ? "Granted relocation team consent." : "Revoked relocation team consent.");
    await refreshUser();
    await loadConsole();
  };

  const handleInspectCustomer = async (customerId: number) => {
    try {
      const ws = await apiFetch<typeof selectedWorkspace>(`/api/console/customers/${customerId}/shortlist`);
      setSelectedWorkspace(ws);
    } catch (err) {
      setStatusNotice(err instanceof Error ? err.message : "Cannot inspect customer without consent.");
    }
  };

  const handleStaffDraftReview = async (customerId: number, msgId: number, approveAndSend: boolean) => {
    const res = await apiFetch<{ status: string }>(
      `/api/console/customers/${customerId}/messages/${msgId}`,
      {
        method: "POST",
        body: JSON.stringify({ approve_and_send: approveAndSend, note: "Reviewed via Staff Console" }),
      }
    );
    setStatusNotice(`Staff action completed for draft #${msgId}: ${res.status}`);
    await handleInspectCustomer(customerId);
  };

  const handleResolveTicket = async (ticketId: number) => {
    await apiFetch(`/api/console/tickets/${ticketId}`, {
      method: "PATCH",
      body: JSON.stringify({ status: "resolved", agent_paused: false }),
    });
    setStatusNotice(`Ticket #${ticketId} resolved and AI assistant resumed.`);
    await loadConsole();
  };

  const handleSubmitNps = async () => {
    await apiFetch("/api/feedback", {
      method: "POST",
      body: JSON.stringify({ metric_type: "move_in_nps", score: Number(npsScore) }),
    });
    setStatusNotice(`Recorded Move-in NPS score (${npsScore}/10).`);
    if (activeStaff) await loadConsole();
  };

  const handleExportMyData = async () => {
    const data = await apiFetch<Record<string, unknown>>("/api/privacy/export");
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "flathunt_data_export.json";
    a.click();
    URL.revokeObjectURL(url);
    setStatusNotice("Downloaded your personal FlatHunt AI data export (DPDP).");
  };

  const handleDeleteMyAccount = async () => {
    if (
      typeof window !== "undefined" &&
      !window.confirm("Permanently delete your FlatHunt AI account and all saved listings, agreements, and messages?")
    ) {
      return;
    }
    try {
      await apiFetch("/api/privacy/account", { method: "DELETE" });
      logout();
    } catch (err) {
      setStatusNotice(err instanceof Error ? err.message : "Failed to delete account.");
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Team Console, Organization & Satisfaction</h1>
        <p className="text-sm text-slate-500 mt-1">
          Manage multi-tenant relocation organizations, customer shortlists with consent, white-label branding, NPS, and human escalations.
        </p>
      </div>

      {statusNotice && (
        <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs font-medium text-indigo-900">
          {statusNotice}
        </div>
      )}

      {!activeStaff && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Building2 className="h-4 w-4 text-indigo-600" />
              Create Your Relocation Organization
            </CardTitle>
            <CardDescription>
              Set up a company workspace to invite team agents and assist customers under your brand.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreateOrg} className="flex flex-wrap gap-2">
              <Input
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                placeholder="e.g. Acme Relocation Desk"
                className="max-w-xs"
              />
              <Button type="submit" size="sm">Create Organization</Button>
            </form>
          </CardContent>
        </Card>
      )}

      {customerMembership && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              Organization Consent ({customerMembership.display_name})
            </CardTitle>
            <CardDescription>
              Your assigned relocation team can view your shortlist and help edit drafts only when consent is enabled.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex items-center justify-between gap-4 text-xs">
            <span>
              Status: <strong>{customerMembership.customer_consent_granted ? "Consent Granted" : "Private (Consent Off)"}</strong>
            </span>
            <Button
              size="sm"
              variant={customerMembership.customer_consent_granted ? "outline" : "default"}
              onClick={() => void handleToggleConsent(!customerMembership.customer_consent_granted)}
            >
              {customerMembership.customer_consent_granted ? "Revoke Staff Access" : "Grant Staff Access"}
            </Button>
          </CardContent>
        </Card>
      )}

      {activeStaff && (
        <>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <Card>
              <CardContent className="p-4">
                <div className="text-xs text-slate-500">Org Customers</div>
                <div className="text-2xl font-bold mt-1">{metrics?.total_customers ?? 0}</div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <div className="text-xs text-slate-500">Chat Helpful Rate</div>
                <div className="text-2xl font-bold mt-1">
                  {metrics?.chat_positive_pct != null ? `${metrics.chat_positive_pct}%` : "N/A"}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <div className="text-xs text-slate-500">Move-in NPS</div>
                <div className="text-2xl font-bold mt-1">
                  {metrics?.nps_score != null ? metrics.nps_score : "N/A"}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <div className="text-xs text-slate-500">Open Human Tickets</div>
                <div className="text-2xl font-bold mt-1 text-rose-700">{metrics?.open_tickets ?? 0}</div>
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Palette className="h-4 w-4 text-indigo-600" />
                  White-Label Org Branding
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div>
                  <label className="block font-medium mb-1">Display Name</label>
                  <Input value={brandDisplayName} onChange={(e) => setBrandDisplayName(e.target.value)} />
                </div>
                <div className="flex items-center gap-3">
                  <div>
                    <label className="block font-medium mb-1">Brand Accent Color</label>
                    <input
                      type="color"
                      value={brandColor}
                      onChange={(e) => setBrandColor(e.target.value)}
                      className="h-9 w-16 rounded border border-slate-200"
                    />
                  </div>
                  <Button type="button" size="sm" onClick={() => void handleSaveBranding()} className="mt-5">
                    Save Branding
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <UserPlus className="h-4 w-4 text-indigo-600" />
                  Add Team Agent or Customer
                </CardTitle>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleInviteMember} className="flex flex-wrap gap-2 text-xs">
                  <Input
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="Registered user email"
                    className="flex-1 min-w-[200px]"
                  />
                  <select
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as "customer" | "agent")}
                    className="h-9 rounded border border-slate-200 bg-white px-2"
                  >
                    <option value="customer">Customer</option>
                    <option value="agent">Agent</option>
                  </select>
                  <Button type="submit" size="sm">Add Member</Button>
                </form>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Users className="h-4 w-4 text-indigo-600" />
                Customer Queue ({customers.length})
              </CardTitle>
              <CardDescription>
                Staff can inspect shortlists and assist with drafts only for customers who granted consent.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              {customers.length === 0 ? (
                <div className="text-slate-500">No customers assigned to your organization yet.</div>
              ) : (
                customers.map((c) => (
                  <div key={c.customer_id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-3">
                    <div>
                      <div className="font-semibold text-slate-900">{c.name} ({c.email})</div>
                      <div className="text-slate-500">
                        City: {c.destination_city} · Shortlisted: {c.shortlist_count} · Pending drafts: {c.pending_drafts}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge className={c.consent_granted ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-slate-100 text-slate-600"}>
                        {c.consent_granted ? "Consent Granted" : "No Consent"}
                      </Badge>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!c.consent_granted}
                        onClick={() => void handleInspectCustomer(c.customer_id)}
                      >
                        Inspect Shortlist
                      </Button>
                    </div>
                  </div>
                ))
              )}

              {selectedWorkspace && (
                <div className="mt-4 rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 space-y-3">
                  <div className="font-semibold text-indigo-950">
                    Workspace View: {selectedWorkspace.customer_name} ({selectedWorkspace.shortlisted.length} shortlisted)
                  </div>
                  {selectedWorkspace.drafts.map((d) => (
                    <div key={d.id} className="rounded-lg bg-white border border-slate-200 p-3 space-y-2">
                      <div className="flex justify-between font-medium">
                        <span>To: {d.recipient_name || "Contact"} ({d.channel})</span>
                        <Badge>{d.status}</Badge>
                      </div>
                      <Textarea value={d.draft_text} readOnly className="text-xs" />
                      <div className="flex gap-2">
                        <Button size="sm" onClick={() => void handleStaffDraftReview(selectedWorkspace.customer_id, d.id, true)}>
                          Approve & Dispatch on Behalf
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <LifeBuoy className="h-4 w-4 text-rose-600" />
              Human Escalation Queue ({tickets.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {tickets.length === 0 ? (
              <div className="text-slate-500">No escalated support tickets.</div>
            ) : (
              tickets.map((t) => (
                <div key={t.id} className="rounded-lg border border-slate-200 p-3 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">#{t.id} {t.subject}</span>
                    <Badge>{t.status}{t.agent_paused ? " · AI Paused" : ""}</Badge>
                  </div>
                  <p className="text-slate-600">{t.details}</p>
                  {activeStaff && t.status !== "resolved" && (
                    <Button size="sm" variant="outline" onClick={() => void handleResolveTicket(t.id)}>
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Resolve & Resume AI
                    </Button>
                  )}
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Post-Relocation NPS Survey</CardTitle>
            <CardDescription>How likely are you to recommend this relocation assistant? (0–10)</CardDescription>
          </CardHeader>
          <CardContent className="flex items-center gap-3 text-xs">
            <select
              value={npsScore}
              onChange={(e) => setNpsScore(e.target.value)}
              className="h-9 rounded border border-slate-200 bg-white px-3"
            >
              {Array.from({ length: 11 }, (_, n) => (
                <option key={n} value={String(n)}>
                  {n} / 10
                </option>
              ))}
            </select>
            <Button size="sm" onClick={() => void handleSubmitNps()}>Submit NPS Rating</Button>
          </CardContent>
        </Card>
      </div>

      {activeStaff && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">API Cost & Usage Metering (Google Maps / Anthropic)</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            {Object.keys(usageStats).length === 0 ? (
              <div className="text-slate-500">No metered live API calls recorded for this organization yet.</div>
            ) : (
              Object.entries(usageStats).map(([provider, stat]) => (
                <div key={provider} className="rounded-lg border border-slate-200 p-3 flex justify-between">
                  <span className="font-semibold capitalize">{provider.replace("_", " ")}</span>
                  <span>{stat.calls} call(s) · est. ₹{stat.estimated_cost_inr}</span>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      <Card className="border-slate-200">
        <CardHeader>
          <CardTitle className="text-base">Privacy & DPDP Data Controls</CardTitle>
          <CardDescription>
            Download a machine-readable JSON copy of all personal listings, approvals, and agreements, or permanently delete your account.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-3">
          <Button size="sm" variant="outline" onClick={() => void handleExportMyData()}>
            <Download className="h-3.5 w-3.5" />
            Export My Data (JSON)
          </Button>
          <Button size="sm" variant="destructive" onClick={() => void handleDeleteMyAccount()}>
            <Trash2 className="h-3.5 w-3.5" />
            Delete My Account & Data
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
