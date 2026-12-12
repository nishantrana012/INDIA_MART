const BASE_URL = process.env.FLATHUNT_API_URL || "http://localhost:8000";

export async function callBackend<T>(
  path: string,
  options: { method?: string; body?: unknown; authToken?: string } = {}
): Promise<T | null> {
  const token = (options.authToken || "").trim();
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
  lease_months?: number;
}) {
  const leaseMonths = Math.max(1, Math.min(60, input.lease_months ?? 11));
  const rent = input.monthly_rent;
  const unknownFields: string[] = [];

  let deposit: number | null = input.deposit ?? null;
  if (deposit === null && input.deposit_months !== undefined) {
    deposit = Math.round(rent * input.deposit_months);
  }
  if (deposit === null) unknownFields.push("security_deposit");

  const maintKnown = input.maintenance_specified !== false && input.maintenance !== undefined;
  const maint = maintKnown ? (input.maintenance ?? 0) : null;
  if (!maintKnown) unknownFields.push("maintenance");

  const brokerage = input.brokerage ?? null;
  if (brokerage === null) unknownFields.push("brokerage");

  const exitDeduction =
    input.painting_deduction_months !== undefined
      ? Math.round(rent * input.painting_deduction_months)
      : null;
  if (exitDeduction === null) unknownFields.push("painting_deduction");

  const initialPayment = Math.round(rent + (deposit ?? 0) + (brokerage ?? 0) + (maint ?? 0));
  const refundableDeposit =
    deposit !== null ? Math.max(0, deposit - (exitDeduction ?? 0)) : null;
  const nonRefundableCosts = Math.round(
    (brokerage ?? 0) + (exitDeduction ?? 0) + (maint ?? 0) * leaseMonths
  );
  const totalLeaseCost = Math.round(rent * leaseMonths + nonRefundableCosts);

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
    unknown_fields: unknownFields,
  };
}
