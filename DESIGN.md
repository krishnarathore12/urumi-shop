# System Design & Tradeoffs

## Architecture Choice

The platform follows a **control-plane / data-plane** split:

- **Control plane** — FastAPI backend + PostgreSQL. Manages store metadata, user auth, audit logs. Orchestrates Kubernetes resources via Helm CLI.
- **Data plane** — Kubernetes cluster (Kind locally, k3s in production). Each store runs in an isolated namespace with its own WordPress + MariaDB deployment, PVCs, Secrets, Ingress, NetworkPolicy, and ResourceQuota.

**Why this architecture?**

1. **Helm as the provisioning engine** — `helm upgrade --install` is inherently idempotent. The same command creates or updates resources. Rollback is built-in via `helm rollback`. No custom controller needed for Round 1.

2. **Namespace-per-store isolation** — Each store gets its own Kubernetes namespace. This provides resource isolation (ResourceQuota, LimitRange), network isolation (NetworkPolicy), and clean teardown (`kubectl delete namespace` removes everything).

3. **WebSocket for real-time logs** — The backend streams Helm output and WP-CLI setup progress to the frontend via WebSocket. This gives the user immediate visibility into provisioning without polling.

4. **PostgreSQL for metadata** — A single PostgreSQL instance (shared with Better Auth) stores store records, audit logs, and session data. This keeps the stack simple. In production, this would be a managed database.

## Idempotency & Failure Handling

### Store Creation

- Before running `helm upgrade --install`, the service checks if a Helm release already exists for the store name. If it does, the store is marked READY without re-deploying.
- Duplicate store names are rejected at the API level (409 Conflict).
- Per-user quotas (max 5 stores) prevent resource exhaustion.

### Provisioning Timeout

- If Helm doesn't complete within 10 minutes, the process is killed and the store is marked FAILED with a clear reason.
- On backend restart, the `reconcile_orphaned_stores()` function checks all PROVISIONING stores:
  - If the Helm release exists → mark READY
  - If the provisioning timeout has elapsed → mark FAILED
  - Otherwise → leave as PROVISIONING (may still be in progress)

### Cleanup Guarantees

- `helm uninstall` removes all chart-managed resources (Deployments, Services, Secrets, PVCs, Ingress, NetworkPolicy, ResourceQuota, LimitRange).
- `kubectl delete namespace` is called as a safety net to remove any orphaned resources.
- The store record is deleted from PostgreSQL only after the Helm uninstall attempt (even if it fails, the DB record is still deleted to avoid ghost entries — logged as a warning).

### Failure Reporting

- The `Store` model includes `failure_reason` (text) and `provisioned_at` (timestamp).
- Failed stores show a clear error banner in the dashboard with the specific reason.
- All provisioning outcomes (success/failure) are recorded in the audit log.

## Security Posture

### Secret Handling

- **No hardcoded secrets in source code.** The base `values.yaml` has empty password fields. Passwords are generated per-store using `secrets.token_urlsafe(16)` and passed to Helm via `--set` flags.
- Kubernetes Secrets store database and admin credentials within each namespace.
- The backend `.env` file (gitignored) contains the PostgreSQL connection string and a JWT secret key.

### Container Hardening

- WordPress and MariaDB containers run as **non-root** (UID 1001) via `securityContext`.
- `allowPrivilegeEscalation: false` and `capabilities.drop: [ALL]` are set on both containers.
- Bitnami images natively support non-root execution.

### Network Isolation

- **Deny-by-default** NetworkPolicy blocks all ingress to the namespace.
- **Explicit allows:**
  - Ingress controller (ingress-nginx namespace) → WordPress pod on port 8080
  - WordPress pod → MariaDB pod on port 3306
- No pod-to-pod communication across store namespaces is possible.

### Abuse Prevention

- **Per-IP rate limiting** via slowapi on the FastAPI backend.
- **Per-user store quota** — Maximum 5 stores per user. Returns 429 if exceeded.
- **Provisioning timeout** — 10 minutes. Prevents runaway Helm installs from consuming resources indefinitely.
- **Audit trail** — Every create, delete, and provisioning result is logged with user ID, store name, timestamp, and detail.

## Resource Management

Each store namespace gets:

- **ResourceQuota** — Caps total CPU/memory requests and limits, PVC count, and pod count.
- **LimitRange** — Sets default CPU/memory requests and limits for pods that don't specify them.

Local values (Kind):
| Resource | Request | Limit |
|----------|---------|-------|
| CPU per container | 100m | 500m |
| Memory per container | 256Mi | 512Mi |
| Namespace total CPU | 1 core (req) | 2 cores (limit) |
| Namespace total memory | 1Gi (req) | 2Gi (limit) |

Production values (k3s):
| Resource | Request | Limit |
|----------|---------|-------|
| CPU per container | 250m | 1 core |
| Memory per container | 512Mi | 1Gi |
| Namespace total CPU | 2 cores (req) | 4 cores (limit) |
| Namespace total memory | 2Gi (req) | 4Gi (limit) |

## What Changes for Production

| Concern | Local (Kind) | Production (k3s VPS) |
|---------|-------------|---------------------|
| **Cluster** | Kind with `extraPortMappings` | k3s (ships with Traefik + local-path) |
| **Ingress class** | `nginx` | `traefik` |
| **Domain** | `*.localhost` | `*.yourdomain.com` (wildcard DNS) |
| **TLS** | Disabled | cert-manager + Let's Encrypt |
| **Storage class** | `""` (Kind default) | `local-path` (k3s default) |
| **Image tags** | `latest` | Pinned versions (e.g., `bitnami/wordpress:6.7`) |
| **Secrets** | Generated per-store, stored in K8s Secrets | Same, but consider Sealed Secrets or external vault |
| **Resources** | Small (dev-sized) | Production-sized with proper quotas |
| **PostgreSQL** | Docker Compose | Managed DB (RDS, Cloud SQL, etc.) |

All differences are encoded in `values-local.yaml` vs `values-prod.yaml`. The Helm chart itself is unchanged.

## Upgrade / Rollback with Helm

### Upgrading a Store

To upgrade WordPress to a new version:

```bash
helm upgrade <store-name> ./charts/woocommerce \
  --namespace store-<store-name> \
  --set image.tag=6.8 \
  --reuse-values
```

The `--reuse-values` flag preserves existing passwords and configuration. Kubernetes performs a rolling update of the WordPress Deployment.

### Rolling Back

If an upgrade fails:

```bash
helm rollback <store-name> <revision-number> --namespace store-<store-name>
```

Helm stores release history, allowing rollback to any previous revision. The MariaDB data persists across upgrades/rollbacks via PVCs.

### Listing Release History

```bash
helm history <store-name> --namespace store-<store-name>
```

## Horizontal Scaling Plan

### What Scales Horizontally

- **Frontend (Next.js)** — Stateless. Deploy multiple replicas behind a load balancer.
- **Backend (FastAPI)** — Mostly stateless (except WebSocket connections). Can scale horizontally if WebSocket connections use sticky sessions or are moved to a separate service.
- **Store WordPress instances** — Each store's WordPress Deployment can be scaled to multiple replicas (requires shared storage or read-replica pattern for MariaDB).

### Stateful Constraints

- **PostgreSQL** — Single instance. In production, use a managed DB with read replicas.
- **MariaDB per store** — Single replica per store. For high-traffic stores, consider managed MySQL or MariaDB Galera cluster.
- **Helm CLI** — Sequential per-store (lock-based). To scale provisioning throughput, move to a job queue (e.g., Celery + Redis) where multiple workers can provision different stores in parallel.

### Concurrency Controls

- Per-store asyncio locks prevent concurrent `helm upgrade --install` on the same store.
- Different stores can be provisioned concurrently (each gets its own lock).
- On startup, orphan reconciliation handles stores that were being provisioned when the backend crashed.

## Observability

- **Provisioning duration** — Tracked via `created_at` and `provisioned_at` timestamps. Displayed in the store detail modal.
- **Failure reasons** — Stored in `failure_reason` field. Displayed as a banner in the store detail modal.
- **Activity feed** — Dashboard shows recent audit log entries (create, delete, provision success/failure) with relative timestamps.
- **Real-time logs** — WebSocket streams Helm and WP-CLI output during provisioning.
