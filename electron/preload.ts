import { contextBridge, ipcRenderer } from "electron"

// Forward renderer errors + logs to the main process so they show up in the
// terminal (renderer console is otherwise invisible without DevTools).
window.addEventListener("error", (e) =>
  ipcRenderer.send("renderer-log", { level: "error", msg: `${e.message} @ ${e.filename}:${e.lineno}` })
)
window.addEventListener("unhandledrejection", (e: PromiseRejectionEvent) =>
  ipcRenderer.send("renderer-log", {
    level: "error",
    msg: `unhandledrejection: ${(e.reason && (e.reason.message || e.reason)) || "unknown"}`
  })
)

// Types for the exposed Electron API
interface ElectronAPI {
  updateContentDimensions: (dimensions: {
    width: number
    height: number
  }) => Promise<void>
  getScreenshots: () => Promise<Array<{ path: string; preview: string }>>
  deleteScreenshot: (
    path: string
  ) => Promise<{ success: boolean; error?: string }>
  onScreenshotTaken: (
    callback: (data: { path: string; preview: string }) => void
  ) => () => void
  onSolutionsReady: (callback: (solutions: string) => void) => () => void
  onResetView: (callback: () => void) => () => void
  onSolutionStart: (callback: () => void) => () => void
  onDebugStart: (callback: () => void) => () => void
  onDebugSuccess: (callback: (data: any) => void) => () => void
  onSolutionError: (callback: (error: string) => void) => () => void
  onProcessingNoScreenshots: (callback: () => void) => () => void
  onProblemExtracted: (callback: (data: any) => void) => () => void
  onSolutionSuccess: (callback: (data: any) => void) => () => void

  onUnauthorized: (callback: () => void) => () => void
  onDebugError: (callback: (error: string) => void) => () => void
  takeScreenshot: () => Promise<{ path: string; preview: string }>
  moveWindowLeft: () => Promise<void>
  moveWindowRight: () => Promise<void>
  moveWindowUp: () => Promise<void>
  moveWindowDown: () => Promise<void>
  getProfile: () => Promise<any>
  saveProfile: (patch: any) => Promise<any>
  startCluely: (prep?: any) => Promise<any>
  pickContextFiles: (opts?: { multiple?: boolean }) => Promise<any[]>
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
  analyzeAudioFromBase64: (data: string, mimeType: string, context?: string) => Promise<{ text: string; timestamp: number; transcript?: string; kind?: 'question' | 'candidate_answer' | 'other' }>
  transcribeAudioBase64: (data: string, mimeType: string) => Promise<string>
  respondToTurn: (text: string, context: string, speaker: 'interviewer' | 'candidate') => Promise<{ text: string; timestamp: number; transcript?: string; kind?: 'question' | 'candidate_answer' | 'other'; powerPending?: number }>
  analyzeAudioFile: (path: string) => Promise<{ text: string; timestamp: number; transcript?: string; kind?: 'question' | 'candidate_answer' | 'other' }>
  analyzeImageFile: (path: string) => Promise<{ text: string; timestamp: number }>
  quitApp: () => Promise<void>
  
  // LLM Model Management
  getCurrentLlmConfig: () => Promise<{ provider: "ollama" | "gemini"; model: string; isOllama: boolean }>
  getAvailableOllamaModels: () => Promise<string[]>
  switchToOllama: (model?: string, url?: string) => Promise<{ success: boolean; error?: string }>
  switchToGemini: (apiKey?: string) => Promise<{ success: boolean; error?: string }>
  testLlmConnection: () => Promise<{ success: boolean; error?: string }>
  
  invoke: (channel: string, ...args: any[]) => Promise<any>
}

export const PROCESSING_EVENTS = {
  //global states
  UNAUTHORIZED: "procesing-unauthorized",
  NO_SCREENSHOTS: "processing-no-screenshots",

  //states for generating the initial solution
  INITIAL_START: "initial-start",
  PROBLEM_EXTRACTED: "problem-extracted",
  SOLUTION_SUCCESS: "solution-success",
  INITIAL_SOLUTION_ERROR: "solution-error",

  //states for processing the debugging
  DEBUG_START: "debug-start",
  DEBUG_SUCCESS: "debug-success",
  DEBUG_ERROR: "debug-error"
} as const

// Expose the Electron API to the renderer process
contextBridge.exposeInMainWorld("electronAPI", {
  updateContentDimensions: (dimensions: { width: number; height: number }) =>
    ipcRenderer.invoke("update-content-dimensions", dimensions),
  takeScreenshot: () => ipcRenderer.invoke("take-screenshot"),
  getScreenshots: () => ipcRenderer.invoke("get-screenshots"),
  deleteScreenshot: (path: string) =>
    ipcRenderer.invoke("delete-screenshot", path),

  // Event listeners
  onScreenshotTaken: (
    callback: (data: { path: string; preview: string }) => void
  ) => {
    const subscription = (_: any, data: { path: string; preview: string }) =>
      callback(data)
    ipcRenderer.on("screenshot-taken", subscription)
    return () => {
      ipcRenderer.removeListener("screenshot-taken", subscription)
    }
  },
  onSolutionsReady: (callback: (solutions: string) => void) => {
    const subscription = (_: any, solutions: string) => callback(solutions)
    ipcRenderer.on("solutions-ready", subscription)
    return () => {
      ipcRenderer.removeListener("solutions-ready", subscription)
    }
  },
  onResetView: (callback: () => void) => {
    const subscription = () => callback()
    ipcRenderer.on("reset-view", subscription)
    return () => {
      ipcRenderer.removeListener("reset-view", subscription)
    }
  },
  onSolutionStart: (callback: () => void) => {
    const subscription = () => callback()
    ipcRenderer.on(PROCESSING_EVENTS.INITIAL_START, subscription)
    return () => {
      ipcRenderer.removeListener(PROCESSING_EVENTS.INITIAL_START, subscription)
    }
  },
  onDebugStart: (callback: () => void) => {
    const subscription = () => callback()
    ipcRenderer.on(PROCESSING_EVENTS.DEBUG_START, subscription)
    return () => {
      ipcRenderer.removeListener(PROCESSING_EVENTS.DEBUG_START, subscription)
    }
  },

  onDebugSuccess: (callback: (data: any) => void) => {
    ipcRenderer.on("debug-success", (_event, data) => callback(data))
    return () => {
      ipcRenderer.removeListener("debug-success", (_event, data) =>
        callback(data)
      )
    }
  },
  onDebugError: (callback: (error: string) => void) => {
    const subscription = (_: any, error: string) => callback(error)
    ipcRenderer.on(PROCESSING_EVENTS.DEBUG_ERROR, subscription)
    return () => {
      ipcRenderer.removeListener(PROCESSING_EVENTS.DEBUG_ERROR, subscription)
    }
  },
  onSolutionError: (callback: (error: string) => void) => {
    const subscription = (_: any, error: string) => callback(error)
    ipcRenderer.on(PROCESSING_EVENTS.INITIAL_SOLUTION_ERROR, subscription)
    return () => {
      ipcRenderer.removeListener(
        PROCESSING_EVENTS.INITIAL_SOLUTION_ERROR,
        subscription
      )
    }
  },
  onProcessingNoScreenshots: (callback: () => void) => {
    const subscription = () => callback()
    ipcRenderer.on(PROCESSING_EVENTS.NO_SCREENSHOTS, subscription)
    return () => {
      ipcRenderer.removeListener(PROCESSING_EVENTS.NO_SCREENSHOTS, subscription)
    }
  },

  onProblemExtracted: (callback: (data: any) => void) => {
    const subscription = (_: any, data: any) => callback(data)
    ipcRenderer.on(PROCESSING_EVENTS.PROBLEM_EXTRACTED, subscription)
    return () => {
      ipcRenderer.removeListener(
        PROCESSING_EVENTS.PROBLEM_EXTRACTED,
        subscription
      )
    }
  },
  onSolutionSuccess: (callback: (data: any) => void) => {
    const subscription = (_: any, data: any) => callback(data)
    ipcRenderer.on(PROCESSING_EVENTS.SOLUTION_SUCCESS, subscription)
    return () => {
      ipcRenderer.removeListener(
        PROCESSING_EVENTS.SOLUTION_SUCCESS,
        subscription
      )
    }
  },
  onUnauthorized: (callback: () => void) => {
    const subscription = () => callback()
    ipcRenderer.on(PROCESSING_EVENTS.UNAUTHORIZED, subscription)
    return () => {
      ipcRenderer.removeListener(PROCESSING_EVENTS.UNAUTHORIZED, subscription)
    }
  },
  moveWindowLeft: () => ipcRenderer.invoke("move-window-left"),
  moveWindowRight: () => ipcRenderer.invoke("move-window-right"),
  moveWindowUp: () => ipcRenderer.invoke("move-window-up"),
  moveWindowDown: () => ipcRenderer.invoke("move-window-down"),

  // ----- Profile / dashboard / session (Cluely v2) -----
  getProfile: () => ipcRenderer.invoke("get-profile"),
  saveProfile: (patch: any) => ipcRenderer.invoke("save-profile", patch),
  startCluely: (prep?: any) => ipcRenderer.invoke("start-cluely", prep),
  pickContextFiles: (opts?: { multiple?: boolean }) => ipcRenderer.invoke("pick-context-files", opts),
  stopCluely: () => ipcRenderer.invoke("stop-cluely"),
  getSession: () => ipcRenderer.invoke("get-session"),
  getSessionHistory: () => ipcRenderer.invoke("get-session-history"),
  getSessionById: (id: string) => ipcRenderer.invoke("get-session-by-id", id),
  copyToClipboard: (text: string) => ipcRenderer.invoke("clipboard-write", text),
  getDetectable: () => ipcRenderer.invoke("get-detectable"),
  setDetectable: (value: boolean) => ipcRenderer.invoke("set-detectable", value),
  sessionAddTranscript: (entry: any) => ipcRenderer.invoke("session-add-transcript", entry),
  sessionAddInsight: (entry: any) => ipcRenderer.invoke("session-add-insight", entry),
  runInsight: (kind: string) => ipcRenderer.invoke("run-insight", kind),
  showOverlay: () => ipcRenderer.invoke("show-overlay"),
  hideOverlay: () => ipcRenderer.invoke("hide-overlay"),
  logToMain: (msg: string) => ipcRenderer.send("renderer-log", { level: "log", msg }),
  setOverlayInteractive: (interactive: boolean) => ipcRenderer.send("overlay-interactive", interactive),
  setOverlayHitRects: (rects: Array<{ x: number; y: number; w: number; h: number }>) =>
    ipcRenderer.send("overlay-hit-rects", rects),
  askCopilot: (question: string) => ipcRenderer.invoke("ask-copilot", question),
  getPrefs: () => ipcRenderer.invoke("get-prefs"),
  savePrefs: (patch: any) => ipcRenderer.invoke("save-prefs", patch),
  resetPrefs: () => ipcRenderer.invoke("reset-prefs"),
  onPrefsChanged: (callback: (prefs: any) => void) => {
    const sub = (_: any, prefs: any) => callback(prefs)
    ipcRenderer.on("prefs-changed", sub)
    return () => ipcRenderer.removeListener("prefs-changed", sub)
  },
  getModes: () => ipcRenderer.invoke("get-modes"),
  getModelOptions: () => ipcRenderer.invoke("get-model-options"),
  getPowerMode: () => ipcRenderer.invoke("get-power-mode"),
  setPowerMode: (on: boolean) => ipcRenderer.invoke("set-power-mode", on),
  onPowerChanged: (callback: (on: boolean) => void) => {
    const sub = (_: any, on: boolean) => callback(on)
    ipcRenderer.on("power-changed", sub)
    return () => ipcRenderer.removeListener("power-changed", sub)
  },
  onPowerAnswer: (callback: (payload: { id: number; text?: string; error?: string }) => void) => {
    const sub = (_: any, payload: any) => callback(payload)
    ipcRenderer.on("power-answer", sub)
    return () => ipcRenderer.removeListener("power-answer", sub)
  },
  getActiveMode: () => ipcRenderer.invoke("get-active-mode"),
  setActiveMode: (id: string) => ipcRenderer.invoke("set-active-mode", id),
  updateMode: (id: string, patch: { prompt?: string; model?: string }) =>
    ipcRenderer.invoke("update-mode", id, patch),
  onModeChanged: (callback: (mode: any) => void) => {
    const sub = (_: any, mode: any) => callback(mode)
    ipcRenderer.on("mode-changed", sub)
    return () => ipcRenderer.removeListener("mode-changed", sub)
  },
  onSessionUpdate: (callback: (state: any) => void) => {
    const sub = (_: any, state: any) => callback(state)
    ipcRenderer.on("session-update", sub)
    return () => ipcRenderer.removeListener("session-update", sub)
  },
  onStartListening: (callback: () => void) => {
    const sub = () => callback()
    ipcRenderer.on("start-listening", sub)
    return () => ipcRenderer.removeListener("start-listening", sub)
  },
  onStopListening: (callback: () => void) => {
    const sub = () => callback()
    ipcRenderer.on("stop-listening", sub)
    return () => ipcRenderer.removeListener("stop-listening", sub)
  },
  onDetectableChanged: (callback: (value: boolean) => void) => {
    const sub = (_: any, value: boolean) => callback(value)
    ipcRenderer.on("detectable-changed", sub)
    return () => ipcRenderer.removeListener("detectable-changed", sub)
  },
  analyzeAudioFromBase64: (data: string, mimeType: string, context?: string) => ipcRenderer.invoke("analyze-audio-base64", data, mimeType, context),
  transcribeAudioBase64: (data: string, mimeType: string) => ipcRenderer.invoke("transcribe-audio-base64", data, mimeType),
  respondToTurn: (text: string, context: string, speaker: 'interviewer' | 'candidate') => ipcRenderer.invoke("respond-to-turn", text, context, speaker),
  analyzeAudioFile: (path: string) => ipcRenderer.invoke("analyze-audio-file", path),
  analyzeImageFile: (path: string) => ipcRenderer.invoke("analyze-image-file", path),
  quitApp: () => ipcRenderer.invoke("quit-app"),
  
  // LLM Model Management
  getCurrentLlmConfig: () => ipcRenderer.invoke("get-current-llm-config"),
  getAvailableOllamaModels: () => ipcRenderer.invoke("get-available-ollama-models"),
  switchToOllama: (model?: string, url?: string) => ipcRenderer.invoke("switch-to-ollama", model, url),
  switchToGemini: (apiKey?: string) => ipcRenderer.invoke("switch-to-gemini", apiKey),
  testLlmConnection: () => ipcRenderer.invoke("test-llm-connection"),
  
  invoke: (channel: string, ...args: any[]) => ipcRenderer.invoke(channel, ...args)
} as ElectronAPI)
