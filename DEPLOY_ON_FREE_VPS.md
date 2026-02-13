# Deploy Urumi on Free VPS (Oracle Cloud Implementation)

This guide provides a comprehensive path to deploy the Urumi Store Orchestrator on a permanently free VPS for $0/month.

## 1. Why Oracle Cloud Free Tier?

Most "Free Tier" VPS (AWS/GCP/Azure) offer only 1 vCPU and 1GB RAM, which is **not enough** to run a Kubernetes cluster + PostgreSQL + Apps.

**Oracle Cloud Free Tier ("Always Free")** offers:

- **ARM Ampere Instances**: Up to **4 OCPUs** and **24 GB RAM**.
- This is powerful enough to run a production-grade Kubernetes (k3s) cluster for this project.

---

## 2. Infrastructure Setup

1.  **Sign Up**: Create an account at [cloud.oracle.com](https://cloud.oracle.com/).
2.  **Create VM**:
    - **Dashboard** -> **Compute** -> **Instances** -> **Create Instance**.
    - **Image**: Canonical Ubuntu 22.04 or 24.04.
    - **Shape**: Select **Ampere** (VM.Standard.A1.Flex).
    - **OCPUs**: 4 (or 2 if 4 unavailable in region).
    - **Memory**: 24 GB (or 12 GB).
    - **SSH Keys**: Generate and save your key pair.
3.  **Networking (Crucial)**:
    - By default, Oracle blocks most ports.
    - Go to **Subnet** -> **Security Lists** -> **Default Security List**.
    - Add **Ingress Rule**:
      - **Source CIDR**: `0.0.0.0/0`
      - **Destination Port Range**: `80, 443, 6443, 3000, 8000`
      - **Protocols**: TCP.
    - Also, on the VM itself (after SSH-ing):
      ```bash
      sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
      sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
      sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 6443 -j ACCEPT
      sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 3000 -j ACCEPT
      sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 8000 -j ACCEPT
      sudo netfilter-persistent save
      ```

---

## 3. Deployment Steps

### A. Connect to VPS

```bash
ssh -i /path/to/private.key ubuntu@<PUBLIC_IP>
```

### B. Automating Installation

We have provided a script to automate the entire setup.

1.  **Clone Repo**:

    ```bash
    git clone https://github.com/Start-End-learning/assignment-urumi.git
    cd assignment-urumi
    ```

2.  **Run Deploy Script**:

    ```bash
    chmod +x scripts/deploy_vps.sh
    ./scripts/deploy_vps.sh
    ```

    **What this script does:**
    - Updates system & packages.
    - Installs **Docker** (for Postgres DB).
    - Installs **k3s** (Lightweight Kubernetes).
    - Installs **Helm** (Package Manager).
    - Installs **Python (uv)** & **Node.js (pnpm)**.
    - Sets up `.env` with a free wildcard domain (`<IP>.nip.io`).
    - Starts the App using **PM2** (Process Manager).

### C. Post-Install Checks

Once the script finishes:

1.  **Frontend**: Visit `http://<PUBLIC_IP>:3000`
2.  **Backend**: `http://<PUBLIC_IP>:8000`
3.  **Database**: Running via Docker Compose (`docker ps`).
4.  **Cluster**: Confirm k3s is ready:
    ```bash
    sudo kubectl get nodes
    ```

---

## 4. How the "Free Domain" Works

The script configures the system to use `nip.io`.

- If your IP is `123.45.67.89`, your base domain becomes `123.45.67.89.nip.io`.
- When you create a store named `myshop`, the URL becomes:
  `http://myshop.123.45.67.89.nip.io`
- This resolves automatically to your VPS IP without buying a domain.

---

## 5. Troubleshooting

- **"Site can't be reached"**: Check Oracle Cloud Security List firewall rules AND the Ubuntu internal `iptables`.
- **"Store provisioning stuck"**:
  - Run `kubectl get pods -A` to see if pods are pending (resource issues).
  - Use `kubectl describe pod <pod-name>` for details.

## 6. Accessing Logs

- **Backend Logs**: `pm2 logs urumi-backend`
- **Frontend Logs**: `pm2 logs urumi-frontend`
