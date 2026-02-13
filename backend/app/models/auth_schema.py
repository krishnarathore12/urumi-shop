from sqlmodel import SQLModel, Field
from typing import Optional
from datetime import datetime

class User(SQLModel, table=True):
    __tablename__ = "user"
    id: str = Field(primary_key=True)
    name: str
    email: str
    email_verified: bool = Field(sa_column_kwargs={"name": "emailVerified"})
    image: Optional[str] = None
    created_at: datetime = Field(sa_column_kwargs={"name": "createdAt"})
    updated_at: datetime = Field(sa_column_kwargs={"name": "updatedAt"})

class Session(SQLModel, table=True):
    __tablename__ = "session"
    id: str = Field(primary_key=True)
    expires_at: datetime = Field(sa_column_kwargs={"name": "expiresAt"})
    token: str
    created_at: datetime = Field(sa_column_kwargs={"name": "createdAt"})
    updated_at: datetime = Field(sa_column_kwargs={"name": "updatedAt"})
    ip_address: Optional[str] = Field(default=None, sa_column_kwargs={"name": "ipAddress"})
    user_agent: Optional[str] = Field(default=None, sa_column_kwargs={"name": "userAgent"})
    user_id: str = Field(foreign_key="user.id", sa_column_kwargs={"name": "userId"})
