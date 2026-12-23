import React, { useEffect, useRef, useState } from "react"

interface Prefs {
  speechThreshold: number
  micGain: number
  silenceHangMs: number
  maxSegmentMs: number
}

/**
 * Audio tuning with a live test meter. Lets the user raise gain / lower the
 * speech threshold until their voice reliably crosses the trigger line.
 */
const AudioSettings: React.FC = () => {
  const [prefs, setPrefs] = useState<Prefs | null>(null)
  const [testing, setTesting] = useState(false)
  const [level, setLevel] = useState(0)
  const [peak, setPeak] = useState(0)
  const [err, setErr] = useState<string | null>(null)

  const streamRef = useRef<MediaStream | null>(null)
  const ctxRef = useRef<AudioContext | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const gainRef = useRef<GainNode | null>(null)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  useEffect(() => {
    window.electronAPI.getPrefs().then(setPrefs)
    return () => stopTest()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Keep the test meter's gain in sync while dragging the slider.
  useEffect(() => {
    if (gainRef.current && prefs) gainRef.current.gain.value = prefs.micGain
  }, [prefs?.micGain])

  const update = async (patch: Partial<Prefs>) => {
    const next = await window.electronAPI.savePrefs(patch)
    setPrefs(next)
  }

  const startTest = async () => {
    setErr(null)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      streamRef.current = stream
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      const ctx = new AudioCtx()
      const src = ctx.createMediaStreamSource(stream)
      const gain = ctx.createGain()
      gain.gain.value = prefs?.micGain ?? 2.5
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 512
      src.connect(gain)
      gain.connect(analyser)
      ctxRef.current = ctx
      analyserRef.current = analyser
      gainRef.current = gain
      setPeak(0)
      setTesting(true)
      timerRef.current = setInterval(() => {
        const a = analyserRef.current
        if (!a) return
        const buf = new Uint8Array(a.fftSize)
        a.getByteTimeDomainData(buf)
        let sumSq = 0
        for (let i = 0; i < buf.length; i++) {
          const v = (buf[i] - 128) / 128
          sumSq += v * v
        }
        const rms = Math.sqrt(sumSq / buf.length)
        setLevel(rms)
        setPeak((p) => Math.max(p, rms))
      }, 60)
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not open the microphone")
    }
  }

  const stopTest = () => {
    if (timerRef.current) clearInterval(timerRef.current)
    timerRef.current = null
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    ctxRef.current?.close().catch(() => {})
    ctxRef.current = null
    analyserRef.current = null
    gainRef.current = null
    setTesting(false)
    setLevel(0)
  }

  if (!prefs) return <div className="text-white/40 text-sm">Loading…</div>

  // Meter is scaled so the threshold sits at a readable position.
  const scale = Math.max(0.03, prefs.speechThreshold * 6)
  const pct = (v: number) => Math.min(100, (v / scale) * 100)
  const speaking = level > prefs.speechThreshold

  return (
    <div className="max-w-xl space-y-6 text-white">
      <div>
        <h2 className="text-lg font-medium mb-1">Microphone sensitivity</h2>
        <p className="text-white/50 text-sm">
          Undertone only sends audio to be transcribed when it hears speech. If it isn't picking you up,
          raise the gain or lower the threshold until your normal speaking voice turns the bar green.
        </p>
      </div>

      {/* Live meter */}
      <div className="rounded-xl bg-white/[0.04] border border-white/10 p-4">
        <div className="flex items-center justify-between mb-3">
          <span className="text-sm text-white/70">Live input</span>
          <button
            onClick={testing ? stopTest : startTest}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium border transition ${
              testing
                ? "bg-red-500/20 border-red-400/30 text-red-200"
                : "bg-emerald-500/20 border-emerald-400/30 text-emerald-200"
            }`}
          >
            {testing ? "Stop test" : "Test mic"}
          </button>
        </div>

        <div className="relative h-4 rounded-full bg-white/10 overflow-hidden">
          <div
            className={`h-full transition-[width] duration-75 ${speaking ? "bg-emerald-400" : "bg-white/35"}`}
            style={{ width: `${pct(level)}%` }}
          />
          {/* Threshold marker */}
          <div
            className="absolute top-0 bottom-0 w-0.5 bg-amber-300"
            style={{ left: `${pct(prefs.speechThreshold)}%` }}
            title="Speech threshold"
          />
        </div>
        <div className="flex items-center justify-between mt-2 text-[11px] text-white/45">
          <span>
            level {level.toFixed(4)} · peak {peak.toFixed(4)}
          </span>
          <span className={speaking ? "text-emerald-300" : ""}>
            {testing ? (speaking ? "hearing you ✓" : "too quiet") : "idle"}
          </span>
        </div>
        {err && <div className="mt-2 text-[11px] text-amber-300/90">{err}</div>}
      </div>

      {/* Sliders */}
      <div className="space-y-5">
        <div>
          <div className="flex items-center justify-between text-sm mb-1">
            <label className="text-white/70">Speech threshold</label>
            <span className="text-white/45 text-xs">{prefs.speechThreshold.toFixed(4)}</span>
          </div>
          <input
            type="range"
            min={0.0005}
            max={0.02}
            step={0.0005}
            value={prefs.speechThreshold}
            onChange={(e) => update({ speechThreshold: Number(e.target.value) })}
            className="w-full"
          />
          <p className="text-[11px] text-white/40 mt-1">Lower = more sensitive (may trigger on noise).</p>
        </div>

        <div>
          <div className="flex items-center justify-between text-sm mb-1">
            <label className="text-white/70">Mic gain</label>
            <span className="text-white/45 text-xs">{prefs.micGain.toFixed(1)}×</span>
          </div>
          <input
            type="range"
            min={1}
            max={10}
            step={0.1}
            value={prefs.micGain}
            onChange={(e) => update({ micGain: Number(e.target.value) })}
            className="w-full"
          />
          <p className="text-[11px] text-white/40 mt-1">Boosts a quiet mic before detection.</p>
        </div>

        <div>
          <div className="flex items-center justify-between text-sm mb-1">
            <label className="text-white/70">Pause before answering</label>
            <span className="text-white/45 text-xs">{prefs.silenceHangMs} ms</span>
          </div>
          <input
            type="range"
            min={200}
            max={2000}
            step={50}
            value={prefs.silenceHangMs}
            onChange={(e) => update({ silenceHangMs: Number(e.target.value) })}
            className="w-full"
          />
          <p className="text-[11px] text-white/40 mt-1">Shorter = snappier, but may cut you off mid-sentence.</p>
        </div>

        <div>
          <div className="flex items-center justify-between text-sm mb-1">
            <label className="text-white/70">Max utterance length</label>
            <span className="text-white/45 text-xs">{(prefs.maxSegmentMs / 1000).toFixed(0)} s</span>
          </div>
          <input
            type="range"
            min={3000}
            max={20000}
            step={1000}
            value={prefs.maxSegmentMs}
            onChange={(e) => update({ maxSegmentMs: Number(e.target.value) })}
            className="w-full"
          />
        </div>
      </div>

      <button
        onClick={async () => setPrefs(await window.electronAPI.resetPrefs())}
        className="text-white/50 hover:text-white text-sm"
      >
        Reset to defaults
      </button>
    </div>
  )
}

export default AudioSettings
