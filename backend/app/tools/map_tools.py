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
    {"terms": ["bagmane constellation business park", "bagmane tech park"], "postcode": "560048", "formatted_address": "Bagmane Constellation Business Park, Mahadevapura, Bengaluru, Karnataka 560048", "lat": 12.9784, "lng": 77.6946},
    {"terms": ["indiranagar"], "postcode": "560038", "formatted_address": "Indiranagar, Bengaluru, Karnataka 560038", "lat": 12.9784, "lng": 77.6408},
    {"terms": ["whitefield", "itpl"], "postcode": "560066", "formatted_address": "ITPL, Whitefield, Bengaluru, Karnataka 560066", "lat": 12.9855, "lng": 77.7369},
    {"terms": ["electronic city"], "postcode": "560100", "formatted_address": "Electronic City Phase 1, Bengaluru, Karnataka 560100", "lat": 12.8452, "lng": 77.6602},
    {"terms": ["koramangala"], "postcode": "560034", "formatted_address": "Koramangala, Bengaluru, Karnataka 560034", "lat": 12.9352, "lng": 77.6245},
    {"terms": ["hsr layout"], "postcode": "560102", "formatted_address": "HSR Layout, Bengaluru, Karnataka 560102", "lat": 12.9121, "lng": 77.6446},
    {"terms": ["manyata tech park"], "postcode": "560045", "formatted_address": "Manyata Tech Park, Nagawara, Bengaluru, Karnataka 560045", "lat": 13.0458, "lng": 77.6203},
    {"terms": ["ecospace", "bellandur"], "postcode": "560103", "formatted_address": "Bellandur, Bengaluru, Karnataka 560103", "lat": 12.9279, "lng": 77.6762},
    {"terms": ["marathahalli"], "postcode": "560037", "formatted_address": "Marathahalli, Bengaluru, Karnataka 560037", "lat": 12.9591, "lng": 77.6974},
    {"terms": ["brookefield"], "postcode": "560037", "formatted_address": "Brookefield, Bengaluru, Karnataka 560037", "lat": 12.9635, "lng": 77.7138},
    {"terms": ["doddanekundi"], "postcode": "560037", "formatted_address": "Doddanekundi, Bengaluru, Karnataka 560037", "lat": 12.9718, "lng": 77.6989},
    {"terms": ["mahadevapura"], "postcode": "560048", "formatted_address": "Mahadevapura, Bengaluru, Karnataka 560048", "lat": 12.9875, "lng": 77.6975},
    {"terms": ["hoodi"], "postcode": "560048", "formatted_address": "Hoodi, Bengaluru, Karnataka 560048", "lat": 12.9916, "lng": 77.7161},
    {"terms": ["garudacharpalya"], "postcode": "560048", "formatted_address": "Garudacharpalya, Bengaluru, Karnataka 560048", "lat": 12.9935, "lng": 77.7021},
    {"terms": ["kundalahalli"], "postcode": "560037", "formatted_address": "Kundalahalli, Bengaluru, Karnataka 560037", "lat": 12.9569, "lng": 77.7165},
    {"terms": ["vignan nagar"], "postcode": "560075", "formatted_address": "Vignan Nagar, Bengaluru, Karnataka 560075", "lat": 12.9741, "lng": 77.6805},
    {"terms": ["kr puram", "tin factory"], "postcode": "560036", "formatted_address": "KR Puram, Bengaluru, Karnataka 560036", "lat": 12.9968, "lng": 77.6692},
    {"terms": ["hitec city", "gachibowli", "madhapur"], "postcode": "500081", "formatted_address": "HITEC City, Madhapur, Hyderabad, Telangana 500081", "lat": 17.4435, "lng": 78.3772},
    {"terms": ["hinjewadi", "hinjawadi"], "postcode": "411057", "formatted_address": "Hinjewadi Rajiv Gandhi Infotech Park, Pune, Maharashtra 411057", "lat": 18.5913, "lng": 73.7389},
    {"terms": ["kharadi", "magarpatta"], "postcode": "411014", "formatted_address": "Kharadi, Pune, Maharashtra 411014", "lat": 18.5515, "lng": 73.9510},
    {"terms": ["dlf cyber city"], "postcode": "122002", "formatted_address": "DLF Cyber City, Gurugram, Haryana 122002", "lat": 28.4950, "lng": 77.0895},
    {"terms": ["bandra kurla complex"], "postcode": "400051", "formatted_address": "Bandra Kurla Complex, Mumbai, Maharashtra 400051", "lat": 19.0653, "lng": 72.8682},
    {"terms": ["tidel park"], "postcode": "600113", "formatted_address": "TIDEL Park, OMR, Chennai, Tamil Nadu 600113", "lat": 12.9896, "lng": 80.2493},
    {"terms": ["sector 62 noida"], "postcode": "201309", "formatted_address": "Sector 62, Noida, Uttar Pradesh 201309", "lat": 28.6279, "lng": 77.3649},
]


def _word_boundary_match(text: str, phrase: str) -> bool:
    pattern = r"(?<!\w)" + re.escape(phrase.lower()) + r"(?!\w)"
    return bool(re.search(pattern, text.lower()))


def _clean_pincode(pincode: Optional[str]) -> str:
    digits = re.sub(r"\D", "", pincode or "")
    return digits if len(digits) == 6 else ""


def _curated_prefix_matches(query: str, city: Optional[str] = None, pincode: Optional[str] = None) -> List[Dict[str, Any]]:
    q = query.strip().lower()
    pin = _clean_pincode(pincode)
    city_l = (city or "").strip().lower()
    matches: List[Dict[str, Any]] = []
    for item in CURATED_LANDMARK_COORDS:
        addr_l = item["formatted_address"].lower()
        pin_hit = bool(pin and item.get("postcode") == pin)
        q_hit = bool(q and any(q in term or q in addr_l for term in item["terms"]))
        if (pin and pin_hit) or (not pin and q_hit) or (pin and q_hit and pin_hit):
            if city_l and not pin_hit and city_l not in addr_l and len(q) < 4:
                continue
            matches.append(
                {
                    "place_id": f"curated:{item['terms'][0]}",
                    "formatted_address": item["formatted_address"],
                    "lat": item["lat"],
                    "lng": item["lng"],
                    "postcode": item.get("postcode"),
                    "provider": "curated_fallback",
                    "geocode_status": "approximate",
                    "confidence": 0.8 if pin_hit else 0.75,
                }
            )
    return matches[:6]


def _nominatim_search(query: str, city: Optional[str] = None, pincode: Optional[str] = None) -> List[Dict[str, Any]]:
    pin = _clean_pincode(pincode)
    q_clean = query.strip()
    if not q_clean and not pin:
        return []
    parts = [p for p in [q_clean, city.strip() if city else "", pin] if p]
    search_text = ", ".join(parts)
    try:
        params: Dict[str, str] = {
            "format": "jsonv2",
            "countrycodes": "in",
            "addressdetails": "1",
            "limit": "6",
            "q": search_text,
        }
        if pin and not q_clean:
            params = {
                "format": "jsonv2",
                "countrycodes": "in",
                "addressdetails": "1",
                "limit": "6",
                "postalcode": pin,
            }
            if city and city.strip():
                params["city"] = city.strip()
        resp = httpx.get(
            "https://nominatim.openstreetmap.org/search",
            params=params,
            headers={"User-Agent": "FlatHuntAI/2.0 (relocation-assistant)"},
            timeout=4.5,
        )
        if resp.status_code == 200:
            rows = resp.json()
            out: List[Dict[str, Any]] = []
            for r in rows[:6]:
                addr = r.get("address") or {}
                out.append(
                    {
                        "place_id": f"osm:{r.get('place_id', '')}",
                        "formatted_address": r.get("display_name", search_text),
                        "lat": float(r["lat"]),
                        "lng": float(r["lon"]),
                        "postcode": addr.get("postcode") or pin or None,
                        "provider": "osm_nominatim",
                        "geocode_status": "exact" if pin else "approximate",
                        "confidence": 0.85 if pin else 0.75,
                    }
                )
            return out
    except Exception as exc:
        logger.debug("Nominatim search failed: %s", exc)
    return []


def _offline_geocode_fallback(query: str, city: Optional[str] = None, pincode: Optional[str] = None) -> List[Dict[str, Any]]:
    q_clean = query.strip()
    pin = _clean_pincode(pincode)
    matches: List[Dict[str, Any]] = []
    for item in CURATED_LANDMARK_COORDS:
        pin_hit = bool(pin and item.get("postcode") == pin)
        word_hit = bool(q_clean and any(_word_boundary_match(q_clean, term) for term in item["terms"]))
        if word_hit or pin_hit:
            matches.append(
                {
                    "formatted_address": item["formatted_address"],
                    "lat": item["lat"],
                    "lng": item["lng"],
                    "postcode": item.get("postcode"),
                    "place_id": f"curated:{item['terms'][0]}",
                    "provider": "curated_fallback",
                    "geocode_status": "approximate",
                    "confidence": 0.8 if pin_hit else 0.75,
                    "location_type": "APPROXIMATE",
                }
            )
    if not matches and pin:
        return _nominatim_search(q_clean, city=city, pincode=pin)
    return matches[:5]


def _normalize_query(query: str, city: Optional[str], pincode: Optional[str] = None) -> str:
    parts = [p.strip().lower() for p in [query, city or "", _clean_pincode(pincode)] if p and p.strip()]
    return " | ".join(parts)


def geocode_place(
    query: str,
    city: Optional[str] = None,
    db: Optional[Session] = None,
    pincode: Optional[str] = None,
) -> List[Dict[str, Any]]:
    q = query.strip()
    pin = _clean_pincode(pincode)
    if not q and not pin:
        return []

    norm_key = _normalize_query(q, city, pin)
    if db is not None:
        cached = db.query(GeocodeCache).filter(GeocodeCache.normalized_query == norm_key).first()
        if cached and isinstance(cached.results, list):
            return cached.results

    settings = load_settings()
    base_parts = [p for p in [q, city.strip() if city and city.strip().lower() not in q.lower() else "", pin] if p]
    full_query = ", ".join(base_parts)
    results: List[Dict[str, Any]] = []
    provider_used = "none"

    if settings.google_maps_server_key:
        try:
            params: Dict[str, str] = {
                "address": full_query,
                "region": "in",
                "key": settings.google_maps_server_key,
            }
            comp_parts = ["country:IN"]
            if city and city.strip():
                comp_parts.append(f"locality:{city.strip()}")
            if pin:
                comp_parts.append(f"postal_code:{pin}")
            params["components"] = "|".join(comp_parts)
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
        results = _offline_geocode_fallback(q, city, pincode=pin)
        if results:
            provider_used = results[0].get("provider", "curated_fallback")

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
                postcode = None
                for comp in r.get("address_components") or []:
                    if "postal_code" in (comp.get("types") or []):
                        postcode = comp.get("long_name")
                        break
                return {
                    "formatted_address": r.get("formatted_address", f"{lat:.4f}, {lng:.4f}"),
                    "lat": lat,
                    "lng": lng,
                    "postcode": postcode,
                    "provider": "google_maps",
                    "resolved": True,
                }
        except Exception as exc:
            logger.warning("Google Reverse Geocoding exception: %s", exc)

    try:
        resp = httpx.get(
            "https://nominatim.openstreetmap.org/reverse",
            params={"format": "jsonv2", "lat": str(lat), "lon": str(lng), "addressdetails": "1"},
            headers={"User-Agent": "FlatHuntAI/2.0 (relocation-assistant)"},
            timeout=4.0,
        )
        if resp.status_code == 200:
            data = resp.json()
            if data.get("display_name"):
                return {
                    "formatted_address": data["display_name"],
                    "lat": lat,
                    "lng": lng,
                    "postcode": (data.get("address") or {}).get("postcode"),
                    "provider": "osm_nominatim",
                    "resolved": True,
                }
    except Exception as exc:
        logger.debug("Nominatim reverse failed: %s", exc)

    return {
        "formatted_address": f"Pinned Coordinates ({lat:.5f}, {lng:.5f})",
        "lat": lat,
        "lng": lng,
        "postcode": None,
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


def places_autocomplete(query: str, city: Optional[str] = None, pincode: Optional[str] = None) -> List[Dict[str, Any]]:
    settings = load_settings()
    pin = _clean_pincode(pincode)
    q = query.strip()
    if not q and not pin:
        return []

    if settings.google_maps_server_key:
        try:
            input_text = ", ".join(p for p in [q, city.strip() if city else "", pin] if p)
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
                for s in suggestions[:6]:
                    pred = s.get("placePrediction", {})
                    if pred:
                        out.append(
                            {
                                "place_id": pred.get("placeId", ""),
                                "formatted_address": pred.get("text", {}).get("text", ""),
                                "postcode": pin or None,
                                "provider": "google_places",
                            }
                        )
                if out:
                    return out
            logger.warning("Places Autocomplete HTTP %s", resp.status_code)
        except Exception as exc:
            logger.warning("Places Autocomplete exception: %s", exc)

    geoapify_key = os.getenv("GEOAPIFY_API_KEY", "").strip()
    if geoapify_key:
        try:
            input_text = ", ".join(p for p in [q, city.strip() if city else "", pin] if p)
            resp = httpx.get(
                "https://api.geoapify.com/v1/geocode/autocomplete",
                params={"text": input_text, "filter": "countrycode:in", "limit": 6, "apiKey": geoapify_key},
                timeout=5.0,
            )
            if resp.status_code == 200:
                feats = resp.json().get("features", [])
                out = []
                for feat in feats[:6]:
                    props = feat.get("properties", {})
                    coords = feat.get("geometry", {}).get("coordinates", [])
                    if len(coords) >= 2:
                        out.append(
                            {
                                "place_id": f"geoapify:{props.get('place_id', '')}",
                                "formatted_address": props.get("formatted", input_text),
                                "lat": float(coords[1]),
                                "lng": float(coords[0]),
                                "postcode": props.get("postcode") or pin or None,
                                "provider": "geoapify",
                            }
                        )
                if out:
                    return out
        except Exception as exc:
            logger.warning("Geoapify autocomplete exception: %s", exc)

    curated = _curated_prefix_matches(q, city=city, pincode=pin)
    osm = _nominatim_search(q, city=city, pincode=pin) if (len(q) >= 3 or pin) else []
    seen = {c["formatted_address"].lower() for c in curated}
    combined = list(curated)
    for item in osm:
        if item["formatted_address"].lower() not in seen:
            combined.append(item)
            seen.add(item["formatted_address"].lower())
    return combined[:6]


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


def _osm_nearby_daily_needs(lat: float, lng: float) -> Optional[Dict[str, Any]]:
    query = (
        f"[out:json][timeout:5];("
        f'node["railway"~"station|subway_entrance"](around:2000,{lat},{lng});'
        f'node["highway"="bus_stop"](around:1200,{lat},{lng});'
        f'node["shop"~"supermarket|convenience"](around:1500,{lat},{lng});'
        f'node["amenity"~"hospital|clinic|pharmacy"](around:1800,{lat},{lng});'
        f");out body 30;"
    )
    try:
        resp = httpx.post("https://overpass-api.de/api/interpreter", data={"data": query}, timeout=5.0)
        if resp.status_code != 200:
            return None
        elements = resp.json().get("elements", [])
        if not elements:
            return None
        collected: Dict[str, List[Dict[str, Any]]] = {"transit": [], "groceries": [], "healthcare": []}
        for el in elements:
            tags = el.get("tags") or {}
            elat, elng = el.get("lat"), el.get("lon")
            if elat is None or elng is None:
                continue
            name = tags.get("name") or tags.get("operator") or ""
            if not name:
                continue
            item = {
                "name": name,
                "address": tags.get("addr:street") or tags.get("railway") or tags.get("amenity") or tags.get("shop") or "OSM POI",
                "lat": float(elat),
                "lng": float(elng),
                "walk_minutes": _walk_minutes(lat, lng, float(elat), float(elng)),
            }
            if tags.get("railway") or tags.get("highway") == "bus_stop":
                if len(collected["transit"]) < 5:
                    collected["transit"].append(item)
            elif tags.get("shop"):
                if len(collected["groceries"]) < 5:
                    collected["groceries"].append(item)
            elif tags.get("amenity"):
                if len(collected["healthcare"]) < 5:
                    collected["healthcare"].append(item)
        for cat in collected:
            collected[cat].sort(key=lambda x: x["walk_minutes"] or 999)
        score = sum(30 for cat in collected if collected[cat])
        if score == 0:
            return None
        return {
            "status": "osm_fallback",
            "google_places_live": False,
            "categories": collected,
            "daily_needs_score": min(100, score),
        }
    except Exception as exc:
        logger.debug("OSM Overpass nearby failed: %s", exc)
        return None


def nearby_daily_needs(lat: Optional[float], lng: Optional[float]) -> Dict[str, Any]:
    if lat is None or lng is None:
        return {"status": "unavailable", "reason": "Property location is unresolved.", "categories": {}}

    settings = load_settings()
    if not settings.google_maps_server_key:
        osm = _osm_nearby_daily_needs(float(lat), float(lng))
        if osm:
            return osm
        return {
            "status": "unavailable",
            "google_places_live": False,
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
                            "lat": plat,
                            "lng": plng,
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
        "google_places_live": True,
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
