import React from "react"

/**
 * Minimal, safe markdown for model output shown in the dashboard (brief, notes):
 * "#/##/### headings", "- / * / 1." list items, **bold**, blank-line paragraphs.
 * Builds React elements only — no HTML injection.
 */
function inline(text: string, keyBase: string): React.ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") && part.length > 4 ? (
      <strong key={`${keyBase}-${i}`} className="font-semibold text-white">
        {part.slice(2, -2)}
      </strong>
    ) : (
      <React.Fragment key={`${keyBase}-${i}`}>{part}</React.Fragment>
    )
  )
}

const MarkdownLite: React.FC<{ text: string }> = ({ text }) => {
  const lines = text.replace(/\r\n?/g, "\n").split("\n")
  const out: React.ReactNode[] = []
  let list: React.ReactNode[] = []
  const flush = (k: number) => {
    if (list.length) {
      out.push(
        <ul key={`ul-${k}`} className="list-disc pl-5 space-y-1 my-2 marker:text-white/30">
          {list}
        </ul>
      )
      list = []
    }
  }
  lines.forEach((raw, i) => {
    const line = raw.trimEnd()
    const h = line.match(/^(#{1,3})\s+(.*)$/)
    const li = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)$/)
    if (h) {
      flush(i)
      const size = h[1].length === 1 ? "text-lg" : h[1].length === 2 ? "text-base" : "text-sm"
      out.push(
        <div key={i} className={`${size} font-semibold text-sky-200 mt-5 mb-1.5 first:mt-0`}>
          {inline(h[2], `h${i}`)}
        </div>
      )
    } else if (li) {
      list.push(<li key={i}>{inline(li[1], `li${i}`)}</li>)
    } else if (!line.trim()) {
      flush(i)
    } else {
      flush(i)
      out.push(
        <p key={i} className="my-1.5">
          {inline(line, `p${i}`)}
        </p>
      )
    }
  })
  flush(lines.length)
  return <div className="text-[14px] leading-relaxed text-white/90">{out}</div>
}

export default MarkdownLite
