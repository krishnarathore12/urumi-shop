from datetime import datetime, timezone
from typing import Optional
from uuid import UUID, uuid4
from sqlmodel import Field, SQLModel
from sqlalchemy import DateTime
from enum import Enum


class AuditAction(str, Enum):
    STORE_CREATE = "STORE_CREATE"
    STORE_DELETE = "STORE_DELETE"
    STORE_PROVISION_SUCCESS = "STORE_PROVISION_SUCCESS"
    STORE_PROVISION_FAILED = "STORE_PROVISION_FAILED"


class AuditLog(SQLModel, table=True):
    __tablename__ = "audit_log"

    id: UUID = Field(default_factory=uuid4, primary_key=True)
    user_id: str = Field(index=True)
    action: AuditAction
    store_id: Optional[UUID] = None
    store_name: Optional[str] = None
    detail: Optional[str] = None
    created_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc),
        sa_type=DateTime(timezone=True),
    )
