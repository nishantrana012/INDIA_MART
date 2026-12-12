export interface OfflineListingInput {
  code?: string;
  title?: string;
  bhk?: string;
  monthly_rent?: number;
  deposit?: number | null;
  deposit_months?: number | null;
  maintenance?: number | null;
  maintenance_specified?: boolean;
  brokerage?: number | null;
  locality?: string;
  city?: string;
  distance_to_office_km?: number | null;
  claimed_commute_text?: string | null;
  source?: string;
  contact_type?: string;
  description?: string;
  posted_days_ago?: number | null;
  availability_text?: string | null;
  lock_in_months?: number | null;
  notice_period_months?: number | null;
  painting_deduction_months?: number | null;
  restrictions?: string[];
  token_demanded?: number | null;
  photo_group?: string | null;
  image_url?: string | null;
}

const RESTRICTION_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\bno\s+bachelors?\b|\bfamily\s+(only|preferred)\b/i, label: "No bachelors / family preferred" },
  { re: /\bveg(?:etarian)?\s+only\b/i, label: "Vegetarian tenants only" },
  { re: /\bno\s+pets?\b/i, label: "No pets" },
  { re: /\bfemale\s+only\b|\bgirls?\s+only\b/i, label: "Female tenants only" },
];

export function offlineUserProfileGuidance() {
  return {
    mode: "standalone_offline",
    profile_loaded: false,
    note:
      "No live FlatHunt backend session is attached. Check the user's current conversation for origin city, target city, office location, monthly budget, preferred BHK, lease duration, and flatmate move-in schedule — and ask briefly for any missing constraints instead of assuming defaults.",
  };
}

function parseIndianCurrency(text: string): number | undefined {
  const cleaned = text.toLowerCase().replace(/₹/g, " ").replace(/\b(?:rs\.?|inr)\b/g, " ").trim();
  const lakh = cleaned.match(/(\d+(?:\.\d+)?)\s*(?:lakhs?|lacs?|l)\b/);
  if (lakh) return Math.round(Number(lakh[1]) * 100000);
  const k = cleaned.match(/(\d+(?:,\d+)*(?:\.\d+)?)\s*k\b/);
  if (k) return Math.round(Number(k[1].replace(/,/g, "")) * 1000);
  const num = cleaned.match(/\b(\d{1,3}(?:,\d{2,3})+|\d{3,8})(?:\.\d+)?\b/);
  if (num) return Math.round(Number(num[1].replace(/,/g, "")));
  return undefined;
}

export function offlineAnalyseListings(input: {
  listings?: OfflineListingInput[];
  raw_text?: string;
  budget?: number;
}) {
  const budget = input.budget ?? 30000;
  let items: OfflineListingInput[] = input.listings ? [...input.listings] : [];

  if (items.length === 0 && input.raw_text?.trim()) {
    const blocks = input.raw_text
      .split(/\n{2,}|(?=^(?:Listing\s+)?[A-Z]\b[.):\s])/im)
      .map((s) => s.trim())
      .filter(Boolean);

    items = blocks.map((block, idx) => {
      const codeMatch = block.match(/^(?:Listing\s+)?([A-Z])\b[.):\s]/i);
      const rentSnippet =
        block.match(/\brent\s*[:=-]?\s*(?:₹|rs\.?|inr)?\s*(\d+(?:,\d+)*(?:\.\d+)?\s*(?:lakhs?|lacs?|l|k)?)/i) ||
        block.match(/(?:₹|rs\.?|inr)\s*(\d+(?:,\d+)*(?:\.\d+)?\s*(?:lakhs?|lacs?|l|k)?)/i);
      const depMonthsMatch = block.match(/deposit\s+(\d+)\s*months?/i);
      const ageMatch = block.match(/(\d+)\s*days?\s*ago/i);
      const distMatch = block.match(/([\d.]+)\s*km/i);
      const tokenMatch = block.match(/token[^₹\d\n]{0,20}(?:₹|rs\.?|inr)?\s*(\d+(?:,\d+)*(?:\.\d+)?\s*(?:k|l|lakhs?)?)/i);
      const bhkMatch = block.match(/\b([1-4]\s*BHK)\b/i);

      return {
        code: codeMatch ? codeMatch[1].toUpperCase() : `L${idx + 1}`,
        title: block.split("\n")[0].slice(0, 70),
        bhk: bhkMatch ? bhkMatch[1].toUpperCase().replace(/\s+/, "") : "Unknown",
        monthly_rent: rentSnippet ? parseIndianCurrency(rentSnippet[1]) : undefined,
        deposit_months: depMonthsMatch ? Number(depMonthsMatch[1]) : undefined,
        maintenance_specified: !/as\s+applicable/i.test(block),
        posted_days_ago: ageMatch ? Number(ageMatch[1]) : undefined,
        distance_to_office_km: distMatch ? Number(distMatch[1]) : undefined,
        token_demanded: tokenMatch ? parseIndianCurrency(tokenMatch[1]) ?? 10000 : /token/i.test(block) ? 10000 : 0,
        description: block,
      };
    });
  }

  const analysed = items.map((item, idx) => {
    const desc = `${item.title || ""} ${item.description || ""} ${item.claimed_commute_text || ""}`.trim();
    const flags: string[] = [];
    const warnings: string[] = [];
    const missing: string[] = [];
    let score = 82;

    const rent = item.monthly_rent ?? null;
    if (rent !== null && rent > budget) {
      warnings.push(`Rent ₹${rent.toLocaleString("en-IN")} exceeds ₹${budget.toLocaleString("en-IN")} budget.`);
      score -= 12;
    }

    const depMonths =
      item.deposit_months ??
      (item.deposit && rent && rent > 0 ? Math.round((item.deposit / rent) * 10) / 10 : null);
    if (depMonths !== null && depMonths > 6) {
      flags.push(`High upfront deposit (${depMonths} months' rent)`);
      score -= 16;
    } else if (depMonths === null && !item.deposit) {
      missing.push("security_deposit");
    }

    if (item.maintenance_specified === false || /as\s+applicable/i.test(desc)) {
      flags.push("Unspecified maintenance ('as applicable' — clarify exact figure)");
      missing.push("maintenance");
      score -= 8;
    }

    if (/\bone\s+owner\b/i.test(desc) && ((item.brokerage ?? 0) > 0 || /brokerage/i.test(desc))) {
      flags.push("Claims 'owner flat' while charging brokerage — likely broker-posted");
      score -= 18;
    }

    if ((item.posted_days_ago ?? 0) >= 30) {
      flags.push(`Stale listing (${item.posted_days_ago} days old)`);
      score -= 15;
    }

    if ((item.token_demanded ?? 0) > 0 || /\btoken\b|\bblock\s+it\s+today\b/i.test(desc)) {
      flags.push("TOKEN PRESSURE ALERT: Never pay before in-person visit + owner KYC");
      score -= 25;
    }

    const restrictions = [...(item.restrictions || [])];
    for (const rp of RESTRICTION_PATTERNS) {
      if (rp.re.test(desc) && !restrictions.includes(rp.label)) {
        restrictions.push(rp.label);
      }
    }
    if (restrictions.length > 0) {
      warnings.push(
        `Restrictions noted (${restrictions.join("; ")}) — kept in list with explicit warning; verify flexibility directly.`
      );
      score -= 6;
    }

    if (item.claimed_commute_text && /10\s*min/i.test(item.claimed_commute_text) && (item.distance_to_office_km ?? 0) >= 5) {
      flags.push(
        `Commute claim mismatch: '${item.claimed_commute_text}' is unrealistic for ${item.distance_to_office_km} km across peak junctions`
      );
      score -= 12;
    }

    const boundedScore = Math.max(10, Math.min(98, score));
    const riskLevel =
      (item.token_demanded ?? 0) > 0 || flags.length >= 2
        ? "HIGH"
        : flags.length === 1 || warnings.length > 0
          ? "MEDIUM"
          : missing.length > 1
            ? "UNKNOWN"
            : "LOW";

    return {
      code: item.code || `L${idx + 1}`,
      title: item.title || "Untitled Listing",
      bhk: item.bhk || "Unknown",
      monthly_rent: rent,
      risk_level: riskLevel,
      suitability_score: boundedScore,
      flags,
      warnings,
      restrictions,
      missing_details: missing,
    };
  });

  return {
    mode: "standalone_offline",
    analysed_count: analysed.length,
    properties: analysed.sort((a, b) => b.suitability_score - a.suitability_score),
    note: "Analysed deterministically in standalone Eve mode (start FastAPI backend for ImageHash photo comparison and database persistence).",
  };
}

function tokenSet(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2)
  );
}

export function offlineDetectDuplicates(listings: OfflineListingInput[]) {
  const groups: Array<{
    codes: string[];
    reason: string;
    similarity: number;
    owner_claim_conflict: boolean;
  }> = [];

  for (let i = 0; i < listings.length; i++) {
    for (let j = i + 1; j < listings.length; j++) {
      const a = listings[i];
      const b = listings[j];
      const samePhoto =
        (a.photo_group && b.photo_group && a.photo_group === b.photo_group) ||
        (a.image_url && b.image_url && a.image_url === b.image_url);
      const setA = tokenSet(`${a.title || ""} ${a.description || ""} ${a.locality || ""}`);
      const setB = tokenSet(`${b.title || ""} ${b.description || ""} ${b.locality || ""}`);
      const intersection = [...setA].filter((x) => setB.has(x)).length;
      const union = new Set([...setA, ...setB]).size || 1;
      const jaccard = intersection / union;

      if (samePhoto || jaccard >= 0.45) {
        groups.push({
          codes: [a.code || `L${i + 1}`, b.code || `L${j + 1}`],
          reason: samePhoto
            ? "Identical photo group/hash detected across different postings."
            : `High text overlap (${Math.round(jaccard * 100)}%).`,
          similarity: samePhoto ? 1 : Math.round(jaccard * 100) / 100,
          owner_claim_conflict:
            (a.contact_type !== b.contact_type) || Boolean((a.brokerage ?? 0) !== (b.brokerage ?? 0)),
        });
      }
    }
  }

  return {
    mode: "standalone_offline",
    duplicate_groups: groups,
    total_listings_checked: listings.length,
    note: "Identical photos indicate both listings show the same unit, NOT which poster is genuine. Verify original electricity bill/tax receipt and owner ID in person before paying.",
  };
}

export function offlineExtractAgreementClauses(rawText: string) {
  const clauses: Array<{
    category: string;
    original_clause: string;
    plain_explanation: string;
    risk_level: "LOW" | "MEDIUM" | "HIGH";
    suggested_negotiation_wording: string;
  }> = [];

  const text = rawText.trim();
  if (!text) {
    return {
      mode: "standalone_offline",
      overall_risk: "UNKNOWN",
      legal_disclaimer: "FlatHunt AI is an informational assistant, not a lawyer. Consult a legal professional before signing.",
      clauses: [],
      questions_for_landlord: [],
    };
  }

  const lockInMatch = text.match(/(\d+)\s*[- ]?month[s]?\s+lock[- ]?in/i);
  const termMatch = text.match(/(\d+)\s*[- ]?month[s]?\s+(?:agreement|lease|term)/i);
  const noticeMatch = text.match(/(\d+)\s*[- ]?month[s]?\s+notice/i);
  const hikeMatch = text.match(/revise\s+rent\s+by\s+(\d+\s*(?:%|percent))|(\d+\s*(?:%|percent))\s+(?:rent\s+)?(?:hike|increase|escalation)(?:\s+after\s+(\d+)\s*months?)?/i);
  const paintMatch = text.match(/(\d+|two|one)\s*month[s]?['’]?\s*(?:rent\s+)?(?:deducted\s+)?for\s+painting/i);

  const lockInMonths = lockInMatch ? Number(lockInMatch[1]) : null;
  const leaseMonths = termMatch ? Number(termMatch[1]) : 11;

  if (lockInMatch && noticeMatch && lockInMonths && lockInMonths >= leaseMonths) {
    clauses.push({
      category: "lock_in_notice_contradiction",
      original_clause: `${lockInMatch[0]} paired with ${noticeMatch[0]} (across ${leaseMonths}-month term)`,
      plain_explanation:
        "Because the lock-in covers the entire agreement period, the 1-month notice clause gives you zero penalty-free exit window before lease end.",
      risk_level: "HIGH",
      suggested_negotiation_wording:
        "Limit lock-in to the first 6 months only, with 1-month mutual written notice applicable from Month 7 onwards.",
    });
  } else if (lockInMatch) {
    clauses.push({
      category: "lock_in",
      original_clause: lockInMatch[0],
      plain_explanation: "Minimum stay commitment before you can give penalty-free notice.",
      risk_level: lockInMonths && lockInMonths > 6 ? "MEDIUM" : "LOW",
      suggested_negotiation_wording: "Ensure lock-in applies mutually (landlord also cannot ask tenant to vacate during lock-in).",
    });
  }

  if (hikeMatch) {
    clauses.push({
      category: "rent_escalation",
      original_clause: hikeMatch[0],
      plain_explanation: "Allows landlord to raise rent mid-lease before the 11-month agreement ends.",
      risk_level: "HIGH",
      suggested_negotiation_wording:
        "Keep monthly rent fixed for the full 11-month term; any 5–7% escalation should apply only upon mutual renewal.",
    });
  }

  if (paintMatch) {
    const rawPaint = paintMatch[1].toLowerCase();
    const paintMonths = rawPaint === "two" ? 2 : rawPaint === "one" ? 1 : Number(rawPaint);
    clauses.push({
      category: "painting_deduction",
      original_clause: paintMatch[0],
      plain_explanation: `Flat ${paintMonths}-month rent deduction regardless of actual wall condition or wear and tear.`,
      risk_level: paintMonths >= 2 ? "HIGH" : "MEDIUM",
      suggested_negotiation_wording:
        "Replace flat multi-month deduction with actual painting invoice on exit (capped at maximum 1 month's rent), excluding normal wear and tear.",
    });
  }

  if (/as\s+applicable/i.test(text) || !/maintenance\s+(?:is|of)\s+₹?\d+/i.test(text)) {
    clauses.push({
      category: "maintenance_ambiguity",
      original_clause: "Maintenance unspecified or 'as applicable'",
      plain_explanation: "Exact monthly society/CAM fee is missing, risking unexpected ₹3,000–₹6,000/month bills.",
      risk_level: "MEDIUM",
      suggested_negotiation_wording: "Specify the exact monthly maintenance figure in rupees and confirm RWA/society inclusion.",
    });
  }

  const highCount = clauses.filter((c) => c.risk_level === "HIGH").length;
  const medCount = clauses.filter((c) => c.risk_level === "MEDIUM").length;
  const overallRisk =
    highCount > 0 ? "HIGH" : medCount > 0 ? "MEDIUM" : clauses.length === 0 ? "UNKNOWN" : "LOW";

  return {
    mode: "standalone_offline",
    overall_risk: overallRisk,
    legal_disclaimer:
      "FlatHunt AI is an informational assistant, not a lawyer. Please verify final lease terms with qualified legal counsel before signing.",
    clauses,
    questions_for_landlord: clauses.map((c) => c.suggested_negotiation_wording),
  };
}

export function offlineCalculateCommute(input: {
  distance_km?: number;
  claimed_minutes?: number;
  locality?: string;
  office_name?: string;
}) {
  const km = Math.max(0, input.distance_km ?? 7);
  // Conservative Indian metro rush-hour speed heuristic when live Google Routes API is offline
  const morningMin = Math.max(2, Math.round(km * 5.8 + 4));
  const morningMax = Math.max(morningMin + 2, Math.round(km * 7.2 + 8));
  const offPeak = Math.max(2, Math.round(km * 2.8 + 4));
  const impliedSpeed =
    input.claimed_minutes !== undefined && input.claimed_minutes > 0 && km > 0
      ? Math.round(km / (input.claimed_minutes / 60))
      : null;
  const gap =
    impliedSpeed !== null
      ? `Listing claims ~${input.claimed_minutes} mins, which assumes unrealistically empty roads (~${impliedSpeed} km/h) vs realistic ${morningMin}–${morningMax} mins peak window across city junctions.`
      : undefined;

  return {
    mode: "standalone_offline",
    live_routes_status: "unavailable_offline_no_google_routes_key",
    locality: input.locality || "Target property",
    office_name: input.office_name || "Office / Tech Park",
    distance_km: km,
    estimated_bands_minutes: {
      morning_peak_drive: `${morningMin}-${morningMax} mins (estimated band; live traffic unavailable offline)`,
      evening_peak_drive: `${morningMin + 3}-${morningMax + 5} mins (estimated band)`,
      two_wheeler_peak: `${Math.round(morningMin * 0.72)}-${Math.round(morningMax * 0.75)} mins`,
      off_peak_drive: `${offPeak}-${offPeak + 6} mins`,
    },
    claim_reality_check: gap,
    estimated_monthly_commute_inr: Math.round(km * 2 * 22 * 12),
    note: "Live Google Maps traffic numbers are unavailable offline; these are conservative congestion range estimates.",
  };
}

export function offlineGenerateVisitSchedule(listings: OfflineListingInput[], maxProperties = 6) {
  const picked = listings.slice(0, Math.min(6, Math.max(1, maxProperties)));
  const satSlots = ["10:00 AM - 10:45 AM", "11:15 AM - 12:00 PM", "02:30 PM - 03:15 PM"];
  const sunSlots = ["10:00 AM - 10:45 AM", "11:15 AM - 12:00 PM", "02:30 PM - 03:15 PM"];

  const makeSlot = (item: OfflineListingInput, day: "Saturday" | "Sunday", idx: number, time: string) => ({
    day_label: day,
    slot_order: idx + 1,
    time_window: time,
    code: item.code || `L${idx + 1}`,
    title: item.title || "Property Visit",
    locality: item.locality || "Target area",
    inspection_checklist: [
      "Check mobile signal (all rooms/balcony) & broadband fiber availability",
      "Test bathroom water pressure, geyser, and under-sink dampness",
      "Verify Cauvery/municipal + borewell water & DG power backup coverage",
      "Verify original electricity bill / khata + owner Aadhaar match",
    ],
    questions_to_ask: [
      "Exact monthly maintenance & whether DG backup/water tanker charges are extra",
      "Written guest/bachelor/curfew rules & lock-in + mutual notice policy",
      "Confirmation that zero token is paid before checking agreement draft",
    ],
  });

  const mid = Math.ceil(picked.length / 2);
  return {
    mode: "standalone_offline",
    selected_count: picked.length,
    saturday: picked.slice(0, mid).map((p, i) => makeSlot(p, "Saturday", i, satSlots[i] || "04:00 PM - 04:45 PM")),
    sunday: picked.slice(mid).map((p, i) => makeSlot(p, "Sunday", i, sunSlots[i] || "04:00 PM - 04:45 PM")),
    note: "Clustered offline weekend schedule capped at 6 visits with 30-min travel buffers.",
  };
}
