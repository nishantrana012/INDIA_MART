from typing import Any, Dict, List, Optional
from sqlalchemy.orm import Session
from app.tools.commute_tools import calculate_commute, compute_delivery_route_preview


def analyse_commutes_for_properties(
    properties: List[Dict[str, Any]],
    office_lat: Optional[float] = None,
    office_lng: Optional[float] = None,
    office_name: str = "",
    db: Optional[Session] = None,
    include_road_geometry: bool = False,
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
            db=db,
        )
        road_preview = None
        if include_road_geometry and prop.get("lat") is not None and prop.get("lng") is not None and office_lat is not None and office_lng is not None:
            drive_prev = compute_delivery_route_preview(
                float(prop["lat"]), float(prop["lng"]), float(office_lat), float(office_lng), travel_mode="DRIVE", db=db
            )
            two_prev = compute_delivery_route_preview(
                float(prop["lat"]), float(prop["lng"]), float(office_lat), float(office_lng), travel_mode="TWO_WHEELER", db=db
            )
            transit_prev = compute_delivery_route_preview(
                float(prop["lat"]), float(prop["lng"]), float(office_lat), float(office_lng), travel_mode="TRANSIT", db=db
            )
            walk_prev = compute_delivery_route_preview(
                float(prop["lat"]), float(prop["lng"]), float(office_lat), float(office_lng), travel_mode="WALK", db=db
            )
            road_preview = {
                "provider": drive_prev.get("provider"),
                "points": commute.get("route_points") or drive_prev.get("points") or [],
                "distance_km": commute.get("distance_km") or drive_prev.get("distance_km"),
                "free_flow_minutes": drive_prev.get("duration_minutes"),
                "by_mode": {
                    "DRIVE": drive_prev,
                    "TWO_WHEELER": two_prev,
                    "TRANSIT": transit_prev,
                    "WALK": walk_prev,
                },
            }
        results.append(
            {
                "property_id": prop["id"],
                "code": prop["code"],
                "title": prop["title"],
                "locality": prop.get("locality"),
                "lat": prop.get("lat"),
                "lng": prop.get("lng"),
                "geocode_status": prop.get("geocode_status"),
                "claimed_commute_text": prop.get("claimed_commute_text"),
                **commute,
                "road_preview": road_preview,
            }
        )
    return results
