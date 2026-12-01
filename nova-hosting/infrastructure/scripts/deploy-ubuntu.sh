#!/usr/bin/env bash
set -euo pipefail

# NOVA Public Web Hosting — Hardened Ubuntu/Debian Provisioner
#
# Required env vars:
#   ADMIN_IP   : Trusted administrator IP/CIDR allowed to reach SSH (port 22)
#   CONTROL_IP : Required when ROLE=node-agent (IP/CIDR allowed to reach Agent port)
#
# Optional env vars:
#   ROLE         : control-plane | node-agent (default: control-plane)
#   AGENT_PORT   : TLS port for node-agent (default: 443)
#   DB_CRED_FILE : Output 0600 file for generated MySQL app credentials (default: /root/.nova-db-credentials)

ROLE="${1:-${ROLE:-control-plane}}"
ADMIN_IP="${ADMIN_IP:-}"
CONTROL_IP="${CONTROL_IP:-}"
AGENT_PORT="${AGENT_PORT:-443}"
DB_CRED_FILE="${DB_CRED_FILE:-/root/.nova-db-credentials}"

if [ -z "$ADMIN_IP" ]; then
  echo "ERROR: ADMIN_IP is required (e.g., ADMIN_IP=203.0.113.10 bash deploy-ubuntu.sh control-plane) to lock down SSH." >&2
  exit 1
fi

if [ "$ROLE" != "control-plane" ] && [ "$ROLE" != "node-agent" ]; then
  echo "ERROR: ROLE must be 'control-plane' or 'node-agent' (got '$ROLE')." >&2
  exit 1
fi

if [ "$ROLE" = "node-agent" ] && [ -z "$CONTROL_IP" ]; then
  echo "ERROR: CONTROL_IP is required for role=node-agent so agent port is restricted to the Control Plane." >&2
  exit 1
fi

echo "=== NOVA Hosting Provisioner (role=$ROLE) ==="

export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y nginx mariadb-server chrony php8.2-fpm php8.2-mysql php8.2-curl php8.2-zip php8.2-mbstring php8.2-xml certbot python3-certbot-nginx ufw

# Synchronize system clock via chrony (required for Node Agent +-300s HMAC timestamp window)
systemctl enable --now chrony

# Configure restrictive UFW policy (SSH strictly limited to ADMIN_IP; never expose 3306)
ufw default deny incoming
ufw default allow outgoing
ufw allow from "$ADMIN_IP" to any port 22 proto tcp

if [ "$ROLE" = "control-plane" ]; then
  ufw allow 80/tcp
  ufw allow 443/tcp
else
  ufw allow from "$CONTROL_IP" to any port "$AGENT_PORT" proto tcp
fi

ufw --force enable
ufw status verbose

if [ "$ROLE" = "control-plane" ]; then
  # Enforce MySQL/MariaDB loopback-only bind (127.0.0.1)
  for cnf in /etc/mysql/mariadb.conf.d/50-server.cnf /etc/mysql/mysql.conf.d/mysqld.cnf; do
    if [ -f "$cnf" ]; then
      if grep -qE '^\s*bind-address\s*=' "$cnf"; then
        sed -i -E 's/^\s*bind-address\s*=.*/bind-address = 127.0.0.1/' "$cnf"
      else
        printf '\n[mysqld]\nbind-address = 127.0.0.1\n' >> "$cnf"
      fi
    fi
  done

  systemctl enable --now mariadb || systemctl enable --now mysql
  systemctl restart mariadb || systemctl restart mysql

  # Confirm DB is not exposed on wildcard 0.0.0.0 / ::
  if ss -lnt | grep -E '(:3306\s)' | grep -qvE '127\.0\.0\.1:3306|\[::1\]:3306'; then
    echo "ERROR: MySQL/MariaDB is listening on a non-loopback address! Fix bind-address = 127.0.0.1." >&2
    exit 2
  fi

  # Generate dedicated least-privilege DB user (nova_app@127.0.0.1) without printing secrets
  DB_PASS="$(openssl rand -hex 32)"
  old_umask="$(umask)"
  umask 077
  : > "$DB_CRED_FILE"
  chmod 600 "$DB_CRED_FILE"
  {
    echo "DB_HOST=127.0.0.1"
    echo "DB_PORT=3306"
    echo "DB_NAME=nova_hosting"
    echo "DB_USER=nova_app"
    echo "DB_PASS=${DB_PASS}"
  } > "$DB_CRED_FILE"
  umask "$old_umask"

  mariadb <<SQL
CREATE DATABASE IF NOT EXISTS nova_hosting CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'nova_app'@'127.0.0.1' IDENTIFIED BY '${DB_PASS}';
ALTER USER 'nova_app'@'127.0.0.1' IDENTIFIED BY '${DB_PASS}';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX ON nova_hosting.* TO 'nova_app'@'127.0.0.1';
FLUSH PRIVILEGES;
SQL
  unset DB_PASS
  echo "Created dedicated MySQL user nova_app@127.0.0.1; credentials written strictly to 0600 file: ${DB_CRED_FILE}"
fi

mkdir -p /var/www/tenants
chown -R www-data:www-data /var/www/tenants
chmod 750 /var/www/tenants

systemctl enable nginx php8.2-fpm
systemctl restart nginx php8.2-fpm

echo "Deployment step complete for role: $ROLE"
