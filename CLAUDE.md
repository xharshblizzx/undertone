# Undertone (Claude-powered interview copilot; repo formerly free-cluely) — project context

> Read this first. It explains what this app is, the goal, how it's wired, how to run it,
> and what's still open. Written for a fresh Claude Code session with no prior context.

## What this is

An Electron desktop app forked from **github.com/Prat011/free-cluely** (an open-source
"Cluely" clone). It's a live **interview / meeting copilot**: a floating always-on-top
overlay that listens to a conversation, transcribes it, and gives the user real-time,
speakable answers — plus a dashboard app to manage sessions, modes, and personalization.

**The defining customization:** all AI runs through the user's **local Claude Code CLI**
(their Claude subscription) instead of a paid API key. No Gemini/OpenAI key needed.

Primary use case is **job interviews** (behavioral, coding, system design).

## Goal

Make a polished, working Cluely-equivalent that:
1. Runs entirely on the user's Claude CLI (Sonnet for depth, Haiku for speed) — no API keys.
2. Listens live, tells the user what to say, and evaluates their own answers.
3. Has a **dashboard** (login/onboarding, sessions, settings) + a **floating overlay** that
   pops up on "Start Undertone", the two kept in sync.
4. Supports **Modes** (Interview, Behavioral, Coding, System Design, Sales, Lecture, …),
   each with its own meeting-context prompt and model.
5. Is **undetectable** in screen shares (content protection) — toggleable.

## How it works

### AI provider — Claude CLI (no API key)
- `electron/LLMHelper.ts` has a Claude provider that shells out to the local `claude` binary
  in headless print mode: `claude -p --model <model> --strict-mcp-config --mcp-config '{"mcpServers":{}}'`.
  Prompt goes over stdin. `--strict-mcp-config` skips loading global MCP servers (big startup win).
- Image/screenshot analysis: passes the file path and allow-lists the Read tool
  (`--allowedTools Read`) so Claude opens the image itself.
- **Models are pinned in `electron/models.ts`** (single source of truth): tier `haiku` →
  `claude-haiku-5-5` (fast), `sonnet` → `claude-sonnet-5-5` (deep), `opus` → `claude-opus-5-5`
  (deepest). Modes, env vars, and Settings use the tier; `resolveModel()` maps it to the ID (full
  `claude-*` IDs pass through, junk falls back). To upgrade models, edit `MODEL_IDS` only. Live audio
  uses the **fast** model (or the active mode's model). Env: `CLAUDE_MODEL` (deep, default `sonnet`),
  `CLAUDE_FAST_MODEL` (default `haiku`), `CLAUDE_BIN`. Startup log prints the resolved IDs.
- Default provider is set in `electron/ProcessingHelper.ts` (`USE_CLAUDE` != "false").
  Gemini/Ollama code still exists as fallbacks. No `.env` is needed (Claude is the default).
- **Latency floor:** each `claude -p` call cold-starts (~4-5s). To go faster the next step is a
  persistent streaming `claude` process (not yet built).

### Local speech-to-text — whisper.cpp (no cloud)
- `electron/AudioTranscriber.ts`: ffmpeg → 16kHz mono wav → `whisper-cli` → transcript.
- Requires `brew install whisper-cpp ffmpeg` (binaries in `/opt/homebrew/bin` or `/usr/local/bin`) and the
  model `ggml-base.en.bin` (~141MB) in `~/.cache/whisper/` or `models/`. `scripts/setup.sh` installs all of it.
- Binaries default to `/opt/homebrew/bin` because a GUI-launched Electron may not inherit PATH.

### Live listening pipeline
- `src/hooks/useInterviewListener.ts`: captures audio (getUserMedia by device, or getDisplayMedia
  for system audio), segments on **silence via VAD** (AnalyserNode RMS; cuts ~600ms after a pause,
  min 1s / max 8s). Each segment goes to STT only (IPC `transcribe-audio-base64`) and is appended to
  the current **speaker turn**. The turn is classified/answered ONCE (IPC `respond-to-turn`) when it
  ends: `turnEndMs` (1.2s) of real silence, `silenceHangMs` if the text ends with "?", or unconditionally
  once the turn passes 25s (steady background sound used to keep a turn open forever). The speech
  threshold is adaptive: 15th percentile of the last 6s of RMS × 2.2, floored at `speechThreshold`, capped
  at 0.05 (a one-shot start-up calibration taken mid-speech once made it deaf). Before this, every segment was classified alone, so long questions with pauses got one
  answer per fragment ("…the right." / "Path for you."). `lastSpeechAtRef` measures silence across
  segment boundaries (`lastLoudRef` resets per segment). One dashboard transcript line per turn.
  `analyze-audio-base64` (transcribe+classify in one call) is kept but no longer used by the hook.
- Speaker: system audio = the far side of the call only, so the hook passes `speaker: "interviewer"`
  and `respondToUtterance` never returns `candidate_answer` for it (it used to "grade" the
  interviewer's own remarks); mic passes `"candidate"`. The prompt also sends the interviewer's
  stories/remarks/company descriptions to `other` — "question" needs a real ask, direct or indirect.
- Measured (say → system audio): ~4s from end of speech to answer; paused question = 1 turn.
- `LLMHelper.respondToUtterance()` **classifies** each utterance into JSON
  `{ kind: "question" | "candidate_answer" | "other", response }`:
  - `question` (interviewer asked) → an answer the user can say.
  - `candidate_answer` (user is answering) → a short evaluation (is it right/missing?).
  - `other` (small talk/silence) → stays silent.
  It only answers questions and coaches the user's own answers — it does NOT answer everything.
- Answers are first-person and spoken-style (behavioral = natural STAR; math = think-aloud then
  the answer; technical = approach + key point).

### Modes
- `electron/modes.ts` = `DEFAULT_MODES` (general, interview, behavioral, coding, system_design,
  sales, lecture), each with a meeting-context prompt + `model` (coding/system_design → sonnet,
  rest → haiku). `electron/ModesStore.ts` persists the active mode + prompt/model overrides to
  `userData/modes.json`. The active mode's prompt is injected into every answer/insight via
  `LLMHelper.setActiveMode()`; `AppState.applyActiveMode()` wires it up.

### Session prep (JD, resume, cover letter, notes, files)
- Dashboard **Start Undertone** → `src/dashboard/SessionSetup.tsx`: company/role, mode, JD, resume, cover
  letter, notes (paste or "Upload file"), up to 8 extra files. "Quick start" / ⇧⌘\ skip it.
- Upload: IPC `pick-context-files` → native open dialog (dashboard window only) →
  `electron/ContextDocs.ts` `extractFileText()`: PDF via `pdftotext` (Homebrew poppler), DOCX/DOC/RTF/
  ODT/HTML via macOS `textutil`, TXT/MD read directly; execFile (no shell), 20 MB / 60k-char caps.
  `sanitizePrep()` validates the renderer payload.
- `AppState.startCluely(prep)`: remembers the resume in `ProfileStore.resumeText` if checked (quick start
  reuses it), sets the mode, stores only a `PrepSummary` (flags + brief) on the session — raw docs live in
  `LLMHelper` (`setSessionPrep`), never broadcast. Then `generateBrief()` (Sonnet, ~20s) builds a
  candidate brief (pitch, role fit, STAR story bank, numbers, gaps, why-us, questions) → `setBrief()`.
- `LLMHelper.prepBlock(full)` injects `AS_CANDIDATE` (first person, only real facts, tailor to JD) +
  the brief into live/insight/ask/screenshot prompts; deep/power answers add the full docs (40k cap).
  Until the brief lands, live answers use a 12k slice of the docs.
- UI: session header chips (✓ Resume…, Brief ready) + **Brief** tab; dashboard markdown via
  `src/dashboard/MarkdownLite.tsx` (headings/bullets/bold, React elements only).
- Measured: brief 19s; live grounded answers ~5-8s on Haiku; honesty probe (skill not on resume) →
  "I haven't…" + pivot, no fabrication.

### ⚡ Power Mode (Opus 5.5 for big tasks)
- Toggle: ⚡ button in the overlay toolbar (next to the eye) or the "⚡ Power" switch on dashboard
  Home; both sync via `power-changed`. State lives in `AppState.powerMode` and is **session-only
  — always off at launch** so Undertone never silently starts slow. IPC: `get-/set-power-mode`.
- `LLMHelper.setPowerMode()`: deliberate actions (Ask, Live Insights, 🖼 screenshot solve, the ⌘H
  solve flow) switch to `MODEL_IDS.opus` and swap brevity rules for `LLMHelper.POWER_STYLE`
  (restate → approach → full code → complexity → edge cases → tests; system-design and behavioral
  variants). Insights get "ignore word limits".
- Live audio is **two-stage**: the fast model still classifies every utterance; when it's a
  `question` and Power is on, the IPC handler returns the quick answer immediately with
  `powerPending` and fires `deepAnswer()` (Opus) in the background → broadcast `power-answer`
  {id, text|error}. The hook only applies it if `id` matches the latest question (stale deep answers
  are dropped); the panel shows "⚡ deepening…" then "⚡ Opus 5.5 deep answer".
- Power calls use `callClaudeCLI(..., timeoutMs = POWER_TIMEOUT_MS = 180s)`, which kills the child on
  timeout. Measured: Opus power answers ~25-28s and ~2.7× the depth of the normal answer.

### Two windows + shared session
- **Dashboard** (normal window, shown on launch, `?w=dashboard`): onboarding/login → home →
  live session → settings. **Overlay** (floating, transparent, always-on-top, content-protected,
  hidden until Start Undertone).
- Renderer routes on the `w` query param in `src/App.tsx` (`DashboardApp` vs `OverlayApp`).
- `electron/SessionStore.ts` (EventEmitter, persisted to `userData/sessions.json`) is the shared
  source of truth for transcript/insights/summary. `AppState.broadcast()` pushes `session-update`
  to both windows. Overlay pushes transcript + answers into it; dashboard renders them live.
- Start Undertone → `AppState.startCluely()` starts a session, shows the overlay, emits
  `start-listening`. Stop → summarizes the transcript, ends the session, hides the overlay.

### Undetectable + click-through (important)
- Overlay uses `setContentProtection(!detectable)` — hidden from screen recordings/shares by
  default (Detectable toggle flips it). It's always visible on the user's own monitor.
- Overlay is created with `setIgnoreMouseEvents(true, { forward: true })` = **click-through**, so
  its transparent area doesn't swallow clicks meant for the dashboard beneath. The overlay root
  (`OverlayApp` container) toggles interactivity on hover via `setOverlayInteractive` IPC.

### Overlay bar UI
- `src/components/Queue/QueueCommands.tsx` = the Cluely-style bar: "Ask anything about your
  screen" input + toolbar (settings/incognito, image=screenshot, eye=undetectable, grid=modes,
  mic=listen w/ source popup, History/status). `InterviewPanel.tsx` (answer + your-answer-check),
  `InsightsBar.tsx` (What should I say / Answer / Follow-ups / Fact-check / Coach / Recap).
- Dashboard: `src/dashboard/` — DashboardApp, Onboarding, Home (Detectable toggle, Start Undertone,
  gear→Settings, session history), ActiveSession (Summary/Transcript/AI-insights tabs), Settings
  (Modes editor + Keybinds + Profile), useSession hook.
- Theme is **dark**. The `.liquid-glass*` classes in `src/index.css` were fixed from white→dark
  (white-on-white text bug). Native `<select>` popups need explicit dark option styling.

## Running it

```bash
npm run setup   # first time only: brew tools, whisper model, npm install, Claude CLI check
npm start
```
Runs Vite (port 5180) + Electron together. Dashboard appears; overlay is hidden until Start Undertone.
First Start Undertone triggers macOS **Microphone** (and Screen Recording, if using system audio)
permission prompts — grant, then click again.

**Gotcha — large files vanish:** `node_modules/electron/dist` and `models/ggml-base.en.bin` have both
disappeared from this folder (seen Nov–Dec 2026; the ~/Library/Caches/electron zip too). `npm start`
runs `scripts/start.js`, which first runs `scripts/preflight.js`: it reinstalls Electron via
`node node_modules/electron/install.js` when the binary is missing, and warns if the whisper model or
whisper-cli/ffmpeg is missing. The model now lives at **`~/.cache/whisper/ggml-base.en.bin`** (outside
Desktop; AudioTranscriber already checks there; SHA1 `137c40403d78fd54d454da0f9bd998f78703390c`).

`app:dev` uses `concurrently -k` and Vite `--strictPort`: when Electron exits Vite stops too, instead
of lingering and pushing the next launch to port 5181. `start.js` probes port 5180 (127.0.0.1 AND ::1 —
Vite binds ::1 only): if Undertone is already running it spawns a second Electron, whose single-instance
lock focuses the existing dashboard, prints "already running" and exits 0; if something else holds the
port it says what. `npm run app:dev` still launches directly, without these checks.

**Single instance:** `app.requestSingleInstanceLock()` in `initializeApp` — a second launch focuses the
running dashboard and exits (before this, `npm start` while running spawned a full duplicate app).

**`sandbox_extension_issue_file failed … Electron Helper.app: 1 (Operation not permitted)`** is harmless
macOS sandbox noise from the unsigned dev Electron. In testing it logs once when a session first captures
system audio and never repeats (mic, devices, screenshots, click-through, show/hide, session cycles: 0
each; helper count stable). A user run once printed ~400 of them from the terminal pane — not reproduced
(suspect per-terminal macOS file-access permissions on ~/Desktop). Hide it with
`npm start 2>&1 | grep -v sandbox_extension_issue_file`.

**Debugging:** the renderer forwards its console/errors to the terminal (via a preload bridge →
`ipcMain "renderer-log"`), so `npm start` output shows `[renderer]` / `[renderer:error]` lines
and `[listen]` pipeline logs. The overlay is content-protected so `screencapture` can't capture
it (the dashboard window can be captured normally).

## Current status

**Working & verified:** Claude CLI provider; whisper STT; VAD segmentation; question/answer
classifier; Modes (prompt + per-mode model); dashboard onboarding/home/session/settings; session
sync; Detectable toggle; overlay redesign; click-through (fixes "buttons don't work"); Ask input;
Live Insights.

**Open / next steps:**
1. ~~**Hearing the interviewer** needs BlackHole~~ **DONE — no virtual audio device needed.**
   Verified on macOS 26.5.1 + Electron 33.4.11: `getDisplayMedia({audio:true})` returns one track
   labelled "System audio" (`deviceId: "loopback"`, 48kHz), because `main.ts` already registers
   `setDisplayMediaRequestHandler(... { audio: "loopback" })`. The reason it appeared broken was a
   **default**, not a capability: `useInterviewListener` initialised `source` to `"mic"` (disagreeing
   with `sourceRef`'s `"system"`), and `QueueCommands.listenChoice` defaulted to `"default"` (mic).
   Both now default to `"system"`, and the source popup leads with "Them — system audio (default)".
   Requires Screen Recording permission.
2. ~~Mic sensitivity~~ **DONE** — was the reason it "couldn't hear": raw RMS ~0.005 vs a 0.008
   threshold. Now `electron/PrefsStore.ts` (userData/prefs.json) holds tunables
   (`speechThreshold` 0.004, `micGain` 2.5, `silenceHangMs`, `maxSegmentMs`); the hook inserts a
   **GainNode** before the analyser and reads the threshold/timing from prefs (live-updates via
   `prefs-changed`). Settings → **Audio** tab (`src/dashboard/AudioSettings.tsx`) has sliders plus a
   **Test mic** live meter with a threshold marker. Net effect: 0.005 × 2.5 = 0.0125 vs 0.004 → fires
   with ~3× margin.
3. ~~**Screenshot button (🖼)**~~ **DONE.** Root cause: `screenshot-desktop`'s macOS backend
   sanitises the filename with `replace(/[^a-zA-Z0-9._\-/]/g, "")`, which strips the space in
   `~/Library/Application Support/...`, so `screencapture` got a non-existent directory. Now
   `electron/captureScreen.ts` calls `/usr/sbin/screencapture` via `execFile` (no shell, no
   sanitising, absolute path so a GUI launch doesn't depend on PATH). Also fixed: the library
   defaulted to `-t jpg` while writing a `.png` name. The button now captures **and** analyses.
4. **Speed** — persistent streaming `claude` process to beat the ~4-5s per-call cold start.
5. Settings tabs beyond Modes/Keybinds/Profile (Calendar, Notifications, Billing, Security, About)
   are not built.

## Conventions / notes
- **UI testing (works!):** launch with a localhost-only CDP port —
  `npx concurrently "npm run dev -- --port 5180" "wait-on http://localhost:5180 && cross-env NODE_ENV=development electron . --remote-debugging-port=9333 --remote-debugging-address=127.0.0.1"`
  — then `curl 127.0.0.1:9333/json` lists the dashboard (`?w=dashboard`) and overlay pages; drive them via
  WebSocket `Runtime.evaluate` (click buttons, set React inputs via the native value setter + `input`
  event) and `Page.captureScreenshot` (captures even the content-protected overlay's page). Back up
  `~/Library/Application Support/interview-coder/*.json` first and restore after; relaunch normally.
- A stale `@types/electron` (pre-v6) is installed and merges into the global `Electron` namespace
  (e.g. `dialog.showOpenDialog` typed as `string[]`); cast to the real v33 signature where it bites.
- TypeScript throughout; dark theme; many small files. Electron main in `electron/`, renderer in `src/`.
- Compile checks: `npx tsc -p electron/tsconfig.json` (main) and `npx tsc --noEmit -p tsconfig.json`
  (renderer); full build `npm run build`.
- Don't reintroduce white backgrounds with white text. Keep the overlay click-through by default.
- **Stealth rule — no native popups in overlay code.** Never use the HTML `title` attribute, a native
  `<select>`, or `alert/confirm/prompt` in anything the overlay renders (`src/components/Queue`,
  `src/components/Solutions`, `src/components/ui`, `src/_pages`). macOS draws those in a SEPARATE window
  that `setContentProtection()` does not cover, so they show up in screen shares (a user caught hover
  tooltips leaking). Use the in-window tooltip instead: `data-tip="Label"` (+ optional
  `data-tip-pos="bottom"`, `data-tip-align="left|right"` to keep the bubble inside the window bounds),
  defined at the end of `src/index.css`, and `aria-label` for accessibility. Build dropdowns as in-window
  buttons/popovers. Audit: `grep -rnE 'title="|title=\{|<select|alert\(' src --include=*.tsx | grep -v src/dashboard`
  (component props named `title`, e.g. ContentSection headings, are fine). The dashboard window isn't
  content-protected, so this rule doesn't apply there.
