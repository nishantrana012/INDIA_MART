import logging
import math
import os
import re
from typing import Any, Dict, List, Optional
import httpx
from sqlalchemy.orm import Session
from app.config import load_settings
from app.models.models import GeocodeCache

logger = logging.getLogger("flathunt.maps")

CURATED_LANDMARK_COORDS: List[Dict[str, Any]] = [
    {"terms": ["bagmane constellation business park", "bagmane tech park"], "formatted_address": "Bagmane Constellation Business Park, Mahadevapura, Bengaluru, Karnataka", "lat": 12.9784, "lng": 77.6946},
    {"terms": ["indiranagar"], "formatted_address": "Indiranagar, Bengaluru, Karnataka", "lat": 12.9784, "lng": 77.6408},
    {"terms": ["whitefield", "itpl"], "formatted_address": "ITPL, Whitefield, Bengaluru, Karnataka", "lat": 12.9855, "lng": 77.7369},
    {"terms": ["electronic city"], "formatted_address": "Electronic City Phase 1, Bengaluru, Karnataka", "lat": 12.8452, "lng": 77.6602},
    {"terms": ["koramangala"], "formatted_address": "Koramangala, Bengaluru, Karnataka", "lat": 12.9352, "lng": 77.6245},
    {"terms": ["hsr layout"], "formatted_address": "HSR Layout, Bengaluru, Karnataka", "lat": 12.9121, "lng": 77.6446},
    {"terms": ["manyata tech park"], "formatted_address": "Manyata Tech Park, Nagawara, Bengaluru, Karnataka", "lat": 13.0458, "lng": 77.6203},
    {"terms": ["ecospace", "bellandur"], "formatted_address": "Bellandur, Bengaluru, Karnataka", "lat": 12.9279, "lng": 77.6762},
    {"terms": ["marathahalli"], "formatted_address": "Marathahalli, Bengaluru, Karnataka", "lat": 12.9591, "lng": 77.6974},
    {"terms": ["brookefield"], "formatted_address": "Brookefield, Bengaluru, Karnataka", "lat": 12.9635, "lng": 77.7138},
    {"terms": ["doddanekundi"], "formatted_address": "Doddanekundi, Bengaluru, Karnataka", "lat": 12.9718, "lng": 77.6989},
    {"terms": ["mahadevapura"], "formatted_address": "Mahadevapura, Bengaluru, Karnataka", "lat": 12.9875, "lng": 77.6975},
    {"terms": ["hoodi"], "formatted_address": "Hoodi, Bengaluru, Karnataka", "lat": 12.9916, "lng": 77.7161},
    {"terms": ["garudacharpalya"], "formatted_address": "Garudacharpalya, Bengaluru, Karnataka", "lat": 12.9935, "lng": 77.7021},
    {"terms": ["kundalahalli"], "formatted_address": "Kundalahalli, Bengaluru, Karnataka", "lat": 12.9569, "lng": 77.7165},
    {"terms": ["vignan nagar"], "formatted_address": "Vignan Nagar, Bengaluru, Karnataka", "lat": 12.9741, "lng": 77.6805},
    {"terms": ["kr puram", "tin factory"], "formatted_address": "KR Puram, Bengaluru, Karnataka", "lat": 12.9968, "lng": 77.6692},
    {"terms": ["hitec city", "gachibowli", "madhapur"], "formatted_address": "HITEC City, Madhapur, Hyderabad, Telangana", "lat": 17.4435, "lng": 78.3772},
    {"terms": ["hinjewadi", "hinjawadi"], "formatted_address": "Hinjewadi Rajiv Gandhi Infotech Park, Pune, Maharashtra", "lat": 18.5913, "lng": 73.7389},
    {"terms": ["kharadi", "magarpatta"], "formatted_address": "Kharadi, Pune, Maharashtra", "lat": 18.5515, "lng": 73.9510},
    {"terms": ["dlf cyber city"], "formatted_address": "DLF Cyber City, Gurugram, Haryana", "lat": 28.4950, "lng": 77.0895},
    {"terms": ["bandra kurla complex"], "formatted_address": "Bandra Kurla Complex, Mumbai, Maharashtra", "lat": 19.0653, "lng": 72.8682},
    {"terms": ["tidel park"], "formatted_address": "TIDEL Park, OMR, Chennai, Tamil Nadu", "lat": 12.9896, "lng": 80.2493},
    {"terms": ["sector 62 noida"], "formatted_address": "Sector 62, Noida, Uttar Pradesh", "lat": 28.6279, "lng": 77.3649},
]


def _word_boundary_match(text: str, phrase: str) -> bool:
    pattern = r"(?<!\w)" + re.escape(phrase.lower()) + r"(?!\w)"
    return bool(re.search(pattern, text.lower()))


def _offline_geocode_fallback(query: str, city: Optional[str] = None) -> List[Dict[str, Any]]:
    q_clean = query.strip()
    matches: List[Dict[str, Any]] = []
    for item in CURATED_LANDMARK_COORDS:
        if any(_word_boundary_match(q_clean, term) for term in item["terms"]):
            matches.append(
                {
                    "formatted_address": item["formatted_address"],
                    "lat": item["lat"],
                    "lng": item["lng"],
                    "place_id": f"curated:{item['terms'][0]}",
                    "provider": "curated_fallback",
                    "geocode_status": "approximate",
                    "confidence": 0.75,
                    "location_type": "APPROXIMATE",
                }
            )
    return matches[:5]


def _normalize_query(query: str, city: Optional[str]) -> str:
    parts = [p.strip().lower() for p in [query, city or ""] if p and p.strip()]
    return " | ".join(parts)


def geocode_place(
    query: str,
    city: Optional[str] = None,
    db: Optional[Session] = None,
) -> List[Dict[str, Any]]:
    q = query.strip()
    if not q:
        return []

    norm_key = _normalize_query(q, city)
    if db is not None:
        cached = db.query(GeocodeCache).filter(GeocodeCache.normalized_query == norm_key).first()
        if cached and isinstance(cached.results, list):
            return cached.results

    settings = load_settings()
    full_query = f"{q}, {city.strip()}" if city and city.strip().lower() not in q.lower() else q
    results: List[Dict[str, Any]] = []
    provider_used = "none"

    if settings.google_maps_server_key:
        try:
            params: Dict[str, str] = {
                "address": full_query,
                "region": "in",
                "key": settings.google_maps_server_key,
            }
            if city and city.strip():
                params["components"] = f"country:IN|locality:{city.strip()}"
            resp = httpx.get(
                "https://maps.googleapis.com/maps/api/geocode/json",
                params=params,
                timeout=6.0,
            )
            if resp.status_code == 200:
                data = resp.json()
                status = data.get("status")
                if status == "OK" and data.get("results"):
                    provider_used = "google_maps"
                    for r in data["results"][:5]:
                        loc_type = r.get("geometry", {}).get("location_type", "APPROXIMATE")
                        is_exact = loc_type in ("ROOFTOP", "RANGE_INTERPOLATED")
                        results.append(
                            {
                                "formatted_address": r.get("formatted_address", full_query),
                                "lat": float(r["geometry"]["location"]["lat"]),
                                "lng": float(r["geometry"]["location"]["lng"]),
                                "place_id": r.get("place_id", ""),
                                "provider": "google_maps",
                                "geocode_status": "exact" if is_exact else "approximate",
                                "confidence": 0.95 if is_exact else 0.65,
                                "location_type": loc_type,
                            }
                        )
                elif status not in ("ZERO_RESULTS", "OK"):
                    logger.warning("Google Geocoding API status=%s query=%s", status, full_query)
            else:
                logger.warning("Google Geocoding HTTP %s", resp.status_code)
        except Exception as exc:
            logger.warning("Google Geocoding exception: %s", exc)

    geoapify_key = os.getenv("GEOAPIFY_API_KEY", "").strip()
    if not results and geoapify_key:
        try:
            resp = httpx.get(
                "https://api.geoapify.com/v1/geocode/search",
                params={"text": full_query, "filter": "countrycode:in", "limit": 5, "apiKey": geoapify_key},
                timeout=6.0,
            )
            if resp.status_code == 200:
                features = resp.json().get("features", [])
                if features:
                    provider_used = "geoapify"
                    for feat in features:
                        props = feat.get("properties", {})
                        coords = feat.get("geometry", {}).get("coordinates", [])
                        if len(coords) >= 2:
                            conf = float(props.get("rank", {}).get("confidence", 0.7))
                            results.append(
                                {
                                    "formatted_address": props.get("formatted", full_query),
                                    "lat": float(coords[1]),
                                    "lng": float(coords[0]),
                                    "place_id": f"geoapify:{props.get('place_id', '')}",
                                    "provider": "geoapify",
                                    "geocode_status": "exact" if conf >= 0.85 else "approximate",
                                    "confidence": conf,
                                    "location_type": props.get("result_type", "APPROXIMATE"),
                                }
                            )
        except Exception as exc:
            logger.warning("Geoapify Geocoding exception: %s", exc)

    if not results and settings.allow_mock_fallback:
        results = _offline_geocode_fallback(q, city)
        if results:
            provider_used = "curated_fallback"

    if db is not None and results:
        try:
            db.add(
                GeocodeCache(
                    normalized_query=norm_key,
                    results=results,
                    provider=provider_used,
                )
            )
            db.commit()
        except Exception:
            db.rollback()

    return results


def reverse_geocode_coords(lat: float, lng: float) -> Dict[str, Any]:
    settings = load_settings()
    if settings.google_maps_server_key:
        try:
            resp = httpx.get(
                "https://maps.googleapis.com/maps/api/geocode/json",
                params={"latlng": f"{lat},{lng}", "key": settings.google_maps_server_key},
                timeout=6.0,
            )
            if resp.status_code == 200 and resp.json().get("results"):
                r = resp.json()["results"][0]
                return {
                    "formatted_address": r.get("formatted_address", f"{lat:.4f}, {lng:.4f}"),
                    "lat": lat,
                    "lng": lng,
                    "provider": "google_maps",
                    "resolved": True,
                }
        except Exception as exc:
            logger.warning("Google Reverse Geocoding exception: %s", exc)

    return {
        "formatted_address": f"Pinned Coordinates ({lat:.5f}, {lng:.5f})",
        "lat": lat,
        "lng": lng,
        "provider": "coordinates",
        "resolved": True,
    }


def resolve_office_coordinates(
    office_location: str,
    city: Optional[str] = None,
    lat: Optional[float] = None,
    lng: Optional[float] = None,
    db: Optional[Session] = None,
) -> Dict[str, Any]:
    if lat is not None and lng is not None:
        return {
            "formatted_address": office_location,
            "lat": float(lat),
            "lng": float(lng),
            "provider": "user_pinned",
            "geocode_status": "exact",
            "confidence": 1.0,
            "resolved": True,
        }
    candidates = geocode_place(office_location, city, db=db)
    if candidates:
        return {**candidates[0], "resolved": True}
    return {
        "formatted_address": office_location,
        "lat": None,
        "lng": None,
        "provider": None,
        "geocode_status": "unresolved",
        "confidence": 0.0,
        "resolved": False,
    }


def places_autocomplete(query: str, city: Optional[str] = None) -> List[Dict[str, Any]]:
    settings = load_settings()
    if not settings.google_maps_server_key:
        return geocode_place(query, city) if settings.allow_mock_fallback else []

    try:
        input_text = f"{query.strip()}, {city.strip()}" if city else query.strip()
        resp = httpx.post(
            "https://places.googleapis.com/v1/places:autocomplete",
            headers={
                "X-Goog-Api-Key": settings.google_maps_server_key,
                "Content-Type": "application/json",
            },
            json={"input": input_text, "includedRegionCodes": ["in"]},
            timeout=6.0,
        )
        if resp.status_code == 200:
            suggestions = resp.json().get("suggestions", [])
            out = []
            for s in suggestions[:5]:
                pred = s.get("placePrediction", {})
                if pred:
                    out.append(
                        {
                            "place_id": pred.get("placeId", ""),
                            "formatted_address": pred.get("text", {}).get("text", ""),
                            "provider": "google_places",
                        }
                    )
            return out
        logger.warning("Places Autocomplete HTTP %s", resp.status_code)
    except Exception as exc:
        logger.warning("Places Autocomplete exception: %s", exc)
    return []


def validate_address(address: str, city: Optional[str] = None) -> Dict[str, Any]:
    settings = load_settings()
    if not settings.google_maps_server_key:
        return {"validated": False, "status": "unavailable", "formatted_address": address}
    try:
        resp = httpx.post(
            "https://addressvalidation.googleapis.com/v1:validateAddress",
            params={"key": settings.google_maps_server_key},
            json={"address": {"regionCode": "IN", "locality": city or "", "addressLines": [address]}},
            timeout=6.0,
        )
        if resp.status_code == 200:
            result = resp.json().get("result", {})
            verdict = result.get("verdict", {})
            addr = result.get("address", {})
            geocode = result.get("geocode", {}).get("location", {})
            return {
                "validated": bool(verdict.get("addressComplete")),
                "status": verdict.get("validationGranularity", "OTHER"),
                "formatted_address": addr.get("formattedAddress", address),
                "lat": geocode.get("latitude"),
                "lng": geocode.get("longitude"),
            }
    except Exception as exc:
        logger.warning("Address Validation exception: %s", exc)
    return {"validated": False, "status": "unavailable", "formatted_address": address}


def _walk_minutes(lat1: float, lng1: float, lat2: float, lng2: float) -> int:
    r = 6371.0
    d_lat = math.radians(lat2 - lat1)
    d_lng = math.radians(lng2 - lng1)
    a = math.sin(d_lat / 2) ** 2 + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(d_lng / 2) ** 2
    km = r * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))
    return max(2, round((km / 4.5) * 60))


def nearby_daily_needs(lat: Optional[float], lng: Optional[float]) -> Dict[str, Any]:
    if lat is None or lng is None:
        return {"status": "unavailable", "reason": "Property location is unresolved.", "categories": {}}

    settings = load_settings()
    if not settings.google_maps_server_key:
        return {
            "status": "unavailable",
            "reason": "Google Places API key is not configured.",
            "categories": {},
            "daily_needs_score": None,
        }

    categories_map = {
        "transit": ["subway_station", "train_station", "bus_station"],
        "groceries": ["supermarket", "grocery_store"],
        "healthcare": ["hospital", "pharmacy"],
        "fitness_and_schools": ["gym", "school"],
    }
    collected: Dict[str, List[Dict[str, Any]]] = {}
    score = 0

    for label, types in categories_map.items():
        try:
            resp = httpx.post(
                "https://places.googleapis.com/v1/places:searchNearby",
                headers={
                    "X-Goog-Api-Key": settings.google_maps_server_key,
                    "X-Goog-FieldMask": "places.displayName,places.location,places.formattedAddress",
                    "Content-Type": "application/json",
                },
                json={
                    "includedTypes": types,
                    "maxResultCount": 5,
                    "locationRestriction": {
                        "circle": {"center": {"latitude": lat, "longitude": lng}, "radius": 2000.0}
                    },
                },
                timeout=6.0,
            )
            if resp.status_code == 200:
                places = resp.json().get("places", [])
                items = []
                for p in places[:5]:
                    ploc = p.get("location", {})
                    plat, plng = ploc.get("latitude"), ploc.get("longitude")
                    walk_mins = _walk_minutes(lat, lng, plat, plng) if (plat and plng) else None
                    items.append(
                        {
                            "name": p.get("displayName", {}).get("text", "Place"),
                            "address": p.get("formattedAddress", ""),
                            "walk_minutes": walk_mins,
                        }
                    )
                collected[label] = items
                if items:
                    score += 25
            else:
                collected[label] = []
        except Exception as exc:
            logger.warning("Nearby Search failed for %s: %s", label, exc)
            collected[label] = []

    return {
        "status": "ok",
        "categories": collected,
        "daily_needs_score": score,
    }


def get_street_view_metadata(lat: Optional[float], lng: Optional[float]) -> Dict[str, Any]:
    if lat is None or lng is None:
        return {"available": False}
    browser_key = os.getenv("NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY", "").strip()
    if not browser_key:
        return {"available": False, "reason": "Google Maps browser key not configured."}
    return {
        "available": True,
        "image_url": (
            f"https://maps.googleapis.com/maps/api/streetview?size=600x320"
            f"&location={lat},{lng}&fov=80&key={browser_key}"
        ),
    }
