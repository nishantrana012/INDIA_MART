import math
from typing import Any, Dict, List, Optional
from rapidfuzz import fuzz
from app.tools.image_tools import compare_photo_sets


def compute_text_similarity(text_a: str, text_b: str) -> float:
    if not text_a or not text_b:
        return 0.0
    token_score = fuzz.token_set_ratio(text_a.lower(), text_b.lower())
    partial_score = fuzz.partial_ratio(text_a.lower(), text_b.lower())
    return round((0.65 * token_score + 0.35 * partial_score) / 100.0, 3)


def _geo_close(a: Dict[str, Any], b: Dict[str, Any], max_km: float = 0.5) -> bool:
    lat1, lng1 = a.get("lat"), a.get("lng")
    lat2, lng2 = b.get("lat"), b.get("lng")
    if lat1 is None or lng1 is None or lat2 is None or lng2 is None:
        return False
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    dist = 2 * r * math.asin(min(1.0, math.sqrt(h)))
    return dist <= max_km


def detect_duplicate_listings(listings: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    groups: List[Dict[str, Any]] = []
    seen_pairs = set()

    for i in range(len(listings)):
        for j in range(i + 1, len(listings)):
            a = listings[i]
            b = listings[j]
            pair_key = tuple(sorted([str(a["code"]), str(b["code"])]))
            if pair_key in seen_pairs:
                continue

            matched_by: List[str] = []
            reasons: List[str] = []
            score = 0.0

            hashes_a = list(a.get("image_phashes") or ([a.get("image_phash")] if a.get("image_phash") else []))
            hashes_b = list(b.get("image_phashes") or ([b.get("image_phash")] if b.get("image_phash") else []))
            img_cmp = compare_photo_sets(hashes_a, hashes_b)
            if img_cmp["matched"]:
                matched_by.append("image_phash")
                score = max(score, float(img_cmp["similarity"]))
                reasons.append(
                    f"Perceptual photo hashes match across {img_cmp['matched_pairs']} photo pair(s) "
                    f"(similarity {int(float(img_cmp['similarity']) * 100)}%, Hamming distance {img_cmp['distance']})."
                )

            loc_a = (a.get("locality") or "").lower()
            loc_b = (b.get("locality") or "").lower()
            same_locality = bool(loc_a and loc_b and (loc_a in loc_b or loc_b in loc_a))
            geo_near = _geo_close(a, b)
            rent_a: Optional[float] = a.get("monthly_rent")
            rent_b: Optional[float] = b.get("monthly_rent")
            close_rent = bool(rent_a and rent_b and abs(rent_a - rent_b) <= 1500)
            same_bhk = bool(a.get("bhk") and b.get("bhk") and a["bhk"] == b["bhk"])

            text_sim = compute_text_similarity(a.get("description", ""), b.get("description", ""))
            if text_sim >= 0.85 or (text_sim >= 0.72 and same_bhk and (same_locality or geo_near or close_rent)):
                matched_by.append("text_similarity")
                score = max(score, text_sim)
                reasons.append(f"Listing descriptions share {int(text_sim * 100)}% text similarity.")

            if (same_locality or geo_near) and close_rent and same_bhk and (img_cmp["matched"] or text_sim >= 0.55):
                if "locality_and_rent" not in matched_by:
                    matched_by.append("locality_and_rent")
                reasons.append(
                    f"Same area ({a.get('locality')} / {b.get('locality')}) and nearly identical rent (₹{rent_a:,} vs ₹{rent_b:,})."
                )
                score = max(score, 0.85)

            if matched_by:
                seen_pairs.add(pair_key)
                reasons.append(
                    "Note: Identical photos do not prove which listing is genuine — verify original owner documents and property address before paying anything."
                )
                groups.append(
                    {
                        "group_key": f"DUP-{pair_key[0]}-{pair_key[1]}",
                        "member_codes": [a["code"], b["code"]],
                        "matched_by": matched_by,
                        "similarity_score": round(score, 3),
                        "reason": " ".join(reasons),
                    }
                )

    return groups
