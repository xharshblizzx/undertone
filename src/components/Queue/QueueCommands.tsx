import React, { useState, useEffect } from "react"
import {
  IoImageOutline,
  IoEyeOutline,
  IoEyeOffOutline,
  IoGridOutline,
  IoMicOutline,
  IoChevronDownOutline,
  IoReturnDownBackOutline,
  IoPaperPlaneOutline,
  IoGlassesOutline,
  IoFlash,
  IoFlashOutline
} from "react-icons/io5"
import { useInterviewListener } from "../../hooks/useInterviewListener"
import InterviewPanel from "./InterviewPanel"
import InsightsBar from "./InsightsBar"
import AnswerText from "../ui/AnswerText"

interface QueueCommandsProps {
  onTooltipVisibilityChange: (visible: boolean, height: number) => void
  screenshots: Array<{ path: string; preview: string }>
  onChatToggle: () => void
  onSettingsToggle: () => void
}

const DRAG: React.CSSProperties = { WebkitAppRegion: "drag" } as React.CSSProperties

interface Mode {
  id: string
  label: string
  model: string
}

/** Cluely-style floating overlay: an "Ask anything" bar + a toolbar of working actions. */
const QueueCommands: React.FC<QueueCommandsProps> = ({ onSettingsToggle }) => {
  // "system" = hear the interviewer/lecturer (loopback), not the user's own voice.
  const [listenChoice, setListenChoice] = useState<string>("system")
  const [detectable, setDetectableState] = useState(false)
  const [modes, setModes] = useState<Mode[]>([])
  const [activeMode, setActiveMode] = useState<Mode | null>(null)
  const [showModes, setShowModes] = useState(false)
  const [showSource, setShowSource] = useState(false)
  const [ask, setAsk] = useState("")
  const [askAnswer, setAskAnswer] = useState("")
  const [askLoading, setAskLoading] = useState(false)
  // ⚡ Power Mode (Opus 5.5 for big tasks), synced with main + the dashboard.
  const [power, setPower] = useState(false)
  // Whether the answer currently shown in the Ask panel came from Power Mode.
  const [askPower, setAskPower] = useState(false)

  const {
    isListening,
    source: activeSource,
    devices,
    answer,
    evaluation,
    transcript,
    thinking,
    error: listenError,
    level,
    deep,
    deepPending,
    start: startListening,
    stop: stopListening,
    listDevices
  } = useInterviewListener()

  // Session timer while listening (mirrors Cluely's 00:09 readout).
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    if (!isListening) {
      setElapsed(0)
      return
    }
    const started = Date.now()
    const t = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000)
    return () => clearInterval(t)
  }, [isListening])
  const clock = `${Math.floor(elapsed / 60)}:${(elapsed % 60).toString().padStart(2, "0")}`

  useEffect(() => {
    void listDevices()
    window.electronAPI.getDetectable().then(setDetectableState)
    window.electronAPI.getModes().then(setModes)
    window.electronAPI.getActiveMode().then(setActiveMode)
    const offDetect = window.electronAPI.onDetectableChanged(setDetectableState)
    const offMode = window.electronAPI.onModeChanged((m) => setActiveMode(m))
    return () => {
      offDetect()
      offMode()
    }
  }, [listDevices])

  const beginListening = (choice: string) => {
    if (choice === "system") startListening("system")
    else if (choice === "default") startListening("mic")
    else startListening("mic", choice)
  }

  useEffect(() => {
    const offStart = window.electronAPI.onStartListening(() => beginListening(listenChoice))
    const offStop = window.electronAPI.onStopListening(() => stopListening())
    return () => {
      offStart()
      offStop()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startListening, stopListening, listenChoice])

  useEffect(() => {
    window.electronAPI.getPowerMode?.().then((on) => setPower(!!on)).catch(() => {})
    const off = window.electronAPI.onPowerChanged?.((on) => setPower(!!on))
    return () => off?.()
  }, [])

  const togglePower = async () => {
    const next = !power
    setPower(next) // optimistic; main confirms via power-changed
    try {
      setPower(!!(await window.electronAPI.setPowerMode(next)))
    } catch {
      setPower(!next)
    }
  }

  const toggleDetectable = () => {
    const next = !detectable
    setDetectableState(next)
    window.electronAPI.setDetectable(next)
  }

  const pickMode = async (id: string) => {
    const m = await window.electronAPI.setActiveMode(id)
    setActiveMode(m)
    setShowModes(false)
  }

  const submitAsk = async () => {
    const q = ask.trim()
    if (!q || askLoading) return
    setAskLoading(true)
    setAskAnswer("")
    setAskPower(power)
    try {
      const r = await window.electronAPI.askCopilot(q)
      setAskAnswer(r.text)
      setAsk("")
    } catch (err) {
      setAskAnswer(err instanceof Error ? err.message : "Something went wrong.")
    } finally {
      setAskLoading(false)
    }
  }

  // Screenshot the screen, then ask Claude about it. Result reuses the Ask answer panel.
  const captureAndAnalyze = async () => {
    if (askLoading) return
    setAskLoading(true)
    setAskAnswer("")
    setAskPower(power)
    try {
      const shot = await window.electronAPI.takeScreenshot()
      const r = await window.electronAPI.analyzeImageFile(shot.path)
      setAskAnswer(r.text)
    } catch (err) {
      setAskAnswer(
        err instanceof Error ? err.message : "Couldn't analyze the screenshot."
      )
    } finally {
      setAskLoading(false)
    }
  }

  const iconBtn =
    "w-8 h-8 rounded-lg flex items-center justify-center text-white/70 hover:text-white hover:bg-white/10 transition-colors"

  return (
    <div className="w-[540px] max-w-[94vw]">
      {/* ===== Main bar ===== */}
      {/* No `overflow-hidden` here on purpose. The mode / listen-source menus are
          position:absolute and hang BELOW this bar, and their containing block lives
          inside it — so overflow-hidden clipped them away entirely (the bar bottom is
          ~107px, the menu starts at ~108px). The buttons worked all along; the menus
          were just invisible. */}
      {/* `relative z-30` matters: .copilot-panel sets backdrop-filter, which creates a
          stacking context. Without an explicit order the answer panel below (also a
          .copilot-panel, and later in the DOM) painted OVER this bar's dropdown menus,
          so the mode list opened *behind* the answer text. */}
      <div className="relative z-30 rounded-2xl copilot-panel" style={DRAG}>
        {/* Ask input */}
        <div className="flex items-center gap-2 px-4 py-3">
          <input
            value={ask}
            onChange={(e) => setAsk(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitAsk()
            }}
            placeholder="Ask anything about your screen"
            autoComplete="off"
            spellCheck={false}
            className="flex-1 bg-transparent outline-none text-[15px] text-white placeholder-white/35"
          />
          <button
            onClick={submitAsk}
            disabled={askLoading}
            className="w-9 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-white/80 disabled:opacity-50"
            data-tip="Ask (Enter)"
            data-tip-pos="bottom"
            data-tip-align="right"
            aria-label="Ask"
          >
            {askLoading ? (
              <span className="animate-pulse text-xs">…</span>
            ) : (
              <IoReturnDownBackOutline className="w-4 h-4" />
            )}
          </button>
        </div>

        {/* Toolbar */}
        <div className="flex items-center gap-1 px-2.5 py-1.5 border-t border-white/10">
          {/* Left: settings / incognito indicator */}
          <button
            className={iconBtn}
            onClick={onSettingsToggle}
            data-tip={detectable ? "Settings" : "Settings · undetectable"}
            data-tip-align="left"
            aria-label="Open settings"
          >
            {detectable ? (
              <IoPaperPlaneOutline className="w-[18px] h-[18px]" />
            ) : (
              <IoGlassesOutline className="w-[18px] h-[18px] text-sky-300" />
            )}
          </button>

          <div className="flex-1" />

          {/* Center actions */}
          <button
            className={`${iconBtn} ${askLoading ? "opacity-40" : ""}`}
            data-tip="Screenshot & solve"
            aria-label="Screenshot and solve"
            disabled={askLoading}
            onClick={captureAndAnalyze}
          >
            <IoImageOutline className="w-[18px] h-[18px]" />
          </button>
          <button
            className={`${iconBtn} ${!detectable ? "text-sky-300 bg-sky-400/10" : ""}`}
            data-tip={detectable ? "Visible in screen shares" : "Hidden from screen shares"}
            aria-label="Toggle undetectable"
            onClick={toggleDetectable}
          >
            {detectable ? <IoEyeOutline className="w-[18px] h-[18px]" /> : <IoEyeOffOutline className="w-[18px] h-[18px]" />}
          </button>
          <button
            className={`${iconBtn} ${power ? "text-amber-300 bg-amber-400/15 shadow-[0_0_12px_rgba(251,191,36,0.25)]" : ""}`}
            data-tip={power ? "Power on · Opus 5.5" : "Power mode · Opus 5.5"}
            aria-label="Toggle Power Mode"
            onClick={togglePower}
          >
            {power ? <IoFlash className="w-[18px] h-[18px]" /> : <IoFlashOutline className="w-[18px] h-[18px]" />}
          </button>
          <div className="relative">
            <button
              className={`${iconBtn} ${showModes ? "bg-white/10 text-white" : ""}`}
              data-tip={`Mode: ${activeMode?.label || "…"}`}
              aria-label="Switch mode"
              onClick={() => setShowModes((s) => !s)}
            >
              <IoGridOutline className="w-[18px] h-[18px]" />
            </button>
          </div>

          <div className="w-px h-4 bg-white/15 mx-1" />

          {/* Listen (waveform/mic) */}
          <div className="relative">
            <button
              className={`${iconBtn} ${isListening ? "text-red-300 bg-red-400/10" : ""}`}
              data-tip={isListening ? "Stop listening" : "Start listening"}
              aria-label={isListening ? "Stop listening" : "Start listening"}
              onClick={() => (isListening ? stopListening() : setShowSource((s) => !s))}
            >
              <IoMicOutline className={`w-[18px] h-[18px] ${isListening ? "animate-pulse" : ""}`} />
            </button>
            {showSource && !isListening && (
              <div
                className="absolute top-10 left-0 z-50 w-60 rounded-xl copilot-panel p-1.5"
                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
              >
                <div className="text-[10px] uppercase tracking-wider text-white/40 px-2 py-1">Listen to</div>
                {/* System audio first: hearing the interviewer is the default intent. */}
                <button
                  onClick={() => {
                    setListenChoice("system")
                    setShowSource(false)
                    beginListening("system")
                  }}
                  className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[12px] hover:bg-white/10 ${
                    listenChoice === "system" ? "text-sky-300 bg-sky-400/10" : "text-white/80"
                  }`}
                >
                  🖥️ Them — system audio (default)
                  <div className="text-[10px] text-white/40">Interviewer / lecture. Your mic stays off.</div>
                </button>
                <button
                  onClick={() => {
                    setListenChoice("default")
                    setShowSource(false)
                    beginListening("default")
                  }}
                  className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[12px] hover:bg-white/10 ${
                    listenChoice === "default" ? "text-sky-300 bg-sky-400/10" : "text-white/80"
                  }`}
                >
                  🎤 Me — my mic
                  <div className="text-[10px] text-white/40">Coaches your own answers.</div>
                </button>
                {devices
                  .filter((d) => d.id && d.id !== "default")
                  .map((d) => (
                    <button
                      key={d.id}
                      onClick={() => {
                        setListenChoice(d.id)
                        setShowSource(false)
                        beginListening(d.id)
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg text-[12px] text-white/80 hover:bg-white/10 truncate"
                    >
                      {/BlackHole|Aggregate|Loopback|Multi/i.test(d.label) ? "🔊 " : "🎤 "}
                      {d.label}
                    </button>
                  ))}
                <div className="text-[10px] text-white/30 px-2 py-1 leading-snug">
                  Other input devices are listed above if you use a virtual audio device.
                </div>
              </div>
            )}
          </div>

          <div className="flex-1" />

          {/* Live meter + timer while listening, otherwise the active mode */}
          {isListening ? (
            <div className="flex items-center gap-2 px-1">
              {/* Input level bars — visible proof it's hearing you */}
              <span className="flex items-end gap-[2px] h-3.5" data-tip="Mic level" data-tip-align="right">
                {[0.25, 0.5, 0.75, 1].map((step, i) => {
                  const on = level > 0.004 * step * 2
                  return (
                    <span
                      key={i}
                      className={`w-[3px] rounded-sm transition-all ${on ? "bg-emerald-400" : "bg-white/20"}`}
                      style={{ height: on ? 4 + step * 10 : 3 }}
                    />
                  )
                })}
              </span>
              <span className="text-[12px] text-white/70 tabular-nums">{clock}</span>
              <button
                onClick={() => stopListening()}
                className="w-6 h-6 rounded-md bg-red-500/20 hover:bg-red-500/30 border border-red-400/30 flex items-center justify-center"
                data-tip="Stop listening"
                data-tip-align="right"
                aria-label="Stop listening"
              >
                <span className="w-2.5 h-2.5 rounded-[2px] bg-red-400" />
              </button>
            </div>
          ) : (
            // This looked like a dropdown but was a plain <div> with no handler, so
            // clicking it could never do anything. It now opens the same mode menu.
            <button
              onClick={() => setShowModes((s) => !s)}
              data-tip="Change mode"
              data-tip-align="right"
              aria-label="Change mode"
              className={`flex items-center gap-1 text-[12px] px-1.5 py-1 rounded-lg hover:bg-white/10 transition-colors ${
                showModes ? "text-white bg-white/10" : "text-white/60"
              }`}
            >
              <span>{activeMode?.label || "Ready"}</span>
              <IoChevronDownOutline className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* One mode menu, anchored to the BAR's right edge and hanging below it, so it
            opens into open space instead of on top of the answer. Both the grid icon
            and the mode label open this same menu. */}
        {showModes && (
          <div
            className="absolute right-3 top-full mt-1 z-50 w-60 rounded-xl copilot-panel p-1.5"
            style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
          >
            <div className="text-[10px] uppercase tracking-wider text-white/40 px-2 py-1">Mode</div>
            {modes.map((m) => (
              <button
                key={m.id}
                onClick={() => pickMode(m.id)}
                className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[12px] flex items-center justify-between hover:bg-white/10 ${
                  activeMode?.id === m.id ? "text-sky-300 bg-sky-400/10" : "text-white/80"
                }`}
              >
                {m.label}
                <span className="text-[9px] text-white/30 uppercase">{m.model}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* ===== Ask answer ===== */}
      {(askAnswer || askLoading) && (
        <div className="relative z-10 mt-2 rounded-2xl copilot-panel p-3.5 text-white" style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}>
          <div className="flex items-center justify-between mb-1.5">
            <span className="flex items-center gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-300/90">
                Answer
              </span>
              {askPower && (
                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-400/15 text-amber-300 border border-amber-300/20">
                  ⚡ Opus 5.5
                </span>
              )}
            </span>
            {askAnswer &&
              (detectable ? (
                <button
                  onClick={() => window.electronAPI.copyToClipboard(askAnswer)}
                  data-tip="Copy the whole answer"
                  data-tip-align="right"
                  className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded text-white/50 hover:text-white hover:bg-white/10 transition-colors"
                >
                  copy all
                </button>
              ) : (
                <span
                  className="text-[10px] text-white/30"
                  data-tip="Turn Undetectable off (eye icon) to copy"
                  data-tip-align="right"
                >
                  copy off · undetectable
                </span>
              ))}
          </div>
          <div className="copilot-scroll pr-1 text-[13.5px] leading-relaxed text-white/90">
            {askAnswer ? (
              <AnswerText text={askAnswer} allowCopy={detectable} />
            ) : (
              <span className="text-white/40 animate-pulse">
                {askPower ? "⚡ thinking deeply with Opus 5.5… (big answers can take up to a minute)" : "thinking…"}
              </span>
            )}
          </div>
        </div>
      )}

      {/* ===== Live insights + interview panel ===== */}
      {isListening && (
        <div className="relative z-10" style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}>
          <InsightsBar allowCopy={detectable} />
        </div>
      )}
      <div className="relative z-10" style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}>
        <InterviewPanel
          isListening={isListening}
          source={activeSource}
          answer={answer}
          evaluation={evaluation}
          transcript={transcript}
          thinking={thinking}
          error={listenError}
          allowCopy={detectable}
          deep={deep}
          deepPending={deepPending}
        />
      </div>
    </div>
  )
}

export default QueueCommands
