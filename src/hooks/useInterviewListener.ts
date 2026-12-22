import { useCallback, useEffect, useRef, useState } from "react"

export type ListenSource = "system" | "mic"

// Voice-activity segmentation: cut a segment as soon as the speaker pauses,
// so answers appear right after a question ends instead of on a fixed timer.
const MIN_SEG_MS = 1000 // ignore ultra-short blips
const POLL_MS = 50 // VAD sampling interval
const MIN_BLOB_BYTES = 1200 // skip near-empty blobs before hitting whisper
// Speech segments are stitched into one speaker "turn" and only classified once
// the turn ends, so a long question with pauses gets ONE answer instead of one
// per fragment ("…the right." / "Path for you."). A turn ends after
// turnEndMs of silence, sooner if it ends with "?", and is capped in length.
const MAX_TURN_MS = 25000 // force-finish even if it never goes quiet
const TURN_CONTEXT_TURNS = 4
// Adaptive noise floor: the speech threshold tracks a low percentile of the last
// few seconds of audio, so steady background sound (music, a fan, room tone)
// doesn't count as speech forever, and a calibration taken while someone was
// already talking doesn't leave the listener deaf. Capped so speech
// (RMS ~0.1–0.5 after gain) always clears it.
const NOISE_WINDOW_SAMPLES = 6000 / POLL_MS
const NOISE_PERCENTILE = 0.15
const NOISE_MULTIPLIER = 2.2
const MAX_THRESHOLD = 0.05

// Tunable defaults; overridden by saved prefs (Settings → Audio).
const DEFAULT_TUNING = {
  speechThreshold: 0.004,
  micGain: 2.5,
  silenceHangMs: 600,
  maxSegmentMs: 8000,
  turnEndMs: 1200
}

/** Segments of the current speaker turn, in recording order. */
interface Turn {
  parts: (string | undefined)[] // undefined = still transcribing
  pending: number
  startedAt: number
}

function newTurn(): Turn {
  return { parts: [], pending: 0, startedAt: 0 }
}

/** Speech threshold for a window of recent RMS samples (see NOISE_* above). */
function adaptiveThreshold(samples: number[], base: number): { floor: number; threshold: number } {
  if (samples.length === 0) return { floor: 0, threshold: base }
  const sorted = [...samples].sort((a, b) => a - b)
  const floor = sorted[Math.floor((sorted.length - 1) * NOISE_PERCENTILE)]
  const threshold = Math.min(MAX_THRESHOLD, Math.max(base, floor * NOISE_MULTIPLIER))
  return { floor, threshold }
}

function turnText(turn: Turn): string {
  return turn.parts.filter((p): p is string => !!p).join(" ").replace(/\s+/g, " ").trim()
}

function log(msg: string) {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(window.electronAPI as any)?.logToMain?.(`[listen] ${msg}`)
  } catch {
    // ignore
  }
  // eslint-disable-next-line no-console
  console.log("[listen]", msg)
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => resolve((reader.result as string).split(",")[1] || "")
    reader.onerror = () => reject(new Error("Failed to read audio blob"))
    reader.readAsDataURL(blob)
  })
}

/**
 * Continuous "interview copilot" listener.
 * Captures system audio (the interviewer) or the mic and segments on silence
 * (VAD), sending each utterance to the local Whisper -> Claude pipeline. Only
 * the interviewer's questions produce an answer; the candidate's own answers
 * get a short evaluation. Falls back to the microphone if system-audio loopback
 * isn't available on this machine.
 */
export function useInterviewListener() {
  const [isListening, setIsListening] = useState(false)
  // Default to system audio: the point of the app is to hear the interviewer /
  // lecturer, not the user. (This used to default to "mic", which disagreed with
  // sourceRef below and meant the app always listened to the user instead.)
  const [source, setSource] = useState<ListenSource>("system")
  const [devices, setDevices] = useState<{ id: string; label: string }[]>([])
  const [answer, setAnswer] = useState<string>("")
  const [evaluation, setEvaluation] = useState<string>("")
  const [transcript, setTranscript] = useState<string>("")
  const [thinking, setThinking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Live input loudness (post-gain RMS) so the UI can show a meter and the user
  // can tell whether it's actually hearing them.
  const [level, setLevel] = useState(0)
  // Measured ambient noise floor (post-gain) from start-up calibration.
  const [noiseFloor, setNoiseFloor] = useState(0)
  // ⚡ Power Mode: the quick answer shows first, then an Opus deep answer
  // replaces it. powerIdRef ties the pending deep answer to the latest question
  // so a slow reply for an older question never overwrites a newer one.
  const [deep, setDeep] = useState(false)
  const [deepPending, setDeepPending] = useState(false)
  const powerIdRef = useRef<number | null>(null)

  useEffect(() => {
    const off = window.electronAPI.onPowerAnswer?.((payload) => {
      if (!payload || payload.id !== powerIdRef.current) return
      powerIdRef.current = null
      setDeepPending(false)
      if (payload.text) {
        setAnswer(payload.text)
        setDeep(true)
      } else if (payload.error) {
        setError(`Deep answer failed (kept the quick one): ${payload.error}`)
      }
    })
    return () => off?.()
  }, [])

  const streamRef = useRef<MediaStream | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const listeningRef = useRef(false)
  const seqRef = useRef(0)
  const lastAppliedRef = useRef(0)
  const historyRef = useRef<string[]>([])
  const sourceRef = useRef<ListenSource>("system")

  // VAD state
  const audioCtxRef = useRef<AudioContext | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const tuningRef = useRef({ ...DEFAULT_TUNING })
  const gainNodeRef = useRef<GainNode | null>(null)
  // Effective threshold after calibrating against the room's noise floor.
  const effThresholdRef = useRef(DEFAULT_TUNING.speechThreshold)
  const vadTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const segStartRef = useRef(0)
  const lastLoudRef = useRef(0)
  const hadSpeechRef = useRef(false)
  const lastRmsLogRef = useRef(0)
  // Turn assembly. lastSpeechAtRef is NOT reset per segment (lastLoudRef is), so
  // it measures real silence across segment boundaries.
  const turnRef = useRef<Turn>(newTurn())
  const lastSpeechAtRef = useRef(0)
  const busyRef = useRef(0) // in-flight transcriptions + classifications
  const rmsWindowRef = useRef<number[]>([]) // recent RMS samples for the noise floor

  // Keep tuning in sync with saved prefs, applying gain live while listening.
  useEffect(() => {
    const apply = (p: Partial<typeof DEFAULT_TUNING> | null) => {
      if (!p) return
      tuningRef.current = { ...tuningRef.current, ...p }
      if (gainNodeRef.current && typeof p.micGain === "number") {
        gainNodeRef.current.gain.value = p.micGain
      }
    }
    window.electronAPI.getPrefs?.().then(apply)
    const off = window.electronAPI.onPrefsChanged?.(apply)
    return () => off?.()
  }, [])

  // Enumerate audio input devices (mic, BlackHole, etc.). Labels are only
  // populated after mic permission has been granted once.
  const listDevices = useCallback(async () => {
    try {
      const all = await navigator.mediaDevices.enumerateDevices()
      const inputs = all
        .filter((d) => d.kind === "audioinput")
        .map((d, i) => ({ id: d.deviceId, label: d.label || `Microphone ${i + 1}` }))
      setDevices(inputs)
      log(`devices: ${inputs.map((d) => d.label).join(" | ") || "(none/labels hidden)"}`)
      return inputs
    } catch {
      return []
    }
  }, [])

  const trackBusy = useCallback((delta: number) => {
    busyRef.current = Math.max(0, busyRef.current + delta)
    setThinking(busyRef.current > 0)
  }, [])

  // Classify + answer one complete speaker turn.
  const respondToTurn = useCallback(
    async (text: string) => {
      const id = ++seqRef.current
      const context = historyRef.current.slice(-TURN_CONTEXT_TURNS).join("\n")
      historyRef.current.push(text)
      if (historyRef.current.length > 8) historyRef.current.shift()
      const mic = sourceRef.current === "mic"
      // One transcript line per turn, so the dashboard reads as whole sentences.
      window.electronAPI.sessionAddTranscript({ speaker: mic ? "Me" : "Interviewer", text, ts: Date.now() })
      trackBusy(1)
      try {
        const res = await window.electronAPI.respondToTurn(text, context, mic ? "candidate" : "interviewer")
        log(`turn #${id} -> kind=${res.kind || "?"} text="${text.slice(0, 80)}"`)
        // Only apply if this is the newest result (turns can finish out of order).
        if (id < lastAppliedRef.current || !listeningRef.current) return
        lastAppliedRef.current = id
        const reply = (res.text || "").trim()
        if (res.kind === "question" && reply) {
          setAnswer(reply)
          setEvaluation("")
          setDeep(false)
          powerIdRef.current = typeof res.powerPending === "number" ? res.powerPending : null
          setDeepPending(powerIdRef.current !== null)
          window.electronAPI.sessionAddInsight({ kind: "answer", label: "Suggested answer", text: reply, ts: Date.now() })
        } else if (res.kind === "candidate_answer" && reply) {
          setEvaluation(reply)
          window.electronAPI.sessionAddInsight({ kind: "coach", label: "Answer check", text: reply, ts: Date.now() })
        }
        // kind === "other" (or empty) -> leave the panel unchanged
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to answer")
      } finally {
        trackBusy(-1)
      }
    },
    [trackBusy]
  )

  // Ends the current turn when the speaker has really stopped. Called from the
  // VAD loop and after each transcription lands.
  const maybeFinishTurn = useCallback(() => {
    const turn = turnRef.current
    if (!listeningRef.current || turn.parts.length === 0 || turn.pending > 0) return
    const text = turnText(turn)
    if (!text) {
      turnRef.current = newTurn() // only noise/hallucinations — drop it
      return
    }
    const now = performance.now()
    const silentFor = now - lastSpeechAtRef.current
    const { turnEndMs, silenceHangMs } = tuningRef.current
    const endsWithQuestion = /\?["')\s]*$/.test(text)
    const tooLong = now - turn.startedAt >= MAX_TURN_MS
    const done = tooLong || silentFor >= turnEndMs || (endsWithQuestion && silentFor >= silenceHangMs)
    if (!done) return
    turnRef.current = newTurn()
    void respondToTurn(text)
  }, [respondToTurn])

  // Speech-to-text for one segment; the result joins the current turn.
  const processBlob = useCallback(
    async (blob: Blob) => {
      if (blob.size < MIN_BLOB_BYTES) {
        log(`segment too small (${blob.size} bytes) — skipping`)
        return
      }
      const turn = turnRef.current
      const idx = turn.parts.length
      if (idx === 0) turn.startedAt = performance.now()
      turn.parts.push(undefined)
      turn.pending++
      trackBusy(1)
      try {
        const b64 = await blobToBase64(blob)
        const text = await window.electronAPI.transcribeAudioBase64(b64, blob.type)
        turn.parts[idx] = text || ""
        log(`segment ${idx + 1} of turn (${blob.size} bytes) -> "${(text || "").slice(0, 60)}"`)
      } catch (err) {
        turn.parts[idx] = ""
        log(`transcription failed: ${err instanceof Error ? err.message : err}`)
      } finally {
        turn.pending--
        trackBusy(-1)
      }
      if (turnRef.current === turn && listeningRef.current) {
        const live = turnText(turn)
        if (live) setTranscript(live)
        maybeFinishTurn()
      }
    },
    [trackBusy, maybeFinishTurn]
  )

  const startSegment = useCallback(() => {
    const stream = streamRef.current
    if (!stream || !listeningRef.current) return
    const chunks: Blob[] = []
    const recorder = new MediaRecorder(stream)
    segStartRef.current = performance.now()
    lastLoudRef.current = performance.now()
    hadSpeechRef.current = false
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data)
    }
    recorder.onstop = () => {
      const hadSpeech = hadSpeechRef.current
      const blob = new Blob(chunks, { type: chunks[0]?.type || "audio/webm" })
      // Immediately open the next segment so we never miss the next utterance.
      if (listeningRef.current) startSegment()
      // Only spend a whisper+Claude round-trip when we actually heard speech.
      if (hadSpeech) void processBlob(blob)
    }
    recorderRef.current = recorder
    recorder.start()
  }, [processBlob])

  // Runs continuously while listening: decides when to end the current segment.
  const runVad = useCallback(() => {
    const analyser = analyserRef.current
    const recorder = recorderRef.current
    if (!analyser || !recorder || recorder.state === "inactive") return
    const buf = new Uint8Array(analyser.fftSize)
    analyser.getByteTimeDomainData(buf)
    let sumSq = 0
    for (let i = 0; i < buf.length; i++) {
      const v = (buf[i] - 128) / 128
      sumSq += v * v
    }
    const rms = Math.sqrt(sumSq / buf.length)
    const now = performance.now()
    const { silenceHangMs, maxSegmentMs } = tuningRef.current
    const window = rmsWindowRef.current
    window.push(rms)
    if (window.length > NOISE_WINDOW_SAMPLES) window.shift()
    const { floor, threshold: speechThreshold } = adaptiveThreshold(window, tuningRef.current.speechThreshold)
    effThresholdRef.current = speechThreshold
    // Surface the live level for the on-screen meter.
    setLevel(rms)
    // Throttled log so we can confirm audio is actually coming in.
    if (now - lastRmsLogRef.current > 2000) {
      lastRmsLogRef.current = now
      setNoiseFloor(floor)
      log(`level rms=${rms.toFixed(4)} floor=${floor.toFixed(4)} (speech>${speechThreshold.toFixed(4)})`)
    }
    if (rms > speechThreshold) {
      hadSpeechRef.current = true
      lastLoudRef.current = now
      lastSpeechAtRef.current = now
    }
    maybeFinishTurn()
    const dur = now - segStartRef.current
    const paused = hadSpeechRef.current && dur >= MIN_SEG_MS && now - lastLoudRef.current >= silenceHangMs
    if (paused || dur >= maxSegmentMs) {
      log(`cut segment (reason=${paused ? "pause" : "maxlen"}, hadSpeech=${hadSpeechRef.current})`)
      try {
        recorder.stop() // triggers onstop -> process + next segment
      } catch {
        // ignore
      }
    }
  }, [maybeFinishTurn])

  const start = useCallback(
    async (requested: ListenSource, deviceId?: string) => {
      setError(null)
      setAnswer("")
      setEvaluation("")
      setTranscript("")
      setDeep(false)
      setDeepPending(false)
      powerIdRef.current = null
      historyRef.current = []
      turnRef.current = newTurn()
      lastSpeechAtRef.current = 0
      busyRef.current = 0
      let active = requested
      log(`start() requested source=${requested} device=${deviceId || "default"}`)
      try {
        let stream: MediaStream
        if (requested === "system") {
          // getDisplayMedia loopback. Verified working on macOS 26 + Electron 33
          // via setDisplayMediaRequestHandler({ audio: "loopback" }) in main.ts —
          // no BlackHole or other virtual audio device needed.
          try {
            const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })
            display.getVideoTracks().forEach((t) => t.stop())
            const audioTracks = display.getAudioTracks()
            log(`getDisplayMedia ok — ${audioTracks.length} system-audio track(s)`)
            if (audioTracks.length === 0) throw new Error("No system-audio track returned")
            stream = new MediaStream(audioTracks)
          } catch (sysErr) {
            log(`system audio failed: ${sysErr instanceof Error ? sysErr.message : sysErr} — falling back to mic`)
            setError("Couldn't capture system audio — falling back to your mic. Grant Screen Recording permission in System Settings → Privacy & Security → Screen Recording, then restart the app.")
            stream = await navigator.mediaDevices.getUserMedia({ audio: true })
            active = "mic"
          }
        } else {
          // Reliable path: capture from a specific input device (default mic, or
          // a virtual device like BlackHole that carries the interviewer's audio).
          stream = await navigator.mediaDevices.getUserMedia({
            audio: deviceId ? { deviceId: { exact: deviceId } } : true
          })
        }
        const gotAudio = stream.getAudioTracks().length
        log(`stream ready — source=${active}, audio tracks=${gotAudio}, label="${stream.getAudioTracks()[0]?.label || ""}"`)
        streamRef.current = stream
        setSource(active)
        sourceRef.current = active
        // Labels are now available — refresh the device list for the picker.
        void listDevices()

        // Set up the analyser that powers voice-activity detection.
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
        const ctx = new AudioCtx()
        const srcNode = ctx.createMediaStreamSource(stream)
        // Software gain so a quiet mic still crosses the speech threshold.
        const gain = ctx.createGain()
        gain.gain.value = tuningRef.current.micGain
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 512
        srcNode.connect(gain)
        gain.connect(analyser)
        audioCtxRef.current = ctx
        analyserRef.current = analyser
        gainNodeRef.current = gain
        effThresholdRef.current = tuningRef.current.speechThreshold
        rmsWindowRef.current = []
        // The noise floor is tracked continuously in runVad (adaptiveThreshold),
        // replacing a one-shot 800ms calibration that could catch silence (then
        // steady background sound counted as speech forever) or speech (then the
        // threshold was so high it stopped hearing anyone).
        log(`analyser ready — gain=${tuningRef.current.micGain}, threshold=${tuningRef.current.speechThreshold} (adaptive)`)

        listeningRef.current = true
        setIsListening(true)
        startSegment()
        vadTimerRef.current = setInterval(runVad, POLL_MS)
        log("listening started")
      } catch (err) {
        const m = err instanceof Error ? err.message : "Could not start listening"
        log(`start() failed: ${m}`)
        setError(
          m.toLowerCase().includes("permission") || m.toLowerCase().includes("denied")
            ? "Microphone/Screen permission denied. Grant it in System Settings → Privacy, then click Listen again."
            : m
        )
      }
    },
    [startSegment, runVad]
  )

  const stop = useCallback(() => {
    listeningRef.current = false
    setIsListening(false)
    if (vadTimerRef.current) {
      clearInterval(vadTimerRef.current)
      vadTimerRef.current = null
    }
    try {
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        recorderRef.current.stop()
      }
    } catch {
      // ignore
    }
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    audioCtxRef.current?.close().catch(() => {})
    audioCtxRef.current = null
    analyserRef.current = null
    gainNodeRef.current = null
    turnRef.current = newTurn()
    busyRef.current = 0
    setThinking(false)
    setLevel(0)
    setNoiseFloor(0)
    setDeepPending(false)
    powerIdRef.current = null
  }, [])

  const toggle = useCallback(
    (src: ListenSource, deviceId?: string) => {
      if (listeningRef.current) {
        stop()
      } else {
        void start(src, deviceId)
      }
    },
    [start, stop]
  )

  return {
    isListening,
    source,
    devices,
    answer,
    evaluation,
    transcript,
    thinking,
    error,
    level,
    noiseFloor,
    deep,
    deepPending,
    start,
    stop,
    toggle,
    listDevices
  }
}
