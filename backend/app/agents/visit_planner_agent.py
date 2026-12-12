from typing import Any, Dict, List, Optional
from app.tools.visit_planner_tools import generate_visit_schedule


def plan_weekend_visits(
    properties: List[Dict[str, Any]],
    max_properties: int = 8,
    start_lat: Optional[float] = None,
    start_lng: Optional[float] = None,
) -> Dict[str, Any]:
    eligible = [
        p
        for p in properties
        if p.get("risk_level") != "HIGH"
        and p.get("lat") is not None
        and p.get("lng") is not None
    ]
    ranked = sorted(
        eligible,
        key=lambda p: (
            0 if not p.get("duplicate_matches") else 1,
            -(p.get("suitability_score") or 0),
        ),
    )
    return generate_visit_schedule(
        ranked,
        max_properties=max_properties,
        start_lat=start_lat,
        start_lng=start_lng,
    )
