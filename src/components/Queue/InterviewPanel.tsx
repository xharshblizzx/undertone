import React from "react"
import { ListenSource } from "../../hooks/useInterviewListener"
import AnswerText from "../ui/AnswerText"

interface InterviewPanelProps {
  isListening: boolean
  source: ListenSource
  answer: string
  evaluation: string
  transcript: string
  thinking: boolean
  error: string | null
  /** Selecting/copying the answer is allowed only while the overlay is detectable. */
  allowCopy?: boolean
  /** ⚡ Power Mode: the shown answer is the Opus 5.5 deep answer. */
  deep?: boolean
  /** ⚡ Power Mode: a quick answer is shown and Opus is still deepening it. */
  deepPending?: boolean
}

function Equalizer() {
  return (
    <span className="eq" aria-hidden>
      <span />
      <span />
      <span />
      <span />
    </span>
  )
}

/**
 * The live interview-copilot surface: a status header, the answer to the
 * interviewer's question, and (separately) a coaching check of the candidate's
 * own answer. Purely presentational — state comes from useInterviewListener.
 */
const InterviewPanel: React.FC<InterviewPanelProps> = ({
  isListening,
  source,
  answer,
  evaluation,
  transcript,
  thinking,
  error,
  allowCopy,
  deep,
  deepPending
}) => {
  if (!isListening && !answer && !evaluation && !error) return null

  return (
    <div className="mt-2 w-[420px] max-w-[92vw] rounded-2xl copilot-panel p-3.5 text-white">
      {/* Header */}
      <div className="flex items-center justify-between mb-2.5">
        <div className="flex items-center gap-2">
          {isListening ? (
            <span className="flex items-center gap-1.5 text-emerald-300">
              <Equalizer />
              <span className="text-[11px] font-medium tracking-wide">
                Listening · {source === "mic" ? "My mic" : "Interviewer"}
              </span>
            </span>
          ) : (
            <span className="text-[11px] font-medium text-white/50 tracking-wide">Paused</span>
          )}
        </div>
        {thinking && (
          <span className="flex items-center gap-1 text-[10px] text-white/45">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-300 animate-pulse" />
            thinking
          </span>
        )}
      </div>

      {error && (
        <div className="mb-2.5 rounded-lg bg-amber-400/10 border border-amber-300/20 px-2.5 py-1.5 text-[11px] text-amber-200/90">
          {error}
        </div>
      )}

      {transcript && (
        <div className="mb-2.5 text-[11px] leading-snug text-white/45 italic line-clamp-2">
          “{transcript}”
        </div>
      )}

      <div className="copilot-scroll pr-1">
        {/* Answer to the interviewer */}
        <div className="rounded-xl bg-emerald-400/[0.06] border border-emerald-300/15 p-3">
          <div className="flex items-center gap-1.5 mb-1.5">
            <span className="text-emerald-300 text-[13px]">💬</span>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300/90">
              Say this
            </span>
            {deep && (
              <span className="ml-auto text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-400/15 text-amber-300 border border-amber-300/20">
                ⚡ Opus 5.5 deep answer
              </span>
            )}
            {deepPending && !deep && (
              <span className="ml-auto text-[10px] text-amber-300/80 animate-pulse">⚡ deepening with Opus 5.5…</span>
            )}
          </div>
          <div className="text-[13.5px] leading-relaxed text-white/95">
            {answer ? (
              <AnswerText text={answer} allowCopy={allowCopy} />
            ) : (
              <span className="text-white/40">
                {isListening ? "Waiting for the interviewer's question…" : ""}
              </span>
            )}
          </div>
        </div>

        {/* Evaluation of the candidate's own answer */}
        {evaluation && (
          <div className="mt-2 rounded-xl bg-sky-400/[0.06] border border-sky-300/15 p-3">
            <div className="flex items-center gap-1.5 mb-1.5">
              <span className="text-sky-300 text-[13px]">🎯</span>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-300/90">
                Your answer — check
              </span>
            </div>
            <div className="text-[12.5px] leading-relaxed text-sky-100/85 whitespace-pre-wrap">
              {evaluation}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export default InterviewPanel
