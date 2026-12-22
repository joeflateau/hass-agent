#!/bin/bash

# macOS Home Assistant Agent - Remote Installation Script
# Downloads and installs the latest release from GitHub

set -e

# Set up logging and nohup for long-running install
exec > >(tee /tmp/hass-agent.install.log) 2>&1

REPO="__GITHUB_REPOSITORY__"  # Will be replaced during release
RELEASE_VERSION="__VERSION__" # Will be replaced during release
STANDARD_MACOS_MIN="__STANDARD_MACOS_MIN__"
LEGACY_MACOS_MIN="__LEGACY_MACOS_MIN__"
LEGACY_ARCHIVE_SUFFIX="__LEGACY_ARCHIVE_SUFFIX__"
SIGNING_REQUIREMENT='__SIGNING_REQUIREMENT__'

# Error if placeholders were not replaced during build process
if [[ "$REPO" == "__GITHUB_REPOSITORY__" ]]; then
  echo "❌ Error: Repository placeholder was not replaced during build process"
  exit 1
fi

if [[ "$RELEASE_VERSION" == "__VERSION__" ]]; then
  echo "❌ Error: Version placeholder was not replaced during build process"
  exit 1
fi

if [[ "$SIGNING_REQUIREMENT" == "__SIGNING_REQUIREMENT__" ]]; then
  echo "❌ Error: Signing placeholder was not replaced during build process"
  exit 1
fi

INSTALL_DIR="$HOME/.local/bin"
SERVICE_NAME="com.homeassistant.agent"
LAUNCH_AGENTS_DIR="$HOME/Library/LaunchAgents"
PLIST_PATH="$LAUNCH_AGENTS_DIR/$SERVICE_NAME.plist"
INSTALLED_VERSION="${INSTALLED_VERSION:-unknown}"

# Detect if this is an upgrade (binary already exists)
IS_UPGRADE=false
if [[ -f "$INSTALL_DIR/hass-agent" ]]; then
  IS_UPGRADE=true
fi

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

if [[ "$IS_UPGRADE" == "true" ]]; then
  echo -e "${BLUE}🔄 macOS Home Assistant Agent Upgrader${NC}"
else
  echo -e "${BLUE}🏠 macOS Home Assistant Agent Installer${NC}"
fi
echo ""

# Function to print colored output
log_info() {
  echo -e "${BLUE}ℹ️  $1${NC}"
}

log_success() {
  echo -e "${GREEN}✅ $1${NC}"
}

log_warning() {
  echo -e "${YELLOW}⚠️  $1${NC}"
}

log_error() {
  echo -e "${RED}❌ $1${NC}"
}

# Check if running on macOS
if [[ "$OSTYPE" != "darwin"* ]]; then
  log_error "This agent only supports macOS"
  exit 1
fi

# Check for required tools
if ! command -v curl &>/dev/null; then
  log_error "curl is required but not installed"
  exit 1
fi

if ! command -v tar &>/dev/null; then
  log_error "tar is required but not installed"
  exit 1
fi

# Detect architecture
ARCH=$(uname -m)
case $ARCH in
x86_64)
  ARCH_SUFFIX="-x64"
  ARCH_NAME="Intel (x64)"
  ;;
arm64)
  ARCH_SUFFIX="-arm64"
  ARCH_NAME="Apple Silicon (ARM64)"
  ;;
*)
  log_info "Unknown architecture: $ARCH, using universal binary"
  ARCH_SUFFIX=""
  ARCH_NAME="Universal"
  ;;
esac

log_info "Detected architecture: $ARCH_NAME"

# Choose the runtime before downloading or touching an existing installation.
if ! MACOS_VERSION=$(sw_vers -productVersion) || [[ ! "$MACOS_VERSION" =~ ^([0-9]+)\.([0-9]+)(\.[0-9]+)?$ ]]; then
  log_error "Cannot determine a supported macOS product version"
  exit 1
fi
OS_MAJOR=${BASH_REMATCH[1]}
OS_MINOR=${BASH_REMATCH[2]}
IFS=. read -r STANDARD_MAJOR STANDARD_MINOR <<<"$STANDARD_MACOS_MIN"
IFS=. read -r LEGACY_MAJOR LEGACY_MINOR <<<"$LEGACY_MACOS_MIN"
if [[ ! "$STANDARD_MAJOR" =~ ^[0-9]+$ || ! "$STANDARD_MINOR" =~ ^[0-9]+$ || ! "$LEGACY_MAJOR" =~ ^[0-9]+$ || ! "$LEGACY_MINOR" =~ ^[0-9]+$ || "$LEGACY_ARCHIVE_SUFFIX" != '-legacy' ]]; then
  log_error "Installer runtime profile placeholders were not prepared"
  exit 1
fi
PROFILE_SUFFIX=""
RUNTIME_PROFILE=standard
if ((10#$OS_MAJOR < 10#$STANDARD_MAJOR || (10#$OS_MAJOR == 10#$STANDARD_MAJOR && 10#$OS_MINOR < 10#$STANDARD_MINOR))); then
  if ((10#$OS_MAJOR < 10#$LEGACY_MAJOR || (10#$OS_MAJOR == 10#$LEGACY_MAJOR && 10#$OS_MINOR < 10#$LEGACY_MINOR))); then
    log_error "macOS $MACOS_VERSION is below the oldest supported runtime ($LEGACY_MACOS_MIN)"
    exit 1
  fi
  PROFILE_SUFFIX="$LEGACY_ARCHIVE_SUFFIX"
  RUNTIME_PROFILE=legacy
fi
log_info "Selected $RUNTIME_PROFILE runtime for macOS $MACOS_VERSION"

# Check if we're already running the latest version
if [[ "$INSTALLED_VERSION" != "unknown" && "$INSTALLED_VERSION" == "$RELEASE_VERSION" ]]; then
  log_success "Already running the latest version ($INSTALLED_VERSION)"
  exit 0
fi

# Get latest release info
log_info "Fetching latest release information..."
LATEST_RELEASE=$(curl -s "https://api.github.com/repos/$REPO/releases/latest")

if [[ $? -ne 0 ]]; then
  log_error "Failed to fetch release information"
  exit 1
fi

# Extract version and download URL
VERSION=$(echo "$LATEST_RELEASE" | grep '"tag_name"' | sed -E 's/.*"tag_name": "([^"]+)".*/\1/')

# Try architecture-specific download first, fall back to universal
DOWNLOAD_URL=""
if [[ -n "$ARCH_SUFFIX" ]]; then
  DOWNLOAD_URL=$(echo "$LATEST_RELEASE" | grep "browser_download_url.*macos${PROFILE_SUFFIX}${ARCH_SUFFIX}.tar.gz" | sed -E 's/.*"browser_download_url": "([^"]+)".*/\1/')
fi

# Fall back to universal binary if architecture-specific not found
if [[ -z "$DOWNLOAD_URL" ]]; then
  DOWNLOAD_URL=$(echo "$LATEST_RELEASE" | grep "browser_download_url.*macos${PROFILE_SUFFIX}.tar.gz" | grep -v "macos-arm64\|macos-x64" | sed -E 's/.*"browser_download_url": "([^"]+)".*/\1/')
  ARCH_NAME="Universal"
fi

if [[ -z "$VERSION" || -z "$DOWNLOAD_URL" ]]; then
  log_error "No compatible $RUNTIME_PROFILE release archive for macOS $MACOS_VERSION ($ARCH_NAME); refusing another runtime profile"
  exit 1
fi

log_info "Installing version: $RELEASE_VERSION ($ARCH_NAME)"

# Create install directory
mkdir -p "$INSTALL_DIR"

# Download and extract
log_info "Downloading $VERSION..."
TEMP_DIR=$(mktemp -d)
cd "$TEMP_DIR"

curl -L -o "hass-agent.tar.gz" "$DOWNLOAD_URL"

if [[ $? -ne 0 ]]; then
  log_error "Failed to download release"
  rm -rf "$TEMP_DIR"
  exit 1
fi

log_info "Extracting archive..."
tar -xzf "hass-agent.tar.gz"

# Verify the exact staged executable and both embedded native runtimes before
# touching the old binary, configuration or service. No lock, signals, GUI
# metadata read or playback is performed here.
NEXT_BINARY="$INSTALL_DIR/.hass-agent.install.$$"
trap 'rm -f "$NEXT_BINARY"' EXIT
cp hass-agent "$NEXT_BINARY"
chmod +x "$NEXT_BINARY"
# Same program and team as every other release, so macOS keeps its permissions.
codesign --verify --strict -R "=$SIGNING_REQUIREMENT" "$NEXT_BINARY"
"$NEXT_BINARY" native-runtime-check
"$NEXT_BINARY" media-runtime-check
if [[ -f "$INSTALL_DIR/hass-agent" ]]; then
  cp -p "$INSTALL_DIR/hass-agent" "$INSTALL_DIR/.hass-agent.previous.$$"
  mv -f "$INSTALL_DIR/.hass-agent.previous.$$" "$INSTALL_DIR/hass-agent.previous"
  log_info "Previous executable preserved at $INSTALL_DIR/hass-agent.previous"
fi

# Create config directory
CONFIG_DIR="$HOME/.config/hass-agent"
mkdir -p "$CONFIG_DIR"

# Copy example config if it doesn't exist
if [[ ! -f "$CONFIG_DIR/.env" && -f ".env.example" ]]; then
  log_info "Creating default configuration..."
  cp .env.example "$CONFIG_DIR/.env"
  log_warning "Edit $CONFIG_DIR/.env: MQTT settings, a unique DEVICE_ID, and the correct DEVICE_NAME before relying on HA discovery"
fi

# Create LaunchAgent plist
log_info "Creating launch agent..."
mkdir -p "$LAUNCH_AGENTS_DIR"

cat >"$PLIST_PATH" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>$SERVICE_NAME</string>
    <key>ProgramArguments</key>
    <array>
        <string>$INSTALL_DIR/hass-agent</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>StandardOutPath</key>
    <string>/tmp/hass-agent.log</string>
    <key>StandardErrorPath</key>
    <string>/tmp/hass-agent.error.log</string>
    <key>WorkingDirectory</key>
    <string>$CONFIG_DIR</string>
</dict>
</plist>
EOF

# Stop existing service if running
if launchctl list 2>/dev/null | grep -q "$SERVICE_NAME"; then
  log_info "Stopping existing service..."
  launchctl unload "$PLIST_PATH" 2>/dev/null || true
fi

# Install executable
log_info "Installing executable to $INSTALL_DIR..."
mv -f "$NEXT_BINARY" "$INSTALL_DIR/hass-agent"

# Download fresh Data Dragon data
log_info "Downloading League of Legends Data Dragon data..."
cd "$CONFIG_DIR"
if "$INSTALL_DIR/hass-agent" update-data-dragon; then
  log_success "Data Dragon data downloaded successfully"
else
  log_warning "Failed to download Data Dragon data (will retry at runtime)"
  log_info "Note: LoL status features will have limited functionality without this data"
fi
cd "$TEMP_DIR"

# Load the service
log_info "Starting service..."
launchctl load "$PLIST_PATH"

# Cleanup
rm -rf "$TEMP_DIR"

if [[ "$IS_UPGRADE" == "true" ]]; then
  log_success "Upgrade complete!"
else
  log_success "Installation complete!"
fi
echo ""
log_info "Configuration:"
echo "   📁 Config directory: $CONFIG_DIR"
echo "   ⚙️  Edit settings: $CONFIG_DIR/.env"
echo "   📋 Service plist: $PLIST_PATH"
echo ""
log_info "Logs:"
echo "   📄 Output: /tmp/hass-agent.log"
echo "   🐛 Errors: /tmp/hass-agent.error.log"
echo ""
log_info "Service management:"
echo "   🛑 Stop:    launchctl unload '$PLIST_PATH'"
echo "   ▶️  Start:   launchctl load '$PLIST_PATH'"
echo "   🔄 Restart: launchctl unload '$PLIST_PATH' && launchctl load '$PLIST_PATH'"
echo "   📊 Status:  launchctl list | grep $SERVICE_NAME"
echo "   🎮 Update LoL data: '$INSTALL_DIR/hass-agent update-data-dragon'"
echo ""

# Check if service is running
sleep 2
if launchctl list 2>/dev/null | grep -q "$SERVICE_NAME"; then
  log_success "Service is running!"
else
  log_warning "Service may not have started properly. Check logs for details."
fi

if [[ "$IS_UPGRADE" == "false" ]]; then
  echo ""
  log_info "Next steps:"
  echo "   1. Edit $CONFIG_DIR/.env: MQTT settings, unique DEVICE_ID, correct DEVICE_NAME"
  echo "   2. Restart the service if you made configuration changes"
  echo "   3. Check Home Assistant for new device entities"
  echo "   4. Update LoL data anytime with: $INSTALL_DIR/hass-agent update-data-dragon"
fi
