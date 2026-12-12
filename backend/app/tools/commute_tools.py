import logging
import os
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional
from zoneinfo import ZoneInfo
import httpx
from sqlalchemy.orm import Session
from app.config import load_settings
from app.models.models import CommuteCache

logger = logging.getLogger("flathunt.commute")

CITY_TIMEZONES = {
    "bengaluru": "Asia/Kolkata",
    "bangalore": "Asia/Kolkata",
    "pune": "Asia/Kolkata",
    "mumbai": "Asia/Kolkata",
    "hyderabad": "Asia/Kolkata",
    "delhi": "Asia/Kolkata",
    "gurugram": "Asia/Kolkata",
    "noida": "Asia/Kolkata",
    "chennai": "Asia/Kolkata",
    "chandigarh": "Asia/Kolkata",
}


def _next_weekday_slots(city: str) -> Dict[str, str]:
    tz_name = CITY_TIMEZONES.get(city.strip().lower(), "Asia/Kolkata")
    tz = ZoneInfo(tz_name)
    now_local = datetime.now(tz)
    target = now_local + timedelta(days=1)
    while target.weekday() >= 5:
        target += timedelta(days=1)

    morning_dt = target.replace(hour=9, minute=0, second=0, microsecond=0).astimezone(timezone.utc)
    evening_dt = target.replace(hour=18, minute=30, second=0, microsecond=0).astimezone(timezone.utc)
    off_peak_dt = target.replace(hour=14, minute=0, second=0, microsecond=0).astimezone(timezone.utc)

    return {
        "timezone": tz_name,
        "date_label": target.strftime("%Y-%m-%d"),
        "morning": morning_dt.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "evening": evening_dt.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "off_peak": off_peak_dt.strftime("%Y-%m-%dT%H:%M:%SZ"),
    }


def _call_google_compute_routes(
    api_key: str,
    origin_lat: float,
    origin_lng: float,
    dest_lat: float,
    dest_lng: float,
    travel_mode: str,
    departure_iso: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    url = "https://routes.googleapis.com/directions/v2:computeRoutes"
    headers = {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": api_key,
        "X-Goog-FieldMask": "routes.duration,routes.distanceMeters,routes.description,routes.polyline.encodedPolyline",
    }
    payload: Dict[str, Any] = {
        "origin": {"location": {"latLng": {"latitude": origin_lat, "longitude": origin_lng}}},
        "destination": {"location": {"latLng": {"latitude": dest_lat, "longitude": dest_lng}}},
        "travelMode": travel_mode,
    }
    if travel_mode in ("DRIVE", "TWO_WHEELER"):
        payload["routingPreference"] = "TRAFFIC_AWARE_OPTIMAL"
        if departure_iso:
            payload["departureTime"] = departure_iso
    elif travel_mode == "TRANSIT" and departure_iso:
        payload["departureTime"] = departure_iso

    try:
        resp = httpx.post(url, headers=headers, json=payload, timeout=8.0)
        if resp.status_code != 200:
            logger.warning("Google Routes HTTP %s mode=%s body=%s", resp.status_code, travel_mode, resp.text[:200])
            return None
        routes = resp.json().get("routes", [])
        if not routes:
            return None
        primary = routes[0]
        dur_s = int(str(primary.get("duration", "0s")).rstrip("s") or 0)
        dist_m = int(primary.get("distanceMeters", 0) or 0)
        return {
            "duration_minutes": max(1, round(dur_s / 60.0)),
            "distance_km": round(dist_m / 1000.0, 2),
            "description": primary.get("description") or travel_mode,
            "encoded_polyline": primary.get("polyline", {}).get("encodedPolyline"),
        }
    except Exception as exc:
        logger.warning("Google Routes exception mode=%s err=%s", travel_mode, exc)
        return None


def compute_route_matrix(
    origins: List[Dict[str, float]],
    destinations: List[Dict[str, float]],
    travel_mode: str = "DRIVE",
    departure_iso: Optional[str] = None,
) -> Optional[List[List[Optional[int]]]]:
    settings = load_settings()
    if not settings.google_maps_server_key or not origins or not destinations:
        return None

    url = "https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix"
    headers = {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": settings.google_maps_server_key,
        "X-Goog-FieldMask": "originIndex,destinationIndex,duration,distanceMeters,status",
    }
    body: Dict[str, Any] = {
        "origins": [{"waypoint": {"location": {"latLng": {"latitude": o["lat"], "longitude": o["lng"]}}}} for o in origins],
        "destinations": [{"waypoint": {"location": {"latLng": {"latitude": d["lat"], "longitude": d["lng"]}}}} for d in destinations],
        "travelMode": travel_mode,
    }
    if travel_mode in ("DRIVE", "TWO_WHEELER"):
        body["routingPreference"] = "TRAFFIC_AWARE_OPTIMAL"
        if departure_iso:
            body["departureTime"] = departure_iso

    try:
        resp = httpx.post(url, headers=headers, json=body, timeout=12.0)
        if resp.status_code != 200:
            logger.warning("computeRouteMatrix HTTP %s", resp.status_code)
            return None
        entries = resp.json()
        matrix: List[List[Optional[int]]] = [[None for _ in destinations] for _ in origins]
        for entry in entries:
            oi = entry.get("originIndex", 0)
            di = entry.get("destinationIndex", 0)
            dur_str = entry.get("duration")
            if dur_str and 0 <= oi < len(origins) and 0 <= di < len(destinations):
                matrix[oi][di] = max(1, round(int(str(dur_str).rstrip("s")) / 60.0))
        return matrix
    except Exception as exc:
        logger.warning("computeRouteMatrix exception: %s", exc)
        return None


def calculate_commute(
    lat: Optional[float],
    lng: Optional[float],
    locality: str = "",
    claimed_commute_text: Optional[str] = None,
    distance_km_override: Optional[float] = None,
    office_lat: Optional[float] = None,
    office_lng: Optional[float] = None,
    office_name: str = "",
    city: str = "Bengaluru",
    db: Optional[Session] = None,
) -> Dict[str, Any]:
    if lat is None or lng is None or office_lat is None or office_lng is None:
        return {
            "status": "unavailable",
            "degraded": False,
            "is_mock": False,
            "data_source": "Coordinates unresolved — set office and property locations first.",
            "office_name": office_name,
            "distance_km": None,
            "morning_minutes": None,
            "evening_minutes": None,
            "off_peak_minutes": None,
            "slot_times": None,
            "modes": {},
            "claimed_mismatch": False,
            "public_transport": "unavailable",
            "estimated_monthly_travel_inr": None,
            "routes": [],
            "encoded_polyline": None,
            "warnings": ["Location coordinates unresolved; commute unavailable."],
        }

    settings = load_settings()
    slots = _next_weekday_slots(city)
    cache_key = f"{lat:.4f},{lng:.4f}->{office_lat:.4f},{office_lng:.4f}:{slots['date_label']}"

    if db is not None:
        cached = db.query(CommuteCache).filter(CommuteCache.cache_key == cache_key).first()
        if cached:
            exp = cached.expires_at
            if exp.tzinfo is None:
                exp = exp.replace(tzinfo=timezone.utc)
            if exp > datetime.now(timezone.utc):
                return cached.payload

    api_key = settings.google_maps_server_key
    if not api_key:
        return {
            "status": "unavailable",
            "degraded": True,
            "is_mock": False,
            "data_source": "Commute unavailable (GOOGLE_MAPS_SERVER_KEY not configured)",
            "office_name": office_name,
            "distance_km": None,
            "morning_minutes": None,
            "evening_minutes": None,
            "off_peak_minutes": None,
            "slot_times": {
                "morning": f"{slots['date_label']} 09:00 ({slots['timezone']})",
                "evening": f"{slots['date_label']} 18:30 ({slots['timezone']})",
                "off_peak": f"{slots['date_label']} 14:00 ({slots['timezone']})",
            },
            "modes": {},
            "claimed_mismatch": False,
            "public_transport": "unavailable",
            "estimated_monthly_travel_inr": None,
            "routes": [],
            "encoded_polyline": None,
            "warnings": ["Live routing unavailable without GOOGLE_MAPS_SERVER_KEY."],
        }

    morning_drive = _call_google_compute_routes(api_key, lat, lng, office_lat, office_lng, "DRIVE", slots["morning"])
    evening_drive = _call_google_compute_routes(api_key, lat, lng, office_lat, office_lng, "DRIVE", slots["evening"])
    off_peak_drive = _call_google_compute_routes(api_key, lat, lng, office_lat, office_lng, "DRIVE", slots["off_peak"])
    two_wheeler = _call_google_compute_routes(api_key, lat, lng, office_lat, office_lng, "TWO_WHEELER", slots["morning"])
    transit = _call_google_compute_routes(api_key, lat, lng, office_lat, office_lng, "TRANSIT", slots["morning"])
    walk = _call_google_compute_routes(api_key, lat, lng, office_lat, office_lng, "WALK", None)

    if not morning_drive and not evening_drive and not off_peak_drive:
        logger.error("All Google Routes calls failed for %s -> %s", (lat, lng), (office_lat, office_lng))
        return {
            "status": "unavailable",
            "degraded": True,
            "is_mock": False,
            "data_source": "Google Maps Routes API failed — commute unavailable",
            "office_name": office_name,
            "distance_km": None,
            "morning_minutes": None,
            "evening_minutes": None,
            "off_peak_minutes": None,
            "slot_times": None,
            "modes": {},
            "claimed_mismatch": False,
            "public_transport": "unavailable",
            "estimated_monthly_travel_inr": None,
            "routes": [],
            "encoded_polyline": None,
            "warnings": ["Live Google Routes request failed."],
        }

    dist_km = (morning_drive or evening_drive or off_peak_drive)["distance_km"]
    morning_mins = morning_drive["duration_minutes"] if morning_drive else None
    evening_mins = evening_drive["duration_minutes"] if evening_drive else None
    off_peak_mins = off_peak_drive["duration_minutes"] if off_peak_drive else None

    warnings: List[str] = []
    claimed_mismatch = False
    if claimed_commute_text and morning_mins is not None:
        m = re.search(r"(\d+)\s*min", claimed_commute_text.lower())
        if m:
            claimed_mins = int(m.group(1))
            if morning_mins >= claimed_mins * 2 or (morning_mins - claimed_mins) >= 15:
                claimed_mismatch = True
                warnings.append(
                    f"Misleading commute claim: Advertises '{claimed_commute_text}', "
                    f"but 09:00 peak drive ({dist_km:.1f} km) takes {morning_mins} mins."
                )

    routes = []
    if morning_drive:
        routes.append({"name": "Drive (09:00 Peak)", "distance_km": morning_drive["distance_km"], "duration_minutes": morning_drive["duration_minutes"], "mode": "DRIVE"})
    if two_wheeler:
        routes.append({"name": "Two-Wheeler (09:00 Peak)", "distance_km": two_wheeler["distance_km"], "duration_minutes": two_wheeler["duration_minutes"], "mode": "TWO_WHEELER"})
    if transit:
        routes.append({"name": "Public Transit (09:00 Peak)", "distance_km": transit["distance_km"], "duration_minutes": transit["duration_minutes"], "mode": "TRANSIT"})
    if walk and walk["distance_km"] <= 5.0:
        routes.append({"name": "Walk", "distance_km": walk["distance_km"], "duration_minutes": walk["duration_minutes"], "mode": "WALK"})

    payload = {
        "status": "ok",
        "degraded": False,
        "is_mock": False,
        "data_source": "Google Maps Routes API (TRAFFIC_AWARE_OPTIMAL)",
        "office_name": office_name,
        "distance_km": dist_km,
        "morning_minutes": morning_mins,
        "evening_minutes": evening_mins,
        "off_peak_minutes": off_peak_mins,
        "slot_times": {
            "morning": f"{slots['date_label']} 09:00 ({slots['timezone']})",
            "evening": f"{slots['date_label']} 18:30 ({slots['timezone']})",
            "off_peak": f"{slots['date_label']} 14:00 ({slots['timezone']})",
        },
        "modes": {
            "drive": morning_drive,
            "two_wheeler": two_wheeler,
            "transit": transit,
            "walk": walk,
        },
        "claimed_mismatch": claimed_mismatch,
        "public_transport": (
            f"Transit ~{transit['duration_minutes']} mins ({transit['distance_km']} km)"
            if transit
            else "No direct Google Transit route returned"
        ),
        "estimated_monthly_travel_inr": None,
        "routes": routes,
        "encoded_polyline": (morning_drive or {}).get("encoded_polyline"),
        "warnings": warnings,
    }

    if db is not None:
        try:
            db.add(
                CommuteCache(
                    cache_key=cache_key,
                    payload=payload,
                    expires_at=datetime.now(timezone.utc) + timedelta(hours=12),
                )
            )
            db.commit()
        except Exception:
            db.rollback()

    return payload
