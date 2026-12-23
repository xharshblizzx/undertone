import React, { useEffect, useState } from "react"

interface HomeProps {
  name: string
  onStart: () => void
  onOpenSession: (id: string) => void
  onOpenSettings: () => void
}

interface SessionSummary {
  id: string
  title: string
  startedAt: number | null
  endedAt: number | null
}

function DetectableToggle() {
  const [detectable, setDetectable] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    window.electronAPI.getDetectable().then(setDetectable)
    const off = window.electronAPI.onDetectableChanged(setDetectable)
    return off
  }, [])

  // Drive state from the value main returns (single source of truth) so the
  // switch can never get out of sync with the actual window state.
  const toggle = async () => {
    if (busy) return
    setBusy(true)
    try {
      const result = await window.electronAPI.setDetectable(!detectable)
      setDetectable(!!result)
    } finally {
      setBusy(false)
    }
  }

  return (
    <button
      onClick={toggle}
      disabled={busy}
      className="flex items-center gap-2 bg-white/5 hover:bg-white/10 border border-white/10 rounded-full pl-3 pr-1.5 py-1.5 text-sm transition disabled:opacity-60"
      title={
        detectable
          ? "Detectable: the overlay IS visible in screen recordings/shares"
          : "Undetectable: the overlay is hidden from screen recordings/shares"
      }
    >
      <span className={detectable ? "text-amber-300/90" : "text-emerald-300/90"}>
        {detectable ? "👁 Detectable" : "🛡 Undetectable"}
      </span>
      <span
        className={`w-9 h-5 rounded-full transition-colors relative ${
          detectable ? "bg-amber-500/80" : "bg-emerald-500/70"
        }`}
      >
        <span
          className="absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all duration-200"
          style={{ left: detectable ? 18 : 2 }}
        />
      </span>
    </button>
  )
}

/** ⚡ Power Mode toggle — Opus 5.5 for big tasks. Mirrors the overlay's ⚡ button. */
function PowerToggle() {
  const [power, setPower] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    window.electronAPI.getPowerMode?.().then((on) => setPower(!!on)).catch(() => {})
    const off = window.electronAPI.onPowerChanged?.((on) => setPower(!!on))
    return () => off?.()
  }, [])

  const toggle = async () => {
    if (busy) return
    setBusy(true)
    try {
      setPower(!!(await window.electronAPI.setPowerMode(!power)))
    } finally {
      setBusy(false)
    }
  }

  return (
    <button
      onClick={toggle}
      disabled={busy}
      className={`flex items-center gap-2 border rounded-full pl-3 pr-1.5 py-1.5 text-sm transition disabled:opacity-60 ${
        power ? "bg-amber-400/10 border-amber-300/30" : "bg-white/5 hover:bg-white/10 border-white/10"
      }`}
      title={
        power
          ? "Power Mode ON: Opus 5.5 with complete, in-depth answers. Slower, uses more of your plan."
          : "Power Mode: switch to Opus 5.5 for big tasks (hard coding, system design, long answers)"
      }
    >
      <span className={power ? "text-amber-300" : "text-white/70"}>⚡ Power{power ? " · Opus 5.5" : ""}</span>
      <span className={`w-9 h-5 rounded-full transition-colors relative ${power ? "bg-amber-500/80" : "bg-white/15"}`}>
        <span
          className="absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all duration-200"
          style={{ left: power ? 18 : 2 }}
        />
      </span>
    </button>
  )
}

/** Dashboard landing: start a session, toggle detectability, review past sessions. */
const Home: React.FC<HomeProps> = ({ name, onStart, onOpenSession, onOpenSettings }) => {
  const [history, setHistory] = useState<SessionSummary[]>([])

  useEffect(() => {
    window.electronAPI.getSessionHistory().then((h) => setHistory(h || []))
  }, [])

  return (
    <div className="text-white">
      {/* Top bar */}
      <div className="flex items-center justify-between mb-8">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 text-lg font-semibold">
            <span className="w-6 h-6 rounded-lg bg-gradient-to-br from-sky-400 to-indigo-500 flex items-center justify-center text-xs">✦</span>
            Undertone
          </div>
          <DetectableToggle />
          <PowerToggle />
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={onOpenSettings}
            className="w-9 h-9 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 flex items-center justify-center text-white/70"
            title="Settings & Modes"
          >
            ⚙️
          </button>
          <button
            onClick={onStart}
            className="flex items-center gap-2 bg-gradient-to-r from-sky-500 to-indigo-500 hover:opacity-90 rounded-xl px-4 py-2.5 text-sm font-medium shadow-lg shadow-sky-500/20 transition"
          >
            <span>✦</span> Start Undertone
          </button>
        </div>
      </div>

      <p className="text-white/50 text-sm mb-6">
        {history.length ? `Welcome back, ${name || "there"}.` : "No upcoming meetings."}
      </p>

      {history.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/12 py-16 flex flex-col items-center text-center">
          <div className="w-12 h-12 rounded-xl bg-white/5 flex items-center justify-center text-2xl mb-4">🖥️</div>
          <h2 className="text-lg font-semibold mb-1">Start your first session</h2>
          <p className="text-white/50 text-sm max-w-sm mb-5">
            Undertone listens to your meetings and transcribes everything in real-time, gives live AI help, and
            generates searchable summaries afterward.
          </p>
          <button
            onClick={onStart}
            className="bg-white/10 hover:bg-white/20 border border-white/15 rounded-xl px-5 py-2.5 text-sm font-medium transition"
          >
            Start Undertone
          </button>
        </div>
      ) : (
        <div>
          <h2 className="text-sm font-medium text-white/60 mb-3">Past sessions</h2>
          <div className="space-y-2">
            {history.map((s) => (
              <button
                key={s.id}
                onClick={() => onOpenSession(s.id)}
                className="w-full flex items-center justify-between rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 px-4 py-3 text-left transition"
              >
                <div>
                  <div className="text-sm font-medium">{s.title}</div>
                  <div className="text-xs text-white/40">
                    {s.startedAt ? new Date(s.startedAt).toLocaleString() : ""}
                  </div>
                </div>
                <span className="text-white/30">›</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* How it works */}
      <div className="mt-10 grid grid-cols-2 gap-3">
        <div className="rounded-xl bg-white/[0.03] border border-white/8 p-4">
          <div className="text-sky-300 text-sm font-medium mb-1">1 · Ask Undertone about the meeting</div>
          <p className="text-white/50 text-xs leading-relaxed">
            It listens and transcribes everything in real-time, so you can ask about anything that was said.
          </p>
        </div>
        <div className="rounded-xl bg-white/[0.03] border border-white/8 p-4">
          <div className="text-sky-300 text-sm font-medium mb-1">2 · Live help, on screen</div>
          <p className="text-white/50 text-xs leading-relaxed">
            Hit Start Undertone and the floating overlay pops up with answers, follow-ups, fact-checks, and recaps.
          </p>
        </div>
      </div>
    </div>
  )
}

export default Home
