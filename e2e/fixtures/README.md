# `e2e/fixtures` — Deterministic Offline Mock Fixtures

Reusable offline fixtures injected into the Android WebView via Chrome DevTools Protocol (`Page.addScriptToEvaluateOnNewDocument`) so AI agents and developers can benchmark authenticated screens without real user credentials or backend dependencies.

## Available Presets (`presets.json`)

| Preset | Purpose |
|---|---|
| `boletim-14` | Authenticated `INI3A` student with 14 subjects across 4 bimesters (default). |
| `monet-30-presets` | Seeds 30 saved Monet presets in `localStorage` (`nsac_saved_monet_presets_v1`) + Material You dark mode for Settings/Monet Studio stress. |
| `turma-dev-20` | 20 rich Dev Announcements (with highlights, reactions, polls) + 8 classroom announcements for `TurmaScreen` / `Desenvolvimento` scroll stress. |

## Built-In Safety Guards

- Sets `has_decided: true` in `/api/v1/account/ranking-preferences` so `RankingConsentModal` never blocks automated clicks.
- Sets `title: "2026 - 3º Ano Informática (INI3A)"` on the boletim year object so `BoletimScreen.tsx` never throws `y.title.match` TypeError.
- Returns `[]` for `/api/v1/feedback` and `/api/v1/feedback/mine` so `FeedbackSettings` never throws `.map is not a function`.
- Sets `n2sac_telemetry_consent_v1 = "denied"` and `answered: true` on surveys so consent/survey dialogs never interrupt flows.
- Stubs `/api/v1/classrooms/me/stream` `EventSource` to prevent offline reconnect churn.

## Usage

```bash
# Inject via single-command benchmark orchestrator
./scripts/perf-bench.sh --vm --fixture monet-30-presets --flow monet-stress

# Or directly via adb_perf_harness.py
python3 .agents/skills/app-performance-pipeline/scripts/adb_perf_harness.py \
  --serial emulator-5554 \
  --mock-fixture boletim-14 \
  --mode stress-scroll
```
