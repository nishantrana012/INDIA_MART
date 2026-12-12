from typing import Any, Dict, List, Optional


def calculate_rental_cost(
    monthly_rent: Optional[float],
    deposit: Optional[float] = None,
    deposit_months: Optional[float] = None,
    maintenance: Optional[float] = None,
    maintenance_specified: bool = True,
    brokerage: Optional[float] = None,
    painting_deduction_months: Optional[float] = None,
    lock_in_months: Optional[int] = None,
    lease_months: int = 11,
    monthly_utilities: Optional[float] = None,
    moving_cost: Optional[float] = None,
    monthly_commute_cost: Optional[float] = None,
    flatmate_count: int = 1,
    flatmate_joins_month: int = 1,
) -> Dict[str, Any]:
    effective_lease_months = max(1, min(60, int(lease_months or 11)))
    effective_flatmates = max(1, min(6, int(flatmate_count or 1)))
    effective_join_month = max(1, min(effective_lease_months + 1, int(flatmate_joins_month or 1)))
    unknown_fields: List[str] = []
    notes: List[str] = []

    if monthly_rent is None or float(monthly_rent) <= 0:
        unknown_fields.append("monthly_rent")
        return {
            "lease_months": effective_lease_months,
            "monthly_rent": None,
            "security_deposit": None,
            "brokerage": None,
            "monthly_maintenance": None,
            "maintenance_unknown": True,
            "initial_payment": None,
            "refundable_deposit": None,
            "non_refundable_costs": None,
            "potential_exit_deductions": None,
            "total_lease_cost": None,
            "total_11_month_cost": None,
            "effective_monthly_expense": None,
            "monthly_commute_cost": monthly_commute_cost,
            "flatmate_breakdown": None,
            "unknown_fields": ["monthly_rent", "security_deposit", "maintenance", "brokerage"],
            "notes": ["Monthly rent is missing or non-positive; cannot compute lease cost."],
        }

    resolved_deposit: Optional[float] = None
    if deposit is not None:
        resolved_deposit = max(0.0, float(deposit))
    elif deposit_months is not None:
        resolved_deposit = round(float(monthly_rent) * max(0.0, float(deposit_months)), 2)
    else:
        unknown_fields.append("security_deposit")
        notes.append("Security deposit not specified; excluded from upfront cash sum.")

    maintenance_unknown = not maintenance_specified or maintenance is None
    resolved_maintenance: Optional[float] = None if maintenance_unknown else max(0.0, float(maintenance))
    if maintenance_unknown:
        unknown_fields.append("maintenance")
        notes.append(
            "Maintenance is unspecified ('as applicable' or omitted). Actual monthly outflow will be higher."
        )

    resolved_brokerage: Optional[float] = None
    if brokerage is not None:
        resolved_brokerage = max(0.0, float(brokerage))
    else:
        unknown_fields.append("brokerage")
        notes.append("Brokerage is unknown; treated as ₹0 in known-cost subtotal.")

    if painting_deduction_months is None:
        unknown_fields.append("painting_deduction")
        potential_exit_deductions: Optional[float] = None
        notes.append("Exit painting deduction clause is not stated.")
    else:
        potential_exit_deductions = round(float(monthly_rent) * max(0.0, float(painting_deduction_months)), 2)

    initial_payment = float(monthly_rent)
    if resolved_deposit is not None:
        initial_payment += resolved_deposit
    if resolved_brokerage is not None:
        initial_payment += resolved_brokerage
    if resolved_maintenance is not None:
        initial_payment += resolved_maintenance
    if moving_cost is not None:
        initial_payment += float(moving_cost)
    initial_payment = round(initial_payment, 2)

    refundable_deposit: Optional[float] = None
    if resolved_deposit is not None:
        deduction_for_calc = potential_exit_deductions or 0.0
        refundable_deposit = round(max(0.0, resolved_deposit - deduction_for_calc), 2)

    rent_total = round(float(monthly_rent) * effective_lease_months, 2)
    maint_total = round((resolved_maintenance or 0.0) * effective_lease_months, 2)
    utilities_total = round((float(monthly_utilities) if monthly_utilities is not None else 0.0) * effective_lease_months, 2)
    commute_total = round((float(moving_cost) if moving_cost is not None else 0.0) + ((float(monthly_commute_cost) if monthly_commute_cost is not None else 0.0) * effective_lease_months), 2)
    brokerage_val = resolved_brokerage or 0.0
    exit_deduction_val = potential_exit_deductions or 0.0

    non_refundable_costs = round(brokerage_val + exit_deduction_val + maint_total + utilities_total + commute_total, 2)
    total_lease_cost = round(rent_total + non_refundable_costs, 2)
    effective_monthly_expense = round(total_lease_cost / float(effective_lease_months), 2)
    total_11_month_cost = total_lease_cost if effective_lease_months == 11 else round(effective_monthly_expense * 11.0, 2)

    if resolved_deposit is not None and monthly_rent > 0:
        dep_ratio = resolved_deposit / float(monthly_rent)
        if dep_ratio > 6:
            notes.append(
                f"High deposit alert: {dep_ratio:.1f} months' rent (₹{resolved_deposit:,.0f}) ties up heavy upfront cash."
            )

    if lock_in_months is not None and lock_in_months >= effective_lease_months:
        notes.append(f"Strict {lock_in_months}-month lock-in limits flexibility across the full {effective_lease_months}-month term.")

    monthly_commute_val = float(monthly_commute_cost) if monthly_commute_cost is not None else 0.0
    recurring_monthly_shared = float(monthly_rent) + (resolved_maintenance or 0.0) + (float(monthly_utilities) if monthly_utilities is not None else 0.0)
    solo_months = max(0, min(effective_lease_months, effective_join_month - 1))
    shared_months = effective_lease_months - solo_months
    one_time_non_ref = brokerage_val + exit_deduction_val + (float(moving_cost) if moving_cost is not None else 0.0)

    primary_lease_share = round(
        (solo_months * recurring_monthly_shared)
        + (shared_months * (recurring_monthly_shared / float(effective_flatmates)))
        + (one_time_non_ref / float(effective_flatmates))
        + (monthly_commute_val * effective_lease_months),
        2,
    )
    flatmate_breakdown = {
        "flatmate_count": effective_flatmates,
        "flatmate_joins_month": effective_join_month,
        "solo_months": solo_months,
        "shared_months": shared_months,
        "month_1_out_of_pocket": round(initial_payment + (float(monthly_utilities) if monthly_utilities is not None else 0.0), 2),
        "post_join_monthly_per_person": round((recurring_monthly_shared / float(effective_flatmates)) + monthly_commute_val, 2),
        "upfront_split_per_person": round(initial_payment / float(effective_flatmates), 2),
        "total_lease_per_person": primary_lease_share,
        "effective_monthly_per_person": round(primary_lease_share / float(effective_lease_months), 2),
    }

    return {
        "lease_months": effective_lease_months,
        "monthly_rent": round(float(monthly_rent), 2),
        "security_deposit": resolved_deposit,
        "brokerage": resolved_brokerage,
        "monthly_maintenance": resolved_maintenance,
        "maintenance_unknown": maintenance_unknown,
        "initial_payment": initial_payment,
        "refundable_deposit": refundable_deposit,
        "non_refundable_costs": non_refundable_costs,
        "potential_exit_deductions": potential_exit_deductions,
        "total_lease_cost": total_lease_cost,
        "total_11_month_cost": total_11_month_cost,
        "effective_monthly_expense": effective_monthly_expense,
        "monthly_commute_cost": round(monthly_commute_val, 2) if monthly_commute_cost is not None else None,
        "flatmate_breakdown": flatmate_breakdown,
        "unknown_fields": unknown_fields,
        "notes": notes,
    }
