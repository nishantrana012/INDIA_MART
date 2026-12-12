from datetime import datetime, timezone
from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import relationship
from app.database.db import Base


def utc_now():
    return datetime.now(timezone.utc)


class Organization(Base):
    __tablename__ = "organizations"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(150), nullable=False)
    slug = Column(String(100), unique=True, index=True, nullable=False)
    display_name = Column(String(150), nullable=False)
    logo_url = Column(String(500), nullable=True)
    primary_color = Column(String(30), default="#4f46e5", nullable=False)
    created_at = Column(DateTime(timezone=True), default=utc_now)


class Membership(Base):
    __tablename__ = "memberships"
    __table_args__ = (UniqueConstraint("organization_id", "user_id", name="uq_org_user_membership"),)

    id = Column(Integer, primary_key=True, index=True)
    organization_id = Column(Integer, ForeignKey("organizations.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    role = Column(String(30), default="customer", nullable=False)
    customer_consent_granted = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime(timezone=True), default=utc_now)

    organization = relationship("Organization")
    user = relationship("User")


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(120), nullable=False)
    email = Column(String(200), unique=True, index=True, nullable=False)
    password_hash = Column(String(255), nullable=False)
    origin_city = Column(String(100), default="Chandigarh")
    destination_city = Column(String(100), default="Bengaluru")
    move_in_days = Column(Integer, default=18)
    failed_login_attempts = Column(Integer, default=0, nullable=False)
    locked_until = Column(DateTime(timezone=True), nullable=True)
    email_verified = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime(timezone=True), default=utc_now)

    preferences = relationship(
        "UserPreference", back_populates="user", cascade="all, delete-orphan"
    )
    refresh_tokens = relationship(
        "RefreshToken", back_populates="user", cascade="all, delete-orphan"
    )


class RefreshToken(Base):
    __tablename__ = "refresh_tokens"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    token_hash = Column(String(128), unique=True, index=True, nullable=False)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    revoked_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utc_now)

    user = relationship("User", back_populates="refresh_tokens")


class UserPreference(Base):
    __tablename__ = "user_preferences"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), unique=True, nullable=False, index=True)
    monthly_budget = Column(Integer, default=30000)
    preferred_bhk = Column(String(20), default="2BHK")
    office_location = Column(String(255), nullable=False)
    office_lat = Column(Float, nullable=True)
    office_lng = Column(Float, nullable=True)
    geocode_status = Column(String(30), default="unresolved")
    geocode_provider = Column(String(50), nullable=True)
    geocode_confidence = Column(Float, default=0.0)
    sharing_with = Column(String(200), default="Independent / Flatmate")
    tenant_type = Column(String(100), default="Working Professional")
    dietary_preference = Column(String(100), default="No preference")
    max_deposit_months = Column(Integer, default=6)
    lease_months = Column(Integer, default=11)

    user = relationship("User", back_populates="preferences")


class ListingSource(Base):
    __tablename__ = "listing_sources"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(100), unique=True, nullable=False)
    channel_type = Column(String(50), nullable=False)
    created_at = Column(DateTime(timezone=True), default=utc_now)


class BrokerOwner(Base):
    __tablename__ = "brokers_owners"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    name = Column(String(150), nullable=False)
    phone = Column(String(50), nullable=True)
    claimed_role = Column(String(50), default="broker")
    inferred_role = Column(String(50), nullable=True)
    credibility_notes = Column(JSON, default=list)
    created_at = Column(DateTime(timezone=True), default=utc_now)


class DuplicateGroup(Base):
    __tablename__ = "duplicate_groups"
    __table_args__ = (UniqueConstraint("user_id", "group_key", name="uq_dup_user_key"),)

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    group_key = Column(String(100), nullable=False)
    reason = Column(Text, nullable=False)
    similarity_score = Column(Float, default=0.0)
    matched_by = Column(JSON, default=list)
    member_codes = Column(JSON, default=list)
    created_at = Column(DateTime(timezone=True), default=utc_now)


class Property(Base):
    __tablename__ = "properties"
    __table_args__ = (UniqueConstraint("user_id", "code", name="uq_property_user_code"),)

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    org_id = Column(Integer, ForeignKey("organizations.id"), nullable=True, index=True)
    code = Column(String(20), index=True, nullable=False)
    title = Column(String(255), nullable=False)
    bhk = Column(String(20), nullable=True)
    monthly_rent = Column(Integer, nullable=True)
    deposit = Column(Integer, nullable=True)
    deposit_months = Column(Float, nullable=True)
    maintenance = Column(Integer, nullable=True)
    maintenance_specified = Column(Boolean, default=False)
    brokerage = Column(Integer, nullable=True)
    locality = Column(String(150), nullable=True)
    full_address = Column(String(350), nullable=True)
    city = Column(String(100), default="Bengaluru")
    lat = Column(Float, nullable=True)
    lng = Column(Float, nullable=True)
    geocode_status = Column(String(30), default="unresolved")
    geocode_provider = Column(String(50), nullable=True)
    geocode_confidence = Column(Float, default=0.0)
    location_type = Column(String(50), nullable=True)
    distance_to_office_km = Column(Float, nullable=True)
    claimed_commute_text = Column(String(255), nullable=True)
    source = Column(String(100), default="Manual")
    source_id = Column(Integer, ForeignKey("listing_sources.id"), nullable=True)
    broker_owner_id = Column(Integer, ForeignKey("brokers_owners.id"), nullable=True)
    contact_type = Column(String(50), default="unknown")
    contact_name = Column(String(150), nullable=True)
    contact_phone = Column(String(50), nullable=True)
    description = Column(Text, nullable=False)
    posted_days_ago = Column(Integer, nullable=True)
    availability_text = Column(String(150), nullable=True)
    lock_in_months = Column(Integer, nullable=True)
    notice_period_months = Column(Integer, nullable=True)
    painting_deduction_months = Column(Float, nullable=True)
    restrictions = Column(JSON, default=list)
    token_demanded = Column(Integer, default=0)
    image_path = Column(String(500), nullable=True)
    image_key = Column(String(255), nullable=True)
    image_phash = Column(String(64), nullable=True)
    duplicate_group_id = Column(Integer, ForeignKey("duplicate_groups.id"), nullable=True)
    duplicate_matches = Column(JSON, default=list)
    missing_info = Column(JSON, default=list)
    warnings = Column(JSON, default=list)
    risk_level = Column(String(20), default="UNKNOWN")
    suitability_score = Column(Float, default=50.0)
    analysis_explanation = Column(Text, nullable=True)
    commute_summary = Column(JSON, nullable=True)
    is_shortlisted = Column(Boolean, default=False)
    created_at = Column(DateTime(timezone=True), default=utc_now)
    updated_at = Column(DateTime(timezone=True), default=utc_now, onupdate=utc_now)

    financial_breakdown = relationship(
        "FinancialBreakdown",
        back_populates="property",
        uselist=False,
        cascade="all, delete-orphan",
    )
    agreements = relationship("RentalAgreement", back_populates="property")
    visits = relationship(
        "PropertyVisit", back_populates="property", cascade="all, delete-orphan"
    )
    photos = relationship(
        "PropertyPhoto", back_populates="property", cascade="all, delete-orphan"
    )


class FinancialBreakdown(Base):
    __tablename__ = "financial_breakdowns"

    id = Column(Integer, primary_key=True, index=True)
    property_id = Column(Integer, ForeignKey("properties.id"), unique=True, nullable=False)
    monthly_rent = Column(Float, nullable=True)
    security_deposit = Column(Float, nullable=True)
    brokerage = Column(Float, nullable=True)
    monthly_maintenance = Column(Float, nullable=True)
    maintenance_unknown = Column(Boolean, default=False)
    initial_payment = Column(Float, nullable=True)
    refundable_deposit = Column(Float, nullable=True)
    non_refundable_costs = Column(Float, nullable=True)
    potential_exit_deductions = Column(Float, nullable=True)
    total_11_month_cost = Column(Float, nullable=True)
    effective_monthly_expense = Column(Float, nullable=True)
    unknown_fields = Column(JSON, default=list)
    notes = Column(JSON, default=list)
    updated_at = Column(DateTime(timezone=True), default=utc_now, onupdate=utc_now)

    property = relationship("Property", back_populates="financial_breakdown")


class RentalAgreement(Base):
    __tablename__ = "rental_agreements"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    org_id = Column(Integer, ForeignKey("organizations.id"), nullable=True, index=True)
    code = Column(String(20), nullable=True)
    property_id = Column(Integer, ForeignKey("properties.id"), nullable=True)
    title = Column(String(255), nullable=False)
    filename = Column(String(255), nullable=True)
    file_key = Column(String(255), nullable=True)
    raw_text = Column(Text, nullable=False)
    overall_risk = Column(String(20), default="UNKNOWN")
    summary = Column(Text, nullable=True)
    questions_for_landlord = Column(JSON, default=list)
    legal_disclaimer = Column(Text, nullable=False)
    analysis_mode = Column(String(50), default="deterministic")
    pages_covered = Column(Integer, default=1)
    retention_expires_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utc_now)

    property = relationship("Property", back_populates="agreements")
    clauses = relationship(
        "ExtractedClause", back_populates="agreement", cascade="all, delete-orphan"
    )


class ExtractedClause(Base):
    __tablename__ = "extracted_clauses"

    id = Column(Integer, primary_key=True, index=True)
    agreement_id = Column(Integer, ForeignKey("rental_agreements.id"), nullable=False)
    category = Column(String(100), nullable=False)
    original_clause = Column(Text, nullable=False)
    plain_explanation = Column(Text, nullable=False)
    risk_level = Column(String(20), nullable=False)
    why_it_matters = Column(Text, nullable=False)
    suggested_clarification = Column(Text, nullable=False)
    suggested_negotiation_wording = Column(Text, nullable=False)
    page_number = Column(Integer, nullable=True)

    agreement = relationship("RentalAgreement", back_populates="clauses")


class PropertyVisit(Base):
    __tablename__ = "property_visits"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    property_id = Column(Integer, ForeignKey("properties.id"), nullable=False)
    day_label = Column(String(30), nullable=False)
    visit_date = Column(String(20), nullable=True)
    slot_order = Column(Integer, nullable=False)
    start_time = Column(String(20), nullable=False)
    end_time = Column(String(20), nullable=False)
    travel_buffer_minutes = Column(Integer, default=25)
    cluster_zone = Column(String(100), nullable=False)
    navigation_url = Column(String(500), nullable=True)
    inspection_checklist = Column(JSON, default=list)
    questions_to_ask = Column(JSON, default=list)
    visited = Column(Boolean, default=False)
    created_at = Column(DateTime(timezone=True), default=utc_now)

    property = relationship("Property", back_populates="visits")
    feedback = relationship(
        "VisitFeedback", back_populates="visit", uselist=False, cascade="all, delete-orphan"
    )


class VisitFeedback(Base):
    __tablename__ = "visit_feedback"

    id = Column(Integer, primary_key=True, index=True)
    visit_id = Column(Integer, ForeignKey("property_visits.id"), unique=True, nullable=False)
    rating = Column(Integer, nullable=True)
    notes = Column(Text, nullable=True)
    water_pressure_ok = Column(Boolean, nullable=True)
    mobile_signal_ok = Column(Boolean, nullable=True)
    owner_verified = Column(Boolean, nullable=True)
    updated_at = Column(DateTime(timezone=True), default=utc_now, onupdate=utc_now)

    visit = relationship("PropertyVisit", back_populates="feedback")


class BrokerMessage(Base):
    __tablename__ = "broker_messages"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    property_id = Column(Integer, ForeignKey("properties.id"), nullable=True)
    recipient_name = Column(String(150), nullable=True)
    recipient_phone = Column(String(50), nullable=True)
    recipient_email = Column(String(200), nullable=True)
    sender_phone = Column(String(50), nullable=True)
    direction = Column(String(20), default="outbound")
    channel = Column(String(30), default="draft")
    scenario = Column(String(100), nullable=False)
    draft_text = Column(Text, nullable=False)
    language = Column(String(30), default="English")
    status = Column(String(30), default="pending_approval")
    delivery_id = Column(String(150), nullable=True)
    delivery_error = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), default=utc_now)


class ApprovalRecord(Base):
    __tablename__ = "approval_records"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    org_id = Column(Integer, ForeignKey("organizations.id"), nullable=True, index=True)
    action_type = Column(String(100), nullable=False)
    property_id = Column(Integer, ForeignKey("properties.id"), nullable=True)
    title = Column(String(255), nullable=False)
    description = Column(Text, nullable=False)
    recommended_steps = Column(JSON, default=list)
    payload = Column(JSON, default=dict)
    decision = Column(String(30), default="pending")
    reviewer_note = Column(Text, nullable=True)
    decided_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utc_now)


class AgentActivityLog(Base):
    __tablename__ = "agent_activity_logs"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    agent_name = Column(String(100), nullable=False)
    action = Column(String(150), nullable=False)
    summary = Column(Text, nullable=False)
    mode = Column(String(50), default="deterministic")
    details = Column(JSON, default=dict)
    created_at = Column(DateTime(timezone=True), default=utc_now)


class GeocodeCache(Base):
    __tablename__ = "geocode_cache"

    id = Column(Integer, primary_key=True, index=True)
    normalized_query = Column(String(400), unique=True, index=True, nullable=False)
    results = Column(JSON, default=list)
    provider = Column(String(50), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utc_now)


class CommuteCache(Base):
    __tablename__ = "commute_cache"

    id = Column(Integer, primary_key=True, index=True)
    cache_key = Column(String(255), unique=True, index=True, nullable=False)
    payload = Column(JSON, default=dict)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    created_at = Column(DateTime(timezone=True), default=utc_now)


class BackgroundJob(Base):
    __tablename__ = "background_jobs"

    id = Column(String(64), primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    job_type = Column(String(80), nullable=False)
    status = Column(String(30), default="queued", nullable=False)
    progress = Column(Integer, default=0)
    total = Column(Integer, default=0)
    result = Column(JSON, default=dict)
    error = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), default=utc_now)
    updated_at = Column(DateTime(timezone=True), default=utc_now, onupdate=utc_now)


class PropertyPhoto(Base):
    __tablename__ = "property_photos"

    id = Column(Integer, primary_key=True, index=True)
    property_id = Column(Integer, ForeignKey("properties.id"), nullable=False, index=True)
    image_key = Column(String(255), nullable=True)
    image_path = Column(String(500), nullable=True)
    image_phash = Column(String(64), nullable=True)
    web_detection_matches = Column(JSON, default=list)
    caption = Column(String(255), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utc_now)

    property = relationship("Property", back_populates="photos")


class ConversationMessage(Base):
    __tablename__ = "conversation_messages"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    role = Column(String(20), nullable=False)
    content = Column(Text, nullable=False)
    tool_calls = Column(JSON, default=list)
    created_at = Column(DateTime(timezone=True), default=utc_now)


class NotificationPreference(Base):
    __tablename__ = "notification_preferences"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), unique=True, nullable=False, index=True)
    whatsapp_opt_in = Column(Boolean, default=True, nullable=False)
    email_opt_in = Column(Boolean, default=True, nullable=False)
    push_opt_in = Column(Boolean, default=False, nullable=False)
    quiet_start_hour = Column(Integer, default=22, nullable=False)
    quiet_end_hour = Column(Integer, default=8, nullable=False)
    push_subscription = Column(JSON, nullable=True)
    updated_at = Column(DateTime(timezone=True), default=utc_now, onupdate=utc_now)


class FeedbackMetric(Base):
    __tablename__ = "feedback_metrics"

    id = Column(Integer, primary_key=True, index=True)
    organization_id = Column(Integer, ForeignKey("organizations.id"), nullable=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    metric_type = Column(String(40), nullable=False)
    score = Column(Integer, nullable=False)
    reference_id = Column(String(80), nullable=True)
    comment = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), default=utc_now)


class SupportTicket(Base):
    __tablename__ = "support_tickets"

    id = Column(Integer, primary_key=True, index=True)
    organization_id = Column(Integer, ForeignKey("organizations.id"), nullable=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    subject = Column(String(200), nullable=False)
    details = Column(Text, nullable=False)
    status = Column(String(30), default="open", nullable=False)
    agent_paused = Column(Boolean, default=True, nullable=False)
    assigned_staff_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utc_now)
    resolved_at = Column(DateTime(timezone=True), nullable=True)


class AuthActionToken(Base):
    __tablename__ = "auth_action_tokens"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    purpose = Column(String(40), nullable=False)
    token_hash = Column(String(128), unique=True, index=True, nullable=False)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    used_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utc_now)


class ApiUsageEvent(Base):
    __tablename__ = "api_usage_events"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    provider = Column(String(50), nullable=False, index=True)
    operation = Column(String(100), nullable=False)
    estimated_cost_inr = Column(Float, default=0.0, nullable=False)
    created_at = Column(DateTime(timezone=True), default=utc_now)
