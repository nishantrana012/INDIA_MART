export type RiskLevel = "LOW" | "MEDIUM" | "HIGH" | "UNKNOWN";

export interface OrgMembership {
  organization_id: number;
  organization_name: string;
  slug: string;
  display_name: string;
  logo_url?: string | null;
  primary_color: string;
  role: "owner" | "agent" | "customer";
  customer_consent_granted: boolean;
}

export interface AuthUser {
  id: number;
  name: string;
  email: string;
  origin_city: string;
  destination_city: string;
  move_in_days: number;
  memberships?: OrgMembership[];
  preferences?: {
    monthly_budget: number;
    preferred_bhk: string;
    office_location: string;
    office_lat: number;
    office_lng: number;
    sharing_with: string;
    tenant_type: string;
    dietary_preference: string;
    lease_months?: number;
    geocode_status?: string;
  } | null;
}

export interface FlatmateBreakdown {
  flatmate_count: number;
  flatmate_joins_month: number;
  solo_months: number;
  shared_months: number;
  month_1_out_of_pocket: number;
  post_join_monthly_per_person: number;
  upfront_split_per_person: number;
  total_lease_per_person: number;
  effective_monthly_per_person: number;
}

export interface FinancialBreakdown {
  monthly_rent: number | null;
  security_deposit: number | null;
  brokerage: number | null;
  monthly_maintenance: number | null;
  maintenance_unknown: boolean;
  initial_payment: number | null;
  refundable_deposit: number | null;
  non_refundable_costs: number | null;
  potential_exit_deductions: number | null;
  total_lease_cost?: number | null;
  total_11_month_cost: number | null;
  effective_monthly_expense: number | null;
  monthly_commute_cost?: number | null;
  flatmate_breakdown?: FlatmateBreakdown | null;
  unknown_fields: string[];
  notes: string[];
}

export interface RoutePreviewMode {
  available: boolean;
  provider: string;
  mode: string;
  distance_km: number | null;
  duration_minutes: number | null;
  points: Array<[number, number]>;
  estimated_monthly_travel_inr?: number | null;
}

export interface CommuteSummary {
  status?: string;
  is_mock: boolean;
  data_source: string;
  office_name?: string;
  distance_km: number | null;
  morning_minutes: number | null;
  evening_minutes: number | null;
  off_peak_minutes: number | null;
  claimed_mismatch: boolean;
  bottleneck_note?: string;
  public_transport?: string;
  estimated_monthly_travel_inr?: number | null;
  estimated_monthly_travel_by_mode?: Record<string, number | null>;
  route_points?: Array<[number, number]>;
  road_preview?: {
    provider: string;
    points: Array<[number, number]>;
    distance_km: number | null;
    free_flow_minutes: number | null;
    by_mode: Record<string, RoutePreviewMode>;
  } | null;
  routes?: Array<{
    name: string;
    distance_km: number;
    duration_minutes: number;
    mode: string;
  }>;
  warnings: string[];
}

export interface DuplicateMatch {
  other_code: string;
  group_key: string;
  matched_by: string[];
  similarity_score: number;
  reason: string;
}

export interface PropertyListing {
  id: number;
  code: string;
  title: string;
  bhk: string | null;
  monthly_rent: number | null;
  deposit: number | null;
  deposit_months: number | null;
  maintenance: number | null;
  maintenance_specified: boolean;
  brokerage: number | null;
  locality: string | null;
  full_address?: string | null;
  city: string;
  lat: number | null;
  lng: number | null;
  geocode_status?: string;
  distance_to_office_km: number | null;
  claimed_commute_text: string | null;
  source: string;
  contact_type: string;
  contact_name: string | null;
  contact_phone: string | null;
  description: string;
  posted_days_ago: number | null;
  availability_text: string | null;
  lock_in_months: number | null;
  notice_period_months: number | null;
  painting_deduction_months: number | null;
  restrictions: string[];
  token_demanded: number;
  image_path: string | null;
  signed_image_url?: string | null;
  image_phash: string | null;
  photos?: Array<{
    id: number;
    image_key?: string | null;
    image_phash?: string | null;
    signed_image_url?: string | null;
    web_detection_matches?: string[];
    caption?: string | null;
  }>;
  rent_fairness?: {
    status: string;
    sample_count: number;
    median_rent: number | null;
    label: string;
  } | null;
  duplicate_matches: DuplicateMatch[];
  missing_info: string[];
  warnings: string[];
  risk_level: RiskLevel;
  suitability_score: number;
  analysis_explanation: string | null;
  commute_summary: CommuteSummary | null;
  is_shortlisted: boolean;
  financial_breakdown: FinancialBreakdown | null;
}

export interface DuplicateGroup {
  id: number;
  group_key: string;
  reason: string;
  similarity_score: number;
  matched_by: string[];
  member_codes: string[];
}

export interface ExtractedClause {
  id?: number;
  category: string;
  original_clause: string;
  plain_explanation: string;
  risk_level: RiskLevel;
  why_it_matters: string;
  suggested_clarification: string;
  suggested_negotiation_wording: string;
}

export interface RentalAgreement {
  id: number;
  code?: string | null;
  property_id?: number | null;
  title: string;
  filename?: string | null;
  raw_text: string;
  overall_risk: RiskLevel;
  summary: string;
  questions_for_landlord: string[];
  legal_disclaimer: string;
  analysis_mode: string;
  clauses: ExtractedClause[];
}

export interface VisitRouteLeg {
  from_label: string;
  to_label: string;
  to_code?: string | null;
  slot_order?: number;
  distance_km?: number | null;
  duration_minutes?: number | null;
  provider?: string;
  points: Array<[number, number]>;
}

export interface VisitSlot {
  id: number;
  property_id: number;
  code: string;
  title: string;
  locality: string;
  lat?: number | null;
  lng?: number | null;
  monthly_rent: number | null;
  suitability_score: number;
  risk_level: RiskLevel;
  day_label: "Saturday" | "Sunday";
  visit_date?: string | null;
  slot_order: number;
  start_time: string;
  end_time: string;
  travel_buffer_minutes: number;
  cluster_zone: string;
  navigation_url?: string | null;
  inspection_checklist: string[];
  questions_to_ask: string[];
  visited: boolean;
  feedback?: {
    rating: number | null;
    notes: string | null;
    water_pressure_ok: boolean | null;
    mobile_signal_ok: boolean | null;
    owner_verified: boolean | null;
  } | null;
}

export interface ApprovalRecord {
  id: number;
  action_type: string;
  property_id: number | null;
  property_code?: string | null;
  title: string;
  description: string;
  recommended_steps: string[];
  payload: Record<string, unknown>;
  decision: "pending" | "approved" | "rejected" | "blocked";
  reviewer_note: string | null;
  decided_at: string | null;
  created_at: string | null;
}

export interface DashboardResponse {
  user: {
    name: string;
    origin_city: string;
    destination_city: string;
    move_in_days: number;
    budget: number;
    preferred_bhk: string;
    office_location: string;
    total_saved_context: number;
    daily_broker_calls: number;
  };
  metrics: {
    total_listings_analysed: number;
    suitable_properties: number;
    suspected_duplicates: number;
    high_risk_listings: number;
    average_monthly_rent: number;
    estimated_avg_upfront: number;
    pending_approvals: number;
  };
  risk_distribution: Array<{ name: string; count: number }>;
  rent_chart: Array<{ code: string; rent: number; effective: number; suitability: number }>;
  recent_properties: PropertyListing[];
  shortlist: PropertyListing[];
  upcoming_visits: Array<{
    visit_id: number;
    property_id: number;
    code: string;
    title: string;
    locality: string;
    day_label: string;
    start_time: string;
    end_time: string;
    cluster_zone: string;
    visited: boolean;
  }>;
  important_warnings: Array<{
    property_id: number;
    code: string;
    title: string;
    risk_level: RiskLevel;
    warning: string;
  }>;
  activity_logs: Array<{
    id: number;
    agent_name: string;
    action: string;
    summary: string;
    mode: string;
    created_at: string | null;
  }>;
}
