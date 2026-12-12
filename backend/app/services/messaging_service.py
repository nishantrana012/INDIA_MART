import hashlib
import hmac
import json
import logging
import os
import re
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional
from sqlalchemy.orm import Session
from app.models.models import BrokerMessage, NotificationPreference, Property, User

logger = logging.getLogger("flathunt.messaging")

IST = timezone(timedelta(hours=5, minutes=30))


def _normalize_phone(phone: Optional[str]) -> str:
    digits = re.sub(r"\D", "", phone or "")
    if len(digits) == 10:
        return f"91{digits}"
    return digits


def _phone_tail10(phone: Optional[str]) -> str:
    digits = re.sub(r"\D", "", phone or "")
    return digits[-10:] if len(digits) >= 10 else digits


def is_within_quiet_hours(pref: Optional[NotificationPreference], hour_ist: Optional[int] = None) -> bool:
    if not pref:
        return False
    start = pref.quiet_start_hour
    end = pref.quiet_end_hour
    if start == end:
        return False
    current_hour = datetime.now(IST).hour if hour_ist is None else hour_ist
    if start < end:
        return start <= current_hour < end
    return current_hour >= start or current_hour < end


def send_whatsapp_message(to_phone: str, body: str) -> Dict[str, Any]:
    phone_number_id = os.getenv("WHATSAPP_PHONE_NUMBER_ID", "").strip()
    access_token = os.getenv("WHATSAPP_ACCESS_TOKEN", "").strip()
    normalized = _normalize_phone(to_phone)
    if not normalized:
        return {"status": "failed", "channel": "whatsapp", "external_id": None, "detail": "Recipient phone number is required."}
    if not phone_number_id or not access_token:
        return {
            "status": "not_configured",
            "channel": "whatsapp",
            "external_id": None,
            "detail": "WHATSAPP_PHONE_NUMBER_ID / WHATSAPP_ACCESS_TOKEN not configured.",
        }

    payload = json.dumps(
        {
            "messaging_product": "whatsapp",
            "to": normalized,
            "type": "text",
            "text": {"preview_url": False, "body": body[:4000]},
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        f"https://graph.facebook.com/v20.0/{phone_number_id}/messages",
        data=payload,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {access_token}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        messages = data.get("messages") or []
        ext_id = messages[0].get("id") if messages else None
        return {"status": "sent", "channel": "whatsapp", "external_id": ext_id, "detail": "Delivered to WhatsApp Cloud API."}
    except Exception as exc:
        logger.warning("WhatsApp send failed", extra={"error": str(exc)})
        return {"status": "failed", "channel": "whatsapp", "external_id": None, "detail": str(exc)}


def send_email_message(to_email: str, subject: str, body: str) -> Dict[str, Any]:
    api_key = os.getenv("EMAIL_API_KEY", "").strip()
    from_addr = os.getenv("EMAIL_FROM", "FlatHunt AI <notifications@flathunt.local>").strip()
    target = (to_email or "").strip()
    if not target or "@" not in target:
        return {"status": "failed", "channel": "email", "external_id": None, "detail": "Valid recipient email is required."}
    if not api_key:
        return {
            "status": "not_configured",
            "channel": "email",
            "external_id": None,
            "detail": "EMAIL_API_KEY (Resend) is not configured.",
        }

    payload = json.dumps(
        {
            "from": from_addr,
            "to": [target],
            "subject": subject[:200],
            "text": body,
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        "https://api.resend.com/emails",
        data=payload,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        return {"status": "sent", "channel": "email", "external_id": data.get("id"), "detail": "Email queued via Resend."}
    except Exception as exc:
        logger.warning("Email send failed", extra={"error": str(exc)})
        return {"status": "failed", "channel": "email", "external_id": None, "detail": str(exc)}


def send_web_push_notification(subscription: Optional[Dict[str, Any]], title: str, body: str) -> Dict[str, Any]:
    vapid_private = os.getenv("VAPID_PRIVATE_KEY", "").strip()
    if not subscription or not vapid_private:
        return {"status": "not_configured", "channel": "push", "detail": "VAPID key or push subscription not configured."}
    return {"status": "queued", "channel": "push", "detail": f"Push payload prepared: {title}"}


def dispatch_approved_message(
    msg: BrokerMessage,
    edited_text: Optional[str] = None,
    channel: Optional[str] = None,
    recipient_phone: Optional[str] = None,
    recipient_email: Optional[str] = None,
) -> Dict[str, Any]:
    if edited_text is not None and edited_text.strip():
        msg.draft_text = edited_text.strip()
    if recipient_phone is not None:
        msg.recipient_phone = recipient_phone.strip() or None
    if recipient_email is not None:
        msg.recipient_email = recipient_email.strip() or None

    chosen_channel = (channel or msg.channel or "whatsapp").lower()
    if chosen_channel == "draft":
        chosen_channel = "email" if msg.recipient_email and not msg.recipient_phone else "whatsapp"
    msg.channel = chosen_channel

    if chosen_channel == "email":
        result = send_email_message(
            to_email=msg.recipient_email or "",
            subject=f"FlatHunt Inquiry — {msg.recipient_name or 'Rental Listing'}",
            body=msg.draft_text,
        )
    else:
        result = send_whatsapp_message(
            to_phone=msg.recipient_phone or "",
            body=msg.draft_text,
        )

    if result["status"] == "sent":
        msg.status = "sent"
        msg.delivery_id = result.get("external_id")
        msg.delivery_error = None
    elif result["status"] == "not_configured":
        msg.status = "approved_not_configured"
        msg.delivery_error = result.get("detail")
    else:
        msg.status = "send_failed"
        msg.delivery_error = result.get("detail")
    return result


def verify_whatsapp_webhook_signature(raw_body: bytes, signature_header: Optional[str]) -> bool:
    app_secret = os.getenv("WHATSAPP_APP_SECRET", "").strip()
    env = os.getenv("ENVIRONMENT", "development").strip().lower()
    if not app_secret:
        return env != "production"
    if not signature_header or not signature_header.startswith("sha256="):
        return False
    expected = "sha256=" + hmac.new(app_secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature_header.strip())


def process_inbound_whatsapp_webhook(db: Session, payload: Dict[str, Any]) -> List[Dict[str, Any]]:
    stored: List[Dict[str, Any]] = []
    for entry in payload.get("entry") or []:
        for change in entry.get("changes") or []:
            value = change.get("value") or {}
            contacts = {
                _phone_tail10(c.get("wa_id")): (c.get("profile") or {}).get("name")
                for c in (value.get("contacts") or [])
            }
            for incoming in value.get("messages") or []:
                from_phone = str(incoming.get("from") or "")
                tail = _phone_tail10(from_phone)
                ext_id = str(incoming.get("id") or "")
                body_text = ((incoming.get("text") or {}).get("body") or "").strip()
                if not body_text or not tail:
                    continue
                if ext_id and db.query(BrokerMessage).filter(BrokerMessage.delivery_id == ext_id).first():
                    continue

                outbound_match = (
                    db.query(BrokerMessage)
                    .filter(BrokerMessage.direction == "outbound", BrokerMessage.recipient_phone.isnot(None))
                    .order_by(BrokerMessage.id.desc())
                    .all()
                )
                phone_matches = [m for m in outbound_match if _phone_tail10(m.recipient_phone) == tail]
                distinct_users = {m.user_id for m in phone_matches}
                if len(distinct_users) > 1:
                    logger.warning("Ambiguous inbound WhatsApp phone shared by multiple users; skipping auto-routing.")
                    continue
                matched_msg = phone_matches[0] if phone_matches else None

                matched_user_id = matched_msg.user_id if matched_msg else None
                matched_prop_id = matched_msg.property_id if matched_msg else None
                sender_label = contacts.get(tail) or (matched_msg.recipient_name if matched_msg else "Broker / Owner")

                if matched_user_id is None:
                    props = db.query(Property).filter(Property.contact_phone.isnot(None)).all()
                    prop_matches = [p for p in props if _phone_tail10(p.contact_phone) == tail]
                    if len({p.user_id for p in prop_matches}) > 1:
                        logger.warning("Ambiguous inbound WhatsApp property phone shared across users; skipping auto-routing.")
                        continue
                    prop_match = prop_matches[0] if prop_matches else None
                    if prop_match:
                        matched_user_id = prop_match.user_id
                        matched_prop_id = prop_match.id
                        sender_label = prop_match.contact_name or sender_label

                if matched_user_id is None:
                    continue

                inbound = BrokerMessage(
                    user_id=matched_user_id,
                    property_id=matched_prop_id,
                    recipient_name=sender_label,
                    sender_phone=from_phone,
                    direction="inbound",
                    channel="whatsapp",
                    scenario="inbound_reply",
                    draft_text=body_text,
                    language="English",
                    status="received",
                    delivery_id=ext_id or None,
                )
                db.add(inbound)
                db.flush()
                stored.append({"message_id": inbound.id, "user_id": matched_user_id, "property_id": matched_prop_id})
    db.commit()
    return stored


def notify_user_event(db: Session, user: User, title: str, body: str, urgent: bool = False) -> Dict[str, Any]:
    pref = db.query(NotificationPreference).filter(NotificationPreference.user_id == user.id).first()
    if pref and not urgent and is_within_quiet_hours(pref):
        return {"status": "suppressed_quiet_hours", "channels": []}

    dispatched: List[Dict[str, Any]] = []
    if not pref or pref.email_opt_in:
        dispatched.append(send_email_message(user.email, title, body))
    if pref and pref.push_opt_in and pref.push_subscription:
        dispatched.append(send_web_push_notification(pref.push_subscription, title, body))
    return {"status": "processed", "channels": dispatched}
