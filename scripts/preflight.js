// Runs before `npm start` (npm "prestart"). Large files under this project have
// gone missing more than once (node_modules/electron/dist, models/*.bin), which
// made the app fail to launch or silently stop transcribing. Repair what can be
// repaired and say clearly what can't.
const fs = require("fs")
const os = require("os")
const path = require("path")
const { execFileSync } = require("child_process")

const root = path.join(__dirname, "..")
const electronDir = path.join(root, "node_modules", "electron")
const MODEL_NAME = "ggml-base.en.bin"
// Same lookup order as electron/AudioTranscriber.ts.
const MODEL_CANDIDATES = [
  process.env.WHISPER_MODEL,
  path.join(root, "models", MODEL_NAME),
  path.join(os.homedir(), ".cache", "whisper", MODEL_NAME)
].filter(Boolean)
const BINARIES = ["whisper-cli", "ffmpeg"]

function electronPresent() {
  try {
    const rel = fs.readFileSync(path.join(electronDir, "path.txt"), "utf8").trim()
    return rel.length > 0 && fs.existsSync(path.join(electronDir, "dist", rel))
  } catch {
    return false
  }
}

function ensureElectron() {
  if (electronPresent()) return true
  console.log("[preflight] Electron binary missing — reinstalling…")
  fs.rmSync(path.join(electronDir, "dist"), { recursive: true, force: true })
  try {
    execFileSync(process.execPath, [path.join(electronDir, "install.js")], { stdio: "inherit" })
  } catch (err) {
    console.error("[preflight] Electron reinstall failed:", err.message)
  }
  if (!electronPresent()) {
    console.error("[preflight] Electron is still missing. Run: npm install")
    return false
  }
  console.log("[preflight] Electron restored.")
  return true
}

function checkSpeechToText() {
  const model = MODEL_CANDIDATES.find((p) => fs.existsSync(p))
  if (!model) {
    console.warn(
      `[preflight] WARNING: whisper model ${MODEL_NAME} not found — live listening will not work.\n` +
        `  Download it to ~/.cache/whisper/${MODEL_NAME}:\n` +
        `  curl -L --create-dirs -o ~/.cache/whisper/${MODEL_NAME} https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${MODEL_NAME}`
    )
  }
  for (const bin of BINARIES) {
    const found = ["/opt/homebrew/bin", "/usr/local/bin"].some((d) => fs.existsSync(path.join(d, bin)))
    if (!found) console.warn(`[preflight] WARNING: ${bin} not found — install with: brew install ${bin === "whisper-cli" ? "whisper-cpp" : bin}`)
  }
}

function checkClaude() {
  const bin = process.env.CLAUDE_BIN || "claude"
  try {
    execFileSync("/usr/bin/env", ["which", bin], { stdio: "ignore" })
  } catch {
    console.warn(
      "[preflight] WARNING: Claude Code CLI not found — answers will not work.\n" +
        "  Install and log in: npm install -g @anthropic-ai/claude-code && claude"
    )
  }
}

const ok = ensureElectron()
checkClaude()
checkSpeechToText()
if (!ok) process.exit(1)
