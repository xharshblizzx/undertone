import React, { useEffect, useMemo, useState } from "react"
import { SessionState } from "./useSession"
import MarkdownLite from "./MarkdownLite"

interface ActiveSessionProps {
  session: SessionState
  onStop: () => void
}

type Tab = "summary" | "transcript" | "insights" | "brief"

function formatClock(ms: number, startedAt: number | null): string {
  if (!startedAt) return ""
  const secs = Math.max(0, Math.floor((ms - startedAt) / 1000))
  const m = Math.floor(secs / 60)
  const s = secs % 60
  return `${m}:${s.toString().padStart(2, "0")}`
}

/** The live session view inside the dashboard: transcript, AI insights, summary. */
const ActiveSession: React.FC<ActiveSessionProps> = ({ session, onStop }) => {
  const [tab, setTab] = useState<Tab>("transcript")
  // Tick every second so the recording clock actually advances.
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!session.active) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [session.active])

  const usage = useMemo(
    () => ({
      duration: session.startedAt
        ? formatClock(session.endedAt || now, session.startedAt)
        : "0:00",
      lines: session.transcript.length,
      insights: session.insights.length,
      words: session.transcript.reduce((n, t) => n + t.text.split(/\s+/).filter(Boolean).length, 0)
    }),
    [session, now]
  )

  return (
    <div className="text-white">
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-white/50">
            {session.active ? (
              <span className="flex items-center gap-1.5 text-red-300">
                <span className="w-2 h-2 rounded-full bg-red-400 animate-pulse" /> Recording · {usage.duration}
              </span>
            ) : (
              <span>Ended · {usage.duration}</span>
            )}
          </div>
          <h1 className="text-2xl font-semibold mt-1">{session.title}</h1>
          {session.prep && (
            <div className="flex flex-wrap items-center gap-1.5 mt-2 text-[11px]">
              {[
                session.prep.hasResume && "Resume",
                session.prep.hasJobDescription && "Job description",
                session.prep.hasCoverLetter && "Cover letter",
                session.prep.hasNotes && "Notes",
                ...session.prep.extras
              ]
                .filter(Boolean)
                .map((label) => (
                  <span key={String(label)} className="px-2 py-0.5 rounded-full bg-white/5 border border-white/10 text-white/60">
                    ✓ {label}
                  </span>
                ))}
              <span
                className={`px-2 py-0.5 rounded-full border ${
                  session.prep.briefStatus === "ready"
                    ? "bg-emerald-400/10 border-emerald-300/20 text-emerald-300"
                    : session.prep.briefStatus === "error"
                      ? "bg-amber-400/10 border-amber-300/20 text-amber-200"
                      : "bg-sky-400/10 border-sky-300/20 text-sky-300 animate-pulse"
                }`}
              >
                {session.prep.briefStatus === "ready"
                  ? "Brief ready"
                  : session.prep.briefStatus === "error"
                    ? "Brief failed · using full docs"
                    : "Building your brief…"}
              </span>
            </div>
          )}
        </div>
        {session.active && (
          <button
            onClick={onStop}
            className="flex items-center gap-2 bg-red-500/20 hover:bg-red-500/30 border border-red-400/30 text-red-200 rounded-full px-4 py-2 text-sm font-medium transition"
          >
            <span className="w-3 h-3 rounded-sm bg-red-400" /> End session
          </button>
        )}
      </div>

      {/* Tabs */}
      <div className="inline-flex bg-white/5 rounded-lg p-1 mb-4 text-sm">
        {((session.prep ? ["summary", "transcript", "insights", "brief"] : ["summary", "transcript", "insights"]) as Tab[]).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-4 py-1.5 rounded-md capitalize transition ${
              tab === t ? "bg-white/15 text-white" : "text-white/50 hover:text-white/80"
            }`}
          >
            {t === "insights" ? "AI insights" : t}
          </button>
        ))}
      </div>

      {/* Body */}
      {tab === "transcript" && (
        <div className="space-y-4">
          {session.transcript.length === 0 && (
            <p className="text-white/40 text-sm">Listening… the live transcript will appear here.</p>
          )}
          {session.transcript.map((t, i) => (
            <div key={i} className="flex gap-3">
              <div className="text-sky-300/80 text-xs font-medium w-16 shrink-0 pt-0.5">
                {t.speaker}
                <div className="text-white/30 mt-0.5">{formatClock(t.ts, session.startedAt)}</div>
              </div>
              <p className="text-[14px] leading-relaxed text-white/90">{t.text}</p>
            </div>
          ))}
        </div>
      )}

      {tab === "insights" && (
        <div className="space-y-3">
          {session.insights.length === 0 && (
            <p className="text-white/40 text-sm">
              Trigger “What should I say?”, “Fact-check”, or “Recap” from the overlay — results collect here.
            </p>
          )}
          {[...session.insights].reverse().map((ins, i) => (
            <div key={i} className="rounded-xl bg-white/[0.04] border border-white/10 p-3.5">
              <div className="text-[11px] uppercase tracking-wider text-sky-300/80 mb-1.5">{ins.label}</div>
              <div className="text-[13.5px] leading-relaxed text-white/90 whitespace-pre-wrap">{ins.text}</div>
            </div>
          ))}
        </div>
      )}

      {tab === "brief" && session.prep && (
        session.prep.brief ? (
          <MarkdownLite text={session.prep.brief} />
        ) : (
          <p className="text-white/45 text-sm">
            {session.prep.briefStatus === "error"
              ? "The brief couldn't be generated. Answers still use your full documents."
              : "Building your brief from the resume and job description… (usually ~20s). Answers already use your documents."}
          </p>
        )
      )}

      {tab === "summary" && (
        <div>
          {session.summary ? (
            <MarkdownLite text={session.summary} />
          ) : (
            <p className="text-white/40 text-sm">
              {session.active ? "Finish the session to generate notes…" : "No summary for this session."}
            </p>
          )}
          {/* Usage strip */}
          <div className="grid grid-cols-4 gap-3 mt-6">
            {[
              { label: "Duration", value: usage.duration },
              { label: "Lines", value: usage.lines },
              { label: "Words", value: usage.words },
              { label: "AI insights", value: usage.insights }
            ].map((m) => (
              <div key={m.label} className="rounded-xl bg-white/[0.04] p-3">
                <div className="text-xl font-semibold">{m.value}</div>
                <div className="text-[11px] text-white/45 mt-0.5">{m.label}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

export default ActiveSession
