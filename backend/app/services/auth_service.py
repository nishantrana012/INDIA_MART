import hashlib
import hmac
import os
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional
import jwt
from fastapi import Cookie, Depends, Header, HTTPException, Response, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session
from app.config import load_settings
from app.database.db import get_db
from app.models.models import Membership, RefreshToken, User

ACCESS_TOKEN_TTL_MINUTES = 15
REFRESH_TOKEN_TTL_DAYS = 7
REFRESH_COOKIE_NAME = "flathunt_refresh_token"
CSRF_COOKIE_NAME = "flathunt_csrf_token"
MAX_FAILED_LOGINS = 5
LOCKOUT_MINUTES = 15

bearer_scheme = HTTPBearer(auto_error=False)


def hash_password(password: str) -> str:
    salt = os.urandom(16)
    derived = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1)
    return f"scrypt${salt.hex()}${derived.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        algo, salt_hex, hash_hex = stored_hash.split("$", 2)
        if algo != "scrypt":
            return False
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(hash_hex)
        candidate = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1)
        return hmac.compare_digest(candidate, expected)
    except Exception:
        return False


def create_access_token(user_id: int, email: str) -> str:
    settings = load_settings()
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_id),
        "email": email,
        "type": "access",
        "iat": now,
        "exp": now + timedelta(minutes=ACCESS_TOKEN_TTL_MINUTES),
    }
    return jwt.encode(payload, settings.auth_secret, algorithm="HS256")


def decode_access_token(token: str) -> Optional[Dict[str, Any]]:
    settings = load_settings()
    try:
        payload = jwt.decode(token, settings.auth_secret, algorithms=["HS256"])
        if payload.get("type") != "access":
            return None
        return payload
    except jwt.PyJWTError:
        return None


def _hash_refresh_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def issue_refresh_session(db: Session, user: User, response: Response) -> str:
    raw_refresh = secrets.token_urlsafe(48)
    csrf_token = secrets.token_urlsafe(24)
    expires_at = datetime.now(timezone.utc) + timedelta(days=REFRESH_TOKEN_TTL_DAYS)
    db.add(
        RefreshToken(
            user_id=user.id,
            token_hash=_hash_refresh_token(raw_refresh),
            expires_at=expires_at,
        )
    )
    db.commit()

    is_prod = load_settings().environment == "production"
    response.set_cookie(
        key=REFRESH_COOKIE_NAME,
        value=raw_refresh,
        httponly=True,
        secure=is_prod,
        samesite="lax",
        max_age=REFRESH_TOKEN_TTL_DAYS * 86400,
        path="/",
    )
    response.set_cookie(
        key=CSRF_COOKIE_NAME,
        value=csrf_token,
        httponly=False,
        secure=is_prod,
        samesite="lax",
        max_age=REFRESH_TOKEN_TTL_DAYS * 86400,
        path="/",
    )
    return csrf_token


def rotate_refresh_session(
    db: Session,
    raw_refresh: Optional[str],
    csrf_cookie: Optional[str],
    csrf_header: Optional[str],
    response: Response,
) -> Dict[str, Any]:
    if not raw_refresh:
        raise HTTPException(status_code=401, detail="Refresh session missing.")
    if not csrf_cookie or not csrf_header or not hmac.compare_digest(csrf_cookie, csrf_header):
        raise HTTPException(status_code=403, detail="Invalid CSRF token.")

    token_hash = _hash_refresh_token(raw_refresh)
    record = db.query(RefreshToken).filter(RefreshToken.token_hash == token_hash).first()
    now = datetime.now(timezone.utc)
    if not record or record.revoked_at is not None:
        raise HTTPException(status_code=401, detail="Refresh token revoked or invalid.")
    exp = record.expires_at
    if exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)
    if exp < now:
        raise HTTPException(status_code=401, detail="Refresh token expired.")

    record.revoked_at = now
    user = db.query(User).filter(User.id == record.user_id).first()
    if not user:
        db.commit()
        raise HTTPException(status_code=401, detail="User not found.")

    csrf_token = issue_refresh_session(db, user, response)
    access_token = create_access_token(user.id, user.email)
    return {"token": access_token, "csrf_token": csrf_token, "user": serialize_user(user, db)}


def revoke_refresh_session(
    db: Session,
    raw_refresh: Optional[str],
    response: Response,
) -> None:
    if raw_refresh:
        token_hash = _hash_refresh_token(raw_refresh)
        record = db.query(RefreshToken).filter(RefreshToken.token_hash == token_hash).first()
        if record and record.revoked_at is None:
            record.revoked_at = datetime.now(timezone.utc)
            db.commit()
    response.delete_cookie(REFRESH_COOKIE_NAME, path="/")
    response.delete_cookie(CSRF_COOKIE_NAME, path="/")


def check_and_record_login_failure(db: Session, user: User) -> None:
    user.failed_login_attempts = (user.failed_login_attempts or 0) + 1
    if user.failed_login_attempts >= MAX_FAILED_LOGINS:
        user.locked_until = datetime.now(timezone.utc) + timedelta(minutes=LOCKOUT_MINUTES)
    db.commit()


def clear_login_failures(db: Session, user: User) -> None:
    if user.failed_login_attempts or user.locked_until:
        user.failed_login_attempts = 0
        user.locked_until = None
        db.commit()


def is_user_locked(user: User) -> bool:
    if not user.locked_until:
        return False
    locked_until = user.locked_until
    if locked_until.tzinfo is None:
        locked_until = locked_until.replace(tzinfo=timezone.utc)
    return locked_until > datetime.now(timezone.utc)


def serialize_user(user: User, db: Optional[Session] = None) -> Dict[str, Any]:
    pref = user.preferences[0] if user.preferences else None
    memberships_payload: List[Dict[str, Any]] = []
    if db is not None:
        rows = db.query(Membership).filter(Membership.user_id == user.id).all()
        for m in rows:
            org = m.organization
            memberships_payload.append(
                {
                    "organization_id": m.organization_id,
                    "organization_name": org.name if org else "",
                    "slug": org.slug if org else "",
                    "display_name": org.display_name if org else "FlatHunt AI",
                    "logo_url": org.logo_url if org else None,
                    "primary_color": org.primary_color if org else "#4f46e5",
                    "role": m.role,
                    "customer_consent_granted": m.customer_consent_granted,
                }
            )
    return {
        "id": user.id,
        "name": user.name,
        "email": user.email,
        "origin_city": user.origin_city,
        "destination_city": user.destination_city,
        "move_in_days": user.move_in_days,
        "memberships": memberships_payload,
        "preferences": (
            {
                "monthly_budget": pref.monthly_budget,
                "preferred_bhk": pref.preferred_bhk,
                "office_location": pref.office_location,
                "office_lat": pref.office_lat,
                "office_lng": pref.office_lng,
                "geocode_status": pref.geocode_status,
                "geocode_provider": pref.geocode_provider,
                "lease_months": pref.lease_months,
                "sharing_with": pref.sharing_with,
                "tenant_type": pref.tenant_type,
                "dietary_preference": pref.dietary_preference,
            }
            if pref
            else None
        ),
    }


def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    if credentials is None or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required. Please sign in.",
        )
    payload = decode_access_token(credentials.credentials)
    if not payload or not payload.get("sub"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired session token. Please sign in again.",
        )
    user = db.query(User).filter(User.id == int(payload["sub"])).first()
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User account not found.",
        )
    return user


def validate_csrf_cookies(
    flathunt_refresh_token: Optional[str] = Cookie(default=None),
    flathunt_csrf_token: Optional[str] = Cookie(default=None),
    x_csrf_token: Optional[str] = Header(default=None),
):
    return flathunt_refresh_token, flathunt_csrf_token, x_csrf_token
