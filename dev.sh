#!/bin/bash

# Get the directory where the script is stored
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
PID_DIR="$SCRIPT_DIR/.dev_pids_dir"
LOG_DIR="$SCRIPT_DIR/.dev_logs"

# Extract ngrok domain from frontend/.env.local (DEEPGRAM_CALLBACK_URL)
# Example: DEEPGRAM_CALLBACK_URL=https://janiya-slinkier-cursorily.ngrok-free.dev/api/webhooks/deepgram
ENV_FILE="$SCRIPT_DIR/frontend/.env.local"
if [ -f "$ENV_FILE" ]; then
    CALLBACK_URL=$(grep '^DEEPGRAM_CALLBACK_URL=' "$ENV_FILE" | cut -d'=' -f2-)
    # Strip surrounding single or double quotes if present
    CALLBACK_URL=$(echo "$CALLBACK_URL" | sed -E "s/^['\"]//;s/['\"]$//")
    # Extract domain from URL (remove https:// and everything after the domain)
    NGROK_DOMAIN=$(echo "$CALLBACK_URL" | sed -E 's|https?://([^/]+).*|\1|')
fi

# Fallback to environment variable or default if not found
NGROK_DOMAIN="${NGROK_DOMAIN:-${DEEPGRAM_NGROK_DOMAIN:-}}"

setup_dirs() {
    mkdir -p "$LOG_DIR"
    mkdir -p "$PID_DIR"
}

# --- Helper Functions ---

get_pid() {
    local service=$1
    if [ -f "$PID_DIR/$service.pid" ]; then
        cat "$PID_DIR/$service.pid"
    fi
}

save_pid() {
    local service=$1
    local pid=$2
    echo "$pid" > "$PID_DIR/$service.pid"
}

remove_pid() {
    local service=$1
    rm -f "$PID_DIR/$service.pid"
}

# PIDs of the programs serving a port. Not everything connected to it, which
# would include a browser with the app open.
port_servers() {
    command -v lsof >/dev/null || return 0
    lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null
}

# Whether Docker serves this port, so it belongs to the infra/start-local.sh stack.
docker_serves() {
    local pid
    for pid in $(port_servers "$1"); do
        if ps -p "$pid" -o comm= | grep -qi docker; then
            return 0
        fi
    done
    return 1
}

# Stop whatever still serves a port. Never Docker: killing it takes down every
# container, the local database included.
free_port() {
    local port=$1
    local pid
    if docker_serves "$port"; then
        echo "Port $port belongs to the Docker stack, left running. To stop it: infra/stop-local.sh"
        return
    fi
    for pid in $(port_servers "$port"); do
        kill -9 "$pid" 2>/dev/null
    done
}

# --- Service Control Functions ---

start_ngrok() {
    local pid=$(get_pid ngrok)
    if [ -n "$pid" ]; then
        # Verify the process is actually alive
        if kill -0 "$pid" 2>/dev/null; then
            echo "Ngrok is already running (PID: $pid)"
            return
        else
            # Stale PID file, remove it
            echo "Removing stale ngrok PID file..."
            remove_pid ngrok
        fi
    fi
    
    # Validate NGROK_DOMAIN is set
    if [ -z "$NGROK_DOMAIN" ]; then
        echo "Error: NGROK_DOMAIN is not set."
        echo "Please set DEEPGRAM_CALLBACK_URL in frontend/.env.local or export DEEPGRAM_NGROK_DOMAIN."
        return 1
    fi
    
    echo "Starting Ngrok on domain $NGROK_DOMAIN..."
    ngrok http --domain="$NGROK_DOMAIN" 3000 > "$LOG_DIR/ngrok.log" 2>&1 &
    local new_pid=$!
    save_pid ngrok $new_pid
    echo "Ngrok started (PID: $new_pid)"
}

stop_ngrok() {
    local pid=$(get_pid ngrok)
    if [ -n "$pid" ]; then
        if ps -p "$pid" > /dev/null; then
            kill "$pid"
            echo "Killed Ngrok (PID: $pid)"
        fi
        remove_pid ngrok
    fi
    # With the Docker stack up, the tunnel to port 3000 is its own.
    if docker_serves 3000; then
        return
    fi
    # Fallback cleanup
    pkill -f "ngrok http.*$NGROK_DOMAIN" 2>/dev/null || true
    pkill -f "ngrok http.*3000" 2>/dev/null || true
}

start_inngest() {
    local pid=$(get_pid inngest)
    if [ -n "$pid" ]; then
        if kill -0 "$pid" 2>/dev/null; then
            echo "Inngest is already running (PID: $pid)"
            return
        else
            echo "Removing stale inngest PID file..."
            remove_pid inngest
        fi
    fi
    
    echo "Starting Inngest..."
    cd "$SCRIPT_DIR/frontend" && npm run inngest > "$LOG_DIR/inngest.log" 2>&1 &
    local new_pid=$!
    save_pid inngest $new_pid
    echo "Inngest started (PID: $new_pid)"
}

stop_inngest() {
    local pid=$(get_pid inngest)
    if [ -n "$pid" ]; then
        if ps -p "$pid" > /dev/null; then
            kill "$pid"
            echo "Killed Inngest (PID: $pid)"
        fi
        remove_pid inngest
    fi
    # Fallback cleanup
    free_port 8288
    pkill -f "inngest-cli" 2>/dev/null || true
}

start_frontend() {
    local pid=$(get_pid frontend)
    if [ -n "$pid" ]; then
        if kill -0 "$pid" 2>/dev/null; then
            echo "Frontend is already running (PID: $pid)"
            return
        else
            echo "Removing stale frontend PID file..."
            remove_pid frontend
        fi
    fi
    
    echo "Starting Frontend..."
    cd "$SCRIPT_DIR/frontend" && npm run dev > "$LOG_DIR/frontend.log" 2>&1 &
    local new_pid=$!
    save_pid frontend $new_pid
    echo "Frontend started (PID: $new_pid)"
}

stop_frontend() {
    local pid=$(get_pid frontend)
    if [ -n "$pid" ]; then
        if ps -p "$pid" > /dev/null; then
            kill "$pid"
            echo "Killed Frontend (PID: $pid)"
        fi
        remove_pid frontend
    fi
    # Fallback cleanup
    free_port 3000
}

start_all() {
    setup_dirs
    start_ngrok
    start_inngest
    start_frontend
    echo "-----------------------------------"
    echo "Frontend: http://localhost:3000"
    echo "Inngest:  http://localhost:8288"
}

stop_all() {
    stop_frontend
    stop_inngest
    stop_ngrok
    echo "Stopped everything ./dev.sh runs."
}

# --- Main Logic ---

SERVICE=$2
VALID_SERVICES="frontend inngest ngrok"

# Validate service name if provided
if [ -n "$SERVICE" ]; then
    if [[ ! " $VALID_SERVICES " =~ " $SERVICE " ]]; then
        echo "Error: Unknown service '$SERVICE'"
        echo "Valid services: $VALID_SERVICES"
        exit 1
    fi
fi

# Both stacks use the same ports, so starting beside Docker's would only fail.
if [ "$1" == "start" ] || [ "$1" == "restart" ]; then
    if docker_serves 3000 || docker_serves 8288; then
        echo "The Docker stack is running on these ports. Stop it first: infra/stop-local.sh"
        exit 1
    fi
fi

case "$1" in
    start)
        setup_dirs
        if [ "$SERVICE" == "frontend" ]; then start_frontend
        elif [ "$SERVICE" == "inngest" ]; then start_inngest
        elif [ "$SERVICE" == "ngrok" ]; then start_ngrok
        elif [ -z "$SERVICE" ]; then start_all
        fi
        ;;
    stop)
        if [ "$SERVICE" == "frontend" ]; then stop_frontend
        elif [ "$SERVICE" == "inngest" ]; then stop_inngest
        elif [ "$SERVICE" == "ngrok" ]; then stop_ngrok
        elif [ -z "$SERVICE" ]; then stop_all
        fi
        ;;
    restart)
        setup_dirs
        if [ "$SERVICE" == "frontend" ]; then 
            stop_frontend
            sleep 1
            start_frontend
        elif [ "$SERVICE" == "inngest" ]; then 
            stop_inngest
            sleep 1
            start_inngest
        elif [ "$SERVICE" == "ngrok" ]; then 
            stop_ngrok
            sleep 1
            start_ngrok
        elif [ -z "$SERVICE" ]; then 
            stop_all
            sleep 2
            start_all
        fi
        ;;
    *)
        echo "Usage: $0 {start|stop|restart} [frontend|inngest|ngrok]"
        exit 1
        ;;
esac
