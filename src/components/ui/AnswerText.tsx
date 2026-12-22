import React from "react"
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter"
import { dracula } from "react-syntax-highlighter/dist/esm/styles/prism"

/**
 * Renders an assistant answer, highlighting fenced code blocks.
 *
 * The overlay used to render every answer as `whitespace-pre-wrap` plain text, which
 * is fine for a spoken interview reply but unreadable for the DSA Solver mode, where
 * the useful part is a block of code. This splits on ``` fences and highlights the
 * code, leaving prose exactly as it was.
 *
 * Deliberately not a full markdown renderer: fenced code is the only construct that
 * actually breaks without one, and adding a markdown pipeline for the rest would be
 * a much bigger surface for no visible gain here.
 */

type Segment =
  | { kind: "text"; content: string }
  | { kind: "code"; lang: string; content: string }

/** Split on triple-backtick fences. An unclosed fence renders as code to the end. */
export function parseSegments(input: string): Segment[] {
  const segments: Segment[] = []
  const fence = /```([a-zA-Z0-9+#._-]*)\n?([\s\S]*?)(?:```|$)/g

  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = fence.exec(input)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ kind: "text", content: input.slice(lastIndex, match.index) })
    }
    segments.push({
      kind: "code",
      lang: (match[1] || "text").toLowerCase(),
      content: match[2].replace(/\n$/, "")
    })
    lastIndex = fence.lastIndex
  }

  if (lastIndex < input.length) {
    segments.push({ kind: "text", content: input.slice(lastIndex) })
  }

  return segments
}

interface AnswerTextProps {
  text: string
  className?: string
  /**
   * Allow selecting and copying this answer. Wired to the Detectable toggle: while
   * the overlay is Undetectable (hidden from screen capture) selection and the copy
   * button are both off. The main process refuses the clipboard channel in that
   * state too, so this is the UI half of the rule, not the whole rule.
   */
  allowCopy?: boolean
}

const CopyButton: React.FC<{ value: string }> = ({ value }) => {
  const [state, setState] = React.useState<"idle" | "done" | "blocked">("idle")

  const copy = async () => {
    const res = await window.electronAPI.copyToClipboard(value)
    setState(res?.ok ? "done" : "blocked")
    window.setTimeout(() => setState("idle"), 1400)
  }

  return (
    <button
      onClick={copy}
      aria-label="Copy to clipboard"
      className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded text-white/50 hover:text-white hover:bg-white/10 transition-colors"
      style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
    >
      {state === "done" ? "copied" : state === "blocked" ? "blocked" : "copy"}
    </button>
  )
}

const AnswerText: React.FC<AnswerTextProps> = ({ text, className, allowCopy }) => {
  if (!text) return null

  const segments = parseSegments(text)
  // `select-text` on the child beats the `select-none` on the overlay wrapper.
  const selectClass = allowCopy ? "select-text cursor-text" : "select-none"

  // Nothing fenced — keep the original cheap path.
  if (segments.every((s) => s.kind === "text")) {
    return (
      <div className={`whitespace-pre-wrap ${selectClass} ${className || ""}`}>{text}</div>
    )
  }

  return (
    <div className={`${selectClass} ${className || ""}`}>
      {segments.map((seg, i) =>
        seg.kind === "code" ? (
          <div key={i} className="my-2 rounded-lg overflow-hidden border border-white/10">
            <div className="px-2.5 py-1 flex items-center justify-between text-[10px] uppercase tracking-wider text-white/40 bg-white/5">
              <span>{seg.lang === "text" ? "code" : seg.lang}</span>
              {allowCopy && <CopyButton value={seg.content} />}
            </div>
            <SyntaxHighlighter
              language={seg.lang === "text" ? undefined : seg.lang}
              style={dracula}
              customStyle={{
                margin: 0,
                padding: "10px 12px",
                background: "rgba(0,0,0,0.35)",
                fontSize: "12px",
                lineHeight: 1.5
              }}
              wrapLongLines
            >
              {seg.content}
            </SyntaxHighlighter>
          </div>
        ) : seg.content.trim() === "" ? null : (
          <div key={i} className="whitespace-pre-wrap">
            {seg.content.replace(/^\n+|\n+$/g, "")}
          </div>
        )
      )}
    </div>
  )
}

export default AnswerText
