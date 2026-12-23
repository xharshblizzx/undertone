// AudioTranscriber.ts
// Local, on-device speech-to-text using whisper.cpp (whisper-cli) + ffmpeg.
// No cloud API — audio never leaves the machine.

import { spawn } from "child_process"
import fs from "fs"
import os from "os"
import path from "path"

function firstExisting(candidates: string[], fallback: string): string {
  for (const c of candidates) {
    try {
      if (c && fs.existsSync(c)) return c
    } catch {
      // ignore
    }
  }
  return fallback
}

export class AudioTranscriber {
  private whisperBin: string
  private ffmpegBin: string
  private modelPath: string

  constructor(opts: { whisperBin?: string; ffmpegBin?: string; modelPath?: string } = {}) {
    // Resolve binaries — prefer Homebrew absolute paths since a GUI-launched
    // Electron process may not inherit /opt/homebrew/bin on PATH.
    this.whisperBin = firstExisting(
      [opts.whisperBin || process.env.WHISPER_BIN || "", "/opt/homebrew/bin/whisper-cli", "/usr/local/bin/whisper-cli"],
      "whisper-cli"
    )
    this.ffmpegBin = firstExisting(
      [opts.ffmpegBin || process.env.FFMPEG_BIN || "", "/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"],
      "ffmpeg"
    )
    this.modelPath = firstExisting(
      [
        opts.modelPath || process.env.WHISPER_MODEL || "",
        path.join(process.cwd(), "models", "ggml-base.en.bin"),
        path.join(os.homedir(), ".cache", "whisper", "ggml-base.en.bin")
      ],
      path.join(process.cwd(), "models", "ggml-base.en.bin")
    )
  }

  /** True when the model file is present (binaries are assumed installed via brew). */
  public isReady(): boolean {
    return fs.existsSync(this.modelPath)
  }

  public getModelPath(): string {
    return this.modelPath
  }

  /** Decode/normalize any audio container to 16kHz mono 16-bit PCM WAV for whisper. */
  private toWav(inputPath: string): Promise<string> {
    const out = path.join(os.tmpdir(), `undertone-${Date.now()}-${Math.random().toString(36).slice(2)}.wav`)
    return new Promise((resolve, reject) => {
      const child = spawn(this.ffmpegBin, [
        "-y",
        "-i", inputPath,
        "-ar", "16000",
        "-ac", "1",
        "-c:a", "pcm_s16le",
        out
      ])
      let stderr = ""
      child.stderr.on("data", (d) => (stderr += d.toString()))
      child.on("error", (err) =>
        reject(new Error(`ffmpeg not found ("${this.ffmpegBin}"): ${err.message}`))
      )
      child.on("close", (code) =>
        code === 0 ? resolve(out) : reject(new Error(`ffmpeg failed (${code}): ${stderr.slice(-400)}`))
      )
    })
  }

  private runWhisper(wavPath: string): Promise<string> {
    return new Promise((resolve, reject) => {
      // -nt: no timestamps, -np: no progress prints, -nf: no temperature fallback
      // (faster), -bs 1: greedy beam, -t: worker threads. Output plain transcript.
      const child = spawn(this.whisperBin, [
        "-m", this.modelPath,
        "-f", wavPath,
        "-nt", "-np", "-nf",
        "-bs", "1",
        "-t", "6"
      ])
      let stdout = ""
      let stderr = ""
      child.stdout.on("data", (d) => (stdout += d.toString()))
      child.stderr.on("data", (d) => (stderr += d.toString()))
      child.on("error", (err) =>
        reject(new Error(`whisper-cli not found ("${this.whisperBin}"): ${err.message}`))
      )
      child.on("close", (code) =>
        code === 0 ? resolve(stdout.trim()) : reject(new Error(`whisper-cli failed (${code}): ${stderr.slice(-400)}`))
      )
    })
  }

  /** Transcribe an audio file at any path. Returns plain text (may be empty for silence). */
  public async transcribeFile(inputPath: string): Promise<string> {
    if (!this.isReady()) {
      throw new Error(
        `Whisper model not found at ${this.modelPath}. Download it (e.g. ggml-base.en.bin) or set WHISPER_MODEL.`
      )
    }
    const wav = await this.toWav(inputPath)
    try {
      return await this.runWhisper(wav)
    } finally {
      fs.promises.unlink(wav).catch(() => {})
    }
  }

  /** Transcribe base64-encoded audio (e.g. a webm/mp4 blob from the renderer). */
  public async transcribeBase64(data: string, mimeType: string): Promise<string> {
    const ext = mimeType.includes("webm")
      ? "webm"
      : mimeType.includes("mp4") || mimeType.includes("m4a")
      ? "m4a"
      : mimeType.includes("wav")
      ? "wav"
      : mimeType.includes("ogg")
      ? "ogg"
      : "audio"
    const tmp = path.join(os.tmpdir(), `undertone-in-${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`)
    await fs.promises.writeFile(tmp, Buffer.from(data, "base64"))
    try {
      return await this.transcribeFile(tmp)
    } finally {
      fs.promises.unlink(tmp).catch(() => {})
    }
  }
}
