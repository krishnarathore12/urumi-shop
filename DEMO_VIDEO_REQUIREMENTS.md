# Demo Video Requirements & Implementation Details

This document outlines the system design, implementation details, and code snippets relevant to the demo video requirements for the Urumi Store Orchestrator.

## 1. System Design & Implementation

### Components & Responsibilities

- **Backend (FastAPI)**: Handles API requests, manages store state in PostgreSQL, and orchestrates Kubernetes resources via Helm.
- **Frontend (Next.js)**: Provides a user interface for creating/managing stores and viewing real-time provisioning logs.
- **Kubernetes (k3s)**: The underlying container orchestrator hosting the WooCommerce instances.
- **Helm**: Used for packaging and deploying the WooCommerce stack (WordPress + MariaDB) in a reproducible way.

### End-to-End Flow

**1. Create Store (API Level)**
The API accepts a store name, validates quotas, creates a DB record with `PROVISIONING` status, and initiates a background task.

_File: `backend/app/api/endpoints/stores.py`_

```python
# Rate limiting limits stores per user
MAX_STORES_PER_USER = 5

@router.post("/", response_model=StoreResponse)
async def create_store(..., current_user=Depends(get_current_user)):
    # ... (Quota checks) ...

    # Create DB record
    new_store = Store(name=store_in.name, status=StoreStatus.PROVISIONING, ...)
    session.add(new_store)
    await session.commit()

    # Start background provisioning (non-blocking)
    StoreService.start_provisioning(
        store_id=str(new_store.id),
        store_name=new_store.name,
        user_id=current_user.id,
    )
```

**2. Resources Created (Helm/K8s)**
The `StoreService` executes a Helm upgrade (making it idempotent) to deploy the chart into a dedicated namespace.

_File: `backend/app/services/store_service.py`_

```python
cmd = [
    "helm", "upgrade", "--install", release_name, CHART_PATH,
    "--namespace", namespace,
    "--create-namespace",  # Automatic namespace creation
    "--set", f"ingress.host={store_name}.localhost",
    "--set", f"wordpressPassword={admin_password}",
    # ... (resource limits and security contexts)
    "--wait",
    "--timeout", "10m",
]
```

**3. Store Ready & Configuration**
After Helm succeeds, we use `kubectl exec` / `wp-cli` to configure WooCommerce, install themes, and seed products.

_File: `backend/app/services/store_service.py`_

```python
# Install WooCommerce and Storefront theme
await StoreService._run_wp_cli(namespace, pod_name, ["plugin", "install", "woocommerce", "--activate"])
await StoreService._run_wp_cli(namespace, pod_name, ["theme", "install", "storefront", "--activate"])

# Add placeholder products
for product in PLACEHOLDER_PRODUCTS:
    # ... (wp-cli commands to create products) ...
```

**4. Delete Store**
Resources are cleaned up by uninstalling the Helm release and deleting the namespace.

_File: `backend/app/services/store_service.py`_

```python
@staticmethod
async def delete_store(store: Store) -> bool:
    # 1. Helm uninstall
    cmd = ["helm", "uninstall", release_name, "--namespace", namespace]
    # ...
    # 2. Delete namespace (cleans up PVCs and Secrets within it)
    cmd_ns = ["kubectl", "delete", "namespace", namespace]
    # ...
```

---

## 2. Isolation, Resources, Reliability

### Isolation (Namespaces, Secrets, PVCs)

Each store receives its own **Kubernetes Namespace**. This provides strict isolation for:

- **Secrets**: Database passwords and WP credentials are scoped to the namespace.
- **PVCs**: Storage is dynamically provisioned and bound to the namespace.

_File: `backend/app/services/store_service.py`_

```python
namespace = f"store-{store_name}"
```

### Requests/Limits & Quotas

We enforce resource limits at the Pod level and ResourceQuotas at the Namespace level to prevent "noisy neighbor" issues.

_File: `charts/woocommerce/values-prod.yaml`_

```yaml
resources:
  requests:
    cpu: 250m
    memory: 512Mi
  limits:
    cpu: "1"
    memory: "1Gi"

resourceQuota:
  enabled: true
  hard:
    requests.cpu: "2"
    # ...
    pods: "10"
```

### Idempotency & Failure Handling

- **Idempotency**: The system checks if a release exists before attempting installation.
- **Reconciliation**: On startup, the backend checks for "orphaned" stores (stuck in `PROVISIONING` due to a crash) and verifies their actual K8s state.

_File: `backend/app/services/store_service.py`_

```python
# Idempotency check during provisioning
if await StoreService._check_helm_release_exists(release_name, namespace):
    _append_log(store_id, f"Helm release '{release_name}' already exists.")
    # Proceed to verification logic instead of re-installing
```

---

## 3. Security Posture

### Secret Handling

Passwords are generated cryptographically secure in the backend and passed to Helm. In a production environment with `SealedSecrets` or `Vault`, this would be further enhanced, but currently, they are injected as environment variables.

_File: `backend/app/services/store_service.py`_

```python
def generate_password(length: int = 16) -> str:
    return secrets.token_urlsafe(length)

# Passed securely via Helm --set (masked in logs, but visible in process table)
# Production improvement: Use ExternalSecrets or pre-created Secret resources.
```

### RBAC / Least Privilege

The backend uses a specific ServiceAccount (in-cluster) or kubeconfig (local) with permissions to manage namespaces and helm releases.
Individual stores do not have RBAC access to the cluster API.

### Network Isolation

We use **NetworkPolicies** to deny all ingress traffic by default, only allowing:

1.  Ingress Controller -> WordPress (HTTP)
2.  WordPress -> MariaDB (TCP 3306)

_File: `charts/woocommerce/templates/networkpolicy.yaml`_

```yaml
# Default deny all
spec:
  podSelector: {}
  policyTypes:
    - Ingress
```

---

## 4. Horizontal Scaling Plan

### Scaling Components

- **Backend (API)**: Stateless Python/FastAPI app. Can be scaled horizontally behind a Load Balancer.
- **Workloads (Stores)**: Each store is an isolated unit. We can scale the number of stores indefinitely by adding more Nodes to the Kubernetes cluster.

### Provisioning Throughput

- **Async/Non-blocking**: The backend uses `asyncio` for all K8s operations. Heavy lifting (Waiting for Pods) is done in background tasks, freeing the API to handle more requests.
- **Status Updates**: Websockets provide real-time feedback without polling the API.

### Stateful Constraints

- **Challenge**: MariaDB and WordPress uploads are stateful (PVCs).
- **Solution**: We rely on the underlying StorageClass (`local-path` or Cloud Block Storage). Use `ReadWriteOnce` access mode.
- **Scaling Stateful Sets**: Each store is a single replica (currently). For HA, we would enable MariaDB replication (Galera) and shared filesystems (NFS/S3) for WP uploads.

---

## 5. Abuse Prevention

### Resource Limits

- **Max Stores**: `MAX_STORES_PER_USER = 5` enforces a hard limit per user.
- **Blast Radius**: Namespace `ResourceQuotas` prevent one compromised or buggy store from consuming all cluster CPU/RAM.

_File: `backend/app/api/endpoints/stores.py`_

```python
stmt = select(func.count()).where(Store.user_id == current_user.id)
# ...
if count >= MAX_STORES_PER_USER:
    raise HTTPException(status_code=429, detail="Maximum number of stores reached.")
```

### Audit Logging

Critical actions (Create, Delete) are logged to an audit table for accountability.

_File: `backend/app/api/endpoints/stores.py`_

```python
await _log_audit(
    session,
    user_id=current_user.id,
    action=AuditAction.STORE_DELETE,
    # ...
)
```

---

## 6. Local-to-VPS Production Story

### Helm Values Strategy

We use split values files to handle environment differences cleanly.

- **`values.yaml` (Local/Default)**:
  - Ingress: `localhost` based.
  - Storage: Default hostpath.
  - Resources: Minimal/Disabled for dev.

- **`values-prod.yaml` (VPS/Production)**:
  - Ingress: Real domain (`.nip.io` or custom).
  - TLS: Enabled via cert-manager (LetsEncrypt).
  - Storage: `local-path` (k3s default).
  - Security: `networkPolicy`, `securityContext` enabled.

### Upgrade/Rollback

Since we use standard Helm charts:

- **Upgrade**: `helm upgrade <release> ./charts/woocommerce -f values-prod.yaml --set image.tag=latest`
- **Rollback**: `helm rollback <release> [revision]`

---

## 7. Deliverables & Trade-offs Checklist

### Deliverables

- [x] **README.md**: Includes Local and VPS setup instructions.
- [x] **Source Code**: Backend (FastAPI), Dashboard (Next.js), Provisioning Logic (Python/Helm).
- [x] **Helm Charts**: Custom `woocommerce` chart with `values-prod.yaml`.

### System Design & Trade-offs Note

- **Architecture**: We chose **Kubernetes Namespaces** as the tenant boundary.
  - _Trade-off_: Higher overhead per tenant compared to shared-hosting (VirtualHosts), but significantly better security and isolation.
  - _Decision_: Worth it for a "Shopify-like" platform where user code/plugins might run.
- **Orchestration**: Python `asyncio` + `subprocess` wrapping Helm.
  - _Trade-off_: Simpler than writing a full K8s Operator in Go, but less "native" state management.
  - _Decision_: Faster iteration for this extensive MVP.
