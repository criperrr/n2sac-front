# `.maestro/` — Reusable UI Automation Flows for `n²sac`

Modular Maestro (`v2.10.0+`) flows designed for both **Maestro MCP** (`front/.agents/mcp_config.json`) and **CLI** execution via `./scripts/perf-bench.sh`.

## Available Flows (`flows/`)

| Flow | Recommended Fixture | What It Exercises |
|---|---|---|
| `flows/open-settings.yaml` | `boletim-14` | Opens **Configurações** (`AdaptiveStudioScreen`) from the top bar and waits for settle. |
| `flows/monet-stress.yaml` | `monet-30-presets` | Opens Configurações -> taps **Aleatório** -> opens **Ver todos os presets salvos (30)** modal -> flings up/down -> closes modal. |
| `flows/boletim-scroll.yaml` | `boletim-14` | Selects **Boletim** tab -> runs 4 rapid down flings + 4 rapid up flings across 14 subjects. |
| `flows/turma-dev.yaml` | `turma-dev-20` | Selects **Anúncios** tab -> switches pill to **Desenvolvimento** -> runs 4 rapid down flings + 4 up flings across 20 dev announcements. |

## Running via Single-Command Perf Orchestrator (Recommended)

```bash
# Boots/reuses low-end VM, injects offline mock fixture, runs Maestro flow,
# captures gfxinfo + meminfo + CPU + CDP + visual parity screenshots, and
# prints a compact ~20-line SLA pass/fail summary:
./scripts/perf-bench.sh --vm --fixture monet-30-presets --flow monet-stress --screenshots
```

## Running Directly via Maestro CLI

```bash
# 1. Inject offline mock fixture first (so LoginScreen / Consent modals don't block)
python3 .agents/skills/app-performance-pipeline/scripts/adb_perf_harness.py \
  --serial emulator-5554 --mock-fixture boletim-14 --mode inject-only

# 2. Run flow
/home/criper/.maestro/bin/maestro --device emulator-5554 test .maestro/flows/boletim-scroll.yaml
```

## Using Maestro MCP (Interactive AI Agents)

The `maestro` MCP server is registered in `front/.agents/mcp_config.json`:
```json
"maestro": {
  "command": "/home/criper/.maestro/bin/maestro",
  "args": ["mcp", "--no-viewer", "--working-dir=/home/criper/Documents/projetos/n2sac/front"]
}
```
1. Ensure the low-end VM is awake and authenticated with an offline mock fixture (`./scripts/dev-android-vm.sh` + `adb_perf_harness.py --mode inject-only --mock-fixture <preset>`).
2. Use Maestro MCP tools (`run_flow`, `inspect_view_hierarchy`, `tap_on`, `take_screenshot`) to drive UI states and capture visual parity PNGs without burning tokens on manual ADB coordinate guessing.
