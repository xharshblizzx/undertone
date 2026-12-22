import { ToastProvider } from "./components/ui/toast"
import Queue from "./_pages/Queue"
import { ToastViewport } from "@radix-ui/react-toast"
import { useEffect, useRef, useState } from "react"
import Solutions from "./_pages/Solutions"
import { QueryClient, QueryClientProvider } from "react-query"
import DashboardApp from "./dashboard/DashboardApp"

declare global {
  interface Window {
    electronAPI: {
      //RANDOM GETTER/SETTERS
      updateContentDimensions: (dimensions: {
        width: number
        height: number
      }) => Promise<void>
      getScreenshots: () => Promise<Array<{ path: string; preview: string }>>

      //GLOBAL EVENTS
      //TODO: CHECK THAT PROCESSING NO SCREENSHOTS AND TAKE SCREENSHOTS ARE BOTH CONDITIONAL
      onUnauthorized: (callback: () => void) => () => void
      onScreenshotTaken: (
        callback: (data: { path: string; preview: string }) => void
      ) => () => void
      onProcessingNoScreenshots: (callback: () => void) => () => void
      onResetView: (callback: () => void) => () => void
      takeScreenshot: () => Promise<{ path: string; preview: string }>

      //INITIAL SOLUTION EVENTS
      deleteScreenshot: (
        path: string
      ) => Promise<{ success: boolean; error?: string }>
      onSolutionStart: (callback: () => void) => () => void
      onSolutionError: (callback: (error: string) => void) => () => void
      onSolutionSuccess: (callback: (data: any) => void) => () => void
      onProblemExtracted: (callback: (data: any) => void) => () => void

      onDebugSuccess: (callback: (data: any) => void) => () => void

      onDebugStart: (callback: () => void) => () => void
      onDebugError: (callback: (error: string) => void) => () => void

      // Audio Processing
      analyzeAudioFromBase64: (data: string, mimeType: string, context?: string) => Promise<{ text: string; timestamp: number; transcript?: string; kind?: 'question' | 'candidate_answer' | 'other'; powerPending?: number }>
      transcribeAudioBase64: (data: string, mimeType: string) => Promise<string>
      respondToTurn: (text: string, context: string, speaker: 'interviewer' | 'candidate') => Promise<{ text: string; timestamp: number; transcript?: string; kind?: 'question' | 'candidate_answer' | 'other'; powerPending?: number }>
      analyzeAudioFile: (path: string) => Promise<{ text: string; timestamp: number; transcript?: string; kind?: 'question' | 'candidate_answer' | 'other' }>

      // Image Processing
      analyzeImageFile: (path: string) => Promise<{ text: string; timestamp: number }>

      moveWindowLeft: () => Promise<void>
      moveWindowRight: () => Promise<void>
      moveWindowUp: () => Promise<void>
      moveWindowDown: () => Promise<void>
      quitApp: () => Promise<void>

      // Cluely v2: profile / dashboard / session
      getProfile: () => Promise<any>
      saveProfile: (patch: any) => Promise<any>
      startCluely: (prep?: any) => Promise<any>
      pickContextFiles: (opts?: { multiple?: boolean }) => Promise<{ name: string; text: string; chars: number; truncated: boolean; error?: string }[]>
      stopCluely: () => Promise<any>
      getSession: () => Promise<any>
      getSessionHistory: () => Promise<any[]>
      getSessionById: (id: string) => Promise<any>
      getDetectable: () => Promise<boolean>
      setDetectable: (value: boolean) => Promise<boolean>
      sessionAddTranscript: (entry: any) => Promise<void>
      sessionAddInsight: (entry: any) => Promise<void>
      runInsight: (kind: string) => Promise<{ kind: string; label: string; text: string; ts: number }>
      showOverlay: () => Promise<void>
      hideOverlay: () => Promise<void>
      onSessionUpdate: (callback: (state: any) => void) => () => void
      onStartListening: (callback: () => void) => () => void
      onStopListening: (callback: () => void) => () => void
      onDetectableChanged: (callback: (value: boolean) => void) => () => void
      logToMain: (msg: string) => void
      setOverlayInteractive: (interactive: boolean) => void
      setOverlayHitRects: (
        rects: Array<{ x: number; y: number; w: number; h: number }>
      ) => void
      copyToClipboard: (
        text: string
      ) => Promise<{ ok: boolean; reason?: "undetectable" }>
      askCopilot: (question: string) => Promise<{ kind: string; label: string; text: string; ts: number }>
      getPrefs: () => Promise<{ speechThreshold: number; micGain: number; silenceHangMs: number; maxSegmentMs: number }>
      savePrefs: (patch: Partial<{ speechThreshold: number; micGain: number; silenceHangMs: number; maxSegmentMs: number }>) => Promise<any>
      resetPrefs: () => Promise<any>
      onPrefsChanged: (callback: (prefs: any) => void) => () => void
      getModes: () => Promise<any[]>
      getModelOptions: () => Promise<{ tier: string; id: string; label: string }[]>
      getPowerMode: () => Promise<boolean>
      setPowerMode: (on: boolean) => Promise<boolean>
      onPowerChanged: (callback: (on: boolean) => void) => () => void
      onPowerAnswer: (callback: (payload: { id: number; text?: string; error?: string }) => void) => () => void
      getActiveMode: () => Promise<any>
      setActiveMode: (id: string) => Promise<any>
      updateMode: (id: string, patch: { prompt?: string; model?: string }) => Promise<any[]>
      onModeChanged: (callback: (mode: any) => void) => () => void
      
      // LLM Model Management
      getCurrentLlmConfig: () => Promise<{ provider: "ollama" | "gemini"; model: string; isOllama: boolean }>
      getAvailableOllamaModels: () => Promise<string[]>
      switchToOllama: (model?: string, url?: string) => Promise<{ success: boolean; error?: string }>
      switchToGemini: (apiKey?: string) => Promise<{ success: boolean; error?: string }>
      testLlmConnection: () => Promise<{ success: boolean; error?: string }>
      
      invoke: (channel: string, ...args: any[]) => Promise<any>
    }
  }
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: Infinity,
      cacheTime: Infinity
    }
  }
})

const OverlayApp: React.FC = () => {
  const [view, setView] = useState<"queue" | "solutions" | "debug">("queue")
  const containerRef = useRef<HTMLDivElement>(null)

  // Effect for height monitoring
  useEffect(() => {
    const cleanup = window.electronAPI.onResetView(() => {
      console.log("Received 'reset-view' message from main process.")
      queryClient.invalidateQueries(["screenshots"])
      queryClient.invalidateQueries(["problem_statement"])
      queryClient.invalidateQueries(["solution"])
      queryClient.invalidateQueries(["new_solution"])
      setView("queue")
    })

    return () => {
      cleanup()
    }
  }, [])

  useEffect(() => {
    if (!containerRef.current) return

    const updateHeight = () => {
      const el = containerRef.current
      if (!el) return

      // The dropdowns (mode menu, listen-source menu) are position:absolute, so they
      // sit OUTSIDE the container's layout box. scrollHeight/scrollWidth therefore
      // don't see them, the overlay window never grows, and the menu gets drawn past
      // the window edge where the OS clips it — which looks exactly like "the button
      // does nothing". Measure the union of every descendant rect instead.
      const base = el.getBoundingClientRect()
      let maxRight = base.right
      let maxBottom = base.bottom

      el.querySelectorAll<HTMLElement>("*").forEach((node) => {
        const r = node.getBoundingClientRect()
        if (r.width === 0 && r.height === 0) return // skip hidden/collapsed nodes
        if (r.right > maxRight) maxRight = r.right
        if (r.bottom > maxBottom) maxBottom = r.bottom
      })

      // A few px of slack so rounded corners and drop shadows aren't shaved off.
      const PAD = 8
      const width = Math.ceil(Math.max(el.scrollWidth, maxRight) + PAD)
      const height = Math.ceil(Math.max(el.scrollHeight, maxBottom) + PAD)
      window.electronAPI?.updateContentDimensions({ width, height })

      // Report which parts of the window are actually solid UI, so the main process
      // can decide click-through from the real cursor position. Direct children cover
      // the bar and the stacked panels; absolutely-positioned descendants cover the
      // dropdown menus, which hang outside their parent's box.
      const rects: Array<{ x: number; y: number; w: number; h: number }> = []
      const push = (node: Element) => {
        const r = node.getBoundingClientRect()
        if (r.width === 0 || r.height === 0) return
        rects.push({ x: r.x, y: r.y, w: r.width, h: r.height })
      }
      Array.from(el.children).forEach(push)
      el.querySelectorAll<HTMLElement>("*").forEach((node) => {
        const s = window.getComputedStyle(node)
        if (s.position === "absolute" || s.position === "fixed") push(node)
      })
      window.electronAPI?.setOverlayHitRects?.(rects)
    }

    const resizeObserver = new ResizeObserver(() => {
      updateHeight()
    })

    // Initial height update
    updateHeight()

    // Observe for changes
    resizeObserver.observe(containerRef.current)

    // Also update height when view changes
    const mutationObserver = new MutationObserver(() => {
      updateHeight()
    })

    mutationObserver.observe(containerRef.current, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true
    })

    return () => {
      resizeObserver.disconnect()
      mutationObserver.disconnect()
    }
  }, [view]) // Re-run when view changes

  useEffect(() => {
    const cleanupFunctions = [
      window.electronAPI.onSolutionStart(() => {
        setView("solutions")
        console.log("starting processing")
      }),

      window.electronAPI.onUnauthorized(() => {
        queryClient.removeQueries(["screenshots"])
        queryClient.removeQueries(["solution"])
        queryClient.removeQueries(["problem_statement"])
        setView("queue")
        console.log("Unauthorized")
      }),
      // Update this reset handler
      window.electronAPI.onResetView(() => {
        console.log("Received 'reset-view' message from main process")

        queryClient.removeQueries(["screenshots"])
        queryClient.removeQueries(["solution"])
        queryClient.removeQueries(["problem_statement"])
        setView("queue")
        console.log("View reset to 'queue' via Command+R shortcut")
      }),
      window.electronAPI.onProblemExtracted((data: any) => {
        if (view === "queue") {
          console.log("Problem extracted successfully")
          queryClient.invalidateQueries(["problem_statement"])
          queryClient.setQueryData(["problem_statement"], data)
        }
      })
    ]
    return () => cleanupFunctions.forEach((cleanup) => cleanup())
  }, [])

  // Click-through is decided in the main process now (see AppState.startOverlayHitTracking):
  // it polls the real cursor position against the rects reported above. Doing it here with
  // DOM mouse events was unreliable, because a click-through window only receives
  // *forwarded* mouse messages and we were depending on that to un-block the very clicks
  // we needed. The main process reads the OS cursor directly, so nothing has to be
  // forwarded for the bar to become clickable.

  return (
    <div ref={containerRef} className="min-h-0 inline-block">
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          {view === "queue" ? (
            <Queue setView={setView} />
          ) : view === "solutions" ? (
            <Solutions setView={setView} />
          ) : (
            <></>
          )}
          <ToastViewport />
        </ToastProvider>
      </QueryClientProvider>
    </div>
  )
}

const App: React.FC = () => {
  const isDashboard = new URLSearchParams(window.location.search).get("w") === "dashboard"
  return isDashboard ? <DashboardApp /> : <OverlayApp />
}

export default App
