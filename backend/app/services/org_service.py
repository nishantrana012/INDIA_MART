import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
from fastapi import HTTPException
from sqlalchemy.orm import Session
from app.models.models import (
    ApprovalRecord,
    BrokerMessage,
    FeedbackMetric,
    Membership,
    Organization,
    Property,
    SupportTicket,
    User,
)
from app.services.analysis_service import log_activity, property_to_dict
from app.services.messaging_service import dispatch_approved_message


def _slugify(name: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.strip().lower()).strip("-")
    return base or "org"


def get_primary_membership(db: Session, user_id: int, org_id: Optional[int] = None) -> Optional[Membership]:
    q = db.query(Membership).filter(Membership.user_id == user_id)
    if org_id is not None:
        return q.filter(Membership.organization_id == org_id).first()
    rows = q.all()
    priority = {"owner": 0, "agent": 1, "customer": 2}
    rows.sort(key=lambda m: priority.get(m.role, 3))
    return rows[0] if rows else None


def require_staff_membership(db: Session, user_id: int, org_id: Optional[int] = None) -> Membership:
    q = db.query(Membership).filter(
        Membership.user_id == user_id,
        Membership.role.in_(["owner", "agent"]),
    )
    if org_id is not None:
        q = q.filter(Membership.organization_id == org_id)
    member = q.first()
    if not member:
        raise HTTPException(status_code=403, detail="Staff (owner or agent) membership required for this organization.")
    return member


def create_organization_for_user(
    db: Session,
    owner: User,
    name: str,
    display_name: Optional[str] = None,
    primary_color: str = "#4f46e5",
    logo_url: Optional[str] = None,
) -> Dict[str, Any]:
    slug_base = _slugify(name)
    slug = slug_base
    suffix = 1
    while db.query(Organization).filter(Organization.slug == slug).first():
        suffix += 1
        slug = f"{slug_base}-{suffix}"

    org = Organization(
        name=name.strip(),
        slug=slug,
        display_name=(display_name or name).strip(),
        primary_color=primary_color.strip() or "#4f46e5",
        logo_url=logo_url,
    )
    db.add(org)
    db.flush()
    membership = Membership(
        organization_id=org.id,
        user_id=owner.id,
        role="owner",
        customer_consent_granted=True,
    )
    db.add(membership)
    db.commit()
    db.refresh(org)
    return {
        "organization_id": org.id,
        "name": org.name,
        "slug": org.slug,
        "display_name": org.display_name,
        "primary_color": org.primary_color,
        "logo_url": org.logo_url,
        "role": "owner",
    }


def add_org_member(
    db: Session,
    actor: User,
    email: str,
    role: str,
    org_id: Optional[int] = None,
    consent_granted: bool = False,
) -> Dict[str, Any]:
    staff = require_staff_membership(db, actor.id, org_id=org_id)
    if role not in ("owner", "agent", "customer"):
        raise HTTPException(status_code=400, detail="Role must be owner, agent, or customer.")
    if role == "owner" and staff.role != "owner":
        raise HTTPException(status_code=403, detail="Only an organization owner can add another owner.")

    target = db.query(User).filter(User.email == email.strip().lower()).first()
    if not target:
        raise HTTPException(status_code=404, detail="No registered user found with that email.")

    existing = (
        db.query(Membership)
        .filter(Membership.organization_id == staff.organization_id, Membership.user_id == target.id)
        .first()
    )
    if existing:
        existing.role = role
        if role in ("owner", "agent"):
            existing.customer_consent_granted = True
        elif consent_granted:
            existing.customer_consent_granted = True
        member = existing
    else:
        member = Membership(
            organization_id=staff.organization_id,
            user_id=target.id,
            role=role,
            customer_consent_granted=consent_granted if role == "customer" else True,
        )
        db.add(member)

    if role == "customer":
        db.query(Property).filter(Property.user_id == target.id, Property.org_id.is_(None)).update(
            {"org_id": staff.organization_id}
        )
    db.commit()
    return {
        "organization_id": staff.organization_id,
        "user_id": target.id,
        "email": target.email,
        "name": target.name,
        "role": member.role,
        "customer_consent_granted": member.customer_consent_granted,
    }


def list_org_customer_queue(db: Session, staff_user: User, org_id: Optional[int] = None) -> List[Dict[str, Any]]:
    staff = require_staff_membership(db, staff_user.id, org_id=org_id)
    customer_memberships = (
        db.query(Membership)
        .filter(
            Membership.organization_id == staff.organization_id,
            Membership.role == "customer",
        )
        .all()
    )
    items: List[Dict[str, Any]] = []
    for m in customer_memberships:
        cust = m.user
        if not cust:
            continue
        shortlist_count = (
            db.query(Property)
            .filter(Property.user_id == cust.id, Property.is_shortlisted.is_(True))
            .count()
            if m.customer_consent_granted
            else 0
        )
        pending_drafts = (
            db.query(BrokerMessage)
            .filter(BrokerMessage.user_id == cust.id, BrokerMessage.status == "pending_approval")
            .count()
            if m.customer_consent_granted
            else 0
        )
        items.append(
            {
                "customer_id": cust.id,
                "name": cust.name,
                "email": cust.email,
                "destination_city": cust.destination_city,
                "consent_granted": m.customer_consent_granted,
                "shortlist_count": shortlist_count,
                "pending_drafts": pending_drafts,
            }
        )
    return items


def get_customer_workspace_for_staff(
    db: Session,
    staff_user: User,
    customer_id: int,
    org_id: Optional[int] = None,
) -> Dict[str, Any]:
    staff = require_staff_membership(db, staff_user.id, org_id=org_id)
    cust_member = (
        db.query(Membership)
        .filter(
            Membership.organization_id == staff.organization_id,
            Membership.user_id == customer_id,
        )
        .first()
    )
    if not cust_member:
        raise HTTPException(status_code=403, detail="Customer does not belong to your organization.")
    if not cust_member.customer_consent_granted:
        raise HTTPException(status_code=403, detail="Customer has not granted staff access consent.")

    props = db.query(Property).filter(Property.user_id == customer_id).order_by(Property.suitability_score.desc()).all()
    drafts = (
        db.query(BrokerMessage)
        .filter(BrokerMessage.user_id == customer_id, BrokerMessage.direction == "outbound")
        .order_by(BrokerMessage.id.desc())
        .limit(20)
        .all()
    )
    return {
        "customer_id": customer_id,
        "customer_name": cust_member.user.name if cust_member.user else "",
        "shortlisted": [property_to_dict(p) for p in props if p.is_shortlisted],
        "all_listings_count": len(props),
        "drafts": [
            {
                "id": d.id,
                "property_id": d.property_id,
                "recipient_name": d.recipient_name,
                "recipient_phone": d.recipient_phone,
                "channel": d.channel,
                "draft_text": d.draft_text,
                "status": d.status,
            }
            for d in drafts
        ],
    }


def staff_review_customer_draft(
    db: Session,
    staff_user: User,
    customer_id: int,
    message_id: int,
    edited_text: Optional[str] = None,
    approve_and_send: bool = False,
    channel: Optional[str] = None,
    note: Optional[str] = None,
    org_id: Optional[int] = None,
) -> Dict[str, Any]:
    staff = require_staff_membership(db, staff_user.id, org_id=org_id)
    cust_member = (
        db.query(Membership)
        .filter(
            Membership.organization_id == staff.organization_id,
            Membership.user_id == customer_id,
        )
        .first()
    )
    if not cust_member or not cust_member.customer_consent_granted:
        raise HTTPException(status_code=403, detail="Access denied without organization membership and customer consent.")

    msg = (
        db.query(BrokerMessage)
        .filter(BrokerMessage.id == message_id, BrokerMessage.user_id == customer_id)
        .first()
    )
    if not msg:
        raise HTTPException(status_code=404, detail="Message draft not found.")

    if edited_text is not None and edited_text.strip():
        msg.draft_text = edited_text.strip()
    delivery = None
    if approve_and_send:
        delivery = dispatch_approved_message(msg, edited_text=edited_text, channel=channel)

    log_activity(
        db,
        user_id=customer_id,
        agent_name=f"Staff Agent ({staff_user.name})",
        action="staff_draft_review",
        summary=f"Staff #{staff_user.id} edited/reviewed draft #{msg.id}" + (" and triggered approved send." if approve_and_send else "."),
        details={"staff_user_id": staff_user.id, "organization_id": staff.organization_id, "note": note, "delivery": delivery},
    )
    db.commit()
    return {"message_id": msg.id, "status": msg.status, "draft_text": msg.draft_text, "delivery": delivery}


def compute_org_metrics(db: Session, staff_user: User, org_id: Optional[int] = None) -> Dict[str, Any]:
    staff = require_staff_membership(db, staff_user.id, org_id=org_id)
    org_member_ids = [
        m.user_id
        for m in db.query(Membership).filter(Membership.organization_id == staff.organization_id).all()
    ]
    metrics = (
        db.query(FeedbackMetric)
        .filter(
            (FeedbackMetric.organization_id == staff.organization_id)
            | (FeedbackMetric.user_id.in_(org_member_ids))
        )
        .all()
    )
    chat_votes = [m.score for m in metrics if m.metric_type == "chat_vote"]
    visit_ratings = [m.score for m in metrics if m.metric_type == "visit_rating"]
    nps_scores = [m.score for m in metrics if m.metric_type == "move_in_nps"]

    promoters = sum(1 for s in nps_scores if s >= 9)
    detractors = sum(1 for s in nps_scores if s <= 6)
    nps = round(((promoters - detractors) / len(nps_scores)) * 100, 1) if nps_scores else None
    chat_positive_pct = round((sum(1 for v in chat_votes if v > 0) / len(chat_votes)) * 100, 1) if chat_votes else None
    avg_visit_rating = round(sum(visit_ratings) / len(visit_ratings), 2) if visit_ratings else None

    open_tickets = (
        db.query(SupportTicket)
        .filter(
            SupportTicket.organization_id == staff.organization_id,
            SupportTicket.status != "resolved",
        )
        .count()
    )
    return {
        "organization_id": staff.organization_id,
        "total_customers": db.query(Membership).filter(
            Membership.organization_id == staff.organization_id,
            Membership.role == "customer",
        ).count(),
        "chat_votes_count": len(chat_votes),
        "chat_positive_pct": chat_positive_pct,
        "avg_visit_rating": avg_visit_rating,
        "nps_score": nps,
        "open_tickets": open_tickets,
    }


def resolve_support_ticket(
    db: Session,
    staff_user: User,
    ticket_id: int,
    status: str,
    agent_paused: bool,
) -> Dict[str, Any]:
    staff = require_staff_membership(db, staff_user.id)
    ticket = db.query(SupportTicket).filter(SupportTicket.id == ticket_id).first()
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found.")
    if ticket.organization_id != staff.organization_id:
        raise HTTPException(status_code=403, detail="Cannot manage tickets outside your organization.")
    ticket.status = status
    ticket.agent_paused = agent_paused
    ticket.assigned_staff_id = staff_user.id
    if status == "resolved":
        ticket.resolved_at = datetime.now(timezone.utc)
    db.commit()
    return {"ticket_id": ticket.id, "status": ticket.status, "agent_paused": ticket.agent_paused}
