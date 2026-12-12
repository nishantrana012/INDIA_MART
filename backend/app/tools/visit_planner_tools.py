import math
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional
from urllib.parse import quote_plus
from app.tools.commute_tools import compute_delivery_route_preview, compute_route_matrix

DEFAULT_INSPECTION_CHECKLIST = [
    "Check bathroom & kitchen water pressure and confirm water supply source/schedule.",
    "Test cellular signal (Jio/Airtel) and fiber broadband availability inside bedrooms.",
    "Verify electricity meter, backup power (UPS/DG), and any pending utility dues.",
    "Check ceiling/wall dampness, seepage, window grills, and main door locks.",
    "Verify owner identity (government ID + property tax/electricity bill match) before paying any token.",
    "Confirm dedicated parking slot and flatmate/visitor society rules.",
]


def _haversine_minutes(lat1: float, lng1: float, lat2: float, lng2: float) -> int:
    r = 6371.0
    d_lat = math.radians(lat2 - lat1)
    d_lng = math.radians(lng2 - lng1)
    a = math.sin(d_lat / 2) ** 2 + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(d_lng / 2) ** 2
    km = r * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))
    return max(5, round((km / 18.0) * 60))


def _build_travel_matrix(points: List[Dict[str, Any]]) -> List[List[int]]:
    coords = [{"lat": float(p["lat"]), "lng": float(p["lng"])} for p in points]
    live_matrix = compute_route_matrix(coords, coords, travel_mode="DRIVE")
    n = len(points)
    matrix: List[List[int]] = [[0] * n for _ in range(n)]
    for i in range(n):
        for j in range(n):
            if i == j:
                matrix[i][j] = 0
            elif live_matrix and live_matrix[i][j] is not None:
                matrix[i][j] = int(live_matrix[i][j] or 15)
            else:
                matrix[i][j] = _haversine_minutes(
                    float(points[i]["lat"]),
                    float(points[i]["lng"]),
                    float(points[j]["lat"]),
                    float(points[j]["lng"]),
                )
    return matrix


def _solve_tsp_order(matrix: List[List[int]], candidate_count: int) -> List[int]:
    if candidate_count <= 1:
        return list(range(1, candidate_count + 1))

    unvisited = set(range(1, candidate_count + 1))
    route = [0]
    while unvisited:
        last = route[-1]
        nxt = min(unvisited, key=lambda j: matrix[last][j])
        route.append(nxt)
        unvisited.remove(nxt)

    order = route[1:]
    improved = True
    while improved and len(order) >= 3:
        improved = False
        for i in range(len(order) - 1):
            for j in range(i + 2, len(order)):
                prev_i = 0 if i == 0 else order[i - 1]
                next_j = order[j + 1] if j + 1 < len(order) else None
                before = matrix[prev_i][order[i]] + (matrix[order[j]][next_j] if next_j is not None else 0)
                after = matrix[prev_i][order[j]] + (matrix[order[i]][next_j] if next_j is not None else 0)
                if after < before:
                    order[i : j + 1] = reversed(order[i : j + 1])
                    improved = True
    return order


def _next_weekend_dates() -> Dict[str, datetime]:
    today = datetime.now(timezone.utc).date()
    days_until_sat = (5 - today.weekday()) % 7
    if days_until_sat == 0:
        days_until_sat = 7
    sat = datetime.combine(today + timedelta(days=days_until_sat), datetime.min.time(), tzinfo=timezone.utc)
    sun = sat + timedelta(days=1)
    return {"Saturday": sat, "Sunday": sun}


def _build_questions(prop: Dict[str, Any]) -> List[str]:
    questions = [
        "Is monthly society maintenance fixed, and what water/amenity charges does it cover?",
        "Will all intended tenants/flatmates be named on the rental agreement without surcharge?",
    ]
    if prop.get("painting_deduction_months") and float(prop["painting_deduction_months"]) > 1:
        questions.append(
            f"Can painting deductions be capped at actual invoice cost or 1 month instead of {prop['painting_deduction_months']} months?"
        )
    if prop.get("lock_in_months") and int(prop["lock_in_months"]) >= 11:
        questions.append("Can lock-in be reduced to 6 months with a 1-month mutual notice thereafter?")
    if prop.get("restrictions"):
        questions.append(f"Please confirm eligibility given listing restrictions ({', '.join(prop['restrictions'])}).")
    if prop.get("contact_type") == "broker":
        questions.append("Can we verify ownership documents and speak directly with the landlord during the visit?")
    return questions


def _format_ics_calendar(all_slots: List[Dict[str, Any]]) -> str:
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//FlatHunt AI//Weekend Visit Planner//EN",
    ]
    for s in all_slots:
        date_str = s["visit_date"].replace("-", "")
        start_dt = datetime.strptime(f"{date_str} {s['start_time']}", "%Y%m%d %I:%M %p")
        end_dt = datetime.strptime(f"{date_str} {s['end_time']}", "%Y%m%d %I:%M %p")
        lines.extend(
            [
                "BEGIN:VEVENT",
                f"UID:flathunt-visit-{s['property_id']}-{date_str}@flathunt.ai",
                f"DTSTART:{start_dt.strftime('%Y%m%dT%H%M%S')}",
                f"DTEND:{end_dt.strftime('%Y%m%dT%H%M%S')}",
                f"SUMMARY:Flat Visit [{s['code']}] {s['title']}",
                f"LOCATION:{s['locality']}",
                f"DESCRIPTION:Navigate: {s['navigation_url']}",
                "END:VEVENT",
            ]
        )
    lines.append("END:VCALENDAR")
    return "\r\n".join(lines)


def generate_visit_schedule(
    candidates: List[Dict[str, Any]],
    max_properties: int = 8,
    start_lat: Optional[float] = None,
    start_lng: Optional[float] = None,
    visit_duration_minutes: int = 45,
) -> Dict[str, Any]:
    resolved_candidates = [
        p for p in candidates if p.get("lat") is not None and p.get("lng") is not None
    ][:max_properties]

    if not resolved_candidates:
        return {
            "selected_count": 0,
            "note": "No geocoded properties eligible for visit scheduling. Resolve listing locations or adjust criteria.",
            "saturday": [],
            "sunday": [],
            "ics_content": None,
        }

    anchor_lat = start_lat if start_lat is not None else float(resolved_candidates[0]["lat"])
    anchor_lng = start_lng if start_lng is not None else float(resolved_candidates[0]["lng"])

    points = [{"lat": anchor_lat, "lng": anchor_lng}] + resolved_candidates
    matrix = _build_travel_matrix(points)
    ordered_indices = _solve_tsp_order(matrix, len(resolved_candidates))
    ordered_props = [resolved_candidates[idx - 1] for idx in ordered_indices]

    split_idx = (len(ordered_props) + 1) // 2
    sat_items = ordered_props[:split_idx]
    sun_items = ordered_props[split_idx:]
    weekend_dates = _next_weekend_dates()

    def _schedule_day(items: List[Dict[str, Any]], day_label: str, day_date: datetime) -> List[Dict[str, Any]]:
        schedule: List[Dict[str, Any]] = []
        cursor = day_date.replace(hour=9, minute=30)
        lunch_start = day_date.replace(hour=13, minute=0)
        lunch_end = day_date.replace(hour=14, minute=0)
        prev_point_idx = 0

        for slot_num, prop in enumerate(items, start=1):
            curr_point_idx = points.index(prop)
            travel_mins = max(15, matrix[prev_point_idx][curr_point_idx])
            if slot_num > 1:
                cursor += timedelta(minutes=travel_mins)

            if cursor < lunch_end and (cursor + timedelta(minutes=visit_duration_minutes)) > lunch_start:
                cursor = lunch_end

            start_dt = cursor
            end_dt = cursor + timedelta(minutes=visit_duration_minutes)
            cursor = end_dt
            prev_point_idx = curr_point_idx

            dest_q = quote_plus(f"{prop['lat']},{prop['lng']}")
            nav_url = f"https://www.google.com/maps/dir/?api=1&destination={dest_q}"

            schedule.append(
                {
                    "property_id": prop["id"],
                    "code": prop["code"],
                    "title": prop["title"],
                    "locality": prop.get("locality") or prop.get("city") or "Unknown",
                    "lat": prop.get("lat"),
                    "lng": prop.get("lng"),
                    "monthly_rent": prop.get("monthly_rent"),
                    "suitability_score": prop.get("suitability_score"),
                    "risk_level": prop.get("risk_level"),
                    "day_label": day_label,
                    "visit_date": day_date.strftime("%Y-%m-%d"),
                    "slot_order": slot_num,
                    "start_time": start_dt.strftime("%I:%M %p"),
                    "end_time": end_dt.strftime("%I:%M %p"),
                    "travel_buffer_minutes": travel_mins,
                    "cluster_zone": prop.get("locality") or prop.get("city") or "Route Stop",
                    "navigation_url": nav_url,
                    "inspection_checklist": DEFAULT_INSPECTION_CHECKLIST,
                    "questions_to_ask": _build_questions(prop),
                }
            )
        return schedule

    saturday = _schedule_day(sat_items, "Saturday", weekend_dates["Saturday"])
    sunday = _schedule_day(sun_items, "Sunday", weekend_dates["Sunday"])
    all_slots = saturday + sunday
    ics_content = _format_ics_calendar(all_slots)

    return {
        "selected_count": len(all_slots),
        "note": f"Route-optimized {len(all_slots)} visits across {weekend_dates['Saturday'].strftime('%Y-%m-%d')} & {weekend_dates['Sunday'].strftime('%Y-%m-%d')} with 45-min viewing slots, travel buffers, and lunch break.",
        "saturday": saturday,
        "sunday": sunday,
        "ics_content": ics_content,
    }


def build_visit_route_legs(
    slots: List[Dict[str, Any]],
    start_lat: Optional[float] = None,
    start_lng: Optional[float] = None,
    db: Any = None,
) -> List[Dict[str, Any]]:
    """Build delivery-app-style sequential road route legs for a day's visit stops."""
    geo_slots = [s for s in slots if s.get("lat") is not None and s.get("lng") is not None]
    if not geo_slots:
        return []

    legs: List[Dict[str, Any]] = []
    prev_lat = start_lat if start_lat is not None else float(geo_slots[0]["lat"])
    prev_lng = start_lng if start_lng is not None else float(geo_slots[0]["lng"])
    prev_label = "Workplace / Start" if start_lat is not None else f"[{geo_slots[0].get('code')}]"

    for idx, slot in enumerate(geo_slots):
        slat = float(slot["lat"])
        slng = float(slot["lng"])
        if idx == 0 and start_lat is None:
            continue
        route = compute_delivery_route_preview(prev_lat, prev_lng, slat, slng, travel_mode="DRIVE", db=db)
        legs.append(
            {
                "from_label": prev_label,
                "to_label": f"[{slot.get('code')}] {slot.get('locality') or slot.get('title')}",
                "to_code": slot.get("code"),
                "slot_order": slot.get("slot_order"),
                "distance_km": route.get("distance_km"),
                "duration_minutes": route.get("duration_minutes") or slot.get("travel_buffer_minutes"),
                "provider": route.get("provider"),
                "points": route.get("points") or [[prev_lat, prev_lng], [slat, slng]],
            }
        )
        prev_lat, prev_lng = slat, slng
        prev_label = f"[{slot.get('code')}]"
    return legs
