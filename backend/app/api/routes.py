import hashlib
import hmac
import io
import json
import os
import re
import secrets
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional
import pandas as pd
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.responses import Response as RawResponse
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.agents.agreement_reader import analyse_agreement
from app.agents.commute_agent import analyse_commutes_for_properties
from app.agents.orchestrator import draft_broker_message, draft_broker_message_with_meta, handle_chat_request
from app.agents.visit_planner_agent import plan_weekend_visits
from app.config import load_settings
from app.database.db import get_db
from app.models.models import (
    AgentActivityLog,
    ApiUsageEvent,
    ApprovalRecord,
    AuthActionToken,
    BackgroundJob,
    BrokerMessage,
    BrokerOwner,
    ConversationMessage,
    DuplicateGroup,
    ExtractedClause,
    FeedbackMetric,
    Membership,
    NotificationPreference,
    Organization,
    Property,
    PropertyPhoto,
    PropertyVisit,
    RefreshToken,
    RentalAgreement,
    SupportTicket,
    User,
    UserPreference,
    VisitFeedback,
)
from app.schemas.schemas import (
    AgreementAnalyseRequest,
    AnalyseListingsRequest,
    ApprovalDecisionRequest,
    BulkUploadJsonRequest,
    BulkWhatsAppParseRequest,
    ChatRequest,
    CommuteAnalyseRequest,
    CompareListingsRequest,
    EmailVerifyRequest,
    FeedbackCreateRequest,
    FinanceCalculateRequest,
    ForgotPasswordRequest,
    LoginRequest,
    MessageDraftRequest,
    NotificationPreferencesUpdateRequest,
    OrganizationCreateRequest,
    OrgBrandingUpdateRequest,
    OrgConsentRequest,
    OrgMemberInviteRequest,
    PropertyCreateInput,
    RegisterRequest,
    ResetPasswordRequest,
    ShortlistToggleRequest,
    StaffDraftActionRequest,
    SupportEscalateRequest,
    TicketUpdateRequest,
    UpdatePreferencesRequest,
    VisitFeedbackRequest,
    VisitScheduleRequest,
    WhatsAppParseRequest,
)
from app.services.analysis_service import (
    compute_rent_fairness,
    log_activity,
    parse_listing_screenshot,
    parse_whatsapp_listing_text,
    property_to_dict,
    run_full_property_analysis,
    split_bulk_whatsapp_listings,
)
from app.services.auth_service import (
    check_and_record_login_failure,
    clear_login_failures,
    create_access_token,
    get_current_user,
    hash_password,
    is_user_locked,
    issue_refresh_session,
    revoke_refresh_session,
    rotate_refresh_session,
    serialize_user,
    validate_csrf_cookies,
    verify_password,
)
from app.services.messaging_service import (
    dispatch_approved_message,
    notify_user_event,
    process_inbound_whatsapp_webhook,
    send_email_message,
    verify_whatsapp_webhook_signature,
)
from app.services.usage_service import record_api_usage
from app.services.org_service import (
    add_org_member,
    compute_org_metrics,
    create_organization_for_user,
    get_customer_workspace_for_staff,
    get_primary_membership,
    list_org_customer_queue,
    require_staff_membership,
    resolve_support_ticket,
    staff_review_customer_draft,
)
from app.services.pii_service import decrypt_sensitive_text, encrypt_sensitive_text
from app.services.job_queue import submit_background_job, update_job_status
from app.services.rate_limit import limiter
from app.services.seed_service import seed_sample_workspace_for_user
from app.services.storage_service import (
    MAX_DATA_BYTES,
    MAX_IMAGE_BYTES,
    MAX_PDF_BYTES,
    create_signed_object_url,
    is_pdf_magic,
    read_object_bytes,
    save_object_bytes,
    sniff_image_mime,
    verify_signed_object_access,
)
from app.tools.commute_tools import compute_delivery_route_preview
from app.tools.financial_tools import calculate_rental_cost
from app.tools.image_tools import compute_image_phash, web_detect_image
from app.tools.map_tools import (
    geocode_place,
    get_street_view_metadata,
    nearby_daily_needs,
    places_autocomplete,
    resolve_office_coordinates,
    reverse_geocode_coords,
    validate_address,
)
from app.tools.pdf_tools import extract_image_agreement_text, extract_pdf_pages
from app.tools.visit_planner_tools import build_visit_route_legs

router = APIRouter(prefix="/api", tags=["FlatHunt AI"])

ROOT_DIR = Path(__file__).resolve().parents[3]
SAMPLE_IMG_DIR = ROOT_DIR / "data" / "sample_images"
MAX_CSV_ROWS = 500
AGREEMENT_RETENTION_DAYS = 90


def _next_property_code(db: Session, user_id: int) -> str:
    existing = {
        p.code for p in db.query(Property.code).filter(Property.user_id == user_id).all()
    }
    for letter in "ABCDEFGHIJKLMNOPQRSTUVWXYZ":
        if letter not in existing:
            return letter
    idx = len(existing) + 1
    while f"P{idx}" in existing:
        idx += 1
    return f"P{idx}"


def _create_property_from_dict(
    db: Session, user_id: int, item: Dict[str, Any], skip_geocode: bool = False
) -> Property:
    code = item.get("code") or _next_property_code(db, user_id)
    if db.query(Property).filter(Property.user_id == user_id, Property.code == code).first():
        code = _next_property_code(db, user_id)

    rent = item.get("monthly_rent")
    dep = item.get("deposit")
    dep_m = item.get("deposit_months")
    if dep is None and rent is not None and dep_m is not None:
        dep = int(round(rent * dep_m))
    elif dep_m is None and rent and dep is not None and rent > 0:
        dep_m = round(dep / rent, 1)

    maint = item.get("maintenance")
    maint_spec = item.get("maintenance_specified")
    if maint_spec is None:
        maint_spec = maint is not None

    lat_val = item.get("lat")
    lng_val = item.get("lng")
    geocode_status = "exact" if (lat_val is not None and lng_val is not None) else "unresolved"
    geocode_provider = "user_supplied" if geocode_status == "exact" else None
    geocode_confidence = 1.0 if geocode_status == "exact" else 0.0

    address_query = item.get("full_address") or item.get("locality")
    if not skip_geocode and (lat_val is None or lng_val is None) and address_query:
        geocoded = geocode_place(str(address_query), str(item.get("city") or ""), db=db)
        if geocoded:
            lat_val = geocoded[0]["lat"]
            lng_val = geocoded[0]["lng"]
            geocode_status = geocoded[0].get("geocode_status", "approximate")
            geocode_provider = geocoded[0].get("provider")
            geocode_confidence = float(geocoded[0].get("confidence", 0.7))

    prop = Property(
        user_id=user_id,
        code=code,
        title=item.get("title") or f"{item.get('bhk', '2BHK')} in {item.get('locality', 'Unknown Area')}",
        bhk=item.get("bhk") or "2BHK",
        monthly_rent=rent,
        deposit=dep,
        deposit_months=dep_m,
        maintenance=maint,
        maintenance_specified=bool(maint_spec),
        brokerage=item.get("brokerage"),
        locality=item.get("locality"),
        full_address=item.get("full_address") or item.get("locality"),
        city=item.get("city") or "",
        lat=lat_val,
        lng=lng_val,
        geocode_status=geocode_status,
        geocode_provider=geocode_provider,
        geocode_confidence=geocode_confidence,
        distance_to_office_km=item.get("distance_to_office_km"),
        claimed_commute_text=item.get("claimed_commute_text"),
        source=item.get("source") or "Manual",
        contact_type=item.get("contact_type") or "unknown",
        contact_name=item.get("contact_name"),
        contact_phone=item.get("contact_phone"),
        description=item.get("description") or "",
        posted_days_ago=item.get("posted_days_ago") or 0,
        availability_text=item.get("availability_text"),
        lock_in_months=item.get("lock_in_months"),
        notice_period_months=item.get("notice_period_months"),
        painting_deduction_months=item.get("painting_deduction_months"),
        restrictions=item.get("restrictions") or [],
        token_demanded=item.get("token_demanded") or 0,
        image_path=item.get("image_path"),
        image_key=item.get("image_key"),
        image_phash=item.get("image_phash"),
    )
    db.add(prop)
    db.flush()
    return prop


@router.get("/health")
def health_check():
    return {"status": "ok"}


@router.get("/readyz")
def readiness_check(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    db.execute(text("SELECT 1"))
    settings = load_settings()
    return {
        "status": "ready",
        "environment": settings.environment,
        "database": "connected",
        "google_maps_configured": bool(settings.google_maps_server_key),
        "claude_configured": bool(os.getenv("ANTHROPIC_API_KEY", "").strip()),
        "user_id": current_user.id,
    }


@router.get("/maps/geocode")
@limiter.limit("30/minute")
def maps_geocode(
    request: Request,
    q: str = Query(default=""),
    city: Optional[str] = Query(default=None),
    pincode: Optional[str] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if len(q.strip()) < 2 and len(re.sub(r"\D", "", pincode or "")) != 6:
        raise HTTPException(status_code=422, detail="Provide at least 2 characters or a 6-digit PIN code.")
    results = geocode_place(q, city=city, db=db, pincode=pincode)
    settings = load_settings()
    if settings.google_maps_server_key:
        record_api_usage(db, "google_maps", "geocode", 0.42, user_id=current_user.id)
        db.commit()
    return {
        "query": q,
        "pincode": pincode,
        "resolved": len(results) > 0,
        "google_maps_live": bool(settings.google_maps_server_key),
        "results": results,
    }


@router.get("/maps/autocomplete")
@limiter.limit("45/minute")
def maps_autocomplete(
    request: Request,
    q: str = Query(default=""),
    city: Optional[str] = Query(default=None),
    pincode: Optional[str] = Query(default=None),
    current_user: User = Depends(get_current_user),
):
    if len(q.strip()) < 2 and len(re.sub(r"\D", "", pincode or "")) != 6:
        return {"suggestions": []}
    return {"suggestions": places_autocomplete(q, city=city, pincode=pincode)}


@router.get("/maps/suggest")
@limiter.limit("20/minute")
def maps_public_suggest(
    request: Request,
    q: str = Query(default=""),
    city: Optional[str] = Query(default=None),
    pincode: Optional[str] = Query(default=None),
):
    if len(q.strip()) < 2 and len(re.sub(r"\D", "", pincode or "")) != 6:
        return {"suggestions": []}
    return {"suggestions": places_autocomplete(q, city=city, pincode=pincode)}


@router.get("/maps/validate")
@limiter.limit("30/minute")
def maps_validate(
    request: Request,
    address: str = Query(..., min_length=3),
    city: Optional[str] = Query(default=None),
    current_user: User = Depends(get_current_user),
):
    return validate_address(address, city=city)


@router.get("/maps/nearby")
@limiter.limit("30/minute")
def maps_nearby(
    request: Request,
    property_id: int = Query(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    prop = (
        db.query(Property)
        .filter(Property.id == property_id, Property.user_id == current_user.id)
        .first()
    )
    if not prop:
        raise HTTPException(status_code=404, detail="Property not found")
    return {
        "property_id": prop.id,
        "nearby": nearby_daily_needs(prop.lat, prop.lng),
        "street_view": get_street_view_metadata(prop.lat, prop.lng),
    }


@router.get("/maps/route")
@limiter.limit("60/minute")
def maps_route_preview(
    request: Request,
    origin_lat: float = Query(..., ge=-90.0, le=90.0),
    origin_lng: float = Query(..., ge=-180.0, le=180.0),
    dest_lat: float = Query(..., ge=-90.0, le=90.0),
    dest_lng: float = Query(..., ge=-180.0, le=180.0),
    mode: str = Query(default="DRIVE"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return compute_delivery_route_preview(
        origin_lat=origin_lat,
        origin_lng=origin_lng,
        dest_lat=dest_lat,
        dest_lng=dest_lng,
        travel_mode=mode,
        db=db,
    )


@router.get("/jobs/{job_id}")
def get_background_job_status(
    job_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    job = (
        db.query(BackgroundJob)
        .filter(BackgroundJob.id == job_id, BackgroundJob.user_id == current_user.id)
        .first()
    )
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return {
        "id": job.id,
        "job_type": job.job_type,
        "status": job.status,
        "progress": job.progress,
        "total": job.total,
        "result": job.result,
        "error": job.error,
    }


@router.get("/visits/export.ics")
def export_visits_ics(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    visits = (
        db.query(PropertyVisit)
        .filter(PropertyVisit.user_id == current_user.id)
        .order_by(PropertyVisit.day_label.asc(), PropertyVisit.slot_order.asc())
        .all()
    )
    if not visits:
        raise HTTPException(status_code=404, detail="No scheduled visits to export.")
    props = {
        p.id: p for p in db.query(Property).filter(Property.user_id == current_user.id).all()
    }
    from app.tools.visit_planner_tools import _format_ics_calendar

    slots = []
    for v in visits:
        p = props.get(v.property_id)
        if not p:
            continue
        slots.append(
            {
                "property_id": v.property_id,
                "code": p.code,
                "title": p.title,
                "locality": p.locality or p.city,
                "visit_date": v.visit_date or datetime.now(timezone.utc).strftime("%Y-%m-%d"),
                "start_time": v.start_time,
                "end_time": v.end_time,
                "navigation_url": v.navigation_url or "",
            }
        )
    ics_text = _format_ics_calendar(slots)
    return RawResponse(
        content=ics_text,
        media_type="text/calendar; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="flathunt_visits.ics"'},
    )


@router.get("/maps/reverse")
@limiter.limit("30/minute")
def maps_reverse(
    request: Request,
    lat: float = Query(...),
    lng: float = Query(...),
    current_user: User = Depends(get_current_user),
):
    return reverse_geocode_coords(lat, lng)


@router.post("/auth/register")
@limiter.limit("10/minute")
def register_user(
    request: Request,
    body: RegisterRequest,
    response: Response,
    db: Session = Depends(get_db),
):
    email = body.email.strip().lower()
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(status_code=409, detail="An account with this email already exists.")

    resolved_office = resolve_office_coordinates(
        office_location=body.office_location.strip(),
        city=body.destination_city.strip(),
        lat=body.office_lat,
        lng=body.office_lng,
    )

    user = User(
        name=body.name.strip(),
        email=email,
        password_hash=hash_password(body.password),
        origin_city=body.origin_city.strip(),
        destination_city=body.destination_city.strip(),
        move_in_days=body.move_in_days,
    )
    db.add(user)
    db.flush()

    prefs = UserPreference(
        user_id=user.id,
        monthly_budget=body.monthly_budget,
        preferred_bhk=body.preferred_bhk.strip().upper(),
        office_location=resolved_office.get("formatted_address") or body.office_location.strip(),
        office_lat=resolved_office.get("lat"),
        office_lng=resolved_office.get("lng"),
        geocode_status=resolved_office.get("geocode_status", "unresolved"),
        geocode_provider=resolved_office.get("provider"),
        geocode_confidence=float(resolved_office.get("confidence", 0.0)),
        sharing_with=body.sharing_with.strip(),
    )
    db.add(prefs)
    db.commit()
    db.refresh(user)

    csrf_token = issue_refresh_session(db, user, response)
    token = create_access_token(user.id, user.email)
    return {
        "token": token,
        "csrf_token": csrf_token,
        "user": serialize_user(user, db),
        "geocoding_provider": resolved_office.get("provider"),
    }


@router.post("/auth/login")
@limiter.limit("10/minute")
def login_user(
    request: Request,
    body: LoginRequest,
    response: Response,
    db: Session = Depends(get_db),
):
    email = body.email.strip().lower()
    user = db.query(User).filter(User.email == email).first()
    if user and is_user_locked(user):
        raise HTTPException(
            status_code=429,
            detail="Account temporarily locked due to repeated failed login attempts. Try again later.",
        )

    if not user or not verify_password(body.password, user.password_hash):
        if user:
            check_and_record_login_failure(db, user)
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    clear_login_failures(db, user)
    csrf_token = issue_refresh_session(db, user, response)
    token = create_access_token(user.id, user.email)
    return {"token": token, "csrf_token": csrf_token, "user": serialize_user(user, db)}


@router.post("/auth/refresh")
def refresh_token_endpoint(
    response: Response,
    cookies=Depends(validate_csrf_cookies),
    db: Session = Depends(get_db),
):
    raw_refresh, csrf_cookie, csrf_header = cookies
    return rotate_refresh_session(db, raw_refresh, csrf_cookie, csrf_header, response)


@router.post("/auth/logout")
def logout_endpoint(
    response: Response,
    cookies=Depends(validate_csrf_cookies),
    db: Session = Depends(get_db),
):
    raw_refresh, _, _ = cookies
    revoke_refresh_session(db, raw_refresh, response)
    return {"status": "logged_out"}


@router.get("/auth/me")
def get_me(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return {"user": serialize_user(current_user, db)}


@router.post("/auth/seed-demo")
def seed_my_demo_workspace(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    settings = load_settings()
    if settings.environment == "production":
        raise HTTPException(status_code=403, detail="Demo seeding is disabled in production.")
    seed_sample_workspace_for_user(db, current_user)
    return {"status": "seeded", "user_id": current_user.id}


@router.patch("/auth/preferences")
def update_preferences(
    body: UpdatePreferencesRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if body.origin_city is not None:
        current_user.origin_city = body.origin_city.strip()
    if body.destination_city is not None:
        current_user.destination_city = body.destination_city.strip()
    if body.move_in_days is not None:
        current_user.move_in_days = body.move_in_days

    prefs = db.query(UserPreference).filter(UserPreference.user_id == current_user.id).first()
    if prefs:
        if body.monthly_budget is not None:
            prefs.monthly_budget = body.monthly_budget
        if body.preferred_bhk is not None:
            prefs.preferred_bhk = body.preferred_bhk.strip().upper()
        if body.lease_months is not None:
            prefs.lease_months = body.lease_months
        if body.sharing_with is not None:
            prefs.sharing_with = body.sharing_with.strip()
        if body.tenant_type is not None:
            prefs.tenant_type = body.tenant_type.strip()
        if body.dietary_preference is not None:
            prefs.dietary_preference = body.dietary_preference.strip()
        if body.office_location is not None:
            resolved = resolve_office_coordinates(
                office_location=body.office_location.strip(),
                city=current_user.destination_city,
                lat=body.office_lat,
                lng=body.office_lng,
            )
            prefs.office_location = resolved.get("formatted_address") or body.office_location.strip()
            prefs.office_lat = resolved.get("lat")
            prefs.office_lng = resolved.get("lng")
            prefs.geocode_status = resolved.get("geocode_status", "unresolved")
            prefs.geocode_provider = resolved.get("provider")
        elif body.office_lat is not None and body.office_lng is not None:
            prefs.office_lat = body.office_lat
            prefs.office_lng = body.office_lng
            prefs.geocode_status = "exact"
            prefs.geocode_provider = "user_pinned"

    db.commit()
    run_full_property_analysis(db, user_id=current_user.id)
    db.refresh(current_user)
    return {"user": serialize_user(current_user, db)}


@router.get("/files/{object_key}")
def get_signed_object_file(
    object_key: str,
    uid: int = Query(...),
    exp: int = Query(...),
    sig: str = Query(...),
    db: Session = Depends(get_db),
):
    if not verify_signed_object_access(object_key, uid, exp, sig):
        raise HTTPException(status_code=401, detail="Invalid or expired signed media URL.")

    owns_image = (
        db.query(Property)
        .filter(Property.user_id == uid, Property.image_key == object_key)
        .first()
    )
    if owns_image:
        data = read_object_bytes(object_key)
        if data is not None:
            mime = sniff_image_mime(data) or "application/octet-stream"
            return RawResponse(content=data, media_type=mime)

    candidate = (SAMPLE_IMG_DIR / object_key).resolve()
    if candidate.is_file() and candidate.parent == SAMPLE_IMG_DIR.resolve():
        data = candidate.read_bytes()
        mime = sniff_image_mime(data) or "image/jpeg"
        return RawResponse(content=data, media_type=mime)

    raise HTTPException(status_code=404, detail="File not found")


@router.get("/properties/{property_id}/image")
def get_authenticated_property_image(
    property_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    prop = (
        db.query(Property)
        .filter(Property.id == property_id, Property.user_id == current_user.id)
        .first()
    )
    if not prop:
        raise HTTPException(status_code=404, detail="Property not found")

    if prop.image_key:
        data = read_object_bytes(prop.image_key)
        if data is not None:
            mime = sniff_image_mime(data) or "image/jpeg"
            return RawResponse(content=data, media_type=mime)

    if prop.image_path:
        candidate = Path(prop.image_path).resolve()
        if candidate.is_file() and candidate.parent == SAMPLE_IMG_DIR.resolve():
            data = candidate.read_bytes()
            mime = sniff_image_mime(data) or "image/jpeg"
            return RawResponse(content=data, media_type=mime)

    raise HTTPException(status_code=404, detail="Image not found")


def _serialize_listing_with_image_url(prop: Property, db: Optional[Session] = None) -> Dict[str, Any]:
    fairness = compute_rent_fairness(db, prop) if db is not None else None
    d = property_to_dict(prop, rent_fairness=fairness)
    if prop.image_key:
        d["signed_image_url"] = create_signed_object_url(prop.image_key, prop.user_id)
    elif prop.image_path:
        fname = Path(prop.image_path).name
        d["signed_image_url"] = create_signed_object_url(fname, prop.user_id)
    else:
        d["signed_image_url"] = None
    for ph in d.get("photos") or []:
        if ph.get("image_key"):
            ph["signed_image_url"] = create_signed_object_url(ph["image_key"], prop.user_id)
    return d


@router.get("/dashboard")
def get_dashboard(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    uid = current_user.id
    prefs = db.query(UserPreference).filter(UserPreference.user_id == uid).first()
    props = db.query(Property).filter(Property.user_id == uid).order_by(Property.id.asc()).all()
    prop_dicts = [_serialize_listing_with_image_url(p, db=db) for p in props]
    dup_groups = db.query(DuplicateGroup).filter(DuplicateGroup.user_id == uid).all()
    visits = (
        db.query(PropertyVisit)
        .filter(PropertyVisit.user_id == uid)
        .order_by(PropertyVisit.day_label.asc(), PropertyVisit.slot_order.asc())
        .all()
    )
    approvals = (
        db.query(ApprovalRecord)
        .filter(ApprovalRecord.user_id == uid)
        .order_by(ApprovalRecord.id.desc())
        .all()
    )
    logs = (
        db.query(AgentActivityLog)
        .filter(AgentActivityLog.user_id == uid)
        .order_by(AgentActivityLog.id.desc())
        .limit(12)
        .all()
    )

    suitable = [p for p in prop_dicts if p["is_shortlisted"]]
    high_risk = [p for p in prop_dicts if p["risk_level"] == "HIGH"]
    rents = [p["monthly_rent"] for p in prop_dicts if p.get("monthly_rent")]
    upfronts = [
        (p.get("financial_breakdown") or {}).get("initial_payment")
        for p in prop_dicts
        if (p.get("financial_breakdown") or {}).get("initial_payment")
    ]

    warnings_feed = []
    for p in prop_dicts:
        for w in p.get("warnings", [])[:2]:
            warnings_feed.append(
                {
                    "property_id": p["id"],
                    "code": p["code"],
                    "title": p["title"],
                    "risk_level": p["risk_level"],
                    "warning": w,
                }
            )

    risk_distribution = [
        {"name": "LOW", "count": sum(1 for p in prop_dicts if p["risk_level"] == "LOW")},
        {"name": "MEDIUM", "count": sum(1 for p in prop_dicts if p["risk_level"] == "MEDIUM")},
        {"name": "HIGH", "count": sum(1 for p in prop_dicts if p["risk_level"] == "HIGH")},
        {"name": "UNKNOWN", "count": sum(1 for p in prop_dicts if p["risk_level"] == "UNKNOWN")},
    ]

    rent_chart = [
        {
            "code": p["code"],
            "rent": p["monthly_rent"] or 0,
            "effective": (p.get("financial_breakdown") or {}).get("effective_monthly_expense") or 0,
            "suitability": p["suitability_score"],
        }
        for p in prop_dicts
    ]

    prop_by_id = {p.id: p for p in props}
    upcoming_visits = []
    for v in visits:
        pr = prop_by_id.get(v.property_id)
        if pr:
            upcoming_visits.append(
                {
                    "visit_id": v.id,
                    "property_id": pr.id,
                    "code": pr.code,
                    "title": pr.title,
                    "locality": pr.locality,
                    "day_label": v.day_label,
                    "start_time": v.start_time,
                    "end_time": v.end_time,
                    "cluster_zone": v.cluster_zone,
                    "visited": v.visited,
                }
            )

    return {
        "user": {
            "id": current_user.id,
            "name": current_user.name,
            "email": current_user.email,
            "origin_city": current_user.origin_city,
            "destination_city": current_user.destination_city,
            "move_in_days": current_user.move_in_days,
            "budget": prefs.monthly_budget if prefs else 30000,
            "preferred_bhk": prefs.preferred_bhk if prefs else "2BHK",
            "office_location": prefs.office_location if prefs else "",
            "total_saved_context": len(prop_dicts),
            "daily_broker_calls": 0,
        },
        "metrics": {
            "total_listings_analysed": len(prop_dicts),
            "suitable_properties": len(suitable),
            "suspected_duplicates": len(dup_groups),
            "high_risk_listings": len(high_risk),
            "average_monthly_rent": round(sum(rents) / len(rents)) if rents else 0,
            "estimated_avg_upfront": round(sum(upfronts) / len(upfronts)) if upfronts else 0,
            "pending_approvals": sum(1 for a in approvals if a.decision == "pending"),
        },
        "risk_distribution": risk_distribution,
        "rent_chart": rent_chart,
        "recent_properties": prop_dicts[:8],
        "shortlist": suitable,
        "upcoming_visits": upcoming_visits,
        "important_warnings": warnings_feed[:10],
        "activity_logs": [
            {
                "id": log.id,
                "agent_name": log.agent_name,
                "action": log.action,
                "summary": log.summary,
                "mode": log.mode,
                "created_at": log.created_at.isoformat() if log.created_at else None,
            }
            for log in logs
        ],
    }


@router.get("/listings")
def list_properties(
    risk: Optional[str] = None,
    bhk: Optional[str] = None,
    max_rent: Optional[int] = None,
    search: Optional[str] = None,
    sort_by: str = "suitability",
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    uid = current_user.id
    props = db.query(Property).filter(Property.user_id == uid).all()
    items = [_serialize_listing_with_image_url(p, db=db) for p in props]

    if risk and risk != "ALL":
        items = [i for i in items if i["risk_level"] == risk.upper()]
    if bhk and bhk != "ALL":
        items = [i for i in items if (i["bhk"] or "").upper() == bhk.upper()]
    if max_rent is not None:
        items = [i for i in items if (i["monthly_rent"] or 0) <= max_rent]
    if search:
        q = search.lower()
        items = [
            i
            for i in items
            if q in i["title"].lower()
            or q in (i["locality"] or "").lower()
            or q in i["description"].lower()
            or q == i["code"].lower()
        ]

    if sort_by == "rent_asc":
        items.sort(key=lambda x: x["monthly_rent"] or 999999)
    elif sort_by == "rent_desc":
        items.sort(key=lambda x: -(x["monthly_rent"] or 0))
    elif sort_by == "risk":
        order = {"HIGH": 0, "MEDIUM": 1, "UNKNOWN": 2, "LOW": 3}
        items.sort(key=lambda x: order.get(x["risk_level"], 4))
    else:
        items.sort(key=lambda x: -(x["suitability_score"] or 0))

    dup_groups = db.query(DuplicateGroup).filter(DuplicateGroup.user_id == uid).all()
    return {
        "listings": items,
        "total": len(items),
        "duplicate_groups": [
            {
                "id": dg.id,
                "group_key": dg.group_key,
                "reason": dg.reason,
                "similarity_score": dg.similarity_score,
                "matched_by": dg.matched_by,
                "member_codes": dg.member_codes,
            }
            for dg in dup_groups
        ],
    }


@router.get("/listings/{property_id}")
def get_property(
    property_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    prop = (
        db.query(Property)
        .filter(Property.id == property_id, Property.user_id == current_user.id)
        .first()
    )
    if not prop:
        raise HTTPException(status_code=404, detail="Listing not found")
    return _serialize_listing_with_image_url(prop, db=db)


@router.delete("/listings/{property_id}")
def delete_property(
    property_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    prop = (
        db.query(Property)
        .filter(Property.id == property_id, Property.user_id == current_user.id)
        .first()
    )
    if not prop:
        raise HTTPException(status_code=404, detail="Listing not found")
    db.query(PropertyVisit).filter(
        PropertyVisit.property_id == prop.id, PropertyVisit.user_id == current_user.id
    ).delete()
    db.query(ApprovalRecord).filter(
        ApprovalRecord.property_id == prop.id, ApprovalRecord.user_id == current_user.id
    ).delete()
    db.query(BrokerMessage).filter(
        BrokerMessage.property_id == prop.id, BrokerMessage.user_id == current_user.id
    ).delete()
    db.query(RentalAgreement).filter(
        RentalAgreement.property_id == prop.id, RentalAgreement.user_id == current_user.id
    ).update({"property_id": None})
    db.delete(prop)
    db.commit()
    run_full_property_analysis(db, user_id=current_user.id)
    return {"status": "deleted", "property_id": property_id}


@router.patch("/listings/{property_id}/shortlist")
def toggle_property_shortlist(
    property_id: int,
    body: ShortlistToggleRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    prop = (
        db.query(Property)
        .filter(Property.id == property_id, Property.user_id == current_user.id)
        .first()
    )
    if not prop:
        raise HTTPException(status_code=404, detail="Listing not found")
    prop.is_shortlisted = bool(body.is_shortlisted)
    db.commit()
    db.refresh(prop)
    return {"listing": _serialize_listing_with_image_url(prop, db=db)}


@router.post("/listings/upload")
@limiter.limit("20/minute")
async def upload_listings(
    request: Request,
    file: Optional[UploadFile] = File(default=None),
    payload_json: Optional[str] = Form(default=None),
    whatsapp_text: Optional[str] = Form(default=None),
    source: str = Form(default="Upload"),
    property_id: Optional[int] = Form(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    uid = current_user.id
    created_ids: List[int] = []

    if file is not None and file.filename and file.filename.lower().endswith((".png", ".jpg", ".jpeg", ".webp")):
        raw_bytes = await file.read()
        if len(raw_bytes) > MAX_IMAGE_BYTES:
            raise HTTPException(status_code=400, detail="Image exceeds 5 MB limit.")
        detected_mime = sniff_image_mime(raw_bytes)
        if not detected_mime:
            raise HTTPException(status_code=400, detail="Invalid image signature. Upload JPEG, PNG, or WebP.")

        ext = ".jpg" if detected_mime == "image/jpeg" else (".png" if detected_mime == "image/png" else ".webp")
        obj_key, local_path = save_object_bytes(raw_bytes, ext, detected_mime)
        phash = compute_image_phash(image_bytes=raw_bytes)
        web_matches = web_detect_image(raw_bytes)

        if property_id:
            prop = db.query(Property).filter(Property.id == property_id, Property.user_id == uid).first()
            if not prop:
                raise HTTPException(status_code=404, detail="Target property not found")
            if not prop.image_key:
                prop.image_key = obj_key
                prop.image_path = str(local_path) if local_path else None
                prop.image_phash = phash
            db.add(
                PropertyPhoto(
                    property_id=prop.id,
                    image_key=obj_key,
                    image_path=str(local_path) if local_path else None,
                    image_phash=phash,
                    web_detection_matches=web_matches.get("full_matching_images") or [],
                    caption=Path(file.filename).stem[:80],
                )
            )
            created_ids.append(prop.id)
        else:
            prop = _create_property_from_dict(
                db,
                uid,
                {
                    "title": f"Photo Listing ({Path(file.filename).stem[:40]})",
                    "description": "Uploaded property photograph",
                    "source": source,
                    "image_key": obj_key,
                    "image_path": str(local_path) if local_path else None,
                    "image_phash": phash,
                },
            )
            db.add(
                PropertyPhoto(
                    property_id=prop.id,
                    image_key=obj_key,
                    image_path=str(local_path) if local_path else None,
                    image_phash=phash,
                    web_detection_matches=web_matches.get("full_matching_images") or [],
                    caption=Path(file.filename).stem[:80],
                )
            )
            created_ids.append(prop.id)

    elif file is not None and file.filename:
        raw_bytes = await file.read()
        if len(raw_bytes) > MAX_DATA_BYTES:
            raise HTTPException(status_code=400, detail="Upload exceeds 5 MB limit.")
        fname = file.filename.lower()
        if fname.endswith(".csv"):
            try:
                df = pd.read_csv(io.BytesIO(raw_bytes))
            except Exception:
                raise HTTPException(status_code=400, detail="Malformed CSV file.")
            if len(df) > MAX_CSV_ROWS:
                raise HTTPException(status_code=400, detail=f"CSV exceeds {MAX_CSV_ROWS} row limit.")
            bulk_mode = len(df) > 10
            for _, row in df.iterrows():
                row_dict = {k: (None if pd.isna(v) else v) for k, v in row.to_dict().items()}
                if isinstance(row_dict.get("restrictions"), str):
                    row_dict["restrictions"] = [r.strip() for r in row_dict["restrictions"].split(",") if r.strip()]
                prop = _create_property_from_dict(db, uid, row_dict, skip_geocode=bulk_mode)
                created_ids.append(prop.id)
        elif fname.endswith(".json"):
            try:
                data = json.loads(raw_bytes.decode("utf-8"))
            except Exception:
                raise HTTPException(status_code=400, detail="Malformed UTF-8 JSON file.")
            items = data.get("listings", data) if isinstance(data, dict) else data
            if not isinstance(items, list) or len(items) > MAX_CSV_ROWS:
                raise HTTPException(status_code=400, detail=f"JSON must be an array of at most {MAX_CSV_ROWS} listings.")
            bulk_mode = len(items) > 10
            for item in items:
                if not isinstance(item, dict):
                    raise HTTPException(status_code=400, detail="Each listing item in JSON must be an object.")
                prop = _create_property_from_dict(db, uid, item, skip_geocode=bulk_mode)
                created_ids.append(prop.id)
        else:
            raise HTTPException(status_code=400, detail="Supported file formats: .csv, .json, .jpg, .jpeg, .png, .webp")

    elif whatsapp_text:
        parsed_items = split_bulk_whatsapp_listings(
            whatsapp_text, source=source or "Broker WhatsApp", city_hint=current_user.destination_city or ""
        )
        bulk_mode = len(parsed_items) > 10
        for parsed in parsed_items:
            prop = _create_property_from_dict(db, uid, parsed, skip_geocode=bulk_mode)
            created_ids.append(prop.id)

    elif payload_json:
        try:
            parsed_json = json.loads(payload_json)
        except Exception:
            raise HTTPException(status_code=400, detail="Malformed payload_json.")
        items = parsed_json if isinstance(parsed_json, list) else parsed_json.get("listings", [parsed_json])
        bulk_mode = len(items) > 10
        for item in items[:MAX_CSV_ROWS]:
            prop = _create_property_from_dict(db, uid, item, skip_geocode=bulk_mode)
            created_ids.append(prop.id)
    else:
        raise HTTPException(status_code=400, detail="Provide a CSV/JSON/image file, payload_json, or whatsapp_text")

    db.commit()
    if len(created_ids) > 10:
        def _run_bg_analysis(job_id: str) -> None:
            from app.database.db import SessionLocal

            bg_db = SessionLocal()
            try:
                update_job_status(job_id, "running", progress=1)
                bg_props = bg_db.query(Property).filter(Property.user_id == uid, Property.id.in_(created_ids)).all()
                for idx, bp in enumerate(bg_props, start=1):
                    if bp.lat is None or bp.lng is None:
                        q_addr = bp.full_address or bp.locality
                        if q_addr:
                            geocoded = geocode_place(str(q_addr), str(bp.city or ""), db=bg_db)
                            if geocoded:
                                bp.lat = geocoded[0]["lat"]
                                bp.lng = geocoded[0]["lng"]
                                bp.geocode_status = geocoded[0].get("geocode_status", "approximate")
                                bp.geocode_provider = geocoded[0].get("provider")
                                bp.geocode_confidence = float(geocoded[0].get("confidence", 0.7))
                    if idx % 20 == 0:
                        update_job_status(job_id, "running", progress=idx)
                bg_db.commit()
                summary = run_full_property_analysis(bg_db, user_id=uid, property_ids=created_ids)
                update_job_status(job_id, "completed", progress=len(created_ids), result=summary)
            except Exception as exc:
                update_job_status(job_id, "failed", error=str(exc))
            finally:
                bg_db.close()

        job_id = submit_background_job(uid, "bulk_listing_analysis", len(created_ids), _run_bg_analysis)
        created_props = [
            _serialize_listing_with_image_url(p, db=db)
            for p in db.query(Property).filter(Property.user_id == uid, Property.id.in_(created_ids)).all()
        ]
        return {
            "created_count": len(created_props),
            "created_listings": created_props,
            "job_id": job_id,
            "analysis": {"status": "queued", "job_id": job_id},
        }

    analysis_summary = run_full_property_analysis(db, user_id=uid)
    created_props = [
        _serialize_listing_with_image_url(p, db=db)
        for p in db.query(Property).filter(Property.user_id == uid, Property.id.in_(created_ids)).all()
    ]
    return {
        "created_count": len(created_props),
        "created_listings": created_props,
        "analysis": analysis_summary,
    }


@router.post("/listings/manual")
def create_manual_listing(
    body: PropertyCreateInput,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    prop = _create_property_from_dict(db, current_user.id, body.model_dump())
    db.commit()
    analysis_summary = run_full_property_analysis(db, user_id=current_user.id)
    db.refresh(prop)
    return {"listing": _serialize_listing_with_image_url(prop), "analysis": analysis_summary}


@router.post("/listings/parse-preview")
@limiter.limit("30/minute")
def preview_whatsapp_parse(
    request: Request,
    body: WhatsAppParseRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    prefs = db.query(UserPreference).filter(UserPreference.user_id == current_user.id).first()
    city_hint = body.city_hint or (current_user.destination_city if prefs else "")
    parsed = parse_whatsapp_listing_text(body.raw_text, source=body.source, city_hint=city_hint)
    return {"parsed": parsed}


@router.post("/listings/parse-screenshot")
@limiter.limit("15/minute")
async def preview_screenshot_parse(
    request: Request,
    file: UploadFile = File(...),
    source: str = Form(default="Screenshot Upload"),
    current_user: User = Depends(get_current_user),
):
    raw_bytes = await file.read()
    if len(raw_bytes) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=400, detail="Screenshot exceeds 5 MB limit.")
    detected_mime = sniff_image_mime(raw_bytes)
    if not detected_mime:
        raise HTTPException(status_code=400, detail="Invalid image format. Upload PNG, JPEG, or WebP.")
    return parse_listing_screenshot(
        image_bytes=raw_bytes,
        content_type=detected_mime,
        source=source,
        city_hint=current_user.destination_city or "",
    )


@router.post("/properties/{property_id}/photos")
@limiter.limit("20/minute")
async def add_property_photo(
    request: Request,
    property_id: int,
    file: UploadFile = File(...),
    caption: Optional[str] = Form(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    prop = (
        db.query(Property)
        .filter(Property.id == property_id, Property.user_id == current_user.id)
        .first()
    )
    if not prop:
        raise HTTPException(status_code=404, detail="Listing not found")
    raw_bytes = await file.read()
    if len(raw_bytes) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=400, detail="Photo exceeds 5 MB limit.")
    detected_mime = sniff_image_mime(raw_bytes)
    if not detected_mime:
        raise HTTPException(status_code=400, detail="Invalid image format.")
    ext = ".jpg" if detected_mime == "image/jpeg" else (".png" if detected_mime == "image/png" else ".webp")
    obj_key, local_path = save_object_bytes(raw_bytes, ext, detected_mime)
    phash = compute_image_phash(image_bytes=raw_bytes)
    web_matches = web_detect_image(raw_bytes)
    if not prop.image_key:
        prop.image_key = obj_key
        prop.image_path = str(local_path) if local_path else None
        prop.image_phash = phash
    photo = PropertyPhoto(
        property_id=prop.id,
        image_key=obj_key,
        image_path=str(local_path) if local_path else None,
        image_phash=phash,
        web_detection_matches=web_matches.get("full_matching_images") or [],
        caption=caption or (Path(file.filename or "photo").stem[:80]),
    )
    db.add(photo)
    db.commit()
    analysis_summary = run_full_property_analysis(db, user_id=current_user.id)
    db.refresh(prop)
    return {
        "photo": {
            "id": photo.id,
            "image_key": photo.image_key,
            "image_phash": photo.image_phash,
            "web_detection": web_matches,
            "signed_image_url": create_signed_object_url(obj_key, current_user.id),
        },
        "listing": _serialize_listing_with_image_url(prop, db=db),
        "analysis": analysis_summary,
    }


@router.post("/listings/whatsapp")
def upload_whatsapp_listing(
    body: WhatsAppParseRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    city_hint = body.city_hint or current_user.destination_city or ""
    parsed = parse_whatsapp_listing_text(body.raw_text, source=body.source, city_hint=city_hint)
    prop = _create_property_from_dict(db, current_user.id, parsed)
    db.commit()
    analysis_summary = run_full_property_analysis(db, user_id=current_user.id)
    db.refresh(prop)
    return {"listing": _serialize_listing_with_image_url(prop, db=db), "analysis": analysis_summary}


@router.post("/listings/bulk-whatsapp")
def upload_bulk_whatsapp_listings(
    body: BulkWhatsAppParseRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not body.raw_text or not body.raw_text.strip():
        raise HTTPException(status_code=400, detail="Paste at least one WhatsApp or portal listing message.")
    city_hint = body.city_hint or current_user.destination_city or ""
    parsed_items = split_bulk_whatsapp_listings(body.raw_text, source=body.source, city_hint=city_hint)
    if not body.save_directly:
        return {"parsed_count": len(parsed_items), "listings": parsed_items}

    uid = current_user.id
    bulk_mode = len(parsed_items) > 10
    created_ids: List[int] = []
    for item in parsed_items:
        prop = _create_property_from_dict(db, uid, item, skip_geocode=bulk_mode)
        created_ids.append(prop.id)
    db.commit()

    if bulk_mode:
        def _run_bg_wa(job_id: str) -> None:
            from app.database.db import SessionLocal

            bg_db = SessionLocal()
            try:
                update_job_status(job_id, "running", progress=1)
                bg_props = bg_db.query(Property).filter(Property.user_id == uid, Property.id.in_(created_ids)).all()
                for idx, bp in enumerate(bg_props, start=1):
                    if bp.lat is None or bp.lng is None:
                        q_addr = bp.full_address or bp.locality
                        if q_addr:
                            geocoded = geocode_place(str(q_addr), str(bp.city or ""), db=bg_db)
                            if geocoded:
                                bp.lat = geocoded[0]["lat"]
                                bp.lng = geocoded[0]["lng"]
                                bp.geocode_status = geocoded[0].get("geocode_status", "approximate")
                                bp.geocode_provider = geocoded[0].get("provider")
                                bp.geocode_confidence = float(geocoded[0].get("confidence", 0.7))
                    if idx % 20 == 0:
                        update_job_status(job_id, "running", progress=idx)
                bg_db.commit()
                summary = run_full_property_analysis(bg_db, user_id=uid, property_ids=created_ids)
                update_job_status(job_id, "completed", progress=len(created_ids), result=summary)
            except Exception as exc:
                update_job_status(job_id, "failed", error=str(exc))
            finally:
                bg_db.close()

        job_id = submit_background_job(uid, "bulk_whatsapp_analysis", len(created_ids), _run_bg_wa)
        return {"created_count": len(created_ids), "job_id": job_id, "analysis": {"status": "queued", "job_id": job_id}}

    analysis_summary = run_full_property_analysis(db, user_id=uid)
    created_props = [
        _serialize_listing_with_image_url(p, db=db)
        for p in db.query(Property).filter(Property.user_id == uid, Property.id.in_(created_ids)).all()
    ]
    return {"created_count": len(created_props), "created_listings": created_props, "analysis": analysis_summary}


@router.post("/listings/bulk-json")
def upload_bulk_json(
    body: BulkUploadJsonRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if len(body.listings) > MAX_CSV_ROWS:
        raise HTTPException(status_code=400, detail=f"Bulk upload exceeds {MAX_CSV_ROWS} listings.")
    created_ids = []
    bulk_mode = len(body.listings) > 10
    for item in body.listings:
        prop = _create_property_from_dict(db, current_user.id, item.model_dump(), skip_geocode=bulk_mode)
        created_ids.append(prop.id)
    db.commit()
    analysis_summary = run_full_property_analysis(db, user_id=current_user.id)
    created_props = [
        _serialize_listing_with_image_url(p, db=db)
        for p in db.query(Property).filter(Property.user_id == current_user.id, Property.id.in_(created_ids)).all()
    ]
    return {"created_count": len(created_props), "created_listings": created_props, "analysis": analysis_summary}


@router.post("/listings/analyse")
def analyse_listings_endpoint(
    body: AnalyseListingsRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    uid = current_user.id
    summary = run_full_property_analysis(
        db,
        user_id=uid,
        property_ids=body.property_ids,
        run_duplicates=body.run_duplicate_detection,
        run_financials=body.run_financials,
        run_commute=body.run_commute,
    )
    props = [
        _serialize_listing_with_image_url(p, db=db)
        for p in db.query(Property).filter(Property.user_id == uid).order_by(Property.suitability_score.desc()).all()
    ]
    return {"summary": summary, "listings": props}


@router.post("/listings/compare")
def compare_listings(
    body: CompareListingsRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    uid = current_user.id
    query = db.query(Property).filter(Property.user_id == uid)
    if body.property_ids:
        props = query.filter(Property.id.in_(body.property_ids)).all()
    elif body.codes:
        upper_codes = [c.upper() for c in body.codes]
        props = query.filter(Property.code.in_(upper_codes)).all()
    else:
        props = query.limit(2).all()

    if len(props) < 2:
        raise HTTPException(status_code=400, detail="Select at least 2 properties to compare")

    dicts = [_serialize_listing_with_image_url(p, db=db) for p in props]
    agreements = db.query(RentalAgreement).filter(RentalAgreement.user_id == uid).all()
    ag_by_prop = {ag.property_id: ag for ag in agreements if ag.property_id}

    comparison = []
    for d in dicts:
        ag = ag_by_prop.get(d["id"])
        comparison.append(
            {
                **d,
                "agreement_risk": ag.overall_risk if ag else "Not uploaded",
                "agreement_summary": ag.summary if ag else None,
            }
        )

    return {"properties": comparison}


@router.post("/finance/calculate")
def finance_calculate(
    body: FinanceCalculateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if body.property_id is not None and body.monthly_rent is None:
        prop = (
            db.query(Property)
            .filter(Property.id == body.property_id, Property.user_id == current_user.id)
            .first()
        )
        if not prop:
            raise HTTPException(status_code=404, detail="Property not found")
        res = calculate_rental_cost(
            monthly_rent=prop.monthly_rent,
            deposit=prop.deposit,
            deposit_months=prop.deposit_months,
            maintenance=prop.maintenance,
            maintenance_specified=bool(prop.maintenance_specified),
            brokerage=prop.brokerage,
            painting_deduction_months=prop.painting_deduction_months,
            lock_in_months=prop.lock_in_months,
            lease_months=body.lease_months,
            monthly_utilities=body.monthly_utilities,
            moving_cost=body.moving_cost,
            monthly_commute_cost=body.monthly_commute_cost,
            flatmate_count=body.flatmate_count,
            flatmate_joins_month=body.flatmate_joins_month,
        )
        return {"property_code": prop.code, "title": prop.title, **res}

    return calculate_rental_cost(
        monthly_rent=body.monthly_rent,
        deposit=body.deposit,
        deposit_months=body.deposit_months,
        maintenance=body.maintenance,
        maintenance_specified=body.maintenance_specified,
        brokerage=body.brokerage,
        painting_deduction_months=body.painting_deduction_months,
        lock_in_months=body.lock_in_months,
        lease_months=body.lease_months,
        monthly_utilities=body.monthly_utilities,
        moving_cost=body.moving_cost,
        monthly_commute_cost=body.monthly_commute_cost,
        flatmate_count=body.flatmate_count,
        flatmate_joins_month=body.flatmate_joins_month,
    )


@router.get("/agreements")
def list_agreements(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    settings = load_settings()
    ags = (
        db.query(RentalAgreement)
        .filter(RentalAgreement.user_id == current_user.id)
        .order_by(RentalAgreement.id.desc())
        .all()
    )
    results = []
    for ag in ags:
        try:
            decrypted_text = decrypt_sensitive_text(ag.raw_text, settings.auth_secret)
        except Exception:
            decrypted_text = "[Encrypted content unreadable]"
        results.append(
            {
                "id": ag.id,
                "code": ag.code,
                "property_id": ag.property_id,
                "title": ag.title,
                "filename": ag.filename,
                "raw_text": decrypted_text,
                "overall_risk": ag.overall_risk,
                "summary": ag.summary,
                "pages_covered": ag.pages_covered,
                "questions_for_landlord": ag.questions_for_landlord,
                "legal_disclaimer": ag.legal_disclaimer,
                "analysis_mode": ag.analysis_mode,
                "clauses": [
                    {
                        "id": cl.id,
                        "category": cl.category,
                        "original_clause": cl.original_clause,
                        "plain_explanation": cl.plain_explanation,
                        "risk_level": cl.risk_level,
                        "why_it_matters": cl.why_it_matters,
                        "suggested_clarification": cl.suggested_clarification,
                        "suggested_negotiation_wording": cl.suggested_negotiation_wording,
                        "page_number": cl.page_number,
                    }
                    for cl in ag.clauses
                ],
            }
        )
    return {"agreements": results}


@router.delete("/agreements/{agreement_id}")
def delete_agreement(
    agreement_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ag = (
        db.query(RentalAgreement)
        .filter(RentalAgreement.id == agreement_id, RentalAgreement.user_id == current_user.id)
        .first()
    )
    if not ag:
        raise HTTPException(status_code=404, detail="Agreement not found")
    db.delete(ag)
    db.commit()
    return {"status": "deleted", "agreement_id": agreement_id}


@router.post("/agreements/upload")
@limiter.limit("10/minute")
async def upload_agreement_pdf(
    request: Request,
    file: UploadFile = File(...),
    title: Optional[str] = Form(default=None),
    property_id: Optional[int] = Form(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    uid = current_user.id
    settings = load_settings()
    if not file.filename:
        raise HTTPException(status_code=400, detail="Missing agreement file")
    content = await file.read()
    if len(content) > MAX_PDF_BYTES:
        raise HTTPException(status_code=400, detail="Agreement file exceeds 15 MB limit.")

    fname = file.filename.lower()
    file_key: Optional[str] = None
    if fname.endswith(".pdf"):
        if not is_pdf_magic(content):
            raise HTTPException(status_code=400, detail="Invalid PDF file header.")
        try:
            pages, _ = extract_pdf_pages(file_bytes=content)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        raw_text = "\n\n".join(
            f"[Page {p['page']}]\n{p['text']}" for p in pages if str(p["text"]).strip()
        ).strip()
        file_key, _ = save_object_bytes(content, ".pdf", "application/pdf")
    elif fname.endswith((".jpg", ".jpeg", ".png", ".webp")):
        img_mime = sniff_image_mime(content)
        if not img_mime:
            raise HTTPException(status_code=400, detail="Invalid agreement image signature.")
        raw_text = extract_image_agreement_text(content, img_mime)
        ext = ".jpg" if img_mime == "image/jpeg" else ".png"
        file_key, _ = save_object_bytes(content, ext, img_mime)
    elif fname.endswith((".txt", ".md")):
        raw_text = content.decode("utf-8", errors="replace")
    else:
        raise HTTPException(status_code=400, detail="Upload a PDF, scanned image, or TXT rental agreement.")

    if not raw_text.strip():
        raise HTTPException(
            status_code=400,
            detail="Could not extract readable text from the uploaded file. Configure OCR (Google Cloud Vision or Anthropic API key) for scanned documents.",
        )

    prop = None
    if property_id:
        prop = db.query(Property).filter(Property.id == property_id, Property.user_id == uid).first()
        if not prop:
            raise HTTPException(status_code=404, detail="Linked property not found")

    analysis = analyse_agreement(raw_text, city=(prop.city if prop and prop.city else current_user.destination_city or ""))
    ag = RentalAgreement(
        user_id=uid,
        property_id=property_id,
        title=title or f"Agreement ({Path(file.filename).name})",
        filename=Path(file.filename).name,
        file_key=file_key,
        raw_text=encrypt_sensitive_text(raw_text, settings.auth_secret),
        overall_risk=analysis["overall_risk"],
        summary=analysis["summary"],
        questions_for_landlord=analysis["questions_for_landlord"],
        legal_disclaimer=analysis["legal_disclaimer"],
        analysis_mode=analysis["analysis_mode"],
        pages_covered=analysis.get("pages_covered", 1),
        retention_expires_at=datetime.now(timezone.utc) + timedelta(days=AGREEMENT_RETENTION_DAYS),
    )
    db.add(ag)
    db.flush()

    for cl in analysis["clauses"]:
        db.add(
            ExtractedClause(
                agreement_id=ag.id,
                category=cl["category"],
                original_clause=cl["original_clause"],
                plain_explanation=cl["plain_explanation"],
                risk_level=cl["risk_level"],
                why_it_matters=cl["why_it_matters"],
                suggested_clarification=cl["suggested_clarification"],
                suggested_negotiation_wording=cl["suggested_negotiation_wording"],
                page_number=cl.get("page_number"),
            )
        )

    log_activity(
        db,
        user_id=uid,
        agent_name="Agreement Reader",
        action="analyse_agreement_pdf",
        summary=f"Extracted and analysed {len(analysis['clauses'])} clauses across {analysis.get('pages_covered', 1)} page(s) (Risk: {analysis['overall_risk']}).",
        mode=analysis["analysis_mode"],
    )
    db.commit()
    db.refresh(ag)

    return {
        "agreement": {
            "id": ag.id,
            "title": ag.title,
            "filename": ag.filename,
            "overall_risk": ag.overall_risk,
            "summary": ag.summary,
            "pages_covered": ag.pages_covered,
            "questions_for_landlord": ag.questions_for_landlord,
            "legal_disclaimer": ag.legal_disclaimer,
            "analysis_mode": ag.analysis_mode,
            "raw_text": raw_text,
            "clauses": analysis["clauses"],
        }
    }


@router.post("/agreements/analyse")
@limiter.limit("15/minute")
def analyse_agreement_endpoint(
    request: Request,
    body: AgreementAnalyseRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    uid = current_user.id
    settings = load_settings()
    ag = None
    if body.agreement_id:
        ag = (
            db.query(RentalAgreement)
            .filter(RentalAgreement.id == body.agreement_id, RentalAgreement.user_id == uid)
            .first()
        )
        if not ag:
            raise HTTPException(status_code=404, detail="Agreement not found")
        raw_text = decrypt_sensitive_text(ag.raw_text, settings.auth_secret)
        title = ag.title
    elif body.raw_text:
        raw_text = body.raw_text
        title = body.title or "Custom Rental Agreement Draft"
    else:
        raise HTTPException(status_code=400, detail="Provide agreement_id or raw_text")

    target_city = current_user.destination_city or ""
    if ag and ag.property_id:
        linked = db.query(Property).filter(Property.id == ag.property_id, Property.user_id == uid).first()
        if linked and linked.city:
            target_city = linked.city
    elif body.property_id:
        linked = db.query(Property).filter(Property.id == body.property_id, Property.user_id == uid).first()
        if linked and linked.city:
            target_city = linked.city

    analysis = analyse_agreement(raw_text, city=target_city)

    if body.raw_text and not body.agreement_id:
        ag = RentalAgreement(
            user_id=uid,
            property_id=body.property_id,
            title=title,
            raw_text=encrypt_sensitive_text(raw_text, settings.auth_secret),
            overall_risk=analysis["overall_risk"],
            summary=analysis["summary"],
            questions_for_landlord=analysis["questions_for_landlord"],
            legal_disclaimer=analysis["legal_disclaimer"],
            analysis_mode=analysis["analysis_mode"],
            pages_covered=analysis.get("pages_covered", 1),
            retention_expires_at=datetime.now(timezone.utc) + timedelta(days=AGREEMENT_RETENTION_DAYS),
        )
        db.add(ag)
        db.flush()
        for cl in analysis["clauses"]:
            db.add(
                ExtractedClause(
                    agreement_id=ag.id,
                    category=cl["category"],
                    original_clause=cl["original_clause"],
                    plain_explanation=cl["plain_explanation"],
                    risk_level=cl["risk_level"],
                    why_it_matters=cl["why_it_matters"],
                    suggested_clarification=cl["suggested_clarification"],
                    suggested_negotiation_wording=cl["suggested_negotiation_wording"],
                    page_number=cl.get("page_number"),
                )
            )
        db.commit()
        agreement_id = ag.id
    else:
        agreement_id = body.agreement_id
        if ag:
            ag.overall_risk = analysis["overall_risk"]
            ag.summary = analysis["summary"]
            ag.questions_for_landlord = analysis["questions_for_landlord"]
            ag.analysis_mode = analysis["analysis_mode"]
            db.query(ExtractedClause).filter(ExtractedClause.agreement_id == ag.id).delete()
            for cl in analysis["clauses"]:
                db.add(
                    ExtractedClause(
                        agreement_id=ag.id,
                        category=cl["category"],
                        original_clause=cl["original_clause"],
                        plain_explanation=cl["plain_explanation"],
                        risk_level=cl["risk_level"],
                        why_it_matters=cl["why_it_matters"],
                        suggested_clarification=cl["suggested_clarification"],
                        suggested_negotiation_wording=cl["suggested_negotiation_wording"],
                        page_number=cl.get("page_number"),
                    )
                )
            db.commit()

    return {"agreement_id": agreement_id, "title": title, **analysis}


@router.post("/commute/analyse")
def analyse_commute_endpoint(
    body: CommuteAnalyseRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    uid = current_user.id
    query = db.query(Property).filter(Property.user_id == uid)
    if body.property_ids:
        props = query.filter(Property.id.in_(body.property_ids)).all()
    else:
        props = query.order_by(Property.id.asc()).all()

    prefs = db.query(UserPreference).filter(UserPreference.user_id == uid).first()
    office_name = body.office_name if body.office_name is not None else (prefs.office_location if prefs else "Workplace")
    office_lat = body.office_lat if body.office_lat is not None else (prefs.office_lat if prefs else None)
    office_lng = body.office_lng if body.office_lng is not None else (prefs.office_lng if prefs else None)

    prop_dicts = [_serialize_listing_with_image_url(p, db=db) for p in props]
    results = analyse_commutes_for_properties(
        prop_dicts,
        office_lat=office_lat,
        office_lng=office_lng,
        office_name=office_name,
        db=db,
        include_road_geometry=body.include_road_geometry,
    )
    prop_by_id = {p.id: p for p in props}
    for row in results:
        p = prop_by_id.get(row["property_id"])
        if p:
            p.commute_summary = {
                k: v for k, v in row.items()
                if k not in ("property_id", "code", "title", "locality", "lat", "lng", "geocode_status", "claimed_commute_text")
            }
    db.commit()
    settings = load_settings()
    return {
        "office": {"name": office_name, "lat": office_lat, "lng": office_lng},
        "google_maps_live": bool(settings.google_maps_server_key),
        "results": results,
    }


@router.get("/visits")
def get_visits(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    uid = current_user.id
    prefs = db.query(UserPreference).filter(UserPreference.user_id == uid).first()
    visits = (
        db.query(PropertyVisit)
        .filter(PropertyVisit.user_id == uid)
        .order_by(PropertyVisit.day_label.asc(), PropertyVisit.slot_order.asc())
        .all()
    )
    props = {
        p.id: _serialize_listing_with_image_url(p, db=db)
        for p in db.query(Property).filter(Property.user_id == uid).all()
    }

    def _serialize(v: PropertyVisit) -> Dict[str, Any]:
        p = props.get(v.property_id, {})
        fb = v.feedback
        return {
            "id": v.id,
            "property_id": v.property_id,
            "code": p.get("code"),
            "title": p.get("title"),
            "locality": p.get("locality"),
            "lat": p.get("lat"),
            "lng": p.get("lng"),
            "monthly_rent": p.get("monthly_rent"),
            "suitability_score": p.get("suitability_score"),
            "risk_level": p.get("risk_level"),
            "day_label": v.day_label,
            "visit_date": v.visit_date,
            "slot_order": v.slot_order,
            "start_time": v.start_time,
            "end_time": v.end_time,
            "travel_buffer_minutes": v.travel_buffer_minutes,
            "cluster_zone": v.cluster_zone,
            "navigation_url": v.navigation_url,
            "inspection_checklist": v.inspection_checklist or [],
            "questions_to_ask": v.questions_to_ask or [],
            "visited": v.visited,
            "feedback": (
                {
                    "rating": fb.rating,
                    "notes": fb.notes,
                    "water_pressure_ok": fb.water_pressure_ok,
                    "mobile_signal_ok": fb.mobile_signal_ok,
                    "owner_verified": fb.owner_verified,
                }
                if fb
                else None
            ),
        }

    saturday = [_serialize(v) for v in visits if v.day_label == "Saturday"]
    sunday = [_serialize(v) for v in visits if v.day_label == "Sunday"]
    start_lat = prefs.office_lat if prefs else None
    start_lng = prefs.office_lng if prefs else None
    return {
        "office": {
            "name": prefs.office_location if prefs else "",
            "lat": start_lat,
            "lng": start_lng,
        },
        "saturday": saturday,
        "sunday": sunday,
        "saturday_route_legs": build_visit_route_legs(saturday, start_lat=start_lat, start_lng=start_lng, db=db),
        "sunday_route_legs": build_visit_route_legs(sunday, start_lat=start_lat, start_lng=start_lng, db=db),
        "total": len(visits),
    }


@router.post("/visits/generate")
def generate_visits_endpoint(
    body: VisitScheduleRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    uid = current_user.id
    query = db.query(Property).filter(Property.user_id == uid)
    prefs = db.query(UserPreference).filter(UserPreference.user_id == uid).first()
    start_lat = prefs.office_lat if prefs else None
    start_lng = prefs.office_lng if prefs else None
    if body.property_ids:
        props = query.filter(Property.id.in_(body.property_ids)).all()
        candidates = [_serialize_listing_with_image_url(p) for p in props]
        from app.tools.visit_planner_tools import generate_visit_schedule

        plan = generate_visit_schedule(
            candidates,
            max_properties=body.max_properties,
            start_lat=start_lat,
            start_lng=start_lng,
        )
    else:
        props = query.all()
        plan = plan_weekend_visits(
            [_serialize_listing_with_image_url(p) for p in props],
            max_properties=body.max_properties,
            start_lat=start_lat,
            start_lng=start_lng,
        )

    user_visit_ids = [v.id for v in db.query(PropertyVisit.id).filter(PropertyVisit.user_id == uid).all()]
    if user_visit_ids:
        db.query(VisitFeedback).filter(VisitFeedback.visit_id.in_(user_visit_ids)).delete(synchronize_session=False)
    db.query(PropertyVisit).filter(PropertyVisit.user_id == uid).delete()
    db.flush()

    for slot in plan["saturday"] + plan["sunday"]:
        db.add(
            PropertyVisit(
                user_id=uid,
                property_id=slot["property_id"],
                day_label=slot["day_label"],
                visit_date=slot.get("visit_date"),
                slot_order=slot["slot_order"],
                start_time=slot["start_time"],
                end_time=slot["end_time"],
                travel_buffer_minutes=slot["travel_buffer_minutes"],
                cluster_zone=slot["cluster_zone"],
                navigation_url=slot.get("navigation_url"),
                inspection_checklist=slot["inspection_checklist"],
                questions_to_ask=slot["questions_to_ask"],
                visited=False,
            )
        )

    log_activity(
        db,
        user_id=uid,
        agent_name="Weekend Visit Planner",
        action="generate_visit_schedule",
        summary=f"Generated weekend itinerary for {plan['selected_count']} properties.",
    )
    db.commit()
    return get_visits(current_user=current_user, db=db) | {
        "note": plan["note"],
        "selected_count": plan["selected_count"],
        "ics_content": plan.get("ics_content"),
    }


@router.post("/visits/{visit_id}/feedback")
def save_visit_feedback(
    visit_id: int,
    body: VisitFeedbackRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    visit = (
        db.query(PropertyVisit)
        .filter(PropertyVisit.id == visit_id, PropertyVisit.user_id == current_user.id)
        .first()
    )
    if not visit:
        raise HTTPException(status_code=404, detail="Visit slot not found")
    visit.visited = body.visited
    fb = visit.feedback
    if fb is None:
        fb = VisitFeedback(visit_id=visit.id)
        db.add(fb)
    fb.rating = body.rating
    fb.notes = body.notes
    fb.water_pressure_ok = body.water_pressure_ok
    fb.mobile_signal_ok = body.mobile_signal_ok
    fb.owner_verified = body.owner_verified
    db.commit()
    return {"status": "saved", "visit_id": visit.id, "visited": visit.visited}


@router.get("/chat/history")
def chat_history_endpoint(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(ConversationMessage)
        .filter(ConversationMessage.user_id == current_user.id)
        .order_by(ConversationMessage.id.asc())
        .limit(100)
        .all()
    )
    return {
        "messages": [
            {
                "id": r.id,
                "role": r.role,
                "content": r.content,
                "tool_calls": r.tool_calls or [],
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in rows
        ]
    }


@router.post("/chat")
@limiter.limit("20/minute")
def chat_endpoint(
    request: Request,
    body: ChatRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    res = handle_chat_request(db, current_user.id, body.message, language=body.language)
    if str(res.get("mode", "")).startswith("claude"):
        record_api_usage(db, "anthropic", "chat_turn", 1.25, user_id=current_user.id)
        db.commit()
    return res


@router.post("/messages/draft")
@limiter.limit("20/minute")
def draft_message_endpoint(
    request: Request,
    body: MessageDraftRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    uid = current_user.id
    prop = (
        db.query(Property)
        .filter(Property.id == body.property_id, Property.user_id == uid)
        .first()
        if body.property_id
        else None
    )
    draft_meta = draft_broker_message_with_meta(
        scenario=body.scenario,
        prop=prop,
        recipient_name=body.recipient_name,
        custom_context=body.custom_context,
        language=body.language,
    )
    draft_text = draft_meta["draft_text"]
    msg = BrokerMessage(
        user_id=uid,
        property_id=prop.id if prop else None,
        recipient_name=body.recipient_name or (prop.contact_name if prop else "Owner / Broker"),
        recipient_phone=body.recipient_phone or (prop.contact_phone if prop else None),
        recipient_email=body.recipient_email,
        direction="outbound",
        channel=(body.channel or "whatsapp").lower(),
        scenario=body.scenario,
        draft_text=draft_text,
        language=draft_meta["language"],
        status="pending_approval",
    )
    db.add(msg)
    db.flush()

    appr = ApprovalRecord(
        user_id=uid,
        action_type="send_broker_message",
        property_id=prop.id if prop else None,
        title=f"Approval Required: Message to {msg.recipient_name}",
        description="External messages are never sent automatically. Review, edit, or approve below.",
        recommended_steps=[
            "Review recipient identity and flat code.",
            "Edit any wording before copying or approving.",
            "Confirm no sensitive personal documents (Aadhaar/PAN) are attached unnecessarily.",
        ],
        payload={
            "message_id": msg.id,
            "draft_text": draft_text,
            "scenario": body.scenario,
            "channel": msg.channel,
            "recipient_phone": msg.recipient_phone,
            "recipient_email": msg.recipient_email,
        },
        decision="pending",
    )
    db.add(appr)
    db.commit()
    return {
        "message_id": msg.id,
        "approval_id": appr.id,
        "recipient_name": msg.recipient_name,
        "recipient_phone": msg.recipient_phone,
        "recipient_email": msg.recipient_email,
        "channel": msg.channel,
        "draft_text": draft_text,
        "language": draft_meta["language"],
        "fallback_used": draft_meta["fallback_used"],
        "fallback_notice": draft_meta["fallback_notice"],
        "status": msg.status,
    }


@router.get("/messages")
def list_messages(
    property_id: Optional[int] = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    q = db.query(BrokerMessage).filter(BrokerMessage.user_id == current_user.id)
    if property_id is not None:
        q = q.filter(BrokerMessage.property_id == property_id)
    rows = q.order_by(BrokerMessage.id.asc()).all()
    props = {p.id: p.code for p in db.query(Property).filter(Property.user_id == current_user.id).all()}
    return {
        "messages": [
            {
                "id": m.id,
                "property_id": m.property_id,
                "property_code": props.get(m.property_id),
                "recipient_name": m.recipient_name,
                "recipient_phone": m.recipient_phone,
                "recipient_email": m.recipient_email,
                "sender_phone": m.sender_phone,
                "direction": m.direction or "outbound",
                "channel": m.channel,
                "scenario": m.scenario,
                "draft_text": m.draft_text,
                "language": m.language,
                "status": m.status,
                "delivery_id": m.delivery_id,
                "delivery_error": m.delivery_error,
                "created_at": m.created_at.isoformat() if m.created_at else None,
            }
            for m in rows
        ]
    }


@router.get("/webhooks/whatsapp")
def whatsapp_webhook_verify(
    hub_mode: Optional[str] = Query(default=None, alias="hub.mode"),
    hub_verify_token: Optional[str] = Query(default=None, alias="hub.verify_token"),
    hub_challenge: Optional[str] = Query(default=None, alias="hub.challenge"),
):
    expected = os.getenv("WHATSAPP_WEBHOOK_VERIFY_TOKEN", "").strip()
    if (
        hub_mode == "subscribe"
        and expected
        and hub_verify_token
        and hmac.compare_digest(hub_verify_token, expected)
    ):
        return RawResponse(content=str(hub_challenge or ""), media_type="text/plain")
    raise HTTPException(status_code=403, detail="Invalid webhook verification token.")


@router.post("/webhooks/whatsapp")
async def whatsapp_webhook_inbound(
    request: Request,
    db: Session = Depends(get_db),
):
    raw_body = await request.body()
    sig = request.headers.get("X-Hub-Signature-256")
    if not verify_whatsapp_webhook_signature(raw_body, sig):
        raise HTTPException(status_code=403, detail="Invalid webhook signature.")
    try:
        payload = json.loads(raw_body.decode("utf-8"))
    except Exception:
        raise HTTPException(status_code=400, detail="Malformed webhook JSON.")
    stored = process_inbound_whatsapp_webhook(db, payload)
    for item in stored:
        user_obj = db.query(User).filter(User.id == item["user_id"]).first()
        if user_obj:
            notify_user_event(
                db,
                user_obj,
                title="New broker/owner reply in FlatHunt AI",
                body="A broker/owner replied to your approved inquiry. Open FlatHunt AI to review.",
                urgent=False,
            )
    return {"status": "ok", "stored_count": len(stored), "stored": stored}


@router.get("/notifications/preferences")
def get_notification_preferences(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    pref = db.query(NotificationPreference).filter(NotificationPreference.user_id == current_user.id).first()
    if not pref:
        pref = NotificationPreference(user_id=current_user.id)
        db.add(pref)
        db.commit()
        db.refresh(pref)
    return {
        "whatsapp_opt_in": pref.whatsapp_opt_in,
        "email_opt_in": pref.email_opt_in,
        "push_opt_in": pref.push_opt_in,
        "quiet_start_hour": pref.quiet_start_hour,
        "quiet_end_hour": pref.quiet_end_hour,
        "has_push_subscription": bool(pref.push_subscription),
    }


@router.patch("/notifications/preferences")
def update_notification_preferences(
    body: NotificationPreferencesUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    pref = db.query(NotificationPreference).filter(NotificationPreference.user_id == current_user.id).first()
    if not pref:
        pref = NotificationPreference(user_id=current_user.id)
        db.add(pref)
    if body.whatsapp_opt_in is not None:
        pref.whatsapp_opt_in = body.whatsapp_opt_in
    if body.email_opt_in is not None:
        pref.email_opt_in = body.email_opt_in
    if body.push_opt_in is not None:
        pref.push_opt_in = body.push_opt_in
    if body.quiet_start_hour is not None:
        pref.quiet_start_hour = body.quiet_start_hour
    if body.quiet_end_hour is not None:
        pref.quiet_end_hour = body.quiet_end_hour
    if body.push_subscription is not None:
        pref.push_subscription = body.push_subscription
    db.commit()
    db.refresh(pref)
    return {
        "whatsapp_opt_in": pref.whatsapp_opt_in,
        "email_opt_in": pref.email_opt_in,
        "push_opt_in": pref.push_opt_in,
        "quiet_start_hour": pref.quiet_start_hour,
        "quiet_end_hour": pref.quiet_end_hour,
        "has_push_subscription": bool(pref.push_subscription),
    }


@router.post("/cron/daily-review")
def cron_daily_review(
    request: Request,
    db: Session = Depends(get_db),
):
    secret = os.getenv("FLATHUNT_CRON_SECRET", "").strip()
    supplied = (request.headers.get("X-Cron-Secret") or "").strip()
    if not secret or not supplied or not hmac.compare_digest(supplied, secret):
        raise HTTPException(status_code=403, detail="Unauthorized cron trigger.")
    users = db.query(User).all()
    reviewed = 0
    for user in users:
        summary = run_full_property_analysis(db, user_id=user.id, run_commute=False)
        reviewed += 1
        notify_user_event(
            db,
            user,
            title="FlatHunt AI Daily Listing Digest",
            body=f"Analysed {summary['analysed_count']} properties; shortlisted {len(summary['shortlisted_codes'])} options.",
            urgent=False,
        )
    return {"status": "ok", "users_reviewed": reviewed}


@router.get("/approvals")
def list_approvals(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    uid = current_user.id
    records = (
        db.query(ApprovalRecord)
        .filter(ApprovalRecord.user_id == uid)
        .order_by(ApprovalRecord.id.desc())
        .all()
    )
    props = {
        p.id: p.code
        for p in db.query(Property).filter(Property.user_id == uid).all()
    }
    return {
        "approvals": [
            {
                "id": r.id,
                "action_type": r.action_type,
                "property_id": r.property_id,
                "property_code": props.get(r.property_id),
                "title": r.title,
                "description": r.description,
                "recommended_steps": r.recommended_steps or [],
                "payload": r.payload or {},
                "decision": r.decision,
                "reviewer_note": r.reviewer_note,
                "decided_at": r.decided_at.isoformat() if r.decided_at else None,
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in records
        ]
    }


@router.post("/approvals")
def create_or_decide_approval(
    body: ApprovalDecisionRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    uid = current_user.id
    if body.approval_id:
        record = (
            db.query(ApprovalRecord)
            .filter(ApprovalRecord.id == body.approval_id, ApprovalRecord.user_id == uid)
            .first()
        )
        if not record:
            raise HTTPException(status_code=404, detail="Approval record not found")
        if body.decision not in ("approved", "rejected", "pending"):
            raise HTTPException(status_code=400, detail="Decision must be approved, rejected, or pending")
        already_approved = record.decision == "approved"
        record.decision = body.decision
        record.reviewer_note = body.reviewer_note
        record.decided_at = datetime.now(timezone.utc)

        delivery_result: Optional[Dict[str, Any]] = None
        if record.payload and record.payload.get("message_id"):
            msg = (
                db.query(BrokerMessage)
                .filter(
                    BrokerMessage.id == record.payload["message_id"],
                    BrokerMessage.user_id == uid,
                )
                .first()
            )
            if msg:
                if body.decision == "approved":
                    if already_approved and msg.status == "sent":
                        delivery_result = {"status": "already_sent", "channel": msg.channel, "external_id": msg.delivery_id}
                    else:
                        delivery_result = dispatch_approved_message(
                            msg,
                            edited_text=body.edited_text,
                            channel=body.channel,
                            recipient_phone=body.recipient_phone,
                            recipient_email=body.recipient_email,
                        )
                else:
                    msg.status = body.decision

        log_activity(
            db,
            user_id=uid,
            agent_name="Human-in-the-Loop Gate",
            action=f"approval_{body.decision}",
            summary=f"User marked '{record.title}' as {body.decision}.",
            details={"approval_id": record.id, "action_type": record.action_type, "delivery": delivery_result},
        )
        db.commit()
        return {"id": record.id, "decision": record.decision, "title": record.title, "delivery": delivery_result}

    record = ApprovalRecord(
        user_id=uid,
        action_type=body.action_type or "manual_review",
        property_id=body.property_id,
        title=body.title or "Human Approval Request",
        description=body.description or "Requires explicit tenant confirmation.",
        payload=body.payload,
        decision=body.decision,
        reviewer_note=body.reviewer_note,
        decided_at=datetime.now(timezone.utc) if body.decision != "pending" else None,
    )
    db.add(record)
    db.commit()
    db.refresh(record)
    return {"id": record.id, "decision": record.decision, "title": record.title}


@router.post("/orgs")
def create_org_endpoint(
    body: OrganizationCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return create_organization_for_user(
        db,
        owner=current_user,
        name=body.name,
        display_name=body.display_name,
        primary_color=body.primary_color,
        logo_url=body.logo_url,
    )


@router.get("/orgs/current")
def get_current_orgs(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return {"memberships": serialize_user(current_user, db)["memberships"]}


@router.patch("/orgs/branding")
def update_org_branding(
    body: OrgBrandingUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    staff = require_staff_membership(db, current_user.id, org_id=body.organization_id)
    org = db.query(Organization).filter(Organization.id == staff.organization_id).first()
    if not org:
        raise HTTPException(status_code=404, detail="Organization not found.")
    if body.display_name is not None:
        org.display_name = body.display_name.strip()
    if body.primary_color is not None:
        org.primary_color = body.primary_color.strip()
    if body.logo_url is not None:
        org.logo_url = body.logo_url.strip() or None
    db.commit()
    db.refresh(org)
    return {
        "organization_id": org.id,
        "display_name": org.display_name,
        "primary_color": org.primary_color,
        "logo_url": org.logo_url,
    }


@router.post("/orgs/members")
def invite_org_member(
    body: OrgMemberInviteRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return add_org_member(
        db,
        actor=current_user,
        email=body.email,
        role=body.role,
        org_id=body.organization_id,
        consent_granted=body.customer_consent_granted,
    )


@router.patch("/orgs/consent")
def update_customer_consent(
    body: OrgConsentRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    q = db.query(Membership).filter(Membership.user_id == current_user.id)
    if body.organization_id is not None:
        q = q.filter(Membership.organization_id == body.organization_id)
    member = q.first()
    if not member:
        raise HTTPException(status_code=404, detail="No organization membership found for your account.")
    member.customer_consent_granted = body.granted
    db.commit()
    return {"organization_id": member.organization_id, "customer_consent_granted": member.customer_consent_granted}


@router.get("/console/customers")
def console_customers(
    organization_id: Optional[int] = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return {"customers": list_org_customer_queue(db, current_user, org_id=organization_id)}


@router.get("/console/customers/{customer_id}/shortlist")
def console_customer_shortlist(
    customer_id: int,
    organization_id: Optional[int] = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return get_customer_workspace_for_staff(db, current_user, customer_id=customer_id, org_id=organization_id)


@router.post("/console/customers/{customer_id}/messages/{message_id}")
def console_staff_message_action(
    customer_id: int,
    message_id: int,
    body: StaffDraftActionRequest,
    organization_id: Optional[int] = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return staff_review_customer_draft(
        db,
        staff_user=current_user,
        customer_id=customer_id,
        message_id=message_id,
        edited_text=body.edited_text,
        approve_and_send=body.approve_and_send,
        channel=body.channel,
        note=body.note,
        org_id=organization_id,
    )


@router.post("/feedback")
def submit_feedback(
    body: FeedbackCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    membership = get_primary_membership(db, current_user.id)
    item = FeedbackMetric(
        organization_id=membership.organization_id if membership else None,
        user_id=current_user.id,
        metric_type=body.metric_type,
        score=body.score,
        reference_id=body.reference_id,
        comment=body.comment,
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return {"id": item.id, "metric_type": item.metric_type, "score": item.score}


@router.get("/console/metrics")
def console_metrics(
    organization_id: Optional[int] = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return compute_org_metrics(db, current_user, org_id=organization_id)


@router.post("/support/escalate")
def escalate_to_human(
    body: SupportEscalateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    membership = get_primary_membership(db, current_user.id)
    ticket = SupportTicket(
        organization_id=membership.organization_id if membership else None,
        user_id=current_user.id,
        subject=body.subject.strip(),
        details=body.details.strip(),
        status="open",
        agent_paused=True,
    )
    db.add(ticket)
    db.flush()
    log_activity(
        db,
        user_id=current_user.id,
        agent_name="Human Escalation",
        action="support_ticket_created",
        summary=f"Created support ticket #{ticket.id} and paused automated chat.",
        details={"ticket_id": ticket.id},
    )
    db.commit()
    return {"ticket_id": ticket.id, "status": ticket.status, "agent_paused": ticket.agent_paused}


@router.get("/support/tickets")
def list_support_tickets(
    scope: str = "self",
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if scope == "org":
        staff = require_staff_membership(db, current_user.id)
        rows = (
            db.query(SupportTicket)
            .filter(SupportTicket.organization_id == staff.organization_id)
            .order_by(SupportTicket.id.desc())
            .all()
        )
    else:
        rows = (
            db.query(SupportTicket)
            .filter(SupportTicket.user_id == current_user.id)
            .order_by(SupportTicket.id.desc())
            .all()
        )
    return {
        "tickets": [
            {
                "id": t.id,
                "user_id": t.user_id,
                "organization_id": t.organization_id,
                "subject": t.subject,
                "details": t.details,
                "status": t.status,
                "agent_paused": t.agent_paused,
                "created_at": t.created_at.isoformat() if t.created_at else None,
            }
            for t in rows
        ]
    }


@router.patch("/console/tickets/{ticket_id}")
def update_support_ticket(
    ticket_id: int,
    body: TicketUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return resolve_support_ticket(
        db,
        staff_user=current_user,
        ticket_id=ticket_id,
        status=body.status,
        agent_paused=body.agent_paused,
    )


def _issue_auth_action_token(db: Session, user_id: int, purpose: str, ttl_minutes: int = 30) -> str:
    raw = secrets.token_urlsafe(32)
    token_hash = hashlib.sha256(raw.encode("utf-8")).hexdigest()
    db.add(
        AuthActionToken(
            user_id=user_id,
            purpose=purpose,
            token_hash=token_hash,
            expires_at=datetime.now(timezone.utc) + timedelta(minutes=ttl_minutes),
        )
    )
    db.commit()
    return raw


def _consume_auth_action_token(db: Session, raw: str, purpose: str) -> AuthActionToken:
    token_hash = hashlib.sha256(raw.strip().encode("utf-8")).hexdigest()
    row = (
        db.query(AuthActionToken)
        .filter(AuthActionToken.token_hash == token_hash, AuthActionToken.purpose == purpose)
        .first()
    )
    now = datetime.now(timezone.utc)
    if not row or row.used_at is not None:
        raise HTTPException(status_code=400, detail="Invalid or already used token.")
    exp = row.expires_at
    if exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)
    if exp < now:
        raise HTTPException(status_code=400, detail="Token has expired.")
    row.used_at = now
    db.commit()
    return row


@router.post("/auth/request-verification")
def request_email_verification(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    raw_token = _issue_auth_action_token(db, current_user.id, "verify_email", ttl_minutes=60)
    send_email_message(
        current_user.email,
        "Verify your FlatHunt AI email address",
        f"Your verification token is: {raw_token}",
    )
    payload: Dict[str, Any] = {"status": "verification_sent", "email": current_user.email}
    if load_settings().environment != "production":
        payload["dev_token"] = raw_token
    return payload


@router.post("/auth/verify-email")
def verify_email_endpoint(
    body: EmailVerifyRequest,
    db: Session = Depends(get_db),
):
    row = _consume_auth_action_token(db, body.token, "verify_email")
    user = db.query(User).filter(User.id == row.user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")
    user.email_verified = True
    db.commit()
    return {"status": "verified", "email": user.email}


@router.post("/auth/forgot-password")
@limiter.limit("5/minute")
def forgot_password_endpoint(
    request: Request,
    body: ForgotPasswordRequest,
    db: Session = Depends(get_db),
):
    email = body.email.strip().lower()
    user = db.query(User).filter(User.email == email).first()
    payload: Dict[str, Any] = {"status": "if_exists_email_sent"}
    if user:
        raw_token = _issue_auth_action_token(db, user.id, "reset_password", ttl_minutes=30)
        send_email_message(
            user.email,
            "FlatHunt AI Password Reset",
            f"Use this reset token within 30 minutes: {raw_token}",
        )
        if load_settings().environment != "production":
            payload["dev_token"] = raw_token
    return payload


@router.post("/auth/reset-password")
def reset_password_endpoint(
    body: ResetPasswordRequest,
    db: Session = Depends(get_db),
):
    row = _consume_auth_action_token(db, body.token, "reset_password")
    user = db.query(User).filter(User.id == row.user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")
    user.password_hash = hash_password(body.new_password)
    user.failed_login_attempts = 0
    user.locked_until = None
    db.commit()
    return {"status": "password_reset"}


@router.get("/privacy/export")
def export_my_data(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    uid = current_user.id
    props = db.query(Property).filter(Property.user_id == uid).all()
    agreements = db.query(RentalAgreement).filter(RentalAgreement.user_id == uid).all()
    approvals = db.query(ApprovalRecord).filter(ApprovalRecord.user_id == uid).all()
    messages = db.query(BrokerMessage).filter(BrokerMessage.user_id == uid).all()
    return {
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "user": serialize_user(current_user, db),
        "properties": [property_to_dict(p) for p in props],
        "agreements": [
            {
                "id": ag.id,
                "title": ag.title,
                "overall_risk": ag.overall_risk,
                "summary": ag.summary,
                "created_at": ag.created_at.isoformat() if ag.created_at else None,
            }
            for ag in agreements
        ],
        "approvals": [
            {
                "id": a.id,
                "action_type": a.action_type,
                "title": a.title,
                "decision": a.decision,
                "created_at": a.created_at.isoformat() if a.created_at else None,
            }
            for a in approvals
        ],
        "messages": [
            {
                "id": m.id,
                "direction": m.direction,
                "channel": m.channel,
                "status": m.status,
                "draft_text": m.draft_text,
            }
            for m in messages
        ],
    }


@router.delete("/privacy/account")
def delete_my_account(
    response: Response,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    uid = current_user.id
    for p in db.query(Property).filter(Property.user_id == uid).all():
        db.delete(p)
    for ag in db.query(RentalAgreement).filter(RentalAgreement.user_id == uid).all():
        db.delete(ag)
    db.query(BrokerMessage).filter(BrokerMessage.user_id == uid).delete()
    db.query(ApprovalRecord).filter(ApprovalRecord.user_id == uid).delete()
    db.query(AgentActivityLog).filter(AgentActivityLog.user_id == uid).delete()
    db.query(ConversationMessage).filter(ConversationMessage.user_id == uid).delete()
    db.query(NotificationPreference).filter(NotificationPreference.user_id == uid).delete()
    db.query(FeedbackMetric).filter(FeedbackMetric.user_id == uid).delete()
    db.query(SupportTicket).filter(SupportTicket.user_id == uid).delete()
    db.query(DuplicateGroup).filter(DuplicateGroup.user_id == uid).delete()
    db.query(BrokerOwner).filter(BrokerOwner.user_id == uid).delete()
    db.query(BackgroundJob).filter(BackgroundJob.user_id == uid).delete()
    db.query(Membership).filter(Membership.user_id == uid).delete()
    db.query(ApiUsageEvent).filter(ApiUsageEvent.user_id == uid).delete()
    db.query(RefreshToken).filter(RefreshToken.user_id == uid).delete()
    db.query(AuthActionToken).filter(AuthActionToken.user_id == uid).delete()
    db.query(UserPreference).filter(UserPreference.user_id == uid).delete()
    db.delete(current_user)
    db.commit()
    response.delete_cookie("flathunt_refresh_token", path="/")
    response.delete_cookie("flathunt_csrf_token", path="/")
    return {"status": "account_deleted"}


@router.get("/console/usage")
def console_api_usage(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    staff = require_staff_membership(db, current_user.id)
    org_user_ids = [
        m.user_id for m in db.query(Membership).filter(Membership.organization_id == staff.organization_id).all()
    ]
    events = db.query(ApiUsageEvent).filter(ApiUsageEvent.user_id.in_(org_user_ids)).all()
    by_provider: Dict[str, Dict[str, Any]] = {}
    for ev in events:
        entry = by_provider.setdefault(ev.provider, {"calls": 0, "estimated_cost_inr": 0.0})
        entry["calls"] += 1
        entry["estimated_cost_inr"] = round(entry["estimated_cost_inr"] + float(ev.estimated_cost_inr or 0.0), 2)
    return {"organization_id": staff.organization_id, "providers": by_provider}
