from typing import Optional
from sqlalchemy.orm import Session
from app.models.models import ApiUsageEvent


def record_api_usage(
    db: Optional[Session],
    provider: str,
    operation: str,
    estimated_cost_inr: float,
    user_id: Optional[int] = None,
) -> None:
    if db is None:
        return
    try:
        db.add(
            ApiUsageEvent(
                user_id=user_id,
                provider=provider,
                operation=operation,
                estimated_cost_inr=round(float(estimated_cost_inr), 4),
            )
        )
        db.flush()
    except Exception:
        pass
