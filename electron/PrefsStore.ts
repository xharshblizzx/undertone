// PrefsStore.ts
// Tunable app preferences (audio sensitivity, gain, segment timing) persisted to
// userData/prefs.json. Separate from ProfileStore (who the user is) and
// ModesStore (copilot behavior).

import { app } from "electron"
import fs from "fs"
import path from "path"

export interface Prefs {
  /** Loudness (RMS 0-1) that counts as speech. Lower = more sensitive. */
  speechThreshold: number
  /** Software gain applied to the input before analysis (1 = none). */
  micGain: number
  /** Silence after speech that ends a segment (ms). */
  silenceHangMs: number
  /** Hard cap for one unbroken utterance (ms). */
  maxSegmentMs: number
}

const DEFAULTS: Prefs = {
  speechThreshold: 0.004,
  micGain: 2.5,
  silenceHangMs: 600,
  maxSegmentMs: 8000
}

function clamp(n: number, min: number, max: number, fallback: number): number {
  return typeof n === "number" && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}

export class PrefsStore {
  private file: string
  private prefs: Prefs

  constructor() {
    this.file = path.join(app.getPath("userData"), "prefs.json")
    this.prefs = this.load()
  }

  private load(): Prefs {
    try {
      if (fs.existsSync(this.file)) {
        return this.sanitize({ ...DEFAULTS, ...JSON.parse(fs.readFileSync(this.file, "utf-8")) })
      }
    } catch {
      // ignore
    }
    return { ...DEFAULTS }
  }

  private sanitize(p: Prefs): Prefs {
    return {
      speechThreshold: clamp(p.speechThreshold, 0.0005, 0.05, DEFAULTS.speechThreshold),
      micGain: clamp(p.micGain, 1, 10, DEFAULTS.micGain),
      silenceHangMs: clamp(p.silenceHangMs, 200, 3000, DEFAULTS.silenceHangMs),
      maxSegmentMs: clamp(p.maxSegmentMs, 3000, 30000, DEFAULTS.maxSegmentMs)
    }
  }

  public get(): Prefs {
    return { ...this.prefs }
  }

  public save(patch: Partial<Prefs>): Prefs {
    this.prefs = this.sanitize({ ...this.prefs, ...patch })
    try {
      fs.promises.writeFile(this.file, JSON.stringify(this.prefs, null, 2)).catch(() => {})
    } catch {
      // ignore
    }
    return this.get()
  }

  public reset(): Prefs {
    return this.save({ ...DEFAULTS })
  }
}
