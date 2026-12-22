import { useEffect, useState } from "react"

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
export interface PrepSummary {
  company: string
  role: string
  hasJobDescription: boolean
  hasResume: boolean
  hasCoverLetter: boolean
  hasNotes: boolean
  extras: string[]
  briefStatus: "none" | "building" | "ready" | "error"
  brief: string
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
  prep?: PrepSummary | null
}

const empty: SessionState = {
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

/** Live session state, kept in sync with the main process via IPC broadcasts. */
export function useSession(): SessionState {
  const [session, setSession] = useState<SessionState>(empty)

  useEffect(() => {
    let mounted = true
    window.electronAPI.getSession().then((s) => {
      if (mounted && s) setSession(s)
    })
    const off = window.electronAPI.onSessionUpdate((s) => setSession(s))
    return () => {
      mounted = false
      off()
    }
  }, [])

  return session
}
