from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field


class RegisterRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    email: str = Field(..., min_length=4, max_length=200)
    password: str = Field(..., min_length=10, max_length=128)
    origin_city: str = "Chandigarh"
    destination_city: str = "Bengaluru"
    move_in_days: int = Field(default=18, ge=1, le=365)
    monthly_budget: int = Field(default=30000, ge=5000, le=500000)
    preferred_bhk: str = "2BHK"
    office_location: str = "Bagmane Constellation Business Park, East Bengaluru"
    office_lat: Optional[float] = None
    office_lng: Optional[float] = None
    sharing_with: str = "Independent / Flatmate"


class UpdatePreferencesRequest(BaseModel):
    origin_city: Optional[str] = None
    destination_city: Optional[str] = None
    move_in_days: Optional[int] = Field(default=None, ge=1, le=365)
    monthly_budget: Optional[int] = Field(default=None, ge=5000, le=500000)
    preferred_bhk: Optional[str] = None
    office_location: Optional[str] = None
    office_lat: Optional[float] = None
    office_lng: Optional[float] = None
    lease_months: Optional[int] = Field(default=None, ge=1, le=60)
    sharing_with: Optional[str] = None
    tenant_type: Optional[str] = None
    dietary_preference: Optional[str] = None


class LoginRequest(BaseModel):
    email: str
    password: str


class PropertyCreateInput(BaseModel):
    code: Optional[str] = None
    title: str
    bhk: Optional[str] = "2BHK"
    monthly_rent: Optional[int] = None
    deposit: Optional[int] = None
    deposit_months: Optional[float] = None
    maintenance: Optional[int] = None
    maintenance_specified: Optional[bool] = None
    brokerage: Optional[int] = None
    locality: Optional[str] = None
    full_address: Optional[str] = None
    city: str = ""
    lat: Optional[float] = None
    lng: Optional[float] = None
    distance_to_office_km: Optional[float] = None
    claimed_commute_text: Optional[str] = None
    source: str = "Manual"
    contact_type: str = "unknown"
    contact_name: Optional[str] = None
    contact_phone: Optional[str] = None
    description: str
    posted_days_ago: Optional[int] = 0
    availability_text: Optional[str] = None
    lock_in_months: Optional[int] = None
    notice_period_months: Optional[int] = None
    painting_deduction_months: Optional[float] = None
    restrictions: List[str] = Field(default_factory=list)
    token_demanded: int = 0


class WhatsAppParseRequest(BaseModel):
    raw_text: str
    source: str = "Broker WhatsApp"
    city_hint: Optional[str] = None


class BulkUploadJsonRequest(BaseModel):
    listings: List[PropertyCreateInput]


class AnalyseListingsRequest(BaseModel):
    property_ids: Optional[List[int]] = None
    run_duplicate_detection: bool = True
    run_financials: bool = True
    run_commute: bool = True


class CompareListingsRequest(BaseModel):
    property_ids: Optional[List[int]] = None
    codes: Optional[List[str]] = None


class FinanceCalculateRequest(BaseModel):
    property_id: Optional[int] = None
    monthly_rent: Optional[float] = None
    deposit: Optional[float] = None
    deposit_months: Optional[float] = None
    maintenance: Optional[float] = None
    maintenance_specified: bool = True
    brokerage: Optional[float] = None
    painting_deduction_months: Optional[float] = None
    lock_in_months: Optional[int] = None
    lease_months: int = Field(default=11, ge=1, le=60)
    monthly_utilities: Optional[float] = None
    moving_cost: Optional[float] = None
    monthly_commute_cost: Optional[float] = None
    flatmate_count: int = Field(default=1, ge=1, le=6)
    flatmate_joins_month: int = Field(default=1, ge=1, le=60)


class AgreementAnalyseRequest(BaseModel):
    agreement_id: Optional[int] = None
    property_id: Optional[int] = None
    title: Optional[str] = None
    raw_text: Optional[str] = None


class CommuteAnalyseRequest(BaseModel):
    property_ids: Optional[List[int]] = None
    office_lat: Optional[float] = None
    office_lng: Optional[float] = None
    office_name: Optional[str] = None
    include_road_geometry: bool = True


class ShortlistToggleRequest(BaseModel):
    is_shortlisted: bool


class BulkWhatsAppParseRequest(BaseModel):
    raw_text: str
    source: str = "Broker WhatsApp"
    city_hint: Optional[str] = None
    save_directly: bool = True


class VisitScheduleRequest(BaseModel):
    property_ids: Optional[List[int]] = None
    max_properties: int = 6


class VisitFeedbackRequest(BaseModel):
    visited: bool = True
    rating: Optional[int] = Field(default=None, ge=1, le=5)
    notes: Optional[str] = None
    water_pressure_ok: Optional[bool] = None
    mobile_signal_ok: Optional[bool] = None
    owner_verified: Optional[bool] = None


class ChatRequest(BaseModel):
    message: str
    context_property_ids: Optional[List[int]] = None
    language: str = "English"


class MessageDraftRequest(BaseModel):
    property_id: Optional[int] = None
    scenario: str = "clarify_details"
    recipient_name: Optional[str] = None
    recipient_phone: Optional[str] = None
    recipient_email: Optional[str] = None
    channel: str = "whatsapp"
    custom_context: Optional[str] = None
    language: str = "English"


class ApprovalDecisionRequest(BaseModel):
    approval_id: Optional[int] = None
    action_type: Optional[str] = None
    property_id: Optional[int] = None
    title: Optional[str] = None
    description: Optional[str] = None
    decision: str = "pending"
    reviewer_note: Optional[str] = None
    edited_text: Optional[str] = None
    channel: Optional[str] = None
    recipient_phone: Optional[str] = None
    recipient_email: Optional[str] = None
    payload: Dict[str, Any] = Field(default_factory=dict)


class NotificationPreferencesUpdateRequest(BaseModel):
    whatsapp_opt_in: Optional[bool] = None
    email_opt_in: Optional[bool] = None
    push_opt_in: Optional[bool] = None
    quiet_start_hour: Optional[int] = Field(default=None, ge=0, le=23)
    quiet_end_hour: Optional[int] = Field(default=None, ge=0, le=23)
    push_subscription: Optional[Dict[str, Any]] = None


class OrganizationCreateRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    display_name: Optional[str] = Field(default=None, max_length=150)
    primary_color: str = "#4f46e5"
    logo_url: Optional[str] = None


class OrgBrandingUpdateRequest(BaseModel):
    organization_id: Optional[int] = None
    display_name: Optional[str] = Field(default=None, max_length=150)
    primary_color: Optional[str] = Field(default=None, max_length=30)
    logo_url: Optional[str] = Field(default=None, max_length=500)


class OrgMemberInviteRequest(BaseModel):
    organization_id: Optional[int] = None
    email: str = Field(..., min_length=4, max_length=200)
    role: str = Field(default="customer")
    customer_consent_granted: bool = False


class OrgConsentRequest(BaseModel):
    organization_id: Optional[int] = None
    granted: bool = True


class StaffDraftActionRequest(BaseModel):
    edited_text: Optional[str] = None
    approve_and_send: bool = False
    channel: Optional[str] = None
    note: Optional[str] = None


class FeedbackCreateRequest(BaseModel):
    metric_type: str = Field(..., min_length=2, max_length=40)
    score: int = Field(..., ge=-1, le=10)
    reference_id: Optional[str] = None
    comment: Optional[str] = None


class SupportEscalateRequest(BaseModel):
    subject: str = Field(..., min_length=3, max_length=200)
    details: str = Field(..., min_length=5, max_length=3000)


class TicketUpdateRequest(BaseModel):
    status: str = "resolved"
    agent_paused: bool = False


class EmailVerifyRequest(BaseModel):
    token: str = Field(..., min_length=8)


class ForgotPasswordRequest(BaseModel):
    email: str = Field(..., min_length=4, max_length=200)


class ResetPasswordRequest(BaseModel):
    token: str = Field(..., min_length=8)
    new_password: str = Field(..., min_length=10, max_length=128)
