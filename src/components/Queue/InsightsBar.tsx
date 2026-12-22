import React, { useState } from "react"
import AnswerText from "../ui/AnswerText"

interface InsightResult {
  label: string
  text: string
}

const ACTIONS: { kind: string; label: string; icon: string }[] = [
  { kind: "say_next", label: "What should I say?", icon: "✦" },
  { kind: "answer", label: "Answer this", icon: "💡" },
  { kind: "followups", label: "Follow-up questions", icon: "💬" },
  { kind: "factcheck", label: "Fact-check", icon: "🔍" },
  { kind: "coach", label: "Coach me", icon: "🎯" },
  { kind: "recap", label: "Recap", icon: "↻" }
]

/** On-demand Live Insights the user can trigger during a session. */
interface InsightsBarProps {
  /** Selecting/copying insight text is allowed only while the overlay is detectable. */
  allowCopy?: boolean
}

const InsightsBar: React.FC<InsightsBarProps> = ({ allowCopy }) => {
  const [loading, setLoading] = useState<string | null>(null)
  const [result, setResult] = useState<InsightResult | null>(null)

  const run = async (kind: string, label: string) => {
    if (loading) return
    setLoading(kind)
    setResult({ label, text: "" })
    try {
      const r = await window.electronAPI.runInsight(kind)
      setResult({ label: r.label || label, text: r.text || "" })
    } catch (err) {
      setResult({ label, text: err instanceof Error ? err.message : "Something went wrong." })
    } finally {
      setLoading(null)
    }
  }

  return (
    <div className="mt-2 w-[420px] max-w-[92vw]">
      <div className="flex flex-wrap gap-1.5">
        {ACTIONS.map((a) => (
          <button
            key={a.kind}
            onClick={() => run(a.kind, a.label)}
            disabled={!!loading}
            className="flex items-center gap-1.5 bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 rounded-full px-3 py-1.5 text-[11px] text-white/80 transition disabled:opacity-50"
          >
            <span>{a.icon}</span>
            {a.label}
            {loading === a.kind && <span className="ml-0.5 animate-pulse text-white/50">…</span>}
          </button>
        ))}
      </div>

      {result && (
        <div className="mt-2 rounded-2xl copilot-panel p-3.5 text-white">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-sky-300/90 mb-1.5">
            {result.label}
          </div>
          <div className="copilot-scroll pr-1 text-[13px] leading-relaxed text-white/90">
            {result.text ? (
              <AnswerText text={result.text} allowCopy={allowCopy} />
            ) : (
              <span className="text-white/40 animate-pulse">thinking…</span>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export default InsightsBar
