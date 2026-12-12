const BASE_URL = process.env.FLATHUNT_API_URL || "http://127.0.0.1:8000";

export async function callBackend<T>(
  path: string,
  options: { method?: string; body?: unknown; authToken?: string } = {}
): Promise<T | null> {
  const token = (options.authToken || process.env.FLATHUNT_API_KEY || "").trim();
  if (!token) {
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    };
    const res = await fetch(`${BASE_URL}${path}`, {
      method: options.method || "GET",
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function extractSessionToken(ctx: unknown): string {
  if (!ctx || typeof ctx !== "object") return "";
  const record = ctx as Record<string, unknown>;
  const metadata = (record.metadata || record.session || {}) as Record<string, unknown>;
  const token =
    metadata.authToken ||
    metadata.accessToken ||
    metadata.token ||
    record.authToken ||
    "";
  return typeof token === "string" ? token.trim() : "";
}

export function deterministicRentalCost(input: {
  monthly_rent: number;
  deposit?: number;
  deposit_months?: number;
  maintenance?: number;
  maintenance_specified?: boolean;
  brokerage?: number;
  painting_deduction_months?: number;
  lock_in_months?: number;
  lease_months?: number;
  monthly_utilities?: number;
  moving_cost?: number;
  monthly_commute_cost?: number;
  flatmate_count?: number;
  flatmate_joins_month?: number;
}) {
  const leaseMonths = Math.max(1, Math.min(60, input.lease_months ?? 11));
  const flatmates = Math.max(1, Math.min(6, input.flatmate_count ?? 1));
  const joinMonth = Math.max(1, Math.min(leaseMonths + 1, input.flatmate_joins_month ?? 1));
  const rent = Math.max(0, input.monthly_rent || 0);
  const unknownFields: string[] = [];
  const notes: string[] = [];

  if (rent <= 0) {
    unknownFields.push("monthly_rent");
    return {
      lease_months: leaseMonths,
      monthly_rent: null,
      security_deposit: null,
      brokerage: null,
      monthly_maintenance: null,
      maintenance_unknown: true,
      initial_payment: null,
      refundable_deposit: null,
      non_refundable_costs: null,
      potential_exit_deductions: null,
      total_lease_cost: null,
      total_11_month_cost: null,
      effective_monthly_expense: null,
      monthly_commute_cost: input.monthly_commute_cost ?? null,
      flatmate_breakdown: null,
      unknown_fields: ["monthly_rent", "security_deposit", "maintenance", "brokerage"],
      notes: ["Monthly rent must be greater than zero to compute lease cost."],
    };
  }

  let deposit: number | null = input.deposit !== undefined ? Math.max(0, input.deposit) : null;
  if (deposit === null && input.deposit_months !== undefined) {
    deposit = Math.round(rent * Math.max(0, input.deposit_months));
  }
  if (deposit === null) {
    unknownFields.push("security_deposit");
    notes.push("Security deposit not specified; excluded from upfront cash sum.");
  }

  const maintKnown = input.maintenance_specified !== false && input.maintenance !== undefined;
  const maint = maintKnown ? (input.maintenance ?? 0) : null;
  if (!maintKnown) {
    unknownFields.push("maintenance");
    notes.push("Maintenance is unspecified ('as applicable' or omitted). Actual monthly outflow will be higher.");
  }

  const brokerage = input.brokerage ?? null;
  if (brokerage === null) {
    unknownFields.push("brokerage");
    notes.push("Brokerage is unknown; treated as ₹0 in known-cost subtotal.");
  }

  const exitDeduction =
    input.painting_deduction_months !== undefined
      ? Math.round(rent * input.painting_deduction_months)
      : null;
  if (exitDeduction === null) {
    unknownFields.push("painting_deduction");
    notes.push("Exit painting deduction clause is not stated.");
  }

  const moving = input.moving_cost ?? 0;
  const utilities = input.monthly_utilities ?? 0;
  const commute = input.monthly_commute_cost ?? 0;

  const initialPayment = Math.round(rent + (deposit ?? 0) + (brokerage ?? 0) + (maint ?? 0) + moving);
  const refundableDeposit =
    deposit !== null ? Math.max(0, deposit - (exitDeduction ?? 0)) : null;
  const nonRefundableCosts = Math.round(
    (brokerage ?? 0) + (exitDeduction ?? 0) + (maint ?? 0) * leaseMonths + utilities * leaseMonths + moving + commute * leaseMonths
  );
  const totalLeaseCost = Math.round(rent * leaseMonths + nonRefundableCosts);

  if (deposit !== null && rent > 0 && deposit / rent > 6) {
    notes.push(`High deposit alert: ${(deposit / rent).toFixed(1)} months' rent ties up heavy upfront cash.`);
  }
  if (input.lock_in_months !== undefined && input.lock_in_months >= leaseMonths) {
    notes.push(`Strict ${input.lock_in_months}-month lock-in limits flexibility across the full ${leaseMonths}-month term.`);
  }

  const recurringShared = rent + (maint ?? 0) + utilities;
  const soloMonths = Math.max(0, Math.min(leaseMonths, joinMonth - 1));
  const sharedMonths = leaseMonths - soloMonths;
  const oneTimeNonRef = (brokerage ?? 0) + (exitDeduction ?? 0) + moving;
  const primaryLeaseShare = Math.round(
    soloMonths * recurringShared + sharedMonths * (recurringShared / flatmates) + oneTimeNonRef / flatmates + commute * leaseMonths
  );

  return {
    lease_months: leaseMonths,
    monthly_rent: rent,
    security_deposit: deposit,
    brokerage,
    monthly_maintenance: maint,
    maintenance_unknown: !maintKnown,
    initial_payment: initialPayment,
    refundable_deposit: refundableDeposit,
    non_refundable_costs: nonRefundableCosts,
    potential_exit_deductions: exitDeduction,
    total_lease_cost: totalLeaseCost,
    total_11_month_cost: leaseMonths === 11 ? totalLeaseCost : Math.round((totalLeaseCost / leaseMonths) * 11),
    effective_monthly_expense: Math.round((totalLeaseCost / leaseMonths) * 100) / 100,
    monthly_commute_cost: input.monthly_commute_cost ?? null,
    flatmate_breakdown: {
      flatmate_count: flatmates,
      flatmate_joins_month: joinMonth,
      solo_months: soloMonths,
      shared_months: sharedMonths,
      month_1_out_of_pocket: Math.round(initialPayment + utilities),
      post_join_monthly_per_person: Math.round((recurringShared / flatmates + commute) * 100) / 100,
      upfront_split_per_person: Math.round((initialPayment / flatmates) * 100) / 100,
      total_lease_per_person: primaryLeaseShare,
      effective_monthly_per_person: Math.round((primaryLeaseShare / leaseMonths) * 100) / 100,
    },
    unknown_fields: unknownFields,
    notes,
  };
}
