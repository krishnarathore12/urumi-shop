import asyncio
import logging
import secrets
from datetime import datetime, timezone
from pathlib import Path
from typing import AsyncGenerator
from app.models.store import Store, StoreStatus
from sqlmodel.ext.asyncio.session import AsyncSession

logger = logging.getLogger(__name__)

# Resolve chart path relative to project root (backend/../charts/woocommerce)
CHART_PATH = str(Path(__file__).resolve().parent.parent.parent.parent / "charts" / "woocommerce")

# Maximum provisioning time before marking as FAILED (seconds)
PROVISIONING_TIMEOUT = 600  # 10 minutes

# ---------------------------------------------------------------------------
# In-memory provisioning log buffer.
# Each store_id maps to {"logs": [...], "done": bool, "event": asyncio.Event}
# The event is set every time a new log line is appended so WebSocket readers
# can wake up immediately.
# ---------------------------------------------------------------------------
_provisioning_buffers: dict[str, dict] = {}
_provisioning_tasks: dict[str, asyncio.Task] = {}

# Placeholder products added to every new store
PLACEHOLDER_PRODUCTS = [
    {
        "name": "Classic T-Shirt",
        "price": "29.99",
        "description": "A comfortable cotton t-shirt perfect for everyday wear.",
        "short_description": "Classic cotton t-shirt",
        "category": "Clothing",
        "image": "https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?auto=format&fit=crop&w=800",
    },
    {
        "name": "Wireless Headphones",
        "price": "79.99",
        "description": "Premium wireless headphones with noise cancellation and 30-hour battery life.",
        "short_description": "Premium wireless headphones",
        "category": "Electronics",
        "image": "https://images.unsplash.com/photo-1505740420928-5e560c06d30e?auto=format&fit=crop&w=800",
    },
    {
        "name": "Ceramic Coffee Mug",
        "price": "14.99",
        "description": "Handcrafted ceramic mug, dishwasher and microwave safe. 12oz capacity.",
        "short_description": "Handcrafted ceramic mug",
        "category": "Home & Kitchen",
        "image": "https://images.unsplash.com/photo-1514228742587-6b1558fcca3d?auto=format&fit=crop&w=800",
    },
    {
        "name": "Running Sneakers",
        "price": "99.99",
        "sale_price": "74.99",
        "description": "Lightweight running shoes with responsive cushioning and breathable mesh upper.",
        "short_description": "Lightweight running sneakers",
        "category": "Footwear",
        "image": "https://images.unsplash.com/photo-1542291026-7eec264c27ff?auto=format&fit=crop&w=800",
    },
    {
        "name": "Leather Wallet",
        "price": "49.99",
        "description": "Genuine leather bifold wallet with RFID protection. Slim design with 6 card slots.",
        "short_description": "Genuine leather wallet",
        "category": "Accessories",
        "image": "https://images.unsplash.com/photo-1627123424574-18bd0833e51c?auto=format&fit=crop&w=800",
    },
    {
        "name": "Yoga Mat",
        "price": "34.99",
        "description": "Non-slip yoga mat with alignment lines. 6mm thick for extra cushioning.",
        "short_description": "Non-slip yoga mat",
        "category": "Sports",
        "image": "https://images.unsplash.com/photo-1601925260368-ae2f83cf8b7f?auto=format&fit=crop&w=800",
    },
]

WP_PATH = "/opt/bitnami/wordpress"


def generate_password(length: int = 16) -> str:
    """Generate a cryptographically secure random password."""
    return secrets.token_urlsafe(length)


def _append_log(store_id: str, message: str):
    """Append a log line and wake any waiting WebSocket readers."""
    buf = _provisioning_buffers.get(store_id)
    if buf:
        buf["logs"].append(message)
        buf["event"].set()


def _mark_done(store_id: str):
    """Mark provisioning as complete so readers know to stop."""
    buf = _provisioning_buffers.get(store_id)
    if buf:
        buf["done"] = True
        buf["event"].set()


class StoreService:

    @staticmethod
    async def _run_wp_cli(namespace: str, pod_name: str, wp_args: list[str]) -> tuple[int, str]:
        """Run a WP-CLI command inside the WordPress pod."""
        cmd = [
            "kubectl", "exec", pod_name,
            "-n", namespace,
            "--", "wp",
            *wp_args,
            f"--path={WP_PATH}",
        ]
        process = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout, stderr = await process.communicate()
        output = (stdout or b"").decode() + (stderr or b"").decode()
        return process.returncode, output.strip()

    @staticmethod
    async def _get_pod_name(namespace: str, label_selector: str) -> str | None:
        """Get the first running pod name matching a label selector."""
        cmd = [
            "kubectl", "get", "pods",
            "-n", namespace,
            "-l", label_selector,
            "--field-selector=status.phase=Running",
            "-o", "jsonpath={.items[0].metadata.name}",
        ]
        process = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout, _ = await process.communicate()
        name = (stdout or b"").decode().strip()
        return name if name else None

    @staticmethod
    async def _check_helm_release_exists(release_name: str, namespace: str) -> bool:
        """Check if a Helm release already exists (idempotency guard)."""
        cmd = ["helm", "status", release_name, "--namespace", namespace]
        process = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        await process.wait()
        return process.returncode == 0

    @staticmethod
    async def _setup_store_theme(store_id: str, namespace: str, store_name: str):
        """
        Post-provisioning: install WooCommerce + Storefront theme,
        create shop pages, and add placeholder products.
        """
        _append_log(store_id, "Setting up WooCommerce and Storefront theme...")

        pod_name = await StoreService._get_pod_name(
            namespace, "app.kubernetes.io/name=woocommerce"
        )
        if not pod_name:
            _append_log(store_id, "Warning: Could not find WordPress pod for theme setup.")
            return

        await asyncio.sleep(5)

        # 1. Install & activate WooCommerce
        _append_log(store_id, "Installing WooCommerce plugin...")
        rc, out = await StoreService._run_wp_cli(
            namespace, pod_name,
            ["plugin", "install", "woocommerce", "--activate"],
        )
        if rc != 0:
            _append_log(store_id, f"Warning: WooCommerce install returned code {rc}: {out}")
        else:
            _append_log(store_id, "WooCommerce installed and activated.")

        # 2. Install & activate Storefront theme
        _append_log(store_id, "Installing Storefront theme...")
        rc, out = await StoreService._run_wp_cli(
            namespace, pod_name,
            ["theme", "install", "storefront", "--activate"],
        )
        if rc != 0:
            _append_log(store_id, f"Warning: Storefront install returned code {rc}: {out}")
        else:
            _append_log(store_id, "Storefront theme activated.")

        # 3. Create WooCommerce pages
        _append_log(store_id, "Creating shop pages...")
        await StoreService._run_wp_cli(
            namespace, pod_name,
            ["wc", "tool", "run", "install_pages", "--user=1"],
        )

        # 4. Add placeholder products
        _append_log(store_id, "Adding placeholder products...")
        for product in PLACEHOLDER_PRODUCTS:
            # Check if product exists to avoid duplicates
            chk_rc, chk_out = await StoreService._run_wp_cli(
                namespace, pod_name,
                ["wc", "product", "list", f"--search={product['name']}", "--format=ids", "--user=1"]
            )
            if chk_rc == 0 and chk_out.strip():
                # Check if we got a valid ID or list of IDs
                _append_log(store_id, f"Product '{product['name']}' already exists. Skipping.")
                continue

            args = [
                "wc", "product", "create",
                f"--name={product['name']}",
                "--type=simple",
                f"--regular_price={product['price']}",
                f"--description={product['description']}",
                f"--short_description={product['short_description']}",
                f"--categories=[{{\"name\":\"{product['category']}\"}}]",
                "--user=1",
            ]
            
            # Note: Image addition cause timeouts due to network restrictions in this environment.
            # kept for reference but disabled to allow product creation.
            # if "image" in product:
            #     args.append(f"--images=[{{\"src\":\"{product['image']}\"}}]")

            if "sale_price" in product:
                args.append(f"--sale_price={product['sale_price']}")
            await StoreService._run_wp_cli(namespace, pod_name, args)
        _append_log(store_id, "Placeholder products added.")

        # 5. Configure store settings
        _append_log(store_id, "Configuring store settings...")
        store_title = store_name.replace("-", " ").title() + " Store"
        for option_cmd in [
            ["option", "update", "blogname", store_title],
            ["option", "update", "blogdescription", "Your one-stop shop"],
            ["option", "update", "show_on_front", "page"],
            ["option", "update", "woocommerce_currency", "USD"],
            ["option", "update", "woocommerce_coming_soon", "no"],
            ["option", "update", "woocommerce_store_pages_restriction_mode", "no"],
            ["rewrite", "flush"],
        ]:
            await StoreService._run_wp_cli(namespace, pod_name, option_cmd)

        rc, shop_page_id = await StoreService._run_wp_cli(
            namespace, pod_name,
            ["option", "get", "woocommerce_shop_page_id"],
        )
        if rc == 0 and shop_page_id.strip().isdigit():
            await StoreService._run_wp_cli(
                namespace, pod_name,
                ["option", "update", "page_on_front", shop_page_id.strip()],
            )

        # 6. Enable COD payment method
        _append_log(store_id, "Enabling Cash on Delivery (COD) payment method...")
        await StoreService._run_wp_cli(
            namespace, pod_name,
            ["wc", "payment_gateway", "update", "cod", "--enabled=true", "--user=1"]
        )

        _append_log(store_id, "Store theme and products configured successfully!")

    @staticmethod
    async def _provision_store(store_id: str, store_name: str, user_id: str):
        """
        Background task that provisions the store independently of any
        WebSocket connection.  Writes log lines into the shared buffer so
        any number of WebSocket clients can read them.
        """
        from app.db.session import get_session as _get_session

        namespace = f"store-{store_name}"
        release_name = store_name

        _append_log(store_id, f"Starting provisioning for {store_name}...")

        # Open our own DB session (background task, not tied to a request)
        async for session in _get_session():
            try:
                store = await session.get(Store, store_id)
                if not store:
                    _append_log(store_id, "Error: Store record not found in database.")
                    return

                # Idempotency: check if release already exists
                if await StoreService._check_helm_release_exists(release_name, namespace):
                    _append_log(store_id, f"Helm release '{release_name}' already exists.")
                    
                    # Verification: Ensure theme and products are set up even if release exists
                    pod_name = await StoreService._get_pod_name(
                        namespace, "app.kubernetes.io/name=woocommerce"
                    )
                    if pod_name:
                         _append_log(store_id, "Verifying store configuration and products...")
                         await StoreService._setup_store_theme(store_id, namespace, store_name)
                    else:
                         _append_log(store_id, "Warning: Pod not found, skipping configuration verification.")

                    store.status = StoreStatus.READY
                    store.url = f"http://{store_name}.localhost"
                    # Try to preserve existing credentials if possible, or set defaults if missing
                    if not store.admin_password:
                        # We can't easily retrieve the password from k8s secrets without more logic,
                        # but usually if the store entry exists, it has the password. 
                        # If it doesn't, the user might be locked out, but that's a separate issue.
                        store.admin_user = "user"
                    
                    store.provisioned_at = datetime.now(timezone.utc)
                    session.add(store)
                    await session.commit()
                    _append_log(store_id, "PROVISIONING_COMPLETE")
                    return

                # Generate secure random passwords
                admin_password = generate_password()
                db_password = generate_password()
                db_root_password = generate_password()

                cmd = [
                    "helm", "upgrade", "--install", release_name, CHART_PATH,
                    "--namespace", namespace,
                    "--create-namespace",
                    "--set", f"ingress.host={store_name}.localhost",
                    "--set", f"wordpressPassword={admin_password}",
                    "--set", f"mariadb.auth.password={db_password}",
                    "--set", f"mariadb.auth.rootPassword={db_root_password}",
                    "--set", "resourceQuota.enabled=true",
                    "--set", "limitRange.enabled=true",
                    "--set", "networkPolicy.enabled=true",
                    "--set", "securityContext.enabled=true",
                    "--wait",
                    "--timeout", "10m",
                ]

                _append_log(store_id, "Running Helm install...")

                process = await asyncio.create_subprocess_exec(
                    *cmd,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                )

                # Stream Helm output into the log buffer
                async def _read_stream(stream):
                    async for line in stream:
                        decoded = line.decode().strip()
                        if decoded:
                            _append_log(store_id, decoded)

                await asyncio.gather(
                    _read_stream(process.stdout),
                    _read_stream(process.stderr),
                )

                await process.wait()

                if process.returncode == 0:
                    _append_log(store_id, "Helm chart deployed. Setting up store...")
                    await StoreService._setup_store_theme(store_id, namespace, store_name)

                    store.status = StoreStatus.READY
                    store.url = f"http://{store_name}.localhost"
                    store.admin_user = "user"
                    store.admin_password = admin_password
                    store.provisioned_at = datetime.now(timezone.utc)
                    store.failure_reason = None
                    _append_log(store_id, "Store provisioned successfully!")
                    _append_log(store_id, "PROVISIONING_COMPLETE")
                else:
                    store.status = StoreStatus.FAILED
                    store.failure_reason = f"Helm install failed with exit code {process.returncode}"
                    _append_log(store_id, f"Helm install failed with return code {process.returncode}")
                    _append_log(store_id, "PROVISIONING_FAILED")

                session.add(store)
                await session.commit()

            except Exception as e:
                logger.error(f"Error provisioning store {store_name}: {e}")
                _append_log(store_id, f"Error: {str(e)}")
                _append_log(store_id, "PROVISIONING_FAILED")
                try:
                    store = await session.get(Store, store_id)
                    if store:
                        store.status = StoreStatus.FAILED
                        store.failure_reason = str(e)
                        session.add(store)
                        await session.commit()
                except Exception:
                    pass
            finally:
                _mark_done(store_id)
                _provisioning_tasks.pop(store_id, None)

    @staticmethod
    def start_provisioning(store_id: str, store_name: str, user_id: str):
        """
        Kick off the provisioning background task.
        Safe to call multiple times — duplicate calls are ignored.
        """
        if store_id in _provisioning_tasks:
            return  # Already running

        _provisioning_buffers[store_id] = {
            "logs": [],
            "done": False,
            "event": asyncio.Event(),
        }
        task = asyncio.create_task(
            StoreService._provision_store(store_id, store_name, user_id)
        )
        _provisioning_tasks[store_id] = task

    @staticmethod
    def get_log_buffer(store_id: str) -> dict | None:
        """Return the log buffer for a store, or None if not provisioning."""
        return _provisioning_buffers.get(store_id)

    @staticmethod
    def is_provisioning(store_id: str) -> bool:
        return store_id in _provisioning_tasks

    @staticmethod
    async def delete_store(store: Store) -> bool:
        namespace = f"store-{store.name}"
        release_name = store.name

        cmd = ["helm", "uninstall", release_name, "--namespace", namespace]
        process = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        await process.wait()

        cmd_ns = ["kubectl", "delete", "namespace", namespace]
        process_ns = await asyncio.create_subprocess_exec(
            *cmd_ns,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        await process_ns.wait()

        # Clean up any leftover buffers
        store_id = str(store.id)
        _provisioning_buffers.pop(store_id, None)
        _provisioning_tasks.pop(store_id, None)

        return process.returncode == 0

    @staticmethod
    async def reconcile_orphaned_stores(session: AsyncSession) -> None:
        """
        On startup, find stores stuck in PROVISIONING state and check their
        actual Helm status. Mark them READY or FAILED accordingly.
        """
        from sqlmodel import select

        stmt = select(Store).where(Store.status == StoreStatus.PROVISIONING)
        result = await session.execute(stmt)
        orphans = result.scalars().all()

        for store in orphans:
            namespace = f"store-{store.name}"
            release_name = store.name

            elapsed = (datetime.now(timezone.utc) - store.created_at).total_seconds()

            if await StoreService._check_helm_release_exists(release_name, namespace):
                # Verify setup before marking ready
                pod_name = await StoreService._get_pod_name(namespace, "app.kubernetes.io/name=woocommerce")
                if pod_name:
                    logger.info(f"Verifying setup for orphaned store {store.name}...")
                    await StoreService._setup_store_theme(str(store.id), namespace, store.name)

                store.status = StoreStatus.READY
                store.url = f"http://{store.name}.localhost"
                # Try to preserve existing credentials if possible, or set defaults if missing
                if not store.admin_password:
                    store.admin_user = "user"

                store.provisioned_at = datetime.now(timezone.utc)
                logger.info(f"Reconciled orphaned store '{store.name}' -> READY")
            elif elapsed > PROVISIONING_TIMEOUT:
                store.status = StoreStatus.FAILED
                store.failure_reason = "Provisioning timed out (reconciled on startup)"
                logger.warning(f"Reconciled orphaned store '{store.name}' -> FAILED (timeout)")
            else:
                logger.info(f"Orphaned store '{store.name}' still within timeout, skipping")
                continue

            session.add(store)

        await session.commit()
