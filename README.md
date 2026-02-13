# Urumi Store Orchestrator

A Kubernetes-native platform for provisioning and managing WooCommerce stores. Built with FastAPI, Next.js, Helm, and Kind.

## Architecture Overview

```
┌─────────────────┐     ┌─────────────────┐     ┌─────────────────────────────┐
│  Next.js React  │────▶│   FastAPI        │────▶│  Kind / k3s Cluster         │
│  Dashboard      │     │   Backend        │     │                             │
│  (port 3000)    │◀────│   (port 8000)    │     │  ┌─────────────────────┐    │
│                 │  WS  │                 │     │  │  store-<name> ns    │    │
└─────────────────┘     └────────┬────────┘     │  │  ├ WordPress Deploy │    │
                                 │               │  │  ├ MariaDB Deploy  │    │
                        ┌────────▼────────┐     │  │  ├ Ingress          │    │
                        │  PostgreSQL     │     │  │  ├ PVC (x2)        │    │
                        │  (Docker)       │     │  │  ├ Secrets          │    │
                        │  (port 5432)    │     │  │  ├ NetworkPolicy    │    │
                        └─────────────────┘     │  │  └ ResourceQuota   │    │
                                                 │  └─────────────────────┘    │
                                                 │  ┌─────────────────────┐    │
                                                 │  │ ingress-nginx       │    │
                                                 │  └─────────────────────┘    │
                                                 └─────────────────────────────┘
```

**Components:**
- **Frontend** — Next.js 15 / React dashboard with Better Auth (email+password). Shows stores, status, credentials, provisioning logs (WebSocket), and activity feed.
- **Backend** — FastAPI with SQLModel/async PostgreSQL. Handles auth validation, store CRUD, audit logging, per-user quotas, rate limiting. Runs Helm commands for provisioning.
- **PostgreSQL** — Stores user sessions, store metadata, and audit logs. Runs in Docker Compose.
- **Kubernetes** — Each store gets its own namespace with WordPress, MariaDB, Ingress, PVCs, Secrets, NetworkPolicy, ResourceQuota, and LimitRange.
- **Helm** — Single chart (`charts/woocommerce/`) with `values-local.yaml` and `values-prod.yaml` for environment-specific config.

## Prerequisites

- **Docker Desktop** (running)
- **Node.js 18+** (via nvm: `nvm use 20`)
- **pnpm** (`npm install -g pnpm`)
- **Python 3.12+**
- **uv** (`curl -LsSf https://astral.sh/uv/install.sh | sh`)
- **Helm** (`brew install helm`)
- **Kind** (`brew install kind`)
- **kubectl** (`brew install kubectl`)

## Local Setup (Kind)

### 1. Start PostgreSQL

```bash
docker compose up -d
```

### 2. Create the Kind cluster

```bash
kind create cluster --config kind-config.yaml --name urumi
```

The `kind-config.yaml` maps host ports 80/443 to the cluster for Ingress access.

### 3. Install the Ingress Controller

```bash
kubectl apply -f https://raw.githubusercontent.com/kubernetes/ingress-nginx/main/deploy/static/provider/kind/deploy.yaml
kubectl wait --namespace ingress-nginx \
  --for=condition=ready pod \
  --selector=app.kubernetes.io/component=controller \
  --timeout=120s
```

### 4. Set up the database tables

The frontend uses Better Auth with Drizzle ORM. Run the migration:

```bash
docker exec -i $(docker compose ps -q db) psql -U postgres -d app < frontend/better-auth_migrations/*.sql
```

Then create the backend tables:

```bash
docker exec $(docker compose ps -q db) psql -U postgres -d app -c "
CREATE TYPE storestatus AS ENUM ('PROVISIONING', 'READY', 'FAILED');
CREATE TABLE IF NOT EXISTS store (
    id UUID PRIMARY KEY,
    name TEXT NOT NULL,
    status storestatus NOT NULL DEFAULT 'PROVISIONING',
    url TEXT,
    admin_user TEXT,
    admin_password TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    provisioned_at TIMESTAMPTZ,
    failure_reason TEXT,
    user_id TEXT NOT NULL
);
CREATE TYPE auditaction AS ENUM ('STORE_CREATE', 'STORE_DELETE', 'STORE_PROVISION_SUCCESS', 'STORE_PROVISION_FAILED');
CREATE TABLE IF NOT EXISTS audit_log (
    id UUID PRIMARY KEY,
    user_id TEXT NOT NULL,
    action auditaction NOT NULL,
    store_id UUID,
    store_name TEXT,
    detail TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_log_user_id ON audit_log(user_id);
"
```

### 5. Start the backend

```bash
cd backend
uv sync
uv run uvicorn main:app --reload --host 0.0.0.0 --port 8000
```

### 6. Start the frontend

```bash
cd frontend
pnpm install
pnpm dev
```

### 7. Open the dashboard

Navigate to **http://localhost:3000**, sign up with email+password, and start creating stores.

## Domain Approach (Local)

Each store gets a subdomain on `*.localhost`:
- Store URL: `http://<store-name>.localhost`
- Admin URL: `http://<store-name>.localhost/wp-admin`

This works because most browsers resolve `*.localhost` to `127.0.0.1`. The Kind cluster's Ingress Controller maps `containerPort:80 → hostPort:80`, and per-store Ingress resources route traffic by `Host` header.

## Production Setup (k3s VPS)

1. Install k3s on your VPS: `curl -sfL https://get.k3s.io | sh -`
2. Deploy with production values:

```bash
helm upgrade --install <store-name> ./charts/woocommerce \
  -f charts/woocommerce/values-prod.yaml \
  --namespace store-<store-name> \
  --create-namespace \
  --set ingress.host=<store-name>.yourdomain.com \
  --set wordpressPassword=$(openssl rand -base64 16) \
  --set mariadb.auth.password=$(openssl rand -base64 16) \
  --set mariadb.auth.rootPassword=$(openssl rand -base64 16)
```

**Key differences in production** (see `values-prod.yaml`):
| Setting | Local | Production |
|---------|-------|------------|
| Ingress class | `nginx` | `traefik` (k3s default) |
| Hosts | `*.localhost` | `*.yourdomain.com` |
| TLS | Disabled | Enabled (cert-manager) |
| Storage class | `""` (Kind default) | `local-path` |
| Image tag | `latest` | Pinned (e.g., `6.7`) |
| Resources | Small (100m/256Mi) | Larger (250m/512Mi) |

## Creating a Store & Placing an Order

1. **Create Store** — Click "Create New Store" in the dashboard, enter a name (e.g., `myshop`). The backend triggers a Helm install and streams real-time provisioning logs via WebSocket.

2. **Wait for Provisioning** — The system deploys WordPress + MariaDB, installs WooCommerce + Storefront theme, creates shop pages, and adds 6 placeholder products. Takes ~3-5 minutes.

3. **Visit Store** — Once status is "Ready", click the store URL (e.g., `http://myshop.localhost`). The storefront shows products with the Storefront theme.

4. **Place an Order** — Add a product to cart → Proceed to checkout → Fill in billing details → Place order using Cash on Delivery.

5. **Verify Order** — Visit the WP Admin panel (`http://myshop.localhost/wp-admin`) → WooCommerce → Orders. The order appears with status "Processing".

6. **Delete Store** — Click the trash icon on a store card. The system runs `helm uninstall` and `kubectl delete namespace`, cleaning up all resources.

## Security Features

- **No hardcoded secrets** — Passwords generated per-store via `secrets.token_urlsafe()`
- **Non-root containers** — WordPress and MariaDB run as UID 1001
- **NetworkPolicy** — Deny-by-default ingress; explicit allows for ingress→WP and WP→MariaDB only
- **ResourceQuota + LimitRange** — CPU/memory caps per store namespace
- **Rate limiting** — Per-IP rate limiting via slowapi
- **Per-user quotas** — Max 5 stores per user
- **Provisioning timeout** — Stores stuck >10 min marked as FAILED
- **Audit logging** — All create/delete/provision actions tracked with timestamps

## Project Structure

```
.
├── backend/               # FastAPI backend
│   ├── main.py           # App entry point, lifespan, CORS, rate limiting
│   ├── app/
│   │   ├── api/
│   │   │   ├── deps.py           # Auth dependency (session cookie validation)
│   │   │   └── endpoints/
│   │   │       ├── stores.py     # Store CRUD + WebSocket provisioning
│   │   │       └── audit.py      # Audit log API
│   │   ├── models/
│   │   │   ├── store.py          # Store SQLModel
│   │   │   ├── audit_log.py      # AuditLog SQLModel
│   │   │   └── auth_schema.py    # User/Session models (Better Auth)
│   │   ├── services/
│   │   │   └── store_service.py  # Helm provisioning, WP-CLI setup, reconciliation
│   │   ├── core/config.py
│   │   └── db/session.py
│   └── pyproject.toml
├── frontend/              # Next.js dashboard
│   ├── app/page.tsx              # Main dashboard with store list + activity feed
│   ├── components/
│   │   ├── store-details.tsx     # Store detail modal (credentials, logs, k8s info)
│   │   └── activity-feed.tsx     # Audit log activity feed
│   └── lib/
│       ├── types.ts              # TypeScript interfaces
│       └── auth-client.ts        # Better Auth client
├── charts/woocommerce/    # Helm chart
│   ├── values.yaml               # Base values (no hardcoded passwords)
│   ├── values-local.yaml         # Kind-specific overrides
│   ├── values-prod.yaml          # k3s/VPS production overrides
│   └── templates/
│       ├── deployment.yaml       # WordPress (probes, securityContext, resources)
│       ├── mariadb-deployment.yaml
│       ├── service.yaml
│       ├── mariadb-service.yaml
│       ├── ingress.yaml
│       ├── pvc.yaml
│       ├── mariadb-pvc.yaml
│       ├── secret.yaml
│       ├── resourcequota.yaml    # Per-namespace quotas
│       ├── limitrange.yaml       # Default pod limits
│       └── networkpolicy.yaml    # Deny-by-default + explicit allows
├── kind-config.yaml       # Kind cluster with port mappings
├── docker-compose.yml     # PostgreSQL for app DB
├── DESIGN.md              # System design & tradeoffs
└── README.md              # This file
```
