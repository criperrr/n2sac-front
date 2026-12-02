#!/usr/bin/env bash
# =============================================================================
# dev-android-vm.sh — Idempotent Low-End Android Emulator Helper for n²sac
# =============================================================================
# Reuses an already-running emulator or boots the low-end `small_phone` AVD
# (`-cores 2 -memory 2048 -no-window -no-audio -no-boot-anim -gpu swiftshader_indirect`),
# waits for `sys.boot_completed=1`, forces screen awake (`stayon true`, wakeup,
# dismiss-keyguard), optionally installs `app-debug.apk`, and verifies WebView
# CDP port forwarding (`tcp:9222`).
#
# Usage:
#   ./scripts/dev-android-vm.sh [options]
#
# Options:
#   --avd <name>       AVD name to boot if no emulator is running (default: small_phone)
#   --cdp-port <port>  Local TCP port for WebView CDP forward (default: 9222)
#   --install          Install app-debug.apk via dev-android-install.sh --no-build
#   --launch           Launch com.cti.n2sac after ensuring VM is ready
#   --print-serial     Print only the ready emulator serial to stdout (logs go to stderr)
#   -h, --help         Show this help
# =============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FRONT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
APP_ID="com.cti.n2sac"
AVD_NAME="small_phone"
CDP_PORT=9222
DO_INSTALL=0
DO_LAUNCH=0
PRINT_SERIAL_ONLY=0
BOOT_TIMEOUT_SECS=150

while [[ $# -gt 0 ]]; do
  case "$1" in
    --avd)           AVD_NAME="${2:-small_phone}"; shift 2 ;;
    --cdp-port)      CDP_PORT="${2:-9222}"; shift 2 ;;
    --install)       DO_INSTALL=1; shift ;;
    --launch)        DO_LAUNCH=1; shift ;;
    --print-serial)  PRINT_SERIAL_ONLY=1; shift ;;
    -h|--help)
      sed -n '2,23p' "$0"
      exit 0
      ;;
    *)
      echo "[ERROR] Unknown option: $1" >&2
      exit 2
      ;;
  esac
done

log() {
  if [[ "$PRINT_SERIAL_ONLY" -eq 1 ]]; then
    echo "$*" >&2
  else
    echo "$*"
  fi
}

find_adb() {
  if command -v adb >/dev/null 2>&1; then
    command -v adb
  elif [[ -n "${ANDROID_HOME:-}" && -x "$ANDROID_HOME/platform-tools/adb" ]]; then
    echo "$ANDROID_HOME/platform-tools/adb"
  elif [[ -x "$HOME/.android/sdk/platform-tools/adb" ]]; then
    echo "$HOME/.android/sdk/platform-tools/adb"
  else
    echo "[ERROR] adb binary not found" >&2
    exit 1
  fi
}

find_emulator() {
  if command -v emulator >/dev/null 2>&1; then
    command -v emulator
  elif [[ -n "${ANDROID_HOME:-}" && -x "$ANDROID_HOME/emulator/emulator" ]]; then
    echo "$ANDROID_HOME/emulator/emulator"
  elif [[ -x "$HOME/.android/sdk/emulator/emulator" ]]; then
    echo "$HOME/.android/sdk/emulator/emulator"
  else
    echo "[ERROR] Android emulator binary not found in PATH, ANDROID_HOME, or ~/.android/sdk/emulator" >&2
    exit 1
  fi
}

ADB="$(find_adb)"

# 1. Reuse existing running emulator if online
pick_running_emulator() {
  "$ADB" devices | awk 'NR>1 && $1 ~ /^emulator-/ && $2=="device" {print $1; exit}'
}

SERIAL="$(pick_running_emulator || true)"

if [[ -n "$SERIAL" ]]; then
  log "[VM] Reusing running emulator: $SERIAL"
else
  EMULATOR_BIN="$(find_emulator)"
  LOG_DIR="$FRONT_DIR/.agents/reports"
  mkdir -p "$LOG_DIR"
  EMU_LOG="$LOG_DIR/emulator-${AVD_NAME}.log"
  log "[VM] Starting low-end AVD '$AVD_NAME' (2 cores, 2048MB RAM, headless swiftshader_indirect)..."
  nohup "$EMULATOR_BIN" \
    -avd "$AVD_NAME" \
    -cores 2 \
    -memory 2048 \
    -no-window \
    -no-audio \
    -no-boot-anim \
    -gpu swiftshader_indirect \
    >"$EMU_LOG" 2>&1 &
  EMU_PID=$!
  log "[VM] Emulator PID=$EMU_PID (log: $EMU_LOG). Waiting for ADB device..."

  DEADLINE=$((SECONDS + BOOT_TIMEOUT_SECS))
  while [[ $SECONDS -lt $DEADLINE ]]; do
    SERIAL="$(pick_running_emulator || true)"
    if [[ -n "$SERIAL" ]]; then
      break
    fi
    sleep 2
  done

  if [[ -z "$SERIAL" ]]; then
    echo "[ERROR] Timed out waiting for emulator ADB device after ${BOOT_TIMEOUT_SECS}s. Check $EMU_LOG" >&2
    exit 1
  fi
fi

# 2. Wait for sys.boot_completed=1
log "[VM] Waiting for sys.boot_completed=1 on $SERIAL..."
DEADLINE=$((SECONDS + BOOT_TIMEOUT_SECS))
BOOTED=""
while [[ $SECONDS -lt $DEADLINE ]]; do
  BOOTED="$("$ADB" -s "$SERIAL" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r\n' || true)"
  if [[ "$BOOTED" == "1" ]]; then
    break
  fi
  sleep 2
done

if [[ "$BOOTED" != "1" ]]; then
  echo "[ERROR] Emulator $SERIAL did not finish booting within ${BOOT_TIMEOUT_SECS}s." >&2
  exit 1
fi

# 3. Keep screen awake, dismiss keyguard & pre-grant POST_NOTIFICATIONS (prevents gfxinfo 0-frames & permission dialog traps)
"$ADB" -s "$SERIAL" shell "svc power stayon true; input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard" >/dev/null 2>&1 || true
"$ADB" -s "$SERIAL" shell "pm grant $APP_ID android.permission.POST_NOTIFICATIONS" >/dev/null 2>&1 || true
log "[VM] Screen awake, keyguard dismissed & POST_NOTIFICATIONS granted on $SERIAL"

# 4. Optional APK install (auto-install if --install passed or package missing)
PKG_INSTALLED="$("$ADB" -s "$SERIAL" shell pm list packages "$APP_ID" 2>/dev/null | tr -d '\r' || true)"
if [[ "$DO_INSTALL" -eq 1 || "$PKG_INSTALLED" != *"package:${APP_ID}"* ]]; then
  if [[ -f "$FRONT_DIR/android/app/build/outputs/apk/debug/app-debug.apk" ]]; then
    log "[VM] Installing debug APK on $SERIAL via dev-android-install.sh --no-build..."
    "$SCRIPT_DIR/dev-android-install.sh" --no-build --no-reverse --serial "$SERIAL" >&2
    DO_LAUNCH=0
  else
    log "[WARN] $APP_ID not installed and app-debug.apk not found; skipping install."
  fi
fi

if [[ "$DO_LAUNCH" -eq 1 ]]; then
  "$ADB" -s "$SERIAL" shell monkey -p "$APP_ID" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1 || true
  sleep 2
fi

# 5. Verify WebView CDP socket & port forwarding
PID="$("$ADB" -s "$SERIAL" shell pidof "$APP_ID" 2>/dev/null | awk '{print $1}' | tr -d '\r' || true)"
if [[ -z "$PID" ]]; then
  "$ADB" -s "$SERIAL" shell monkey -p "$APP_ID" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1 || true
  sleep 2.5
  PID="$("$ADB" -s "$SERIAL" shell pidof "$APP_ID" 2>/dev/null | awk '{print $1}' | tr -d '\r' || true)"
fi

if [[ -n "$PID" ]]; then
  SOCK="$("$ADB" -s "$SERIAL" shell "grep -o 'webview_devtools_remote_${PID}' /proc/net/unix 2>/dev/null | head -n 1" | tr -d '\r\n' || true)"
  if [[ -z "$SOCK" ]]; then
    SOCK="$("$ADB" -s "$SERIAL" shell "grep -oE 'webview_devtools_remote_[0-9]+' /proc/net/unix 2>/dev/null | head -n 1" | tr -d '\r\n' || true)"
  fi
  if [[ -n "$SOCK" ]]; then
    "$ADB" -s "$SERIAL" forward "tcp:${CDP_PORT}" "localabstract:${SOCK}" >/dev/null 2>&1 || true
    log "[VM] WebView CDP forwarded: tcp:${CDP_PORT} -> localabstract:${SOCK}"
  else
    log "[WARN] App PID=$PID running, but no webview_devtools_remote socket found yet."
  fi
else
  log "[WARN] $APP_ID is not running; skipped WebView CDP forward check."
fi

if [[ "$PRINT_SERIAL_ONLY" -eq 1 ]]; then
  echo "$SERIAL"
else
  log "[OK] Low-end VM ready: $SERIAL"
fi
