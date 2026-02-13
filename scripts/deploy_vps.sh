#!/bin/bash
set -e

# Colors for output
GREEN='\033[0;32m'
BLUE='\033[0;34m'
RED='\033[0;31m'
NC='\033[0m' # No Color

echo -e "${BLUE}=== Starting Urumi Free VPS Deployment (Oracle Cloud ARM Recommended) ===${NC}"

# 1. Update System
echo -e "${GREEN}[1/8] Updating system packages...${NC}"
sudo apt-get update && sudo apt-get upgrade -y
sudo apt-get install -y curl git unzip build-essential libpq-dev

# 2. Install Docker (for Core App DB)
echo -e "${GREEN}[2/8] Installing Docker...${NC}"
if ! command -v docker &> /dev/null; then
    curl -fsSL https://get.docker.com -o get-docker.sh
    sudo sh get-docker.sh
    sudo usermod -aG docker $USER
    echo "Docker installed. Please log out and back in after this script completes."
else
    echo "Docker already installed."
fi

# 3. Install k3s (for Store Clusters)
echo -e "${GREEN}[3/8] Installing k3s (Kubernetes)...${NC}"
if ! command -v k3s &> /dev/null; then
    curl -sfL https://get.k3s.io | sh -
    mkdir -p ~/.kube
    sudo cp /etc/rancher/k3s/k3s.yaml ~/.kube/config
    sudo chown $USER:$USER ~/.kube/config
    export KUBECONFIG=~/.kube/config
    echo "export KUBECONFIG=~/.kube/config" >> ~/.bashrc
else
    echo "k3s already installed."
fi

# 4. Install Helm
echo -e "${GREEN}[4/8] Installing Helm...${NC}"
if ! command -v helm &> /dev/null; then
    curl https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 | bash
else
    echo "Helm already installed."
fi

# 5. Install UV (Python Manager)
echo -e "${GREEN}[5/8] Installing UV (Python)...${NC}"
curl -LsSf https://astral.sh/uv/install.sh | sh
source $HOME/.cargo/env

# 6. Install Node.js & PNPM
echo -e "${GREEN}[6/8] Installing Node.js & PNPM...${NC}"
if ! command -v node &> /dev/null; then
    curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
    sudo apt-get install -y nodejs
fi
if ! command -v pnpm &> /dev/null; then
    sudo npm install -g pnpm pm2
fi

# 7. Setup Project
echo -e "${GREEN}[7/8] Setting up Project...${NC}"
# Get Public IP
PUBLIC_IP=$(curl -s ifconfig.me)
echo "Detected Public IP: $PUBLIC_IP"
DOMAIN="${PUBLIC_IP}.nip.io"

# Create .env for backend if not exists
if [ ! -f backend/.env ]; then
    echo "Creating backend/.env..."
    cat > backend/.env <<EOF
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/app
SECRET_KEY=$(openssl rand -hex 32)
# Use nip.io for free wildcard domain
DOMAIN_SUFFIX=${DOMAIN} 
EOF
fi

# Start Postgres
echo "Starting PostgreSQL..."
docker compose up -d db
sleep 5 # Wait for DB

# Helper: Create DB tables
echo "Running migrations..."
docker exec $(docker compose ps -q db) psql -U postgres -d app -c "CREATE TYPE storestatus AS ENUM ('PROVISIONING', 'READY', 'FAILED');" || true
docker exec $(docker compose ps -q db) psql -U postgres -d app -c "CREATE TABLE IF NOT EXISTS store (id UUID PRIMARY KEY, name TEXT NOT NULL, status storestatus NOT NULL DEFAULT 'PROVISIONING', url TEXT, admin_user TEXT, admin_password TEXT, created_at TIMESTAMPTZ DEFAULT NOW(), provisioned_at TIMESTAMPTZ, failure_reason TEXT, user_id TEXT NOT NULL);" || true
docker exec $(docker compose ps -q db) psql -U postgres -d app -c "CREATE TYPE auditaction AS ENUM ('STORE_CREATE', 'STORE_DELETE', 'STORE_PROVISION_SUCCESS', 'STORE_PROVISION_FAILED');" || true
docker exec $(docker compose ps -q db) psql -U postgres -d app -c "CREATE TABLE IF NOT EXISTS audit_log (id UUID PRIMARY KEY, user_id TEXT NOT NULL, action auditaction NOT NULL, store_id UUID, store_name TEXT, detail TEXT, created_at TIMESTAMPTZ DEFAULT NOW());" || true
docker exec $(docker compose ps -q db) psql -U postgres -d app -c "CREATE INDEX IF NOT EXISTS idx_audit_log_user_id ON audit_log(user_id);" || true

# 8. Start Services with PM2
echo -e "${GREEN}[8/8] Starting Services with PM2...${NC}"

# Backend
cd backend
uv sync
pm2 start "uv run uvicorn main:app --host 0.0.0.0 --port 8000" --name "urumi-backend"
cd ..

# Frontend
cd frontend
pnpm install
pnpm build
pm2 start "pnpm start" --name "urumi-frontend"
cd ..

pm2 save

echo -e "${BLUE}=== Deployment Complete! ===${NC}"
echo -e "Frontend: http://${PUBLIC_IP}:3000"
echo -e "Backend:  http://${PUBLIC_IP}:8000"
echo -e "Stores will be created at: http://<store-name>.${DOMAIN}"
echo -e "IMPORTANT: Ensure ports 3000, 8000, 80, 443 are open in your VPS Firewall (Ingress Rules)."
