// SessionStore.ts
// Single source of truth for the live meeting/interview session, shared by the
// dashboard window and the floating overlay. Emits "update" whenever anything
// changes so both windows stay in sync. Finished sessions are persisted so the
// dashboard can list past sessions across restarts.

import { EventEmitter } from "events"
import { app } from "electron"
import fs from "fs"
import path from "path"
import { PrepSummary } from "./ContextDocs"

export interface TranscriptEntry {
  speaker: string
  text: string
  ts: number
}

export interface InsightEntry {
  kind: string
  label: string
  text: string
  ts: number
}

export interface SessionState {
  id: string | null
  active: boolean
  startedAt: number | null
  endedAt: number | null
  title: string
  transcript: TranscriptEntry[]
  insights: InsightEntry[]
  summary: string
  /** What was loaded for this session (JD/resume/…) + the generated candidate brief. */
  prep: PrepSummary | null
}

function emptyState(): SessionState {
  return {
    id: null,
    active: false,
    startedAt: null,
    endedAt: null,
    title: "Active Session",
    transcript: [],
    insights: [],
    summary: "",
    prep: null
  }
}

export class SessionStore extends EventEmitter {
  private state: SessionState = emptyState()
  private history: SessionState[] = []
  private historyFile: string

  constructor() {
    super()
    this.historyFile = path.join(app.getPath("userData"), "sessions.json")
    this.loadHistory()
  }

  private loadHistory(): void {
    try {
      if (fs.existsSync(this.historyFile)) {
        this.history = JSON.parse(fs.readFileSync(this.historyFile, "utf-8"))
      }
    } catch {
      this.history = []
    }
  }

  private saveHistory(): void {
    try {
      fs.promises
        .writeFile(this.historyFile, JSON.stringify(this.history.slice(0, 50), null, 2))
        .catch(() => {})
    } catch {
      // ignore
    }
  }

  private touch(): void {
    this.emit("update", this.getState())
  }

  public getState(): SessionState {
    return JSON.parse(JSON.stringify(this.state))
  }

  public getHistory(): Array<Pick<SessionState, "id" | "title" | "startedAt" | "endedAt">> {
    return this.history.map((s) => ({
      id: s.id,
      title: s.title,
      startedAt: s.startedAt,
      endedAt: s.endedAt
    }))
  }

  public getSession(id: string): SessionState | null {
    if (this.state.id === id) return this.getState()
    return this.history.find((s) => s.id === id) || null
  }

  public start(title?: string, prep: PrepSummary | null = null): SessionState {
    const now = Date.now()
    this.state = {
      ...emptyState(),
      id: `sess-${now}`,
      active: true,
      startedAt: now,
      prep,
      title: title || new Date(now).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
    }
    this.touch()
    return this.getState()
  }

  public end(): SessionState {
    if (!this.state.active) return this.getState()
    this.state.active = false
    this.state.endedAt = Date.now()
    // Archive a copy for the dashboard's session list.
    this.history.unshift(this.getState())
    this.saveHistory()
    this.touch()
    return this.getState()
  }

  public addTranscript(entry: TranscriptEntry): void {
    if (!this.state.active) return
    const last = this.state.transcript[this.state.transcript.length - 1]
    // Collapse exact duplicates from overlapping segments.
    if (last && last.text.trim() === entry.text.trim()) return
    this.state.transcript.push(entry)
    this.touch()
  }

  public addInsight(entry: InsightEntry): void {
    this.state.insights.push(entry)
    this.touch()
  }

  /** Attach the candidate brief to the current session (ignored if it already ended/changed). */
  public setBrief(sessionId: string | null, status: PrepSummary["briefStatus"], brief = ""): void {
    if (!sessionId || this.state.id !== sessionId || !this.state.prep) return
    this.state.prep = { ...this.state.prep, briefStatus: status, brief }
    this.touch()
  }

  public setSummary(summary: string): void {
    this.state.summary = summary
    this.touch()
  }

  public isActive(): boolean {
    return this.state.active
  }

  /** Whole transcript as plain text, for feeding to the LLM. */
  public transcriptText(): string {
    return this.state.transcript.map((t) => `${t.speaker}: ${t.text}`).join("\n")
  }
}
