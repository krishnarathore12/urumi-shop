import logging
from contextlib import asynccontextmanager
from fastapi import FastAPI, Depends, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from app.api.deps import get_current_user
from app.models.auth_schema import User
from app.api.endpoints import stores, audit
from app.db.session import get_session
from app.services.store_service import StoreService

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Rate limiting using slowapi
# ---------------------------------------------------------------------------
try:
    from slowapi import Limiter, _rate_limit_exceeded_handler
    from slowapi.util import get_remote_address
    from slowapi.errors import RateLimitExceeded

    limiter = Limiter(key_func=get_remote_address)
    _has_slowapi = True
except ImportError:
    limiter = None
    _has_slowapi = False
    logger.warning("slowapi not installed — rate limiting disabled")


# ---------------------------------------------------------------------------
# Startup: reconcile orphaned stores
# ---------------------------------------------------------------------------
@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup
    try:
        async for session in get_session():
            await StoreService.reconcile_orphaned_stores(session)
            logger.info("Orphaned store reconciliation complete")
    except Exception as e:
        logger.error(f"Error during orphan reconciliation: {e}")
    yield
    # Shutdown (nothing to do)


app = FastAPI(lifespan=lifespan)

# Rate limiter middleware
if _has_slowapi:
    app.state.limiter = limiter
    app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

# CORS
origins = [
    "http://localhost:3000",
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(stores.router, prefix="/api/stores", tags=["stores"])
app.include_router(audit.router, prefix="/api/audit", tags=["audit"])


@app.get("/")
def read_root():
    return {"message": "Hello from backend!"}


@app.get("/api/me")
def read_current_user(current_user: User = Depends(get_current_user)):
    return {
        "id": current_user.id,
        "name": current_user.name,
        "email": current_user.email,
        "image": current_user.image,
    }
