import React, { useEffect, useState } from "react"

interface Mode {
  id: string
  label: string
}

interface ExtraDoc {
  name: string
  text: string
}

export interface SessionPrepInput {
  company: string
  role: string
  modeId: string
  jobDescription: string
  resume: string
  coverLetter: string
  notes: string
  extras: ExtraDoc[]
  rememberResume: boolean
}

interface SessionSetupProps {
  onStart: (prep: SessionPrepInput) => Promise<void>
  onCancel: () => void
}

type DocKey = "jobDescription" | "resume" | "coverLetter" | "notes"

const inputCls =
  "w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-white/30 outline-none focus:border-sky-400/50"

interface DocFieldProps {
  label: string
  hint: string
  value: string
  fileName: string
  placeholder: string
  rows: number
  busy: boolean
  onChange: (v: string) => void
  onUpload: () => void
  onClear: () => void
}

function DocField({ label, hint, value, fileName, placeholder, rows, busy, onChange, onUpload, onClear }: DocFieldProps) {
  return (
    <div>
      <div className="flex items-center justify-between mb-1.5">
        <div>
          <span className="text-sm font-medium text-white/85">{label}</span>
          <span className="text-xs text-white/40 ml-2">{hint}</span>
        </div>
        <div className="flex items-center gap-2">
          {value && (
            <span className="text-[11px] text-emerald-300/80">
              ✓ {fileName ? `${fileName} · ` : ""}
              {value.length.toLocaleString()} chars
            </span>
          )}
          {value && (
            <button onClick={onClear} className="text-[11px] text-white/40 hover:text-white">
              Clear
            </button>
          )}
          <button
            onClick={onUpload}
            disabled={busy}
            className="text-xs bg-white/10 hover:bg-white/15 border border-white/10 rounded-lg px-2.5 py-1 disabled:opacity-50"
          >
            {busy ? "Reading…" : "Upload file"}
          </button>
        </div>
      </div>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={rows}
        placeholder={placeholder}
        className={`${inputCls} resize-y leading-relaxed`}
      />
    </div>
  )
}

/**
 * New-session setup: load the job description, resume, cover letter, notes and
 * any extra files so the copilot answers AS the candidate from real experience.
 * Everything stays on this Mac; text is extracted locally.
 */
const SessionSetup: React.FC<SessionSetupProps> = ({ onStart, onCancel }) => {
  const [company, setCompany] = useState("")
  const [role, setRole] = useState("")
  const [modes, setModes] = useState<Mode[]>([])
  const [modeId, setModeId] = useState("")
  const [docs, setDocs] = useState<Record<DocKey, string>>({ jobDescription: "", resume: "", coverLetter: "", notes: "" })
  const [names, setNames] = useState<Record<DocKey, string>>({ jobDescription: "", resume: "", coverLetter: "", notes: "" })
  const [extras, setExtras] = useState<ExtraDoc[]>([])
  const [rememberResume, setRememberResume] = useState(true)
  const [busy, setBusy] = useState<DocKey | "extras" | null>(null)
  const [starting, setStarting] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    window.electronAPI.getProfile().then((p) => {
      if (p?.resumeText) {
        setDocs((d) => ({ ...d, resume: p.resumeText }))
        setNames((n) => ({ ...n, resume: p.resumeName || "Saved resume" }))
      }
    })
    Promise.all([window.electronAPI.getModes(), window.electronAPI.getActiveMode()]).then(([ms, active]) => {
      setModes(ms || [])
      setModeId(active?.id || "")
    })
  }, [])

  const setDoc = (key: DocKey, value: string, name = "") => {
    setDocs((d) => ({ ...d, [key]: value }))
    setNames((n) => ({ ...n, [key]: name }))
  }

  const reportErrors = (files: { name: string; error?: string; truncated?: boolean }[]) => {
    const bad = files.filter((f) => f.error).map((f) => `${f.name}: ${f.error}`)
    const cut = files.filter((f) => f.truncated).map((f) => f.name)
    const msgs = [...bad, ...(cut.length ? [`Trimmed (very long): ${cut.join(", ")}`] : [])]
    setNotice(msgs.length ? msgs.join(" · ") : null)
  }

  const uploadInto = async (key: DocKey) => {
    setBusy(key)
    try {
      const files = await window.electronAPI.pickContextFiles({ multiple: false })
      reportErrors(files)
      const ok = files.find((f) => f.text)
      if (ok) setDoc(key, ok.text, ok.name)
    } finally {
      setBusy(null)
    }
  }

  const uploadExtras = async () => {
    setBusy("extras")
    try {
      const files = await window.electronAPI.pickContextFiles({ multiple: true })
      reportErrors(files)
      const ok = files.filter((f) => f.text).map((f) => ({ name: f.name, text: f.text }))
      if (ok.length) setExtras((e) => [...e, ...ok].slice(0, 8))
    } finally {
      setBusy(null)
    }
  }

  const start = async (withDocs: boolean) => {
    setStarting(true)
    try {
      await onStart(
        withDocs
          ? { company, role, modeId, ...docs, extras, rememberResume }
          : { company: "", role: "", modeId, jobDescription: "", resume: "", coverLetter: "", notes: "", extras: [], rememberResume: false }
      )
    } finally {
      setStarting(false)
    }
  }

  const loaded = [
    docs.resume && "Resume",
    docs.jobDescription && "Job description",
    docs.coverLetter && "Cover letter",
    docs.notes && "Notes",
    extras.length && `${extras.length} file${extras.length > 1 ? "s" : ""}`
  ].filter(Boolean) as string[]

  return (
    <div className="text-white space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <button onClick={onCancel} className="text-white/50 hover:text-white text-sm">
            ‹ Back
          </button>
          <h1 className="text-2xl font-semibold mt-2">New session</h1>
          <p className="text-white/50 text-sm mt-1">
            Add what you have. Undertone answers <span className="text-white/80">as you</span>, from your real experience,
            tailored to the role. Everything stays on this Mac.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <input value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Company (e.g. Datadog)" className={inputCls} />
        <input value={role} onChange={(e) => setRole(e.target.value)} placeholder="Role (e.g. Cloud Security Engineer)" className={inputCls} />
      </div>

      {modes.length > 0 && (
        <div>
          <div className="text-sm font-medium text-white/85 mb-1.5">Mode</div>
          <div className="flex flex-wrap gap-1.5">
            {modes.map((m) => (
              <button
                key={m.id}
                onClick={() => setModeId(m.id)}
                className={`px-3 py-1.5 rounded-full text-xs border transition ${
                  modeId === m.id ? "bg-white text-black border-white" : "bg-white/5 text-white/70 border-white/10 hover:border-white/25"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <DocField
        label="Job description"
        hint="paste or upload the posting"
        value={docs.jobDescription}
        fileName={names.jobDescription}
        placeholder="Paste the job description…"
        rows={5}
        busy={busy === "jobDescription"}
        onChange={(v) => setDoc("jobDescription", v)}
        onUpload={() => uploadInto("jobDescription")}
        onClear={() => setDoc("jobDescription", "")}
      />

      <div>
        <DocField
          label="Resume"
          hint="PDF, Word, or text"
          value={docs.resume}
          fileName={names.resume}
          placeholder="Paste your resume…"
          rows={5}
          busy={busy === "resume"}
          onChange={(v) => setDoc("resume", v)}
          onUpload={() => uploadInto("resume")}
          onClear={() => setDoc("resume", "")}
        />
        <label className="flex items-center gap-2 mt-2 text-xs text-white/55 cursor-pointer select-none">
          <input type="checkbox" checked={rememberResume} onChange={(e) => setRememberResume(e.target.checked)} />
          Remember my resume for future sessions (and quick start)
        </label>
      </div>

      <DocField
        label="Cover letter"
        hint="optional"
        value={docs.coverLetter}
        fileName={names.coverLetter}
        placeholder="Paste your cover letter…"
        rows={3}
        busy={busy === "coverLetter"}
        onChange={(v) => setDoc("coverLetter", v)}
        onUpload={() => uploadInto("coverLetter")}
        onClear={() => setDoc("coverLetter", "")}
      />

      <DocField
        label="Notes"
        hint="stories, talking points, salary range, interviewer names…"
        value={docs.notes}
        fileName={names.notes}
        placeholder="e.g. Lead with the IAM cleanup project. Interviewer is the security team lead."
        rows={3}
        busy={busy === "notes"}
        onChange={(v) => setDoc("notes", v)}
        onUpload={() => uploadInto("notes")}
        onClear={() => setDoc("notes", "")}
      />

      <div>
        <div className="flex items-center justify-between mb-1.5">
          <div>
            <span className="text-sm font-medium text-white/85">Other files</span>
            <span className="text-xs text-white/40 ml-2">company research, project write-ups, prep docs (up to 8)</span>
          </div>
          <button
            onClick={uploadExtras}
            disabled={busy === "extras" || extras.length >= 8}
            className="text-xs bg-white/10 hover:bg-white/15 border border-white/10 rounded-lg px-2.5 py-1 disabled:opacity-50"
          >
            {busy === "extras" ? "Reading…" : "Add files"}
          </button>
        </div>
        {extras.length > 0 && (
          <div className="space-y-1.5">
            {extras.map((e, i) => (
              <div key={`${e.name}-${i}`} className="flex items-center justify-between rounded-lg bg-white/[0.04] border border-white/10 px-3 py-2 text-sm">
                <span className="truncate text-white/80">📄 {e.name}</span>
                <span className="flex items-center gap-3 shrink-0">
                  <span className="text-[11px] text-white/40">{e.text.length.toLocaleString()} chars</span>
                  <button onClick={() => setExtras((x) => x.filter((_, j) => j !== i))} className="text-[11px] text-white/40 hover:text-white">
                    Remove
                  </button>
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {notice && (
        <div className="rounded-lg bg-amber-400/10 border border-amber-300/20 px-3 py-2 text-xs text-amber-200/90">{notice}</div>
      )}

      <div className="flex items-center justify-between pt-2 border-t border-white/10">
        <div className="text-xs text-white/45">
          {loaded.length ? `Loaded: ${loaded.join(" · ")}` : "Nothing loaded yet — you can still start."}
          <div className="mt-0.5 text-white/35">Undertone builds your brief right after you start (~20s). Answers work immediately.</div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => start(false)}
            disabled={starting}
            className="text-sm text-white/60 hover:text-white px-3 py-2 disabled:opacity-50"
          >
            Quick start
          </button>
          <button
            onClick={() => start(true)}
            disabled={starting}
            className="flex items-center gap-2 bg-gradient-to-r from-sky-500 to-indigo-500 hover:opacity-90 rounded-xl px-4 py-2.5 text-sm font-medium disabled:opacity-60"
          >
            ✦ {starting ? "Starting…" : "Start session"}
          </button>
        </div>
      </div>
    </div>
  )
}

export default SessionSetup
