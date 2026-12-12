from typing import Any, Dict, List, Optional
from app.services.city_rules import get_city_rules


def analyse_listing(
    prop: Dict[str, Any],
    financials: Dict[str, Any],
    commute: Dict[str, Any],
    duplicate_matches: List[Dict[str, Any]],
    user_prefs: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Listing Detective Agent: evaluate risks, missing info, suspicious broker claims, and suitability."""
    prefs = user_prefs or {
        "monthly_budget": 30000,
        "preferred_bhk": "2BHK",
        "tenant_type": "Bachelor",
        "dietary_preference": "Non-vegetarian",
    }
    city_name = prop.get("city") or prefs.get("destination_city") or ""
    city_rule = get_city_rules(city_name)
    typical_dep = city_rule.get("typical_deposit_months") or [2, 6]
    high_dep_threshold = max(7, int(typical_dep[-1]) + 2) if isinstance(typical_dep, list) and typical_dep else 8

    warnings: List[str] = []
    missing_info: List[str] = []
    risk_points = 0
    suitability = 88.0
    desc_lower = (prop.get("description") or "").lower()

    # 1. Missing information check
    if prop.get("monthly_rent") is None:
        missing_info.append("Monthly rent not stated")
        risk_points += 2
    if prop.get("deposit") is None and prop.get("deposit_months") is None:
        missing_info.append("Security deposit not specified")
        risk_points += 1
    if not prop.get("maintenance_specified") or prop.get("maintenance") is None:
        missing_info.append("Monthly maintenance amount unspecified ('as applicable' or omitted)")
        warnings.append("Hidden cost risk: Monthly maintenance amount is not stated.")
        suitability -= 6
        risk_points += 1
    if prop.get("lock_in_months") is None:
        missing_info.append("Lock-in period not disclosed")
    if prop.get("notice_period_months") is None:
        missing_info.append("Notice period not disclosed")
    if prop.get("painting_deduction_months") is None:
        missing_info.append("Exit painting deduction policy not disclosed")
    if not prop.get("availability_text") or "month unspecified" in (prop.get("availability_text") or "").lower() or (
        "1st" in desc_lower and "next month" not in desc_lower and "month" not in desc_lower
    ):
        missing_info.append("Exact move-in availability month/date is unclear ('1st' without specifying month)")
        warnings.append("Ambiguous availability date: clarifies '1st' without naming the month.")
        suitability -= 8
        risk_points += 1

    # 2. BHK & Space mismatch (for Arjun + friend sharing)
    bhk = (prop.get("bhk") or "").upper()
    preferred_bhk = (prefs.get("preferred_bhk") or "2BHK").upper()
    if not bhk:
        missing_info.append("BHK configuration missing")
        suitability -= 10
    elif bhk != preferred_bhk:
        warnings.append(
            f"BHK mismatch: Listed as {bhk}, whereas you need a {preferred_bhk} to share with your college friend."
        )
        suitability -= 26
        risk_points += 2

    # 3. Budget & Deposit checks
    rent = prop.get("monthly_rent")
    budget = float(prefs.get("monthly_budget", 30000))
    if rent is not None and rent > budget:
        warnings.append(f"Over budget: Base rent ₹{rent:,}/mo exceeds your ₹{int(budget):,} budget.")
        suitability -= 18
        risk_points += 2

    eff_monthly = financials.get("effective_monthly_expense")
    if eff_monthly is not None and eff_monthly > budget + 3000:
        warnings.append(
            f"True cost alert: Effective monthly expense is ₹{int(eff_monthly):,}/mo once brokerage, maintenance & exit deductions are included."
        )
        suitability -= 10

    deposit_months = prop.get("deposit_months")
    if deposit_months is None and rent and prop.get("deposit"):
        deposit_months = round(prop["deposit"] / rent, 1)
    if deposit_months is not None and deposit_months >= high_dep_threshold:
        warnings.append(
            f"Excessive deposit warning: {deposit_months:.0f} months' rent (₹{prop.get('deposit', 0):,}) upfront far exceeds typical {typical_dep[0]}–{typical_dep[-1]} month {city_name or 'local'} norms."
        )
        suitability -= 22
        risk_points += 3

    # 4. Contract / exit penalty flags in listing text
    painting_months = prop.get("painting_deduction_months")
    if painting_months is not None and painting_months >= 2:
        warnings.append(
            f"Heavy exit deduction: {painting_months:.0f} months' rent (₹{int((rent or 0) * painting_months):,}) deducted for painting on vacating."
        )
        suitability -= 12
        risk_points += 2

    lock_in = prop.get("lock_in_months")
    if lock_in is not None and lock_in >= 11:
        warnings.append(f"Rigid {lock_in}-month lock-in leaves zero flexibility if flatmate or work plans change.")
        suitability -= 10
        risk_points += 1

    # 5. Restrictions (warn, do NOT auto-exclude)
    restrictions = prop.get("restrictions") or []
    restriction_text = " ".join(restrictions).lower() + " " + desc_lower
    found_restrictions = list(restrictions)
    if "no bachelor" in restriction_text and "No bachelors" not in found_restrictions:
        found_restrictions.append("No bachelors")
    if "veg only" in restriction_text and "Veg only" not in found_restrictions:
        found_restrictions.append("Veg only")
    if "family preferred" in restriction_text and "Family preferred" not in found_restrictions:
        found_restrictions.append("Family preferred")

    if found_restrictions:
        tenant_type = str(prefs.get("tenant_type") or "Bachelor").lower()
        diet_pref = str(prefs.get("dietary_preference") or "Non-vegetarian").lower()
        conflicts: List[str] = []
        if ("No bachelors" in found_restrictions or "Family preferred" in found_restrictions) and "family" not in tenant_type:
            conflicts.append("tenant status (bachelor/flatmate)")
        if "Veg only" in found_restrictions and "veg" in diet_pref and "non" not in diet_pref:
            pass
        elif "Veg only" in found_restrictions:
            conflicts.append("dietary rule (Veg only)")

        if conflicts:
            warnings.append(
                f"Tenant restriction notice ({', '.join(found_restrictions)}): Not automatically excluded, "
                f"but conflicts with {', '.join(conflicts)} — confirm owner flexibility before spending time on a visit."
            )
            suitability -= 16
            risk_points += 1
        else:
            warnings.append(
                f"Tenant restriction notice ({', '.join(found_restrictions)}): Shown transparently for confirmation in writing."
            )
            suitability -= 4

    # 6. Duplicate & Broker-claiming-owner detection
    if duplicate_matches:
        matched_codes = [m["other_code"] for m in duplicate_matches]
        warnings.append(
            f"Suspected duplicate with listing(s) {', '.join(matched_codes)} — matching photos/details detected. "
            "Identical photos do not prove which listing is genuine; verify owner documents directly."
        )
        suitability -= 18
        risk_points += 2

    if prop.get("web_detection_matches"):
        warnings.append(
            "Web image match warning: Photos also appear on other online portals/sites — verify unit photos via live video tour."
        )
        suitability -= 8
        risk_points += 1

    if prop.get("contact_type") == "broker" and (
        "one owner flat" in desc_lower or "owner flat" in desc_lower or "claims owner" in (prop.get("contact_name") or "").lower()
    ):
        warnings.append(
            "Broker credibility flag: Contact claims 'one owner flat' while demanding brokerage on WhatsApp."
        )
        suitability -= 12
        risk_points += 2
    elif prop.get("contact_type") == "owner" and (prop.get("brokerage") or 0) > 0:
        warnings.append(
            f"Disguised broker flag: Listed as direct owner but charges ₹{int(prop['brokerage']):,} brokerage."
        )
        suitability -= 12
        risk_points += 2

    # 7. Stale listing & Token payment pressure
    posted_days = prop.get("posted_days_ago")
    if posted_days is not None and posted_days >= 30:
        warnings.append(
            f"Stale listing warning: Posted {posted_days} days ago in a fast-moving market — high chance it is bait or already rented."
        )
        suitability -= 20
        risk_points += 2

    token_demanded = prop.get("token_demanded") or 0
    if token_demanded > 0 or "token" in desc_lower:
        amt = token_demanded if token_demanded > 0 else 10000
        warnings.append(
            f"PAYMENT PRESSURE ALERT: Demands ₹{amt:,} token today before site visit or owner verification. Never transfer money before physical inspection and KYC verification."
        )
        suitability -= 28
        risk_points += 4

    # 8. Commute mismatch or unverified optimistic commute claim
    if commute.get("claimed_mismatch"):
        warnings.extend(commute.get("warnings", []))
        suitability -= 14
        risk_points += 2
    elif commute.get("morning_minutes") and commute["morning_minutes"] >= 35:
        warnings.append(
            f"Long peak-hour commute: ~{commute['morning_minutes']} mins morning / ~{commute['evening_minutes']} mins evening."
        )
        suitability -= 10
        risk_points += 1
    elif prop.get("claimed_commute_text") and (prop.get("distance_to_office_km") or 0) >= 5.0:
        warnings.append(
            f"Optimistic commute claim warning: Advertises '{prop['claimed_commute_text']}' for a {prop['distance_to_office_km']} km distance; live peak-hour routing unavailable until Google Maps key is configured."
        )
        suitability -= 12
        risk_points += 1

    # Determine final risk category
    if prop.get("monthly_rent") is None and not prop.get("locality"):
        risk_level = "UNKNOWN"
    elif risk_points >= 4 or token_demanded > 0 or (deposit_months is not None and deposit_months >= 9) or (posted_days or 0) >= 30:
        risk_level = "HIGH"
    elif risk_points >= 2 or len(missing_info) >= 3 or bool(duplicate_matches) or bool(found_restrictions):
        risk_level = "MEDIUM"
    else:
        risk_level = "LOW"

    suitability = max(5.0, min(98.0, round(suitability, 1)))

    if warnings:
        explanation = " ".join(warnings[:3])
    else:
        explanation = (
            f"Clean {bhk or '2BHK'} option in {prop.get('locality') or city_name or 'your target area'} within ₹{int(budget):,} budget, "
            "transparent deposit/maintenance terms, and manageable office commute."
        )

    return {
        "risk_level": risk_level,
        "suitability_score": suitability,
        "missing_info": missing_info,
        "warnings": warnings,
        "restrictions": found_restrictions,
        "explanation": explanation,
    }
