import asyncio
import logging
from fastapi import APIRouter, Depends, WebSocket, WebSocketDisconnect, HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import func
from typing import List
from app.api.deps import get_current_user
from app.db.session import get_session
from app.models.store import Store, StoreStatus
from app.models.audit_log import AuditLog, AuditAction
from app.services.store_service import StoreService
from pydantic import BaseModel
from uuid import UUID
from sqlmodel import select

router = APIRouter()
logger = logging.getLogger(__name__)

# Rate limiting (graceful fallback if slowapi not installed)
try:
    from slowapi import Limiter
    from slowapi.util import get_remote_address
    limiter = Limiter(key_func=get_remote_address)
    _has_limiter = True
except ImportError:
    _has_limiter = False

# Maximum stores per user
MAX_STORES_PER_USER = 5


class StoreCreate(BaseModel):
    name: str


class StoreResponse(BaseModel):
    id: UUID
    name: str
    status: str
    url: str | None
    admin_user: str | None
    admin_password: str | None
    created_at: str | None
    provisioned_at: str | None
    failure_reason: str | None


async def _log_audit(
    session: AsyncSession,
    user_id: str,
    action: AuditAction,
    store_id: UUID | None = None,
    store_name: str | None = None,
    detail: str | None = None,
):
    """Helper to write an audit log entry."""
    entry = AuditLog(
        user_id=user_id,
        action=action,
        store_id=store_id,
        store_name=store_name,
        detail=detail,
    )
    session.add(entry)
    await session.commit()


@router.post("/", response_model=StoreResponse)
async def create_store(
    request: Request,
    store_in: StoreCreate,
    current_user=Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    # Per-user store quota
    stmt = (
        select(func.count())
        .select_from(Store)
        .where(Store.user_id == current_user.id)
    )
    result = await session.execute(stmt)
    count = result.scalar_one()

    if count >= MAX_STORES_PER_USER:
        raise HTTPException(
            status_code=429,
            detail=f"Maximum number of stores ({MAX_STORES_PER_USER}) reached. Delete an existing store first.",
        )

    # Check for duplicate name
    stmt = select(Store).where(Store.name == store_in.name)
    result = await session.execute(stmt)
    existing = result.scalar_one_or_none()
    if existing:
        raise HTTPException(
            status_code=409,
            detail=f"A store with name '{store_in.name}' already exists.",
        )

    new_store = Store(
        name=store_in.name,
        status=StoreStatus.PROVISIONING,
        user_id=current_user.id,
    )
    session.add(new_store)
    await session.commit()
    await session.refresh(new_store)

    # Audit log
    await _log_audit(
        session,
        user_id=current_user.id,
        action=AuditAction.STORE_CREATE,
        store_id=new_store.id,
        store_name=new_store.name,
        detail="Store creation initiated",
    )

    # Start provisioning as a background task (independent of WebSocket)
    StoreService.start_provisioning(
        store_id=str(new_store.id),
        store_name=new_store.name,
        user_id=current_user.id,
    )

    return StoreResponse(
        id=new_store.id,
        name=new_store.name,
        status=new_store.status,
        url=new_store.url,
        admin_user=new_store.admin_user,
        admin_password=new_store.admin_password,
        created_at=new_store.created_at.isoformat() if new_store.created_at else None,
        provisioned_at=new_store.provisioned_at.isoformat() if new_store.provisioned_at else None,
        failure_reason=new_store.failure_reason,
    )


@router.websocket("/ws/{store_id}")
async def websocket_endpoint(
    websocket: WebSocket,
    store_id: str,
    session: AsyncSession = Depends(get_session),
):
    """
    WebSocket that streams provisioning logs to the client.
    The actual provisioning runs as a background task — this endpoint
    only reads from the log buffer.  Disconnecting does NOT stop provisioning.
    """
    await websocket.accept()

    store = await session.get(Store, store_id)
    if not store:
        await websocket.close(code=4004, reason="Store not found")
        return

    try:
        # If store is already done (READY or FAILED), send the final signal
        # immediately so the frontend updates its state and stops reconnecting.
        if store.status == StoreStatus.READY:
            await websocket.send_text("Store already provisioned.")
            await websocket.send_text("PROVISIONING_COMPLETE")
            await websocket.send_json({
                "url": store.url,
                "admin_user": store.admin_user,
                "admin_password": store.admin_password,
            })
            return

        if store.status == StoreStatus.FAILED:
            await websocket.send_text(store.failure_reason or "Provisioning failed.")
            await websocket.send_text("PROVISIONING_FAILED")
            return

        # Store is PROVISIONING — make sure background task is running
        if not StoreService.is_provisioning(store_id):
            StoreService.start_provisioning(
                store_id=store_id,
                store_name=store.name,
                user_id=store.user_id,
            )

        buf = StoreService.get_log_buffer(store_id)
        if not buf:
            # Edge case: buffer doesn't exist yet, wait briefly
            await asyncio.sleep(0.5)
            buf = StoreService.get_log_buffer(store_id)
        if not buf:
            await websocket.send_text("Waiting for provisioning to start...")
            await websocket.send_text("PROVISIONING_FAILED")
            return

        await websocket.send_text(f"Connected to provisioning logs for {store.name}...")

        # Stream logs: send any existing lines, then wait for new ones
        cursor = 0
        while True:
            logs = buf["logs"]
            done = buf["done"]

            # Send any new log lines
            while cursor < len(logs):
                line = logs[cursor]
                cursor += 1

                # Control messages — handle specially
                if line == "PROVISIONING_COMPLETE":
                    await session.refresh(store)
                    await _log_audit(
                        session,
                        user_id=store.user_id,
                        action=AuditAction.STORE_PROVISION_SUCCESS,
                        store_id=store.id,
                        store_name=store.name,
                        detail="Store provisioned successfully",
                    )
                    await websocket.send_text("PROVISIONING_COMPLETE")
                    await websocket.send_json({
                        "url": store.url,
                        "admin_user": store.admin_user,
                        "admin_password": store.admin_password,
                    })
                    return
                elif line == "PROVISIONING_FAILED":
                    await session.refresh(store)
                    await _log_audit(
                        session,
                        user_id=store.user_id,
                        action=AuditAction.STORE_PROVISION_FAILED,
                        store_id=store.id,
                        store_name=store.name,
                        detail=store.failure_reason or "Unknown failure",
                    )
                    await websocket.send_text("PROVISIONING_FAILED")
                    return
                else:
                    await websocket.send_text(line)

            if done:
                break

            # Wait for new log lines (or check every 2s as a fallback)
            buf["event"].clear()
            try:
                await asyncio.wait_for(buf["event"].wait(), timeout=2.0)
            except asyncio.TimeoutError:
                pass

    except WebSocketDisconnect:
        logger.info(f"WebSocket client disconnected for store {store_id}")
    except Exception as e:
        logger.error(f"WebSocket error for store {store_id}: {e}")
        try:
            await websocket.send_text(f"Error: {str(e)}")
        except Exception:
            pass
    finally:
        try:
            await websocket.close()
        except Exception:
            pass


@router.get("/", response_model=List[StoreResponse])
async def list_stores(
    current_user=Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    stmt = select(Store).where(Store.user_id == current_user.id)
    result = await session.execute(stmt)
    stores = result.scalars().all()

    return [
        StoreResponse(
            id=s.id,
            name=s.name,
            status=s.status,
            url=s.url,
            admin_user=s.admin_user,
            admin_password=s.admin_password,
            created_at=s.created_at.isoformat() if s.created_at else None,
            provisioned_at=s.provisioned_at.isoformat() if s.provisioned_at else None,
            failure_reason=s.failure_reason,
        )
        for s in stores
    ]


@router.get("/{store_id}", response_model=StoreResponse)
async def get_store(
    store_id: UUID,
    current_user=Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    store = await session.get(Store, store_id)
    if not store:
        raise HTTPException(status_code=404, detail="Store not found")
    if store.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Not authorized")
    return StoreResponse(
        id=store.id,
        name=store.name,
        status=store.status,
        url=store.url,
        admin_user=store.admin_user,
        admin_password=store.admin_password,
        created_at=store.created_at.isoformat() if store.created_at else None,
        provisioned_at=store.provisioned_at.isoformat() if store.provisioned_at else None,
        failure_reason=store.failure_reason,
    )


@router.delete("/{store_id}")
async def delete_store(
    store_id: UUID,
    current_user=Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    store = await session.get(Store, store_id)
    if not store:
        raise HTTPException(status_code=404, detail="Store not found")

    if store.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Not authorized to delete this store")

    # Audit log
    await _log_audit(
        session,
        user_id=current_user.id,
        action=AuditAction.STORE_DELETE,
        store_id=store.id,
        store_name=store.name,
        detail="Store deletion initiated",
    )

    # Delete resources (Helm release, namespace)
    success = await StoreService.delete_store(store)

    if not success:
        logger.warning(
            f"Failed to uninstall helm release for store {store.id}, but proceeding with DB deletion"
        )

    await session.delete(store)
    await session.commit()

    return {"message": "Store deleted successfully"}
