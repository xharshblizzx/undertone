// ProfileStore.ts
// Local, on-device user profile for personalizing the copilot. No server, no
// password — just a JSON file in userData. Used to tailor prompts (e.g. the
// user's role/industry and whether they're interviewing for a job).

import { app } from "electron"
import fs from "fs"
import path from "path"

export interface Profile {
  name: string
  industry: string
  goal: string // e.g. "Looking for a job", "Sales call", "Meetings"
  context: string // free-form extra context (resume highlights, target role, etc.)
  onboarded: boolean
  /** Remembered resume (plain text) so new sessions and quick-start reuse it. */
  resumeText: string
  resumeName: string
}

function emptyProfile(): Profile {
  return { name: "", industry: "", goal: "", context: "", onboarded: false, resumeText: "", resumeName: "" }
}

export class ProfileStore {
  private file: string
  private profile: Profile

  constructor() {
    this.file = path.join(app.getPath("userData"), "profile.json")
    this.profile = this.load()
  }

  private load(): Profile {
    try {
      if (fs.existsSync(this.file)) {
        return { ...emptyProfile(), ...JSON.parse(fs.readFileSync(this.file, "utf-8")) }
      }
    } catch {
      // ignore
    }
    return emptyProfile()
  }

  public get(): Profile {
    return { ...this.profile }
  }

  public save(patch: Partial<Profile>): Profile {
    this.profile = { ...this.profile, ...patch }
    try {
      fs.promises.writeFile(this.file, JSON.stringify(this.profile, null, 2)).catch(() => {})
    } catch {
      // ignore
    }
    return this.get()
  }

  /** Compact one-liner describing the user, injected into copilot prompts. */
  public promptContext(): string {
    const p = this.profile
    const bits: string[] = []
    if (p.name) bits.push(`Name: ${p.name}`)
    if (p.industry) bits.push(`Field: ${p.industry}`)
    if (p.goal) bits.push(`Goal: ${p.goal}`)
    if (p.context) bits.push(`Context: ${p.context}`)
    return bits.length ? `About the user — ${bits.join("; ")}.` : ""
  }
}
