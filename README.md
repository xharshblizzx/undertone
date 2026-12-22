# free-cluely — Claude-powered interview copilot (macOS)

A floating overlay that listens to your call, transcribes it on your Mac, and tells you what to
say when you're asked a question. It also checks your own answers. A dashboard handles sessions,
modes, and prep (job description, resume, notes).

All AI runs through your own **Claude Code CLI** and your Claude subscription, so there's **no API
key**. Speech-to-text runs locally with whisper.cpp, so no audio leaves your Mac.

> Forked from [Prat011/free-cluely](https://github.com/Prat011/free-cluely) (Apache 2.0) and heavily
> modified: Claude CLI provider, live listening, turn detection, dashboard, modes, session prep, and
> Power Mode.

## What you need

- A Mac (Apple Silicon or Intel), macOS 13 or newer
- [Homebrew](https://brew.sh)
- A Claude account (Pro or Max) with [Claude Code](https://docs.claude.com/en/docs/claude-code) installed and logged in

## Install (about 5 minutes)

```bash
git clone https://github.com/xharshblizzx/free-cluely.git
cd free-cluely
npm run setup
```

If `npm` isn't installed yet, run `bash scripts/setup.sh` instead. It installs Node for you.

`setup` installs `whisper-cpp`, `ffmpeg`, and `poppler` (Homebrew). It downloads the 141 MB whisper
model to `~/.cache/whisper/` and checks it. It runs `npm install` and checks that `claude` answers.
You can re-run it any time.

If it says the Claude CLI is missing:

```bash
npm install -g @anthropic-ai/claude-code
```

```bash
claude
```

Log in when `claude` asks, then type `/exit`.

## Run

```bash
npm start
```

The dashboard opens. Click **Start Cluely** to begin a session: add the company, role, job
description, and resume, or click Quick start. The overlay appears on top of your screen.

**First run only:** macOS asks for **Microphone** and **Screen Recording** permission. Screen
Recording is how the app hears the other side of the call. Allow both for your terminal app
(Terminal, iTerm, VS Code…). Then press `Ctrl+C` in the terminal and run `npm start` again.

To stop the app, press `Ctrl+C` in the terminal.

## Using it

- **Listening:** the mic button in the overlay. "Them — system audio" (the default) hears the
  other person. "Me — microphone" hears you and grades your answers.
- **Answers:** when the interviewer asks a question, a "Say this" card appears in about 4 seconds.
  Small talk is ignored.
- **⚡ Power Mode:** gives deeper answers with Opus for coding and system design. They're slower (~30 s)
  and arrive after the quick answer.
- **Modes:** Interview, Behavioral, Coding, System Design, Sales, Lecture. You can edit each one's
  prompt in Settings → Modes.
- **Hidden in screen shares** by default. The eye button turns it visible ("Detectable").
- **Audio sensitivity:** Settings → Audio has a live test meter.

### Shortcuts

| Keys | Action |
| --- | --- |
| `⌘ \` or `⌘ B` | Show / hide the overlay |
| `⇧ ⌘ \` | Start (quick start) / stop a session |
| `⌘ H` | Take a screenshot |
| `⌘ Enter` | Solve the screenshots taken |
| `⌘ R` | Reset / cancel |
| `⌘ ←` `→` `↑` `↓` | Move the overlay |
| `⇧ ⌘ Space` | Center and show the overlay |

## Troubleshooting

| Problem | Fix |
| --- | --- |
| It doesn't hear anything | Check that Screen Recording (for "Them") or Microphone (for "Me") is allowed for your terminal app in System Settings → Privacy & Security. Then restart with `npm start`. |
| It hears, but no answers appear | Run `claude -p "hi"` in a terminal. If that fails, log in again with `claude`. |
| `whisper model not found` warning | Run `npm run setup` again. |
| "Cluely is already running" | It's already open. Press `Ctrl+C` in the terminal where it's running to restart it. |
| `sandbox_extension_issue_file failed` lines | Harmless macOS noise from the dev build. You can ignore them. |
| Electron missing / won't launch | `npm start` repairs it automatically. If it still fails, run `npm install`. |

## For developers

See [CLAUDE.md](CLAUDE.md) for the architecture: windows, IPC, the listening pipeline, prompts, and
the testing setup. Type checks: `npx tsc -p electron/tsconfig.json` and `npx tsc --noEmit -p tsconfig.json`.
Full build: `npm run build`.

## License

Apache 2.0. See [LICENSE](LICENSE). The original work is by Prat011; this fork changes much of it.
