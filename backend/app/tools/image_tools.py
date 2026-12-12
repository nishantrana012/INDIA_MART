import base64
import hashlib
import io
import json
import logging
import os
import random
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional
from PIL import Image, ImageDraw
import imagehash

logger = logging.getLogger("flathunt.images")


def compute_image_phash(image_path: Optional[str] = None, image_bytes: Optional[bytes] = None) -> str:
    if image_bytes is not None:
        with Image.open(io.BytesIO(image_bytes)) as img:
            return str(imagehash.phash(img))
    if image_path is not None:
        with Image.open(image_path) as img:
            return str(imagehash.phash(img))
    raise ValueError("Provide image_path or image_bytes")


def hamming_distance(hash_a: Optional[str], hash_b: Optional[str]) -> Optional[int]:
    if not hash_a or not hash_b:
        return None
    try:
        return imagehash.hex_to_hash(hash_a) - imagehash.hex_to_hash(hash_b)
    except Exception:
        return None


def compare_image_hashes(hash_a: Optional[str], hash_b: Optional[str], threshold: int = 8) -> Dict[str, object]:
    dist = hamming_distance(hash_a, hash_b)
    if dist is None:
        return {"matched": False, "distance": None, "similarity": 0.0}
    similarity = max(0.0, round(1.0 - (dist / 64.0), 3))
    return {
        "matched": dist <= threshold,
        "distance": int(dist),
        "similarity": similarity,
    }


def compare_photo_sets(hashes_a: List[str], hashes_b: List[str], threshold: int = 8) -> Dict[str, Any]:
    clean_a = [h for h in hashes_a if h]
    clean_b = [h for h in hashes_b if h]
    if not clean_a or not clean_b:
        return {"matched": False, "distance": None, "similarity": 0.0, "matched_pairs": 0}

    best_distance: Optional[int] = None
    best_similarity = 0.0
    matched_pairs = 0
    for ha in clean_a:
        for hb in clean_b:
            res = compare_image_hashes(ha, hb, threshold=threshold)
            dist = res.get("distance")
            sim = float(res.get("similarity") or 0.0)
            if res.get("matched"):
                matched_pairs += 1
            if isinstance(dist, int) and (best_distance is None or dist < best_distance):
                best_distance = dist
                best_similarity = sim

    return {
        "matched": matched_pairs > 0,
        "distance": best_distance,
        "similarity": best_similarity,
        "matched_pairs": matched_pairs,
    }


def web_detect_image(image_bytes: bytes) -> Dict[str, Any]:
    api_key = os.getenv("GOOGLE_CLOUD_VISION_API_KEY", "").strip()
    creds_path = os.getenv("GOOGLE_CLOUD_VISION_CREDENTIALS", "").strip()
    if not api_key and not creds_path:
        return {
            "status": "unavailable",
            "full_matching_images": [],
            "pages_with_matching_images": [],
        }

    if api_key:
        try:
            payload = json.dumps(
                {
                    "requests": [
                        {
                            "image": {"content": base64.b64encode(image_bytes).decode("ascii")},
                            "features": [{"type": "WEB_DETECTION", "maxResults": 8}],
                        }
                    ]
                }
            ).encode("utf-8")
            req = urllib.request.Request(
                f"https://vision.googleapis.com/v1/images:annotate?key={api_key}",
                data=payload,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=8) as resp:
                body = json.loads(resp.read().decode("utf-8"))
            web = (body.get("responses") or [{}])[0].get("webDetection") or {}
            full_matches = [item.get("url") for item in web.get("fullMatchingImages", []) if item.get("url")]
            pages = [item.get("url") for item in web.get("pagesWithMatchingImages", []) if item.get("url")]
            return {
                "status": "live",
                "full_matching_images": full_matches[:5],
                "pages_with_matching_images": pages[:5],
            }
        except Exception as exc:
            logger.warning("Vision API web detection failed", extra={"error": str(exc)})
            return {"status": "error", "full_matching_images": [], "pages_with_matching_images": []}

    return {
        "status": "unavailable",
        "full_matching_images": [],
        "pages_with_matching_images": [],
    }


def _draw_unique_room_photo(path: Path, key: str, label: str) -> None:
    seed = int(hashlib.sha256(key.encode("utf-8")).hexdigest()[:8], 16)
    rng = random.Random(seed)
    bg_shade = rng.randint(220, 248)
    img = Image.new("RGB", (640, 420), (bg_shade, bg_shade - 4, bg_shade - 8))
    draw = ImageDraw.Draw(img)

    for _ in range(14):
        x0 = rng.randint(0, 520)
        y0 = rng.randint(20, 340)
        w = rng.randint(50, 220)
        h = rng.randint(35, 160)
        c_r = rng.randint(30, 210)
        c_g = rng.randint(40, 210)
        c_b = rng.randint(60, 220)
        shape_kind = rng.choice(["rect", "ellipse", "line"])
        if shape_kind == "rect":
            draw.rectangle([x0, y0, min(639, x0 + w), min(419, y0 + h)], fill=(c_r, c_g, c_b), outline="#1e293b", width=2)
        elif shape_kind == "ellipse":
            draw.ellipse([x0, y0, min(639, x0 + w), min(419, y0 + h)], fill=(c_r, c_g, c_b), outline="#0f172a", width=2)
        else:
            draw.line([x0, y0, min(639, x0 + w), min(419, y0 + h)], fill=(c_r, c_g, c_b), width=rng.randint(6, 18))

    draw.rectangle([0, 0, 640, 38], fill="#0f172a")
    draw.text((16, 12), label, fill="#f8fafc")
    img.save(path, format="JPEG", quality=90)


def generate_sample_property_images(output_dir: Path, force: bool = False) -> Dict[str, str]:
    output_dir.mkdir(parents=True, exist_ok=True)
    labels = {
        "photo_a": "Listing A - 1BHK KR Puram",
        "photo_bd_shared": "Brookefield 2BHK Living Room",
        "photo_c": "Listing C - Kundalahalli 2BHK",
        "photo_e": "Listing E - Mahadevapura 2BHK",
        "photo_g": "Listing G - Marathahalli 2BHK",
        "photo_h": "Listing H - Doddanekundi 2BHK",
        "photo_i": "Listing I - Vignan Nagar 2BHK",
        "photo_j": "Listing J - Hoodi 2BHK",
        "photo_k": "Listing K - Garudacharpalya 2BHK",
        "photo_l": "Listing L - Bellandur 2BHK",
    }
    paths: Dict[str, str] = {}
    for key, label in labels.items():
        file_path = output_dir / f"{key}.jpg"
        if force or not file_path.exists():
            _draw_unique_room_photo(file_path, key, label)
        paths[key] = str(file_path)

    d_copy = output_dir / "photo_d_whatsapp.jpg"
    if force or not d_copy.exists():
        with Image.open(paths["photo_bd_shared"]) as img:
            img.resize((600, 394)).save(d_copy, format="JPEG", quality=75)
    paths["photo_d_whatsapp"] = str(d_copy)
    return paths
