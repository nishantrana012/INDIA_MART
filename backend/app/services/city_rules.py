import json
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict

RULES_PATH = Path(__file__).resolve().parent.parent / "data" / "city_rules.json"


@lru_cache(maxsize=1)
def _load_all_city_rules() -> Dict[str, Any]:
    with RULES_PATH.open("r", encoding="utf-8") as handle:
        return json.load(handle)


def get_city_rules(city: str = "") -> Dict[str, Any]:
    rules = _load_all_city_rules()
    normalized = (city or "").strip().lower()
    for key, payload in rules.items():
        if key != "default" and key in normalized:
            return payload
    if any(alias in normalized for alias in ("bangalore", "bengaluru")):
        return rules.get("bengaluru", rules["default"])
    if any(alias in normalized for alias in ("gurgaon", "gurugram", "noida", "ncr", "new delhi")):
        return rules.get("delhi", rules["default"])
    return rules["default"]
