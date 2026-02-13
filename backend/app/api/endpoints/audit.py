import logging
from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession
from typing import List, Optional
from app.api.deps import get_current_user
from app.db.session import get_session
from app.models.audit_log import AuditLog, AuditAction
from pydantic import BaseModel
from uuid import UUID
from datetime import datetime
from sqlmodel import select

router = APIRouter()
logger = logging.getLogger(__name__)


class AuditLogResponse(BaseModel):
    id: UUID
    user_id: str
    action: str
    store_id: UUID | None
    store_name: str | None
    detail: str | None
    created_at: str | None


@router.get("/", response_model=List[AuditLogResponse])
async def list_audit_logs(
    limit: int = Query(default=50, le=200),
    current_user=Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Return audit log entries for the current user, most recent first."""
    stmt = (
        select(AuditLog)
        .where(AuditLog.user_id == current_user.id)
        .order_by(AuditLog.created_at.desc())
        .limit(limit)
    )
    result = await session.execute(stmt)
    entries = result.scalars().all()

    return [
        AuditLogResponse(
            id=e.id,
            user_id=e.user_id,
            action=e.action,
            store_id=e.store_id,
            store_name=e.store_name,
            detail=e.detail,
            created_at=e.created_at.isoformat() if e.created_at else None,
        )
        for e in entries
    ]
