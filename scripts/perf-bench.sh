#!/usr/bin/env bash
# =============================================================================
# perf-bench.sh — Single-Command, Token-Saving Android Performance Orchestrator
# =============================================================================
# Combines low-end VM boot (`dev-android-vm.sh`), offline CDP mock fixtures
# (`e2e/fixtures/`), Maestro UI flows (`.maestro/flows/`), and ADB+CDP hardware
# telemetry (`adb_perf_harness.py`) into one command that persists full reports
# + visual parity screenshots to `.agents/reports/<timestamp>/` and prints a
# compact ~20-line SLA pass/fail summary to stdout.
#
# Usage:
#   ./scripts/perf-bench.sh [options]
#
# Options:
#   --flow <name|path>    Maestro flow name (boletim-scroll, monet-stress,
#                         turma-dev, open-settings) or path to a .yaml file
#   --mode <mode>         adb_perf_harness.py mode (idle, cold-start,
#                         state-traversal, stress-scroll, stress-ime,
#                         trim-memory, full-suite, inject-only)
#   --fixture <preset>    Offline mock fixture (boletim-14, monet-30-presets,
#                         turma-dev-20, or .js path; default: auto per flow)
#   --serial <serial>     Pin target ADB serial
#   --vm                  Auto-ensure/reuse low-end small_phone emulator
#   --install             (With --vm) Re-install app-debug.apk (--no-build)
#   --out-dir <dir>       Output directory (default: .agents/reports/<timestamp>)
#   --screenshots         Capture before/after PNGs into <out-dir>/screenshots/
#   --cpu-throttle <N>    CDP CPU throttle multiplier (default: 1)
#   --strict-visibility   Fail if screen is asleep or ViewRootImpl visibility!=0
#   --full-output         Print full Markdown dossier instead of compact SLA summary
#   -h, --help            Show this help
# =============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FRONT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
HARNESS="$FRONT_DIR/.agents/skills/app-performance-pipeline/scripts/adb_perf_harness.py"
MAESTRO_BIN="${MAESTRO_BIN:-/home/criper/.maestro/bin/maestro}"

FLOW=""
MODE=""
FIXTURE=""
SERIAL="${ADB_SERIAL:-}"
USE_VM=0
DO_INSTALL=0
OUT_DIR=""
SCREENSHOTS=0
CPU_THROTTLE=1
STRICT_VISIBILITY=0
FULL_OUTPUT=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --flow)              FLOW="${2:-}"; shift 2 ;;
    --mode)              MODE="${2:-}"; shift 2 ;;
    --fixture)           FIXTURE="${2:-}"; shift 2 ;;
    --serial)            SERIAL="${2:-}"; shift 2 ;;
    --vm)                USE_VM=1; shift ;;
    --install)           DO_INSTALL=1; shift ;;
    --out-dir)           OUT_DIR="${2:-}"; shift 2 ;;
    --screenshots)       SCREENSHOTS=1; shift ;;
    --cpu-throttle)      CPU_THROTTLE="${2:-1}"; shift 2 ;;
    --strict-visibility) STRICT_VISIBILITY=1; shift ;;
    --full-output)       FULL_OUTPUT=1; shift ;;
    -h|--help)
      sed -n '2,32p' "$0"
      exit 0
      ;;
    *)
      echo "[ERROR] Unknown option: $1" >&2
      exit 2
      ;;
  esac
done

if [[ -z "$FLOW" && -z "$MODE" ]]; then
  MODE="stress-scroll"
fi

if [[ -n "$FLOW" && -n "$MODE" ]]; then
  echo "[ERROR] Specify either --flow OR --mode, not both." >&2
  exit 2
fi

# 1. Ensure low-end VM if requested
if [[ "$USE_VM" -eq 1 ]]; then
  VM_ARGS=(--print-serial)
  if [[ "$DO_INSTALL" -eq 1 ]]; then
    VM_ARGS+=(--install)
  fi
  SERIAL="$("$SCRIPT_DIR/dev-android-vm.sh" "${VM_ARGS[@]}")"
fi

# 2. Resolve output directory under front/.agents/reports/<timestamp>
if [[ -z "$OUT_DIR" ]]; then
  TS="$(date +%Y%m%d-%H%M%S)"
  OUT_DIR="$FRONT_DIR/.agents/reports/$TS"
fi
mkdir -p "$OUT_DIR"

# 3. Resolve Maestro flow & default fixture if --flow was passed
HARNESS_ARGS=(
  --out-dir "$OUT_DIR"
  --cpu-throttle "$CPU_THROTTLE"
)

if [[ -n "$SERIAL" ]]; then
  HARNESS_ARGS+=(--serial "$SERIAL")
fi

if [[ "$SCREENSHOTS" -eq 1 ]]; then
  HARNESS_ARGS+=(--screenshots)
fi

if [[ "$STRICT_VISIBILITY" -eq 1 ]]; then
  HARNESS_ARGS+=(--strict-visibility)
fi

if [[ "$FULL_OUTPUT" -eq 0 ]]; then
  HARNESS_ARGS+=(--compact)
fi

if [[ -n "$FLOW" ]]; then
  if [[ ! -x "$MAESTRO_BIN" ]]; then
    if command -v maestro >/dev/null 2>&1; then
      MAESTRO_BIN="$(command -v maestro)"
    else
      echo "[ERROR] Maestro binary not found at $MAESTRO_BIN or in PATH." >&2
      exit 1
    fi
  fi

  FLOW_PATH="$FLOW"
  if [[ ! -f "$FLOW_PATH" ]]; then
    if [[ -f "$FRONT_DIR/.maestro/flows/${FLOW}.yaml" ]]; then
      FLOW_PATH="$FRONT_DIR/.maestro/flows/${FLOW}.yaml"
    elif [[ -f "$FRONT_DIR/.maestro/flows/${FLOW}" ]]; then
      FLOW_PATH="$FRONT_DIR/.maestro/flows/${FLOW}"
    else
      echo "[ERROR] Maestro flow not found: $FLOW (checked $FRONT_DIR/.maestro/flows/)" >&2
      exit 1
    fi
  fi

  FLOW_BASE="$(basename "$FLOW_PATH" .yaml)"
  if [[ -z "$FIXTURE" ]]; then
    case "$FLOW_BASE" in
      monet-stress)   FIXTURE="monet-30-presets" ;;
      turma-dev)      FIXTURE="turma-dev-20" ;;
      *)              FIXTURE="boletim-14" ;;
    esac
  fi

  STATE_LABEL="FLOW_$(echo "$FLOW_BASE" | tr '[:lower:]-' '[:upper:]_')"
  MAESTRO_DEBUG_DIR="$OUT_DIR/maestro-debug"
  mkdir -p "$MAESTRO_DEBUG_DIR"

  MAESTRO_CMD="\"$MAESTRO_BIN\""
  if [[ -n "$SERIAL" ]]; then
    MAESTRO_CMD+=" --device \"$SERIAL\""
  fi
  MAESTRO_CMD+=" test --debug-output \"$MAESTRO_DEBUG_DIR\" \"$FLOW_PATH\""

  HARNESS_ARGS+=(
    --mode custom-cmd
    --state-name "$STATE_LABEL"
    --cmd "$MAESTRO_CMD"
  )
else
  HARNESS_ARGS+=(--mode "$MODE")
fi

if [[ -n "$FIXTURE" ]]; then
  HARNESS_ARGS+=(--mock-fixture "$FIXTURE")
fi

exec python3 "$HARNESS" "${HARNESS_ARGS[@]}"
