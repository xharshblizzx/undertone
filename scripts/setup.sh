#!/usr/bin/env bash
# One-time setup for free-cluely on macOS.
# Installs the speech-to-text tools, downloads the whisper model, installs npm
# packages, and checks that the Claude Code CLI is ready. Safe to re-run.
set -euo pipefail

cd "$(dirname "$0")/.."

MODEL_NAME="ggml-base.en.bin"
MODEL_DIR="$HOME/.cache/whisper"
MODEL_PATH="$MODEL_DIR/$MODEL_NAME"
MODEL_URL="https://huggingface.co/ggerganov/whisper.cpp/resolve/main/$MODEL_NAME"
MODEL_SHA1="137c40403d78fd54d454da0f9bd998f78703390c"
MIN_NODE_MAJOR=18

say()  { printf '\n\033[1m==> %s\033[0m\n' "$1"; }
ok()   { printf '    \033[32m✓\033[0m %s\n' "$1"; }
warn() { printf '    \033[33m!\033[0m %s\n' "$1"; }
die()  { printf '\n\033[31mSetup stopped:\033[0m %s\n' "$1" >&2; exit 1; }

[[ "$(uname -s)" == "Darwin" ]] || die "free-cluely only runs on macOS."

say "Checking Homebrew"
if ! command -v brew >/dev/null 2>&1; then
  for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do
    [[ -x "$b" ]] && eval "$("$b" shellenv)" && break
  done
fi
command -v brew >/dev/null 2>&1 || die "Homebrew is not installed. Install it from https://brew.sh, then run this script again."
ok "Homebrew $(brew --version | head -1 | awk '{print $2}')"

say "Installing speech-to-text and document tools (whisper-cpp, ffmpeg, poppler)"
for pkg in whisper-cpp ffmpeg poppler; do
  if brew list --formula "$pkg" >/dev/null 2>&1; then
    ok "$pkg already installed"
  else
    brew install "$pkg"
    ok "$pkg installed"
  fi
done

say "Checking Node.js"
if ! command -v node >/dev/null 2>&1; then
  brew install node
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
(( NODE_MAJOR >= MIN_NODE_MAJOR )) || die "Node.js $NODE_MAJOR is too old. Run: brew upgrade node (need $MIN_NODE_MAJOR+)."
ok "Node.js $(node -v)"

say "Downloading the whisper model (~141 MB, one time)"
mkdir -p "$MODEL_DIR"
if [[ -f "$MODEL_PATH" ]] && [[ "$(shasum -a 1 "$MODEL_PATH" | awk '{print $1}')" == "$MODEL_SHA1" ]]; then
  ok "model already present at $MODEL_PATH"
else
  curl -fL --progress-bar -o "$MODEL_PATH.part" "$MODEL_URL"
  GOT="$(shasum -a 1 "$MODEL_PATH.part" | awk '{print $1}')"
  if [[ "$GOT" != "$MODEL_SHA1" ]]; then
    rm -f "$MODEL_PATH.part"
    die "the model download was corrupted (checksum mismatch). Run this script again."
  fi
  mv "$MODEL_PATH.part" "$MODEL_PATH"
  ok "model saved to $MODEL_PATH"
fi

say "Installing npm packages (takes a minute)"
npm install
ok "npm packages installed"

say "Checking the Claude Code CLI (all AI runs through it; no API key needed)"
if command -v claude >/dev/null 2>&1; then
  ok "claude found at $(command -v claude)"
  if claude -p --model claude-haiku-5-5 "Reply with just: ok" >/dev/null 2>&1; then
    ok "claude is logged in and answering"
  else
    warn "claude is installed but did not answer. Run 'claude' once in a terminal and log in."
  fi
else
  warn "Claude Code CLI not found. Install it and log in with your Claude account:"
  warn "  npm install -g @anthropic-ai/claude-code"
  warn "  claude        # follow the login prompt, then type /exit"
fi

say "Done"
cat <<'EOF'
    Start the app with:

      npm start

    The first time you click "Start Cluely", macOS asks for Microphone and
    Screen Recording permission (Screen Recording is how it hears the other
    side of a call). Allow both for your terminal app, quit the app with
    Ctrl+C, and run npm start again.
EOF
