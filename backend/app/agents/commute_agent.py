from typing import Any, Dict, List, Optional
from app.tools.commute_tools import calculate_commute


def analyse_commutes_for_properties(
    properties: List[Dict[str, Any]],
    office_lat: Optional[float] = None,
    office_lng: Optional[float] = None,
    office_name: str = "",
) -> List[Dict[str, Any]]:
    results = []
    for prop in properties:
        commute = calculate_commute(
            lat=prop.get("lat"),
            lng=prop.get("lng"),
            locality=prop.get("locality") or "",
            claimed_commute_text=prop.get("claimed_commute_text"),
            distance_km_override=prop.get("distance_to_office_km"),
            office_lat=office_lat,
            office_lng=office_lng,
            office_name=office_name,
            city=prop.get("city") or "Bengaluru",
        )
        results.append(
            {
                "property_id": prop["id"],
                "code": prop["code"],
                "title": prop["title"],
                "locality": prop.get("locality"),
                "geocode_status": prop.get("geocode_status"),
                "claimed_commute_text": prop.get("claimed_commute_text"),
                **commute,
            }
        )
    return results
