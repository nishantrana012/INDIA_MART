"use client";

import React, { useEffect, useState } from "react";
import { AlertTriangle, Check, Copy, LifeBuoy, Paperclip, Send, ShieldAlert, Sparkles, ThumbsDown, ThumbsUp } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";
import { apiFetch } from "@/lib/api";
import { formatINR, riskBadgeStyles } from "@/lib/utils";
import type { RiskLevel } from "@/types";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  agents_invoked?: string[];
  mode?: string;
  requires_approval?: boolean;
  approval_id?: number;
  cards?: Array<Record<string, unknown>>;
}

const SUGGESTED_PROMPTS = [
  "Find the cleanest flats under my budget",
  "Compare my top two listings and tell me what the broker is hiding",
  "Broker is demanding a token today — what should I do?",
  "Analyse my latest rental agreement PDF.",
  "Prepare my weekend visit plan.",
  "Draft a verification reply to this broker.",
];

function renderFormattedText(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export default function ChatPage() {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      role: "assistant",
      text: "Hello — I am **FlatHunt AI**, your tenant-first relocation assistant. Ask me to shortlist from your uploaded flats, compare your top listings, analyse a rental agreement PDF, plan weekend visits, or handle broker token pressure.",
      agents_invoked: ["Main Orchestrator"],
      mode: "ready",
    },
  ]);
  const [input, setInput] = useState("");
  const [language, setLanguage] = useState<string>("English");

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch<{
          messages: Array<{ id: number; role: "user" | "assistant"; content: string }>;
        }>("/api/chat/history");
        if (!cancelled && res.messages.length > 0) {
          setMessages(
            res.messages.map((m) => ({
              id: `hist-${m.id}`,
              role: m.role,
              text: m.content,
            }))
          );
        }
      } catch {
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  const [sending, setSending] = useState(false);
  const [editableDraft, setEditableDraft] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [approvalDone, setApprovalDone] = useState<Record<number, string>>({});
  const [votes, setVotes] = useState<Record<string, number>>({});
  const [escalationStatus, setEscalationStatus] = useState<string | null>(null);

  const msgSeqRef = React.useRef(1);
  const nextId = (prefix: string) => {
    msgSeqRef.current += 1;
    return `${prefix}-${msgSeqRef.current}`;
  };

  const sendPrompt = async (promptText: string) => {
    if (!promptText.trim() || sending) return;
    const userMsg: ChatMessage = { id: nextId("u"), role: "user", text: promptText };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setSending(true);
    try {
      const res = await apiFetch<{
        reply: string;
        agents_invoked: string[];
        cards: Array<Record<string, unknown>>;
        requires_approval: boolean;
        approval_payload?: { approval_id?: number; draft_reply?: string };
        mode: string;
      }>("/api/chat", {
        method: "POST",
        body: JSON.stringify({ message: promptText, language }),
      });

      const msgId = nextId("a");
      if (res.approval_payload?.draft_reply) {
        setEditableDraft((prev) => ({ ...prev, [msgId]: res.approval_payload!.draft_reply! }));
      }

      setMessages((prev) => [
        ...prev,
        {
          id: msgId,
          role: "assistant",
          text: res.reply,
          agents_invoked: res.agents_invoked,
          cards: res.cards,
          requires_approval: res.requires_approval,
          approval_id: res.approval_payload?.approval_id,
          mode: res.mode,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleFileInChat = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSending(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      if (file.name.toLowerCase().endsWith(".pdf")) {
        const res = await apiFetch<{ agreement: { title: string; overall_risk: string; summary: string; clauses: unknown[] } }>(
          "/api/agreements/upload",
          { method: "POST", body: fd }
        );
        setMessages((prev) => [
          ...prev,
          { id: nextId("u"), role: "user", text: `Uploaded agreement PDF: ${file.name}` },
          {
            id: nextId("a"),
            role: "assistant",
            text: `Analysed **${res.agreement.title}** (Risk: **${res.agreement.overall_risk}**): ${res.agreement.summary}`,
            agents_invoked: ["Agreement Reader Agent"],
            cards: [{ type: "agreement_analysis", ...res.agreement }],
          },
        ]);
      } else {
        const res = await apiFetch<{ created_count: number }>("/api/listings/upload", {
          method: "POST",
          body: fd,
        });
        setMessages((prev) => [
          ...prev,
          { id: nextId("u"), role: "user", text: `Uploaded listings file: ${file.name}` },
          {
            id: nextId("a"),
            role: "assistant",
            text: `Imported and analysed **${res.created_count}** listing(s) from ${file.name}.`,
            agents_invoked: ["Listing Detective", "Financial Analysis Agent"],
          },
        ]);
      }
    } finally {
      setSending(false);
    }
  };

  const decideApproval = async (approvalId: number, decision: "approved" | "rejected", editedText?: string) => {
    try {
      await apiFetch("/api/approvals", {
        method: "POST",
        body: JSON.stringify({ approval_id: approvalId, decision, edited_text: editedText }),
      });
      setApprovalDone((prev) => ({ ...prev, [approvalId]: decision }));
    } catch (err) {
      setEscalationStatus(err instanceof Error ? err.message : "Failed to record approval decision.");
    }
  };

  const sendVote = async (msgId: string, score: number) => {
    setVotes((prev) => ({ ...prev, [msgId]: score }));
    try {
      await apiFetch("/api/feedback", {
        method: "POST",
        body: JSON.stringify({ metric_type: "chat_vote", score, reference_id: msgId }),
      });
    } catch {
      // Ignore non-blocking telemetry error
    }
  };

  const escalateToHuman = async () => {
    try {
      const res = await apiFetch<{ ticket_id: number }>("/api/support/escalate", {
        method: "POST",
        body: JSON.stringify({
          subject: "Customer requested human specialist from AI Chat",
          details: "Escalated directly via Talk to a Human button for dispute or broker verification assistance.",
        }),
      });
      setEscalationStatus(`Ticket #${res.ticket_id} opened. Automated AI replies are paused until resolved.`);
    } catch (err) {
      setEscalationStatus(err instanceof Error ? err.message : "Failed to escalate to human specialist.");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">AI Chat Assistant</h1>
          <p className="text-sm text-slate-500 mt-1">
            Main Orchestrator routing to Listing Detective, Agreement Reader, Finance, Commute & Visit Planner.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => void escalateToHuman()}>
            <LifeBuoy className="h-3.5 w-3.5 text-rose-600" />
            Talk to a Human
          </Button>
          <span className="text-xs text-slate-500">Reply Language:</span>
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium"
          >
            <option value="English">English</option>
            <option value="Hindi">Hindi</option>
            <option value="Kannada">Kannada</option>
            <option value="Tamil">Tamil</option>
            <option value="Telugu">Telugu</option>
            <option value="Marathi">Marathi</option>
            <option value="Malayalam">Malayalam</option>
          </select>
        </div>
      </div>

      {escalationStatus && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-medium text-rose-900">
          {escalationStatus}
        </div>
      )}

      {/* Quick Prompts */}
      <div className="flex flex-wrap gap-2">
        {SUGGESTED_PROMPTS.map((p) => (
          <button
            key={p}
            onClick={() => sendPrompt(p)}
            className="text-xs rounded-full border border-slate-200 bg-white px-3 py-1.5 text-slate-700 hover:bg-indigo-50 hover:border-indigo-200 hover:text-indigo-700 transition-colors cursor-pointer"
          >
            {p}
          </button>
        ))}
      </div>

      {/* Conversation Feed */}
      <Card className="min-h-[460px] flex flex-col">
        <CardContent className="p-4 sm:p-6 flex-1 space-y-4 overflow-y-auto max-h-[62vh]">
          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex flex-col ${m.role === "user" ? "items-end" : "items-start"}`}
            >
              <div
                className={`max-w-3xl rounded-2xl px-4 py-3 text-sm whitespace-pre-wrap ${
                  m.role === "user"
                    ? "bg-indigo-600 text-white"
                    : "bg-slate-50 border border-slate-200 text-slate-800"
                }`}
              >
                {m.agents_invoked && (
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {m.agents_invoked.map((ag) => (
                      <Badge key={ag} className="bg-white border-slate-200 text-slate-600 text-[10px]">
                        <Sparkles className="h-2.5 w-2.5 mr-1 text-indigo-500" />
                        {ag}
                      </Badge>
                    ))}
                  </div>
                )}
                <div className="leading-relaxed">{renderFormattedText(m.text)}</div>

                {/* Rich Structured Cards */}
                {m.cards?.map((card, cIdx) => {
                  if (card.type === "payment_warning") {
                    const steps = (card.recommended_actions as string[]) || [];
                    const draft = editableDraft[m.id] ?? String(card.draft_reply || "");
                    return (
                      <div key={cIdx} className="mt-3 rounded-xl border border-rose-300 bg-rose-50 p-3.5 text-xs space-y-2.5">
                        <div className="flex items-center gap-2 font-bold text-rose-900">
                          <ShieldAlert className="h-4 w-4 text-rose-600" />
                          {String(card.title)}
                        </div>
                        <ul className="list-disc pl-4 text-rose-800 space-y-0.5">
                          {steps.map((s, idx) => (
                            <li key={idx}>{s}</li>
                          ))}
                        </ul>
                        <div className="pt-2 border-t border-rose-200">
                          <div className="font-semibold text-slate-900 mb-1">
                            Editable Reply (Requires Approval — Never Sent Automatically):
                          </div>
                          <Textarea
                            value={draft}
                            onChange={(e) => setEditableDraft((prev) => ({ ...prev, [m.id]: e.target.value }))}
                            className="bg-white text-xs"
                          />
                          <div className="flex flex-wrap items-center gap-2 mt-2">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                void navigator.clipboard.writeText(draft);
                                setCopiedId(m.id);
                                setTimeout(() => setCopiedId(null), 1500);
                              }}
                            >
                              {copiedId === m.id ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                              {copiedId === m.id ? "Copied" : "Copy Reply"}
                            </Button>
                            {m.approval_id && !approvalDone[m.approval_id] && (
                              <>
                                <Button
                                  size="sm"
                                  variant="destructive"
                                  onClick={() => decideApproval(m.approval_id!, "rejected")}
                                >
                                  <AlertTriangle className="h-3.5 w-3.5" />
                                  Block Payment & Log Refusal
                                </Button>
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => decideApproval(m.approval_id!, "approved", draft)}
                                >
                                  Approve Reply Only
                                </Button>
                              </>
                            )}
                            {m.approval_id && approvalDone[m.approval_id] && (
                              <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200">
                                Decision recorded: {approvalDone[m.approval_id]}
                              </Badge>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  }

                  if (card.type === "shortlist") {
                    const items = (card.items as Array<Record<string, unknown>>) || [];
                    return (
                      <div key={cIdx} className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {items.map((it) => (
                          <div key={String(it.code)} className="rounded-lg bg-white border border-slate-200 p-2.5 text-xs">
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-indigo-700">
                                [{String(it.code)}] {String(it.locality)}
                              </span>
                              <Badge className={riskBadgeStyles(String(it.risk_level) as RiskLevel)}>
                                {String(it.risk_level)}
                              </Badge>
                            </div>
                            <div className="text-slate-600 mt-1">
                              Rent {formatINR(Number(it.rent))} · Score {String(it.suitability_score)}/100
                            </div>
                          </div>
                        ))}
                      </div>
                    );
                  }

                  if (card.type === "comparison") {
                    const props = (card.properties as Array<Record<string, unknown>>) || [];
                    return (
                      <div key={cIdx} className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {props.map((pr) => (
                          <div key={String(pr.code)} className="rounded-lg bg-white border border-slate-200 p-3 text-xs space-y-1">
                            <div className="font-semibold text-slate-900">
                              [{String(pr.code)}] {String(pr.title)}
                            </div>
                            <div>Rent: {formatINR(Number(pr.rent))} · Upfront: {formatINR(Number(pr.upfront))}</div>
                            <div>11-Mo Total: {formatINR(Number(pr.cost_11m))}</div>
                            <Badge className={riskBadgeStyles(String(pr.risk_level) as RiskLevel)}>
                              {String(pr.risk_level)}
                            </Badge>
                          </div>
                        ))}
                      </div>
                    );
                  }

                  if (card.type === "message_draft") {
                    const draftText = editableDraft[m.id] ?? String(card.draft_text || "");
                    const apprId = typeof card.approval_id === "number" ? card.approval_id : m.approval_id;
                    return (
                      <div key={cIdx} className="mt-3 rounded-lg bg-white border border-slate-200 p-3 text-xs space-y-2">
                        <div className="font-semibold text-slate-900">
                          Draft Reply to {String(card.recipient)} (Human Approval Required)
                        </div>
                        {Boolean(card.fallback_notice) && (
                          <div className="rounded bg-amber-50 border border-amber-200 px-2 py-1 text-amber-800">
                            {String(card.fallback_notice)}
                          </div>
                        )}
                        <Textarea
                          value={draftText}
                          onChange={(e) => setEditableDraft((prev) => ({ ...prev, [m.id]: e.target.value }))}
                          className="text-xs"
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              void navigator.clipboard.writeText(draftText);
                              setCopiedId(m.id);
                              setTimeout(() => setCopiedId(null), 1500);
                            }}
                          >
                            {copiedId === m.id ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                            {copiedId === m.id ? "Copied" : "Copy Draft"}
                          </Button>
                          {apprId && !approvalDone[apprId] && (
                            <>
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => decideApproval(apprId, "approved", draftText)}
                              >
                                Approve & Send
                              </Button>
                              <Button
                                size="sm"
                                variant="destructive"
                                onClick={() => decideApproval(apprId, "rejected")}
                              >
                                Reject
                              </Button>
                            </>
                          )}
                          {apprId && approvalDone[apprId] && (
                            <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200">
                              Decision recorded: {approvalDone[apprId]}
                            </Badge>
                          )}
                        </div>
                      </div>
                    );
                  }

                  if (card.type === "financial_breakdown") {
                    return (
                      <div key={cIdx} className="mt-3 rounded-lg bg-white border border-slate-200 p-3 text-xs space-y-1.5">
                        <div className="font-semibold text-indigo-800">
                          [{String(card.code || "")}] {String(card.title || "True Lease Cost")}
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                          <div>Rent: <strong>{formatINR(Number(card.monthly_rent || 0))}</strong></div>
                          <div>Initial Cash: <strong>{formatINR(Number(card.initial_payment || 0))}</strong></div>
                          <div>11-Mo Total: <strong>{formatINR(Number(card.total_11_month_cost || 0))}</strong></div>
                          <div>Eff/mo: <strong>{formatINR(Number(card.effective_monthly_expense || 0))}</strong></div>
                        </div>
                      </div>
                    );
                  }

                  if (card.type === "agreement_analysis") {
                    const clauses = (card.clauses as Array<Record<string, unknown>>) || [];
                    return (
                      <div key={cIdx} className="mt-3 rounded-lg bg-white border border-slate-200 p-3 text-xs space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">{String(card.title || "Agreement Analysis")}</span>
                          <Badge className={riskBadgeStyles(String(card.overall_risk || "UNKNOWN") as RiskLevel)}>
                            {String(card.overall_risk || "UNKNOWN")} RISK
                          </Badge>
                        </div>
                        {clauses.slice(0, 3).map((cl, i) => (
                          <div key={i} className="rounded bg-slate-50 border border-slate-200 p-2">
                            <div className="font-medium text-slate-800">{String(cl.category)} ({String(cl.risk_level)})</div>
                            <div className="text-slate-600 mt-0.5">{String(cl.plain_explanation)}</div>
                          </div>
                        ))}
                        {Boolean(card.disclaimer) && (
                          <div className="text-[11px] text-slate-500 italic">{String(card.disclaimer)}</div>
                        )}
                      </div>
                    );
                  }

                  if (card.type === "visit_plan") {
                    const sat = (card.saturday as Array<Record<string, unknown>>) || [];
                    const sun = (card.sunday as Array<Record<string, unknown>>) || [];
                    return (
                      <div key={cIdx} className="mt-3 rounded-lg bg-white border border-slate-200 p-3 text-xs space-y-1.5">
                        <div className="font-semibold text-indigo-800">Weekend Visit Schedule</div>
                        <div>Saturday: {sat.map((s) => `[${String(s.code)}] ${String(s.start_time)}`).join(", ") || "None"}</div>
                        <div>Sunday: {sun.map((s) => `[${String(s.code)}] ${String(s.start_time)}`).join(", ") || "None"}</div>
                      </div>
                    );
                  }

                  if (card.type === "support_paused") {
                    return (
                      <div key={cIdx} className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                        AI replies paused for open Human Escalation Ticket #{String(card.ticket_id || "")}.
                      </div>
                    );
                  }

                  return null;
                })}

                {m.role === "assistant" && m.id !== "welcome" && (
                  <div className="flex items-center gap-2 mt-2 pt-2 border-t border-slate-200/70 text-[11px] text-slate-500">
                    <span>Helpful?</span>
                    <button
                      type="button"
                      onClick={() => void sendVote(m.id, 1)}
                      className={`p-1 rounded hover:bg-slate-200 cursor-pointer ${votes[m.id] === 1 ? "text-emerald-600" : ""}`}
                      aria-label="Thumbs up"
                    >
                      <ThumbsUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void sendVote(m.id, -1)}
                      className={`p-1 rounded hover:bg-slate-200 cursor-pointer ${votes[m.id] === -1 ? "text-rose-600" : ""}`}
                      aria-label="Thumbs down"
                    >
                      <ThumbsDown className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </CardContent>

        {/* Input Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendPrompt(input);
          }}
          className="border-t border-slate-200 p-3 flex items-center gap-2 bg-white rounded-b-xl"
        >
          <label className="p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer" title="Upload PDF or CSV">
            <Paperclip className="h-4 w-4" />
            <input type="file" accept=".pdf,.csv,.json" onChange={handleFileInChat} className="hidden" />
          </label>
          <Input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask FlatHunt AI about listings, deposits, agreements, commute, or broker messages..."
            disabled={sending}
          />
          <Button type="submit" disabled={sending || !input.trim()}>
            <Send className="h-4 w-4" />
            {sending ? "Thinking..." : "Send"}
          </Button>
        </form>
      </Card>
    </div>
  );
}
