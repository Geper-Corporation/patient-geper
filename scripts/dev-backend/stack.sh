#!/usr/bin/env bash
# A disposable GEPER backend for development and testing: PostgreSQL held in memory plus the real clinical.app.
# It uses its own containers, network and port (8765). It never touches any other container or volume.
#
#   ./stack.sh up       build, start an EMPTY database, seed synthetic data, start the API
#   ./stack.sh api [n]  restart only the API (clears the in-memory login throttle); n = login attempts per minute
#   ./stack.sh booking  (re)start only the appointment service, port API+200; the database and API are left as they are
#   ./stack.sh soma     (re)start only SOMA, port API+300; needs Ollama with soma-1 on this computer
#   ./stack.sh down     remove the containers and network this script created
#
# GEPER_DEV_NAME, GEPER_DEV_API_PORT and GEPER_DEV_STATE start a SECOND stack beside the first, leaving the first as it is.
# GEPER_BACKEND_DIR points at a checkout of Geper-Corporation/GEPER (default: ../GEPER beside this repository).
set -euo pipefail
export MSYS_NO_PATHCONV=1

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
BACKEND="$(cd "${GEPER_BACKEND_DIR:-$REPO/../GEPER}" && pwd)"
NAME="${GEPER_DEV_NAME:-geper-patient-dev}"
NET="$NAME"
DB="$NAME-db"
API="$NAME-api"
IMAGE="$NAME"
STATE="$REPO/${GEPER_DEV_STATE:-.dev-stack}"
PORT="${GEPER_DEV_API_PORT:-8765}"
DIRECTORY="$NAME-directory"
DIRECTORY_PORT="${GEPER_DEV_DIRECTORY_PORT:-$((PORT + 100))}"
BOOKING="$NAME-booking"
BOOKING_PORT="${GEPER_DEV_BOOKING_PORT:-$((PORT + 200))}"
SOMA="$NAME-soma"
SOMA_PORT="${GEPER_DEV_SOMA_PORT:-$((PORT + 300))}"
# Throw-away values for a database that lives in memory and is reachable only on the private network above.
DB_IMAGE="${GEPER_DEV_DB_IMAGE:-pgvector/pgvector:0.8.7-pg16-bookworm@sha256:484e838076e04939d27d3e176e91c86eea96236126023be8d3059761122e579f}"
PG_PASSWORD=disposable_dev_only
ROLE_PASSWORD=disposable_dev_only_role

# Docker on Windows wants a Windows path for mounts and build contexts.
hostpath() { if command -v cygpath >/dev/null; then cygpath -m "$1"; else printf '%s' "$1"; fi; }

# "Continue with Google / Microsoft": the keys live in a private file in your home folder, never in this repository.
# Without the file the buttons are simply not shown. See docs/GOOGLE_MICROSOFT_SIGN_IN.md.
SIGNIN_ENV="${GEPER_SIGNIN_ENV:-$HOME/.portal_signin.env}"

start_api() {
  docker rm -f "$API" >/dev/null 2>&1 || true
  local signin=()
  if [ -f "$SIGNIN_ENV" ]; then signin=(--env-file "$(hostpath "$SIGNIN_ENV")"); fi
  docker run -d --name "$API" --network "$NET" -p "127.0.0.1:$PORT:8000" ${signin[@]+"${signin[@]}"} \
    -v "$(hostpath "$BACKEND"):/src:ro" -e PYTHONPATH=/src -e PYTHONDONTWRITEBYTECODE=1 \
    -v "$(hostpath "$HERE"):/devbackend:ro" -v "$(hostpath "$STATE"):/state:ro" -e GEPER_DEV_SEED=disposable \
    -e CLINICAL_WEB_DSN="postgresql://clinical_web:$ROLE_PASSWORD@db:5432/clinical" \
    -e CLINICAL_AUTH_DSN="postgresql://clinical_auth:$ROLE_PASSWORD@db:5432/clinical" \
    -e CLINICAL_LOGIN_MAX_ATTEMPTS_PER_WINDOW="${1:-500}"     -e CLINICAL_DEPLOYMENT_ENVIRONMENT=development -e CLINICAL_PATIENT_REPORT_ALLOW_SYNTHETIC_DATA=1 -e CLINICAL_DB_TLS=off -e CLINICAL_PATIENT_SUMMARY_ENABLED=1 \
    "$IMAGE" python /devbackend/api.py >/dev/null
  for _ in $(seq 1 60); do
    curl -fsS -o /dev/null "http://127.0.0.1:$PORT/healthz" 2>/dev/null && { echo "API ready on http://127.0.0.1:$PORT"; return; }
    sleep 1
  done
  docker logs --tail 40 "$API"; return 1
}

start_directory() {
  docker rm -f "$DIRECTORY" >/dev/null 2>&1 || true
  docker run -d --name "$DIRECTORY" --network "$NET" -p "127.0.0.1:$DIRECTORY_PORT:8000" \
    -v "$(hostpath "$BACKEND"):/src:ro" -e PYTHONPATH=/src -e PYTHONDONTWRITEBYTECODE=1 \
    -e CLINICAL_DIRECTORY_DSN="postgresql://clinical_directory:$ROLE_PASSWORD@db:5432/clinical" \
    -e CLINICAL_DEPLOYMENT_ENVIRONMENT=development -e CLINICAL_PATIENT_REPORT_ALLOW_SYNTHETIC_DATA=1 -e CLINICAL_DB_TLS=off \
    "$IMAGE" python -m uvicorn clinical.directory_app:app --host 0.0.0.0 --port 8000 >/dev/null
  for _ in $(seq 1 60); do
    curl -fsS -o /dev/null "http://127.0.0.1:$DIRECTORY_PORT/readyz" 2>/dev/null && { echo "Directory ready on http://127.0.0.1:$DIRECTORY_PORT"; return; }
    sleep 1
  done
  docker logs --tail 40 "$DIRECTORY"; return 1
}

# The appointment service (booking-service/). Bookings are kept in the stack's state folder, so they survive a restart.
# Hospital notices are written there as files (booking/mail/); nothing is sent anywhere.
start_booking() {
  docker rm -f "$BOOKING" >/dev/null 2>&1 || true
  mkdir -p "$STATE/booking"
  docker run -d --name "$BOOKING" --network "$NET" -p "127.0.0.1:$BOOKING_PORT:8000" -v "$(hostpath "$STATE/booking"):/data" \
    -v "$(hostpath "$REPO/booking-service"):/booking:ro" -e PYTHONPATH=/booking -e PYTHONDONTWRITEBYTECODE=1 \
    -e BOOKING_DB=/data/booking.db -e BOOKING_MAIL_DIR=/data/mail -e BOOKING_DIRECTORY_URL="http://$DIRECTORY:8000" -e BOOKING_ENVIRONMENT=development \
    "$IMAGE" python -m uvicorn booking.app:from_environment --factory --host 0.0.0.0 --port 8000 >/dev/null
  for _ in $(seq 1 60); do
    if curl -fsS -o /dev/null "http://127.0.0.1:$BOOKING_PORT/readyz" 2>/dev/null; then
      docker exec "$BOOKING" python -m booking.admin synthetic-hours
      echo "Booking ready on http://127.0.0.1:$BOOKING_PORT"; return
    fi
    sleep 1
  done
  docker logs --tail 40 "$BOOKING"; return 1
}

# SOMA (soma-service/): the model runs in Ollama on this computer; this container only checks the session and asks it.
# Not part of "up": the model needs most of the machine's memory.
start_soma() {
  docker rm -f "$SOMA" >/dev/null 2>&1 || true
  docker run -d --name "$SOMA" --network "$NET" -p "127.0.0.1:$SOMA_PORT:8000"     -v "$(hostpath "$REPO/soma-service"):/soma-service:ro" -e PYTHONPATH=/soma-service -e PYTHONDONTWRITEBYTECODE=1     -e SOMA_PORTAL_API_URL="http://$API:8000" -e SOMA_OLLAMA_URL="${SOMA_OLLAMA_URL:-http://host.docker.internal:11434}" -e SOMA_ENVIRONMENT=development     "$IMAGE" python -m uvicorn soma.app:from_environment --factory --host 0.0.0.0 --port 8000 >/dev/null
  for _ in $(seq 1 60); do
    curl -fsS -o /dev/null "http://127.0.0.1:$SOMA_PORT/readyz" 2>/dev/null && { echo "SOMA ready on http://127.0.0.1:$SOMA_PORT"; return; }
    sleep 1
  done
  docker logs --tail 40 "$SOMA"; return 1
}

down() {
  docker rm -f "$API" "$DB" "$DIRECTORY" "$BOOKING" "$SOMA" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
}

case "${1:-}" in
  up)
    down
    docker build -q -t "$IMAGE" -f "$(hostpath "$HERE/Dockerfile")" "$(hostpath "$BACKEND/clinical")" >/dev/null
    docker network create "$NET" >/dev/null
    # pgvector, not plain postgres: the backend's schema begins with CREATE EXTENSION vector, so a stock postgres:16
    # image fails at the first statement with 'extension "vector" is not available'. Digest-pinned, as the repository
    # pins its other images.
    docker run -d --name "$DB" --network "$NET" --network-alias db --tmpfs /var/lib/postgresql/data \
      -e POSTGRES_PASSWORD="$PG_PASSWORD" -e POSTGRES_DB=clinical "$DB_IMAGE" >/dev/null
    for _ in $(seq 1 60); do docker exec "$DB" pg_isready -h 127.0.0.1 -q && break; sleep 1; done
    mkdir -p "$STATE"
    docker run --rm --network "$NET" -v "$(hostpath "$BACKEND"):/src:ro" -v "$(hostpath "$HERE"):/seed:ro" -v "$(hostpath "$STATE"):/state" \
      -e PYTHONPATH=/src -e PYTHONDONTWRITEBYTECODE=1 -e GEPER_DEV_SEED=disposable -e CLINICAL_TENANT_MODE=legacy \
      -e SEED_DSN="postgresql://postgres:$PG_PASSWORD@db:5432/clinical" -e SEED_ROLE_PASSWORD="$ROLE_PASSWORD" -e SEED_TEST_PASSWORD="$(cat "$(dirname "$0")/../../.dev-stack-test-password")" \
      "$IMAGE" python /seed/seed.py > "$STATE/seed.json"
    start_api
    start_directory
    start_booking
    ;;
  api) start_api "${2:-500}" ;;
  booking) start_booking ;;
  soma) start_soma ;;
  down) down ;;
  *) echo "usage: $0 up | api [attempts-per-minute] | booking | soma | down" >&2; exit 2 ;;
esac
