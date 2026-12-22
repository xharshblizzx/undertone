// ModesStore.ts
// Persists the active mode and any user edits to mode prompts (userData/modes.json).
// Falls back to the built-in DEFAULT_MODES.

import { app } from "electron"
import fs from "fs"
import path from "path"
import { DEFAULT_MODES, Mode } from "./modes"
import { isModelTier } from "./models"

interface Persisted {
  activeId: string
  overrides: Record<string, Partial<Mode>> // id -> edited fields (prompt/model)
}

export class ModesStore {
  private file: string
  private state: Persisted

  constructor() {
    this.file = path.join(app.getPath("userData"), "modes.json")
    this.state = this.load()
  }

  private load(): Persisted {
    try {
      if (fs.existsSync(this.file)) {
        const parsed = JSON.parse(fs.readFileSync(this.file, "utf-8"))
        return { activeId: parsed.activeId || "interview", overrides: parsed.overrides || {} }
      }
    } catch {
      // ignore
    }
    return { activeId: "interview", overrides: {} }
  }

  private persist(): void {
    try {
      fs.promises.writeFile(this.file, JSON.stringify(this.state, null, 2)).catch(() => {})
    } catch {
      // ignore
    }
  }

  /** All modes, with user overrides applied. */
  public getModes(): Mode[] {
    return DEFAULT_MODES.map((m) => ({ ...m, ...(this.state.overrides[m.id] || {}) }))
  }

  public getActive(): Mode {
    const modes = this.getModes()
    return modes.find((m) => m.id === this.state.activeId) || modes[0]
  }

  public getActiveId(): string {
    return this.getActive().id
  }

  public setActive(id: string): Mode {
    if (this.getModes().some((m) => m.id === id)) {
      this.state.activeId = id
      this.persist()
    }
    return this.getActive()
  }

  /** Edit a mode's prompt/model. */
  public updateMode(id: string, patch: Partial<Mode>): Mode[] {
    const allowed: Partial<Mode> = {}
    if (typeof patch.prompt === "string") allowed.prompt = patch.prompt
    if (isModelTier(patch.model)) allowed.model = patch.model
    this.state.overrides[id] = { ...(this.state.overrides[id] || {}), ...allowed }
    this.persist()
    return this.getModes()
  }
}
