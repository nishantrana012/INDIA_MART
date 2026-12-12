import json
import os
from pathlib import Path
from sqlalchemy.orm import Session
from app.agents.agreement_reader import analyse_agreement
from app.agents.visit_planner_agent import plan_weekend_visits
from app.config import load_settings
from app.models.models import (
    BrokerOwner,
    ExtractedClause,
    ListingSource,
    Property,
    PropertyVisit,
    RentalAgreement,
    User,
    UserPreference,
)
from app.services.analysis_service import log_activity, property_to_dict, run_full_property_analysis
from app.services.auth_service import hash_password
from app.services.pii_service import encrypt_sensitive_text
from app.tools.image_tools import compute_image_phash, generate_sample_property_images
from app.tools.pdf_tools import generate_sample_agreement_pdf

ROOT_DIR = Path(__file__).resolve().parents[3]
DATA_DIR = ROOT_DIR / "data"


def seed_sample_workspace_for_user(db: Session, user: User) -> None:
    if db.query(Property).filter(Property.user_id == user.id).first() is not None:
        return

    sample_file = DATA_DIR / "sample_listings.json"
    if not sample_file.exists():
        return

    settings = load_settings()
    payload = json.loads(sample_file.read_text(encoding="utf-8"))
    image_dir = DATA_DIR / "sample_images"
    image_paths = generate_sample_property_images(image_dir)

    source_cache = {s.name: s for s in db.query(ListingSource).all()}
    code_to_prop = {}
    for item in payload["listings"]:
        src_name = item["source"]
        if src_name not in source_cache:
            src = ListingSource(name=src_name, channel_type=src_name.lower().replace(" ", "_"))
            db.add(src)
            db.flush()
            source_cache[src_name] = src

        bo = BrokerOwner(
            user_id=user.id,
            name=item.get("contact_name") or "Unknown",
            phone=item.get("contact_phone"),
            claimed_role="owner" if "owner" in (item.get("description", "").lower()) else item.get("contact_type", "broker"),
            inferred_role=item.get("contact_type", "unknown"),
            credibility_notes=[],
        )
        db.add(bo)
        db.flush()

        photo_key = item.get("photo_group", "photo_a")
        if item["code"] == "D":
            img_path = image_paths.get("photo_d_whatsapp", image_paths.get("photo_bd_shared"))
        else:
            img_path = image_paths.get(photo_key)
        phash = compute_image_phash(img_path) if img_path else None

        prop = Property(
            user_id=user.id,
            code=item["code"],
            title=item["title"],
            bhk=item["bhk"],
            monthly_rent=item["monthly_rent"],
            deposit=item["deposit"],
            deposit_months=item["deposit_months"],
            maintenance=item["maintenance"],
            maintenance_specified=item["maintenance_specified"],
            brokerage=item["brokerage"],
            locality=item["locality"],
            full_address=f"{item['locality']}, {item['city']}",
            city=item["city"],
            lat=item["lat"],
            lng=item["lng"],
            geocode_status="exact",
            geocode_provider="sample_seed",
            geocode_confidence=1.0,
            distance_to_office_km=item["distance_to_office_km"],
            claimed_commute_text=item["claimed_commute_text"],
            source=src_name,
            source_id=source_cache[src_name].id,
            broker_owner_id=bo.id,
            contact_type=item["contact_type"],
            contact_name=item["contact_name"],
            contact_phone=item.get("contact_phone"),
            description=item["description"],
            posted_days_ago=item["posted_days_ago"],
            availability_text=item["availability_text"],
            lock_in_months=item.get("lock_in_months"),
            notice_period_months=item.get("notice_period_months"),
            painting_deduction_months=item.get("painting_deduction_months"),
            restrictions=item.get("restrictions", []),
            token_demanded=item.get("token_demanded", 0),
            image_path=img_path,
            image_phash=phash,
        )
        db.add(prop)
        db.flush()
        code_to_prop[prop.code] = prop

    run_full_property_analysis(db, user_id=user.id)

    ag_data = payload["sample_agreement"]
    pdf_path = DATA_DIR / "sample_agreement_E.pdf"
    generate_sample_agreement_pdf(pdf_path, ag_data["agreement_text"])
    ag_analysis = analyse_agreement(ag_data["agreement_text"])

    linked_prop = code_to_prop.get(ag_data["linked_listing_code"])
    agreement = RentalAgreement(
        user_id=user.id,
        code=ag_data["code"],
        property_id=linked_prop.id if linked_prop else None,
        title=ag_data["title"],
        filename="sample_agreement_E.pdf",
        raw_text=encrypt_sensitive_text(ag_data["agreement_text"], settings.auth_secret),
        overall_risk=ag_analysis["overall_risk"],
        summary=ag_analysis["summary"],
        questions_for_landlord=ag_analysis["questions_for_landlord"],
        legal_disclaimer=ag_analysis["legal_disclaimer"],
        analysis_mode=ag_analysis["analysis_mode"],
        pages_covered=ag_analysis.get("pages_covered", 1),
    )
    db.add(agreement)
    db.flush()

    for cl in ag_analysis["clauses"]:
        db.add(
            ExtractedClause(
                agreement_id=agreement.id,
                category=cl["category"],
                original_clause=cl["original_clause"],
                plain_explanation=cl["plain_explanation"],
                risk_level=cl["risk_level"],
                why_it_matters=cl["why_it_matters"],
                suggested_clarification=cl["suggested_clarification"],
                suggested_negotiation_wording=cl["suggested_negotiation_wording"],
                page_number=cl.get("page_number", 1),
            )
        )

    user_props = db.query(Property).filter(Property.user_id == user.id).all()
    prop_dicts = [property_to_dict(p) for p in user_props]
    plan = plan_weekend_visits(prop_dicts, max_properties=6)
    for slot in plan["saturday"] + plan["sunday"]:
        db.add(
            PropertyVisit(
                user_id=user.id,
                property_id=slot["property_id"],
                day_label=slot["day_label"],
                slot_order=slot["slot_order"],
                start_time=slot["start_time"],
                end_time=slot["end_time"],
                travel_buffer_minutes=slot["travel_buffer_minutes"],
                cluster_zone=slot["cluster_zone"],
                inspection_checklist=slot["inspection_checklist"],
                questions_to_ask=slot["questions_to_ask"],
                visited=False,
            )
        )

    log_activity(
        db,
        user_id=user.id,
        agent_name="Main Orchestrator",
        action="seed_workspace",
        summary=f"Initialized {user.name}'s isolated workspace with sample listings.",
    )
    db.commit()


def seed_initial_data(db: Session, force_demo: bool = False) -> None:
    settings = load_settings()
    if settings.environment != "development" and not force_demo:
        return

    if db.query(User).first() is not None:
        return

    sample_file = DATA_DIR / "sample_listings.json"
    if not sample_file.exists():
        return

    payload = json.loads(sample_file.read_text(encoding="utf-8"))
    prof = payload["user_profile"]
    demo_password = os.getenv("DEMO_USER_PASSWORD", "arjun123")

    demo_user = User(
        name=prof["name"],
        email="arjun@flathunt.ai",
        password_hash=hash_password(demo_password),
        origin_city=prof["origin_city"],
        destination_city=prof["destination_city"],
        move_in_days=prof["move_in_days"],
        email_verified=True,
    )
    db.add(demo_user)
    db.flush()

    prefs = UserPreference(
        user_id=demo_user.id,
        monthly_budget=prof["monthly_budget"],
        preferred_bhk=prof["preferred_bhk"],
        office_location=prof["office_location"],
        office_lat=prof["office_lat"],
        office_lng=prof["office_lng"],
        geocode_status="exact",
        geocode_provider="sample_seed",
        geocode_confidence=1.0,
        sharing_with=prof["sharing_with"],
        tenant_type=prof["tenant_type"],
        dietary_preference=prof["dietary_preference"],
        max_deposit_months=6,
    )
    db.add(prefs)
    db.commit()

    seed_sample_workspace_for_user(db, demo_user)
