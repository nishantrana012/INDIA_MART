import os
import tempfile
from pathlib import Path
import pytest
from fastapi.testclient import TestClient

os.environ["DATABASE_URL"] = f"sqlite:///{tempfile.gettempdir()}/flathunt_test.db"
if os.path.exists(f"{tempfile.gettempdir()}/flathunt_test.db"):
    os.remove(f"{tempfile.gettempdir()}/flathunt_test.db")

from app.main import app  # noqa: E402
from app.tools.financial_tools import calculate_rental_cost  # noqa: E402
from app.tools.pdf_tools import extract_pdf_text  # noqa: E402
from app.tools.text_similarity import detect_duplicate_listings  # noqa: E402


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


@pytest.fixture(scope="module")
def arjun_headers(client):
    r = client.post(
        "/api/auth/login",
        json={"email": "arjun@flathunt.ai", "password": "arjun123"},
    )
    assert r.status_code == 200
    token = r.json()["token"]
    return {"Authorization": f"Bearer {token}"}


def test_health_and_auth_required(client):
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok"}

    rz = client.get("/healthz")
    assert rz.status_code == 200
    assert rz.json() == {"status": "ok"}

    assert client.get("/api/listings").status_code == 401
    assert client.get("/api/maps/geocode", params={"q": "Pune"}).status_code == 401
    assert client.get("/api/maps/reverse", params={"lat": 18.5, "lng": 73.7}).status_code == 401
    assert client.get("/api/readyz").status_code == 401


def test_phase1_security_pii_and_long_agreement(client, arjun_headers):
    from app.agents.agreement_reader import analyse_agreement
    from app.config import load_settings
    from app.services.pii_service import decrypt_sensitive_text, encrypt_sensitive_text, redact_pii_for_ai

    raw = "Tenant Priya Aadhaar 1234 5678 9012 PAN ABCDE1234F phone +91 9876543210"
    redacted = redact_pii_for_ai(raw)
    assert "1234 5678 9012" not in redacted
    assert "ABCDE1234F" not in redacted
    assert "9876543210" not in redacted

    secret = load_settings().auth_secret
    enc = encrypt_sensitive_text(raw, secret)
    assert enc.startswith("enc:v1:")
    assert decrypt_sensitive_text(enc, secret) == raw

    long_prefix = "[Page 1]\n" + ("Standard residential covenant clause. " * 260)
    tail_page = "\n\n[Page 2]\nOwner may revise rent by 10% after 6 months and lock-in is 11 months."
    res = analyse_agreement(long_prefix + tail_page)
    assert res["pages_covered"] == 2
    assert any(c.get("page_number") == 2 for c in res["clauses"])

    bad_pdf = client.post(
        "/api/agreements/upload",
        headers=arjun_headers,
        files={"file": ("fake.pdf", b"not-a-pdf-header", "application/pdf")},
    )
    assert bad_pdf.status_code == 400

    refresh_csrf_fail = client.post("/api/auth/refresh")
    assert refresh_csrf_fail.status_code == 403

    old_env = os.environ.get("ENVIRONMENT")
    old_secret = os.environ.get("FLATHUNT_AUTH_SECRET")
    try:
        os.environ["ENVIRONMENT"] = "production"
        os.environ["FLATHUNT_AUTH_SECRET"] = "short"
        with pytest.raises(RuntimeError):
            load_settings()
    finally:
        if old_env is None:
            os.environ.pop("ENVIRONMENT", None)
        else:
            os.environ["ENVIRONMENT"] = old_env
        if old_secret is None:
            os.environ.pop("FLATHUNT_AUTH_SECRET", None)
        else:
            os.environ["FLATHUNT_AUTH_SECRET"] = old_secret


def test_multi_user_isolation(client, arjun_headers):
    # Register an independent second user Priya
    reg = client.post(
        "/api/auth/register",
        json={
            "name": "Priya Sharma",
            "email": "priya@example.com",
            "password": "password123",
            "origin_city": "Pune",
            "destination_city": "Bengaluru",
            "monthly_budget": 35000,
            "preferred_bhk": "2BHK",
            "office_location": "Indiranagar",
        },
    )
    assert reg.status_code == 200
    priya_token = reg.json()["token"]
    priya_headers = {"Authorization": f"Bearer {priya_token}"}

    # Priya starts with an empty independent workspace (0 of Arjun's listings/agreements/approvals)
    r_list = client.get("/api/listings", headers=priya_headers)
    assert r_list.status_code == 200
    assert r_list.json()["total"] == 0

    r_ag = client.get("/api/agreements", headers=priya_headers)
    assert r_ag.status_code == 200
    assert len(r_ag.json()["agreements"]) == 0

    # Priya adds her own listing (also gets code "A" independently!)
    r_add = client.post(
        "/api/listings/manual",
        headers=priya_headers,
        json={
            "title": "Priya Indiranagar 2BHK",
            "bhk": "2BHK",
            "monthly_rent": 32000,
            "deposit": 128000,
            "maintenance": 2000,
            "locality": "Indiranagar",
            "contact_type": "owner",
            "description": "Clean 2BHK near Indiranagar metro.",
        },
    )
    assert r_add.status_code == 200
    priya_prop = r_add.json()["listing"]
    assert priya_prop["code"] == "A"

    # Arjun cannot access Priya's property ID, and Priya still sees only 1 listing
    r_cross = client.get(f"/api/listings/{priya_prop['id']}", headers=arjun_headers)
    assert r_cross.status_code == 404

    r_priya_after = client.get("/api/listings", headers=priya_headers)
    assert r_priya_after.json()["total"] == 1

    # Arjun's listing count stays unchanged (11 seeded)
    r_arjun = client.get("/api/listings", headers=arjun_headers)
    assert r_arjun.json()["total"] == 11


def test_deterministic_financial_calculation():
    res_b = calculate_rental_cost(
        monthly_rent=28000,
        deposit=280000,
        deposit_months=10,
        maintenance=None,
        maintenance_specified=False,
        brokerage=0,
        painting_deduction_months=1,
        lock_in_months=11,
    )
    assert res_b["maintenance_unknown"] is True
    assert "maintenance" in res_b["unknown_fields"]
    assert res_b["initial_payment"] == 28000 + 280000
    assert res_b["potential_exit_deductions"] == 28000
    assert res_b["refundable_deposit"] == 280000 - 28000
    assert res_b["total_11_month_cost"] == (28000 * 11) + 28000
    assert res_b["effective_monthly_expense"] == round(((28000 * 11) + 28000) / 11, 2)


def test_sample_listings_risk_and_duplicates(client, arjun_headers):
    r = client.get("/api/listings", headers=arjun_headers)
    assert r.status_code == 200
    payload = r.json()
    by_code = {item["code"]: item for item in payload["listings"]}

    assert "1BHK" in by_code["A"]["bhk"]
    assert any("BHK mismatch" in w for w in by_code["A"]["warnings"])
    assert any("commute" in w.lower() for w in by_code["A"]["warnings"])

    assert any("deposit" in w.lower() for w in by_code["B"]["warnings"])
    assert by_code["B"]["risk_level"] == "HIGH"

    assert "C" in by_code
    assert len(by_code["C"]["restrictions"]) >= 2
    assert any("restriction" in w.lower() for w in by_code["C"]["warnings"])

    assert len(payload["duplicate_groups"]) == 1
    assert set(payload["duplicate_groups"][0]["member_codes"]) == {"B", "D"}
    dup_others_d = [m["other_code"] for m in by_code["D"]["duplicate_matches"]]
    assert "B" in dup_others_d

    assert any("painting" in w.lower() for w in by_code["E"]["warnings"])
    assert any("lock-in" in w.lower() for w in by_code["E"]["warnings"])

    assert by_code["G"]["risk_level"] == "HIGH"
    assert any("40 days" in w.lower() for w in by_code["G"]["warnings"])
    assert any("token" in w.lower() or "payment pressure" in w.lower() for w in by_code["G"]["warnings"])


def test_duplicate_detection_direct():
    groups = detect_duplicate_listings(
        [
            {
                "code": "X1",
                "title": "Flat 1",
                "bhk": "2BHK",
                "monthly_rent": 28000,
                "locality": "Brookefield",
                "description": "2BHK fully furnished flat near tech park immediate possession",
                "image_phash": "abcd1234abcd1234",
            },
            {
                "code": "X2",
                "title": "Flat 2",
                "bhk": "2BHK",
                "monthly_rent": 27500,
                "locality": "Brookefield",
                "description": "2BHK fully furnished flat near tech park immediate possession",
                "image_phash": "abcd1234abcd1234",
            },
        ]
    )
    assert len(groups) == 1
    assert "image_phash" in groups[0]["matched_by"]


def test_pdf_extraction_and_agreement_analysis(client, arjun_headers):
    sample_pdf = Path(__file__).resolve().parents[2] / "data" / "sample_agreement_E.pdf"
    assert sample_pdf.exists()
    extracted = extract_pdf_text(file_path=str(sample_pdf))
    assert "11 (Eleven) months" in extracted
    assert "10%" in extracted

    with open(sample_pdf, "rb") as f:
        r = client.post(
            "/api/agreements/upload",
            headers=arjun_headers,
            files={"file": ("sample_agreement_E.pdf", f, "application/pdf")},
            data={"title": "Test Uploaded Agreement"},
        )
    assert r.status_code == 200
    ag = r.json()["agreement"]
    assert ag["overall_risk"] == "HIGH"
    assert "NOT a lawyer" in ag["legal_disclaimer"]


def test_orchestrator_chat_and_hitl(client, arjun_headers):
    r1 = client.post(
        "/api/chat",
        headers=arjun_headers,
        json={"message": "The broker wants ₹10,000 today to block the flat."},
    )
    assert r1.status_code == 200
    d1 = r1.json()
    assert d1["requires_approval"] is True
    assert "VERIFICATION" in d1["reply"]

    r2 = client.post("/api/chat", headers=arjun_headers, json={"message": "Compare B and E."})
    assert r2.status_code == 200
    assert any(c["type"] == "comparison" for c in r2.json()["cards"])

    r3 = client.post(
        "/api/chat",
        headers=arjun_headers,
        json={"message": "I have uploaded 40 properties. Find the best ones."},
    )
    assert r3.status_code == 200
    assert any(c["type"] == "shortlist" for c in r3.json()["cards"])


def test_compare_commute_visits_approvals_and_upload(client, arjun_headers):
    r_cmp = client.post("/api/listings/compare", headers=arjun_headers, json={"codes": ["B", "E"]})
    assert r_cmp.status_code == 200
    assert len(r_cmp.json()["properties"]) == 2

    r_com = client.post("/api/commute/analyse", headers=arjun_headers, json={})
    assert r_com.status_code == 200
    assert len(r_com.json()["results"]) >= 7

    r_vis = client.post("/api/visits/generate", headers=arjun_headers, json={"max_properties": 6})
    assert r_vis.status_code == 200
    vdata = r_vis.json()
    assert vdata["selected_count"] <= 6
    assert len(vdata["saturday"]) + len(vdata["sunday"]) == vdata["selected_count"]

    r_appr = client.get("/api/approvals", headers=arjun_headers)
    assert r_appr.status_code == 200
    approvals = r_appr.json()["approvals"]
    assert len(approvals) >= 1

    first_id = approvals[0]["id"]
    r_dec = client.post(
        "/api/approvals",
        headers=arjun_headers,
        json={"approval_id": first_id, "decision": "rejected", "reviewer_note": "No token before visit"},
    )
    assert r_dec.status_code == 200
    assert r_dec.json()["decision"] == "rejected"

    r_wa = client.post(
        "/api/listings/whatsapp",
        headers=arjun_headers,
        json={"raw_text": "2BHK in Whitefield Rs 28,000, 10 mins from tech park, no bachelors"},
    )
    assert r_wa.status_code == 200
    wa_id = r_wa.json()["listing"]["id"]
    assert r_wa.json()["listing"]["bhk"] == "2BHK"

    r_del = client.delete(f"/api/listings/{wa_id}", headers=arjun_headers)
    assert r_del.status_code == 200
    assert r_del.json()["status"] == "deleted"


def test_map_geocoding_and_registration_coordinates(client, arjun_headers):
    from app.tools.commute_tools import calculate_commute
    from app.tools.visit_planner_tools import generate_visit_schedule

    geo = client.get("/api/maps/geocode", headers=arjun_headers, params={"q": "Hinjewadi", "city": "Pune"})
    assert geo.status_code == 200
    results = geo.json()["results"]
    assert len(results) >= 1
    assert isinstance(results[0]["lat"], float)

    # A1 / Criterion 1: Substring false positives and unknown addresses must resolve to unresolved (empty)
    bad1 = client.get("/api/maps/geocode", headers=arjun_headers, params={"q": "Corridor Tech Park"})
    assert bad1.status_code == 200
    assert bad1.json()["resolved"] is False
    assert bad1.json()["results"] == []

    bad2 = client.get("/api/maps/geocode", headers=arjun_headers, params={"q": "Floor 3 Sunrise Apartments, Pune"})
    assert bad2.status_code == 200
    assert bad2.json()["resolved"] is False
    assert bad2.json()["results"] == []

    # A2: Registering with unresolved workplace stores unresolved instead of fake Bengaluru center
    reg_unres = client.post(
        "/api/auth/register",
        json={
            "name": "Unresolved Tester",
            "email": "unresolved_test@example.com",
            "password": "password123",
            "origin_city": "Nagpur",
            "destination_city": "Pune",
            "office_location": "Floor 3 Sunrise Apartments, Pune",
        },
    )
    assert reg_unres.status_code == 200
    pref_unres = reg_unres.json()["user"]["preferences"]
    assert pref_unres["geocode_status"] == "unresolved"
    assert pref_unres["office_lat"] is None

    # A6 / A15 / Criterion 3: Without Google Maps key, commute returns unavailable (never fake estimates)
    comm = calculate_commute(lat=18.59, lng=73.73, office_lat=18.55, office_lng=73.95, city="Pune")
    assert comm["status"] == "unavailable"
    assert comm["morning_minutes"] is None
    assert comm["evening_minutes"] is None
    assert comm["off_peak_minutes"] is None

    # A9 / Criterion 4: 8 shortlisted flats -> non-overlapping slots, real dates, nav URL, .ics export
    candidates = [
        {"id": i, "code": f"P{i}", "title": f"Flat {i}", "locality": f"Area {i}", "lat": 12.95 + i * 0.005, "lng": 77.68 + i * 0.004}
        for i in range(1, 9)
    ]
    plan = generate_visit_schedule(candidates, max_properties=8, start_lat=12.9784, start_lng=77.6946)
    assert plan["selected_count"] == 8
    sat_slots = [(s["visit_date"], s["start_time"]) for s in plan["saturday"]]
    sun_slots = [(s["visit_date"], s["start_time"]) for s in plan["sunday"]]
    assert len(set(sat_slots)) == len(sat_slots)
    assert len(set(sun_slots)) == len(sun_slots)
    assert all(s["navigation_url"].startswith("https://www.google.com/maps/dir/") for s in plan["saturday"] + plan["sunday"])
    assert "BEGIN:VCALENDAR" in (plan["ics_content"] or "")

    rev = client.get("/api/maps/reverse", headers=arjun_headers, params={"lat": 18.5913, "lng": 73.7389})
    assert rev.status_code == 200
    assert "formatted_address" in rev.json()

    reg = client.post(
        "/api/auth/register",
        json={
            "name": "Rohan Kulkarni",
            "email": "rohan_pune@example.com",
            "password": "password123",
            "origin_city": "Nagpur",
            "destination_city": "Pune",
            "monthly_budget": 28000,
            "preferred_bhk": "2BHK",
            "office_location": "Hinjewadi Phase 1, Pune",
        },
    )
    assert reg.status_code == 200
    user = reg.json()["user"]
    assert user["preferences"]["office_lat"] is not None
    assert abs(user["preferences"]["office_lat"] - 18.59) < 0.3

    ics_res = client.get("/api/visits/export.ics", headers=arjun_headers)
    assert ics_res.status_code == 200
    assert "BEGIN:VCALENDAR" in ics_res.text


def test_phase3_indian_currency_tool_chat_multiphoto_and_eve_persona_removal(client):
    from app.services.analysis_service import parse_whatsapp_listing_text

    # C1 / Criterion 2: Indian money parsing & localities without false defaults
    p1 = parse_whatsapp_listing_text("Rs 1,20,000, 2BHK in Indiranagar, deposit 3L, token 5000", use_claude=False)
    assert p1["monthly_rent"] == 120000
    assert p1["deposit"] == 300000
    assert p1["token_demanded"] == 5000
    assert p1["locality"] == "Indiranagar"
    assert p1["city"] == "Bengaluru"

    p2 = parse_whatsapp_listing_text("25k rent 2BHK in HSR, token 5000", use_claude=False)
    assert p2["monthly_rent"] == 25000
    assert p2["token_demanded"] == 5000
    assert p2["locality"] == "HSR Layout"

    p3 = parse_whatsapp_listing_text("1.2L luxury flat in Bandra, ₹32500 maintenance", use_claude=False)
    assert p3["monthly_rent"] == 120000
    assert p3["maintenance"] == 32500
    assert p3["city"] == "Mumbai"

    # Register fresh non-Arjun customer in Hyderabad with custom non-demo listing codes
    reg = client.post(
        "/api/auth/register",
        json={
            "name": "Meera Nair",
            "email": "meera_hyd@example.com",
            "password": "password123",
            "origin_city": "Kochi",
            "destination_city": "Hyderabad",
            "monthly_budget": 35000,
            "preferred_bhk": "2BHK",
            "office_location": "Gachibowli, Hyderabad",
        },
    )
    assert reg.status_code == 200
    headers = {"Authorization": f"Bearer {reg.json()['token']}"}

    # parse-preview does not persist before confirmation
    prev = client.post(
        "/api/listings/parse-preview",
        headers=headers,
        json={"raw_text": "2BHK in Madhapur 25k rent, token 5000", "city_hint": "Hyderabad"},
    )
    assert prev.status_code == 200
    assert prev.json()["parsed"]["monthly_rent"] == 25000
    assert prev.json()["parsed"]["token_demanded"] == 5000
    assert prev.json()["parsed"]["needs_confirmation"] is True
    assert client.get("/api/listings", headers=headers).json()["total"] == 0

    r_a = client.post(
        "/api/listings/manual",
        headers=headers,
        json={
            "code": "H1",
            "title": "2BHK Kondapur Direct Owner",
            "bhk": "2BHK",
            "monthly_rent": 28000,
            "deposit": 56000,
            "locality": "Kondapur",
            "city": "Hyderabad",
            "contact_type": "owner",
            "description": "Direct owner 2BHK near Gachibowli.",
        },
    )
    assert r_a.status_code == 200
    r_b = client.post(
        "/api/listings/manual",
        headers=headers,
        json={
            "code": "H2",
            "title": "2BHK Madhapur Broker Flat",
            "bhk": "2BHK",
            "monthly_rent": 31000,
            "deposit": 93000,
            "locality": "Madhapur",
            "city": "Hyderabad",
            "contact_type": "broker",
            "token_demanded": 5000,
            "description": "2BHK flat, maintenance extra, token 5000 required.",
        },
    )
    assert r_b.status_code == 200

    # C8: rent fairness returns not_enough_data when < 5 samples exist
    listings_data = client.get("/api/listings", headers=headers).json()["listings"]
    assert listings_data[0]["rent_fairness"]["status"] == "not_enough_data"

    # C2 / Criterion 9: dynamic comparison reveals H1/H2 hidden risks without hard-coded B/E/G
    chat_cmp = client.post(
        "/api/chat",
        headers=headers,
        json={"message": "Compare my top two and tell me what the broker is hiding"},
    )
    assert chat_cmp.status_code == 200
    cmp_body = chat_cmp.json()
    assert "H1" in cmp_body["reply"] and "H2" in cmp_body["reply"]
    assert "5,000" in cmp_body["reply"] or "token" in cmp_body["reply"].lower()
    assert "Listing B" not in cmp_body["reply"] and "Listing G" not in cmp_body["reply"]

    # Chat history persisted per user
    hist = client.get("/api/chat/history", headers=headers)
    assert hist.status_code == 200
    assert len(hist.json()["messages"]) == 2

    # C5: unsupported offline translation reports fallback explicitly
    draft_ta = client.post(
        "/api/messages/draft",
        headers=headers,
        json={"property_id": r_b.json()["listing"]["id"], "scenario": "verify_owner", "language": "Tamil"},
    )
    assert draft_ta.status_code == 200
    assert draft_ta.json()["fallback_used"] is True
    assert "Tamil" in (draft_ta.json()["fallback_notice"] or "")

    # C7: multi-photo set matching detects overlap in secondary photos
    multi = detect_duplicate_listings(
        [
            {
                "code": "M1",
                "title": "Flat One",
                "bhk": "2BHK",
                "monthly_rent": 28000,
                "locality": "Kondapur",
                "description": "Nice 2BHK apartment",
                "image_phash": "0000000000000000",
                "image_phashes": ["0000000000000000", "abcdef0123456789"],
            },
            {
                "code": "M2",
                "title": "Flat Two",
                "bhk": "2BHK",
                "monthly_rent": 29000,
                "locality": "Madhapur",
                "description": "Different description",
                "image_phash": "ffffffffffffffff",
                "image_phashes": ["ffffffffffffffff", "abcdef0123456789"],
            },
        ]
    )
    assert len(multi) == 1
    assert "image_phash" in multi[0]["matched_by"]

    # C3: Eve agent contains zero Arjun/Chandigarh/Bagmane persona leaks or shared auth token
    eve_root = Path(__file__).resolve().parents[2] / "eve" / "agent"
    for fname in ["instructions.md", "schedules/daily_listing_review.ts", "lib/backend.ts"]:
        txt = (eve_root / fname).read_text(encoding="utf-8")
        assert "Arjun" not in txt
        assert "Chandigarh" not in txt
        assert "Bagmane" not in txt
        assert "FLATHUNT_AUTH_TOKEN" not in txt


def test_phase4_messaging_approval_dispatch_webhook_and_notifications(client, monkeypatch):
    from app.services.messaging_service import is_within_quiet_hours
    from app.models.models import NotificationPreference

    reg = client.post(
        "/api/auth/register",
        json={
            "name": "Kabir Mehta",
            "email": "kabir_msg@example.com",
            "password": "password123",
            "origin_city": "Jaipur",
            "destination_city": "Pune",
            "office_location": "Hinjewadi, Pune",
        },
    )
    assert reg.status_code == 200
    headers = {"Authorization": f"Bearer {reg.json()['token']}"}

    prop_res = client.post(
        "/api/listings/manual",
        headers=headers,
        json={
            "title": "2BHK Baner Owner Flat",
            "bhk": "2BHK",
            "monthly_rent": 27000,
            "locality": "Baner",
            "city": "Pune",
            "contact_type": "owner",
            "contact_name": "Suresh Patil",
            "contact_phone": "9876543210",
            "description": "Direct owner 2BHK near Baner Road.",
        },
    )
    prop_id = prop_res.json()["listing"]["id"]

    draft_res = client.post(
        "/api/messages/draft",
        headers=headers,
        json={
            "property_id": prop_id,
            "scenario": "verify_owner",
            "channel": "whatsapp",
            "recipient_phone": "9876543210",
        },
    )
    assert draft_res.status_code == 200
    approval_id = draft_res.json()["approval_id"]

    sent_payloads = []

    def fake_send_whatsapp(to_phone: str, body: str):
        sent_payloads.append({"to": to_phone, "body": body})
        return {"status": "sent", "channel": "whatsapp", "external_id": "wamid.test123", "detail": "ok"}

    monkeypatch.setattr("app.services.messaging_service.send_whatsapp_message", fake_send_whatsapp)

    appr_res = client.post(
        "/api/approvals",
        headers=headers,
        json={
            "approval_id": approval_id,
            "decision": "approved",
            "edited_text": "Edited inquiry before sending",
        },
    )
    assert appr_res.status_code == 200
    assert appr_res.json()["delivery"]["status"] == "sent"
    assert len(sent_payloads) == 1
    assert sent_payloads[0]["body"] == "Edited inquiry before sending"

    # Inbound broker reply webhook attaches to this user & property thread
    wb_res = client.post(
        "/api/webhooks/whatsapp",
        json={
            "entry": [
                {
                    "changes": [
                        {
                            "value": {
                                "contacts": [{"wa_id": "919876543210", "profile": {"name": "Suresh Patil"}}],
                                "messages": [
                                    {"id": "wamid.in1", "from": "919876543210", "text": {"body": "Yes, maintenance is 2500/month"}}
                                ],
                            }
                        }
                    ]
                }
            ]
        },
    )
    assert wb_res.status_code == 200
    assert wb_res.json()["stored_count"] == 1

    thread = client.get(f"/api/messages?property_id={prop_id}", headers=headers)
    assert thread.status_code == 200
    msgs = thread.json()["messages"]
    assert len(msgs) == 2
    assert msgs[0]["direction"] == "outbound" and msgs[0]["status"] == "sent"
    assert msgs[1]["direction"] == "inbound" and "2500/month" in msgs[1]["draft_text"]

    # Notification opt-in & quiet hours
    np_res = client.patch(
        "/api/notifications/preferences",
        headers=headers,
        json={"whatsapp_opt_in": False, "email_opt_in": True, "quiet_start_hour": 22, "quiet_end_hour": 8},
    )
    assert np_res.status_code == 200
    assert np_res.json()["whatsapp_opt_in"] is False

    pref = NotificationPreference(user_id=1, quiet_start_hour=22, quiet_end_hour=8)
    assert is_within_quiet_hours(pref, hour_ist=23) is True
    assert is_within_quiet_hours(pref, hour_ist=14) is False


def test_phase5_company_orgs_consent_metrics_and_human_escalation(client):
    owner_a = client.post(
        "/api/auth/register",
        json={"name": "Owner A", "email": "ownera@org1.com", "password": "password123", "office_location": "HSR Layout"},
    ).json()
    owner_b = client.post(
        "/api/auth/register",
        json={"name": "Owner B", "email": "ownerb@org2.com", "password": "password123", "office_location": "HSR Layout"},
    ).json()
    cust_a = client.post(
        "/api/auth/register",
        json={"name": "Customer A", "email": "custa@org1.com", "password": "password123", "office_location": "Indiranagar"},
    ).json()

    h_owner_a = {"Authorization": f"Bearer {owner_a['token']}"}
    h_owner_b = {"Authorization": f"Bearer {owner_b['token']}"}
    h_cust_a = {"Authorization": f"Bearer {cust_a['token']}"}

    org_a = client.post("/api/orgs", headers=h_owner_a, json={"name": "Org Alpha", "display_name": "Alpha Homes"}).json()
    client.post("/api/orgs", headers=h_owner_b, json={"name": "Org Beta", "display_name": "Beta Homes"})

    # Add customer A to Org Alpha (initially consent=False)
    inv = client.post(
        "/api/orgs/members",
        headers=h_owner_a,
        json={"email": "custa@org1.com", "role": "customer", "customer_consent_granted": False},
    )
    assert inv.status_code == 200

    # Without customer consent, Owner A is blocked (403)
    no_consent = client.get(f"/api/console/customers/{cust_a['user']['id']}/shortlist", headers=h_owner_a)
    assert no_consent.status_code == 403

    # Customer grants consent
    assert client.patch("/api/orgs/consent", headers=h_cust_a, json={"granted": True}).status_code == 200

    # Owner A CAN now inspect Customer A
    ok_consent = client.get(f"/api/console/customers/{cust_a['user']['id']}/shortlist", headers=h_owner_a)
    assert ok_consent.status_code == 200

    # Owner B (Org Beta) CANNOT inspect Customer A even with consent! (Criterion 6)
    cross_org = client.get(f"/api/console/customers/{cust_a['user']['id']}/shortlist", headers=h_owner_b)
    assert cross_org.status_code == 403

    # Satisfaction feedback & org metrics
    client.post("/api/feedback", headers=h_cust_a, json={"metric_type": "chat_vote", "score": 1})
    client.post("/api/feedback", headers=h_cust_a, json={"metric_type": "move_in_nps", "score": 10})
    met = client.get("/api/console/metrics", headers=h_owner_a)
    assert met.status_code == 200
    assert met.json()["chat_positive_pct"] == 100.0
    assert met.json()["nps_score"] == 100.0

    # D10 Human escalation pauses AI chat until resolved by staff
    esc = client.post(
        "/api/support/escalate",
        headers=h_cust_a,
        json={"subject": "Broker deposit dispute", "details": "Need human specialist help verifying owner KYC."},
    )
    assert esc.status_code == 200
    ticket_id = esc.json()["ticket_id"]

    paused_chat = client.post("/api/chat", headers=h_cust_a, json={"message": "Find me a flat"})
    assert paused_chat.status_code == 200
    assert paused_chat.json()["mode"] == "paused_for_human"

    res_t = client.patch(
        f"/api/console/tickets/{ticket_id}",
        headers=h_owner_a,
        json={"status": "resolved", "agent_paused": False},
    )
    assert res_t.status_code == 200
    assert res_t.json()["agent_paused"] is False


def test_phase6_dpdp_privacy_password_reset_observability_and_prod_guards(client, monkeypatch):
    from app.config import load_settings
    import pytest as _pytest

    # D6: Request ID header present on responses
    hz = client.get("/healthz")
    assert hz.status_code == 200
    assert "x-request-id" in {k.lower() for k in hz.headers.keys()}

    # B3 & B7: Production startup fails cleanly without strong secret or explicit CORS
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("FLATHUNT_AUTH_SECRET", "short")
    monkeypatch.setenv("CORS_ORIGINS", "https://flathunt.app")
    with _pytest.raises(RuntimeError):
        load_settings()

    monkeypatch.setenv("FLATHUNT_AUTH_SECRET", "super-strong-production-secret-minimum-32-chars")
    monkeypatch.setenv("CORS_ORIGINS", "*")
    with _pytest.raises(RuntimeError):
        load_settings()

    monkeypatch.setenv("ENVIRONMENT", "development")

    # B14: Email verification, forgot/reset password, DPDP JSON export, and one-click delete
    reg = client.post(
        "/api/auth/register",
        json={"name": "DPDP User", "email": "dpdp_user@example.com", "password": "oldpassword123", "office_location": "HSR Layout"},
    )
    assert reg.status_code == 200
    token = reg.json()["token"]
    headers = {"Authorization": f"Bearer {token}"}

    req_ver = client.post("/api/auth/request-verification", headers=headers)
    assert req_ver.status_code == 200
    dev_vtok = req_ver.json()["dev_token"]
    assert client.post("/api/auth/verify-email", json={"token": dev_vtok}).status_code == 200

    fp = client.post("/api/auth/forgot-password", json={"email": "dpdp_user@example.com"})
    assert fp.status_code == 200
    reset_tok = fp.json()["dev_token"]
    rp = client.post("/api/auth/reset-password", json={"token": reset_tok, "new_password": "newstrongpassword99"})
    assert rp.status_code == 200

    login_new = client.post("/api/auth/login", json={"email": "dpdp_user@example.com", "password": "newstrongpassword99"})
    assert login_new.status_code == 200
    new_headers = {"Authorization": f"Bearer {login_new.json()['token']}"}

    client.post(
        "/api/listings/manual",
        headers=new_headers,
        json={"title": "2BHK Privacy Check", "bhk": "2BHK", "monthly_rent": 26000, "locality": "HSR Layout", "city": "Bengaluru", "description": "Sample"},
    )
    exp = client.get("/api/privacy/export", headers=new_headers)
    assert exp.status_code == 200
    assert len(exp.json()["properties"]) == 1

    del_acc = client.delete("/api/privacy/account", headers=new_headers)
    assert del_acc.status_code == 200
    assert del_acc.json()["status"] == "account_deleted"

    after_del = client.post("/api/auth/login", json={"email": "dpdp_user@example.com", "password": "newstrongpassword99"})
    assert after_del.status_code == 401


def test_phase7_delivery_maps_flatmate_split_and_bugfixes(client, arjun_headers):
    from app.agents.agreement_reader import analyse_agreement
    from app.agents.orchestrator import draft_broker_message_with_meta
    from app.tools.commute_tools import decode_polyline

    # 1. Staggered Month-2 flatmate split & commute cost integration
    fin = calculate_rental_cost(
        monthly_rent=27000,
        deposit=135000,
        maintenance=2500,
        maintenance_specified=True,
        brokerage=0,
        painting_deduction_months=1,
        lock_in_months=6,
        lease_months=11,
        monthly_commute_cost=2200,
        flatmate_count=2,
        flatmate_joins_month=2,
    )
    assert fin["flatmate_breakdown"]["solo_months"] == 1
    assert fin["flatmate_breakdown"]["shared_months"] == 10
    assert fin["flatmate_breakdown"]["month_1_out_of_pocket"] == 27000 + 135000 + 2500
    assert fin["flatmate_breakdown"]["post_join_monthly_per_person"] == round((29500 / 2) + 2200, 2)

    # 2. Agreement false-positive fixes + lock-in/notice contradiction + HRA PAN reminder
    benign = analyse_agreement("The monthly rent shall not increase during the term. Stamp duty paid via ₹500 e-stamp.", city="Pune")
    assert not any(c["category"] == "Mid-Term Rent Escalation" for c in benign["clauses"])
    assert not any(c["category"] == "Repairs & Maintenance Cap" for c in benign["clauses"])
    assert any("PAN" in q for q in benign["questions_for_landlord"])

    contradiction = analyse_agreement(
        "11 months lock-in period applies. Tenant to give 1 month notice. Subletting or flatmate addition requires approval.",
        city="Bengaluru",
    )
    assert any("penalty-free" in c["plain_explanation"] for c in contradiction["clauses"])
    assert any(c["category"] == "Flatmate, Co-Tenant & Visitor Terms" for c in contradiction["clauses"])

    # 3. Polyline decoder + Delivery-style route endpoint + Visits route_legs
    pts = decode_polyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@")
    assert len(pts) == 3

    route_res = client.get(
        "/api/maps/route",
        headers=arjun_headers,
        params={"origin_lat": 12.9784, "origin_lng": 77.6408, "dest_lat": 12.9784, "dest_lng": 77.6946, "mode": "DRIVE"},
    )
    assert route_res.status_code == 200
    assert route_res.json()["available"] is True
    assert len(route_res.json()["points"]) >= 2

    visits_res = client.get("/api/visits", headers=arjun_headers)
    assert visits_res.status_code == 200
    assert "saturday_route_legs" in visits_res.json()
    assert "sunday_route_legs" in visits_res.json()

    # 4. Chat agreement & visit plan (previously raised TypeError / analysed ciphertext)
    chat_ag = client.post("/api/chat", headers=arjun_headers, json={"message": "Analyse the uploaded rental agreement clauses"})
    assert chat_ag.status_code == 200
    assert "Agreement Analysis" in chat_ag.json()["reply"]

    chat_vis = client.post("/api/chat", headers=arjun_headers, json={"message": "Plan my weekend visit schedule"})
    assert chat_vis.status_code == 200
    assert any(c["type"] == "visit_plan" for c in chat_vis.json()["cards"])

    # 5. Hindi & Kannada deterministic drafts for negotiate_agreement
    hi_draft = draft_broker_message_with_meta("negotiate_agreement", language="Hindi")
    assert hi_draft["fallback_used"] is False
    assert "लॉक-इन" in hi_draft["draft_text"]

    kn_draft = draft_broker_message_with_meta("verify_owner", language="Kannada")
    assert kn_draft["fallback_used"] is False
    assert "ನಮಸ್ಕಾರ" in kn_draft["draft_text"]

    # 6. Multi-listing bulk WhatsApp dump splitter + shortlist toggle + delete with thread
    bulk_wa = client.post(
        "/api/listings/bulk-whatsapp",
        headers=arjun_headers,
        json={
            "raw_text": (
                "1. 2BHK in Indiranagar rent 29000, deposit 1.2L, owner flat\n\n"
                "2. 2BHK in Koramangala rent 30000, deposit 1.5L, posted 40 days ago, token 5000"
            ),
            "save_directly": True,
        },
    )
    assert bulk_wa.status_code == 200
    assert bulk_wa.json()["created_count"] == 2
    first_id = bulk_wa.json()["created_listings"][0]["id"]

    tog = client.patch(f"/api/listings/{first_id}/shortlist", headers=arjun_headers, json={"is_shortlisted": False})
    assert tog.status_code == 200
    assert tog.json()["listing"]["is_shortlisted"] is False

    client.post(
        "/api/messages/draft",
        headers=arjun_headers,
        json={"property_id": first_id, "scenario": "verify_owner"},
    )
    for created in bulk_wa.json()["created_listings"]:
        assert client.delete(f"/api/listings/{created['id']}", headers=arjun_headers).status_code == 200

    # 7. Live prefix autocomplete & 6-digit PIN code resolution
    ac_prefix = client.get("/api/maps/autocomplete", headers=arjun_headers, params={"q": "Indira", "city": "Bengaluru"})
    assert ac_prefix.status_code == 200
    assert any("Indiranagar" in s["formatted_address"] for s in ac_prefix.json()["suggestions"])

    ac_pin = client.get("/api/maps/autocomplete", headers=arjun_headers, params={"pincode": "560048"})
    assert ac_pin.status_code == 200
    assert len(ac_pin.json()["suggestions"]) >= 1
    assert ac_pin.json()["suggestions"][0]["lat"] is not None

    pub_suggest = client.get("/api/maps/suggest", params={"pincode": "411057"})
    assert pub_suggest.status_code == 200
    assert any("Hinjewadi" in s["formatted_address"] for s in pub_suggest.json()["suggestions"])


def test_phase8_edge_cases(client, arjun_headers):
    from app.agents.agreement_reader import analyse_agreement
    from app.services.analysis_service import parse_indian_amount
    from app.tools.financial_tools import calculate_rental_cost

    # 1. Currency parser edge cases (zero, crore, lakh, k, and words containing 'rs')
    assert parse_indian_amount("0") == 0
    assert parse_indian_amount("₹0") == 0
    assert parse_indian_amount("nil") == 0
    assert parse_indian_amount("free") == 0
    assert parse_indian_amount("₹27.5k") == 27500
    assert parse_indian_amount("2.8 Lakhs") == 280000
    assert parse_indian_amount("1.2 Cr") == 12000000
    assert parse_indian_amount("2 years") is None  # Must not strip 'rs' inside 'years' into garbage

    # 2. Financial calculator boundary guards (zero/negative rent, excess join month, painting > deposit)
    zero_rent = calculate_rental_cost(monthly_rent=0)
    assert zero_rent["monthly_rent"] is None
    assert zero_rent["total_11_month_cost"] is None

    extreme = calculate_rental_cost(
        monthly_rent=25000,
        deposit=25000,
        painting_deduction_months=5,  # 1,25,000 exceeds 25,000 deposit
        flatmate_count=2,
        flatmate_joins_month=20,  # Exceeds 11-month lease
    )
    assert extreme["refundable_deposit"] == 0.0
    assert extreme["flatmate_breakdown"]["shared_months"] == 0
    assert extreme["flatmate_breakdown"]["solo_months"] == 11

    # 3. Agreement edge cases: blank or unrecognized text must be UNKNOWN, never false LOW
    empty_ag = analyse_agreement("   ")
    assert empty_ag["overall_risk"] == "UNKNOWN"
    assert "not a lawyer" in empty_ag["legal_disclaimer"].lower()
    unknown_ag = analyse_agreement("This document has no standard clauses mentioned.")
    assert unknown_ag["overall_risk"] == "UNKNOWN"

    # 4. Empty isolated workspace handles dashboard/analyse/commute/visits cleanly without 500s
    reg = client.post(
        "/api/auth/register",
        json={
            "name": "Edge Case Tester",
            "email": "edge_empty@example.com",
            "password": "password123",
            "origin_city": "Delhi",
            "destination_city": "Hyderabad",
            "office_location": "HITEC City, Hyderabad",
        },
    )
    assert reg.status_code == 200
    headers = {"Authorization": f"Bearer {reg.json()['token']}"}

    assert client.get("/api/dashboard", headers=headers).status_code == 200
    assert client.post("/api/listings/analyse", headers=headers, json={}).status_code == 200
    assert client.post("/api/visits/generate", headers=headers, json={"max_properties": 6}).status_code == 200
    assert client.post("/api/commute/analyse", headers=headers, json={}).status_code == 200

    # 5. Invalid coordinates & blank WhatsApp dump rejected cleanly (422 / 400)
    bad_route = client.get(
        "/api/maps/route",
        headers=headers,
        params={"origin_lat": 200.0, "origin_lng": 77.5, "dest_lat": 12.9, "dest_lng": 77.6},
    )
    assert bad_route.status_code == 422

    same_route = client.get(
        "/api/maps/route",
        headers=headers,
        params={"origin_lat": 17.4435, "origin_lng": 78.3772, "dest_lat": 17.4435, "dest_lng": 78.3772},
    )
    assert same_route.status_code == 200
    assert same_route.json()["available"] is True

    blank_wa = client.post("/api/listings/bulk-whatsapp", headers=headers, json={"raw_text": "   "})
    assert blank_wa.status_code == 400

    # Spoofed PDF header & unsupported extension must fail gracefully with 400, not 500
    bad_pdf = client.post(
        "/api/agreements/upload",
        headers=headers,
        files={"file": ("spoofed.pdf", b"not-a-pdf-magic-header", "application/pdf")},
    )
    assert bad_pdf.status_code == 400

    bad_ext = client.post(
        "/api/agreements/upload",
        headers=headers,
        files={"file": ("payload.exe", b"MZ", "application/octet-stream")},
    )
    assert bad_ext.status_code == 400

    # 6. Cross-tenant IDOR protection: empty tester cannot mutate seeded demo user's properties
    arjun_list = client.get("/api/listings", headers=arjun_headers).json()["listings"]
    assert len(arjun_list) >= 1
    target_pid = arjun_list[0]["id"]
    assert client.patch(f"/api/listings/{target_pid}/shortlist", headers=headers, json={"is_shortlisted": True}).status_code == 404
    assert client.delete(f"/api/listings/{target_pid}", headers=headers).status_code == 404


