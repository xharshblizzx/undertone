// ipcHandlers.ts

import { ipcMain, app, clipboard, dialog, BrowserWindow } from "electron"
import { ACCEPTED_EXTENSIONS, extractFileText } from "./ContextDocs"
import { AppState } from "./main"
import { MODEL_IDS, MODEL_LABELS, MODEL_TIERS } from "./models"

export function initializeIpcHandlers(appState: AppState): void {
  // Surface renderer logs/errors in the terminal.
  ipcMain.on("renderer-log", (_e, payload: { level: string; msg: string }) => {
    const tag = payload?.level === "error" ? "[renderer:error]" : "[renderer]"
    console.log(tag, payload?.msg)
  })

  // Overlay click-through toggle (fire-and-forget for low latency on hover).
  ipcMain.on(
    "overlay-hit-rects",
    (_e, rects: Array<{ x: number; y: number; w: number; h: number }>) => {
      appState.setOverlayHitRects(rects)
    }
  )

  ipcMain.on("overlay-interactive", (_e, interactive: boolean) => {
    appState.setOverlayInteractive(!!interactive)
  })

  ipcMain.handle(
    "update-content-dimensions",
    async (event, { width, height }: { width: number; height: number }) => {
      if (width && height) {
        appState.setWindowDimensions(width, height)
      }
    }
  )

  ipcMain.handle("delete-screenshot", async (event, path: string) => {
    return appState.deleteScreenshot(path)
  })

  ipcMain.handle("take-screenshot", async () => {
    try {
      const screenshotPath = await appState.takeScreenshot()
      const preview = await appState.getImagePreview(screenshotPath)
      return { path: screenshotPath, preview }
    } catch (error) {
      console.error("Error taking screenshot:", error)
      throw error
    }
  })

  ipcMain.handle("get-screenshots", async () => {
    console.log({ view: appState.getView() })
    try {
      let previews = []
      if (appState.getView() === "queue") {
        previews = await Promise.all(
          appState.getScreenshotQueue().map(async (path) => ({
            path,
            preview: await appState.getImagePreview(path)
          }))
        )
      } else {
        previews = await Promise.all(
          appState.getExtraScreenshotQueue().map(async (path) => ({
            path,
            preview: await appState.getImagePreview(path)
          }))
        )
      }
      previews.forEach((preview: any) => console.log(preview.path))
      return previews
    } catch (error) {
      console.error("Error getting screenshots:", error)
      throw error
    }
  })

  ipcMain.handle("toggle-window", async () => {
    appState.toggleMainWindow()
  })

  ipcMain.handle("reset-queues", async () => {
    try {
      appState.clearQueues()
      console.log("Screenshot queues have been cleared.")
      return { success: true }
    } catch (error: any) {
      console.error("Error resetting queues:", error)
      return { success: false, error: error.message }
    }
  })

  // IPC handler for analyzing audio from base64 data
  // ⚡ Power Mode stage 2: the fast model detected a question — deepen it with
  // Opus in the background and push the full answer when it lands. The quick
  // answer still returns immediately so the user isn't staring at nothing.
  const startPowerDeepening = (result: any, context?: string) => {
    if (!appState.isPowerMode() || result?.kind !== "question" || !result.transcript) return result
    const powerId = Date.now()
    appState.processingHelper
      .getLLMHelper()
      .deepAnswer(result.transcript, context || "", appState.profileStore.promptContext())
      .then((text) => {
        appState.broadcast("power-answer", { id: powerId, text })
        appState.sessionStore.addInsight({ kind: "power", label: "⚡ Deep answer (Opus 5.5)", text, ts: Date.now() })
      })
      .catch((err) => {
        console.error("Power Mode deep answer failed:", err)
        appState.broadcast("power-answer", { id: powerId, error: err?.message || "Deep answer failed" })
      })
    return { ...result, powerPending: powerId }
  }

  ipcMain.handle("analyze-audio-base64", async (event, data: string, mimeType: string, context?: string) => {
    try {
      const result: any = await appState.processingHelper.processAudioBase64(data, mimeType, context)
      return startPowerDeepening(result, context)
    } catch (error: any) {
      console.error("Error in analyze-audio-base64 handler:", error)
      throw error
    }
  })

  // Live listening, split in two so a long question isn't chopped into pieces:
  // the overlay transcribes each speech segment as it arrives, stitches them into
  // one speaker turn, and only classifies/answers once the turn has ended.
  ipcMain.handle("transcribe-audio-base64", async (_event, data: string, mimeType: string) => {
    if (typeof data !== "string" || typeof mimeType !== "string") throw new Error("Invalid audio payload")
    try {
      return await appState.processingHelper.getLLMHelper().transcribeAudioBase64(data, mimeType)
    } catch (error: any) {
      console.error("Error in transcribe-audio-base64 handler:", error)
      throw error
    }
  })

  ipcMain.handle("respond-to-turn", async (_event, text: string, context?: string, speaker?: string) => {
    if (typeof text !== "string") throw new Error("Invalid turn text")
    const who = speaker === "interviewer" || speaker === "candidate" ? speaker : "unknown"
    try {
      const result = await appState.processingHelper
        .getLLMHelper()
        .respondToUtterance(text.slice(0, 8000), typeof context === "string" ? context : "", who)
      return startPowerDeepening(result, context)
    } catch (error: any) {
      console.error("Error in respond-to-turn handler:", error)
      throw error
    }
  })

  // IPC handler for analyzing audio from file path
  ipcMain.handle("analyze-audio-file", async (event, path: string) => {
    try {
      const result = await appState.processingHelper.processAudioFile(path)
      return result
    } catch (error: any) {
      console.error("Error in analyze-audio-file handler:", error)
      throw error
    }
  })

  // IPC handler for analyzing image from file path
  ipcMain.handle("analyze-image-file", async (event, path: string) => {
    try {
      const result = await appState.processingHelper.getLLMHelper().analyzeImageFile(path)
      return result
    } catch (error: any) {
      console.error("Error in analyze-image-file handler:", error)
      throw error
    }
  })

  ipcMain.handle("gemini-chat", async (event, message: string) => {
    try {
      const result = await appState.processingHelper.getLLMHelper().chatWithGemini(message);
      return result;
    } catch (error: any) {
      console.error("Error in gemini-chat handler:", error);
      throw error;
    }
  });

  ipcMain.handle("quit-app", () => {
    app.quit()
  })

  // Window movement handlers
  ipcMain.handle("move-window-left", async () => {
    appState.moveWindowLeft()
  })

  ipcMain.handle("move-window-right", async () => {
    appState.moveWindowRight()
  })

  ipcMain.handle("move-window-up", async () => {
    appState.moveWindowUp()
  })

  ipcMain.handle("move-window-down", async () => {
    appState.moveWindowDown()
  })

  ipcMain.handle("center-and-show-window", async () => {
    appState.centerAndShowWindow()
  })

  // LLM Model Management Handlers
  ipcMain.handle("get-current-llm-config", async () => {
    try {
      const llmHelper = appState.processingHelper.getLLMHelper();
      return {
        provider: llmHelper.getCurrentProvider(),
        model: llmHelper.getCurrentModel(),
        isOllama: llmHelper.isUsingOllama()
      };
    } catch (error: any) {
      console.error("Error getting current LLM config:", error);
      throw error;
    }
  });

  ipcMain.handle("get-available-ollama-models", async () => {
    try {
      const llmHelper = appState.processingHelper.getLLMHelper();
      const models = await llmHelper.getOllamaModels();
      return models;
    } catch (error: any) {
      console.error("Error getting Ollama models:", error);
      throw error;
    }
  });

  ipcMain.handle("switch-to-ollama", async (_, model?: string, url?: string) => {
    try {
      const llmHelper = appState.processingHelper.getLLMHelper();
      await llmHelper.switchToOllama(model, url);
      return { success: true };
    } catch (error: any) {
      console.error("Error switching to Ollama:", error);
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("switch-to-gemini", async (_, apiKey?: string) => {
    try {
      const llmHelper = appState.processingHelper.getLLMHelper();
      await llmHelper.switchToGemini(apiKey);
      return { success: true };
    } catch (error: any) {
      console.error("Error switching to Gemini:", error);
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("test-llm-connection", async () => {
    try {
      const llmHelper = appState.processingHelper.getLLMHelper();
      const result = await llmHelper.testConnection();
      return result;
    } catch (error: any) {
      console.error("Error testing LLM connection:", error);
      return { success: false, error: error.message };
    }
  });

  // ===== Profile (local personalization) =====
  ipcMain.handle("get-profile", async () => appState.profileStore.get())
  ipcMain.handle("save-profile", async (_, patch) => appState.profileStore.save(patch))

  // ===== Session prep: pick + extract local documents (PDF/DOCX/RTF/TXT/MD…) =====
  ipcMain.handle("pick-context-files", async (event, opts?: { multiple?: boolean }) => {
    const options: Electron.OpenDialogOptions = {
      title: "Choose documents",
      properties: opts?.multiple ? ["openFile", "multiSelections"] : ["openFile"],
      filters: [
        { name: "Documents", extensions: ACCEPTED_EXTENSIONS },
        { name: "All files", extensions: ["*"] }
      ]
    }
    // A stale @types/electron (pre-v6, sync string[] API) merges into the global
    // Electron namespace here, so pin the real Electron 33 async signature.
    type OpenDialog = (win: BrowserWindow, o: Electron.OpenDialogOptions) => Promise<{ canceled: boolean; filePaths: string[] }>
    type OpenDialogNoWin = (o: Electron.OpenDialogOptions) => Promise<{ canceled: boolean; filePaths: string[] }>
    const win = BrowserWindow.fromWebContents(event.sender)
    const res = win
      ? await (dialog.showOpenDialog as unknown as OpenDialog)(win, options)
      : await (dialog.showOpenDialog as unknown as OpenDialogNoWin)(options)
    if (res.canceled || !res.filePaths.length) return []
    return Promise.all(res.filePaths.slice(0, 8).map((p: string) => extractFileText(p)))
  })

  // ===== Session control =====
  ipcMain.handle("start-cluely", async (_, prep?: unknown) => {
    appState.startCluely(prep)
    return appState.sessionStore.getState()
  })
  ipcMain.handle("stop-cluely", async () => {
    // Generate a summary from the transcript before ending.
    try {
      const text = appState.sessionStore.transcriptText()
      if (text.trim()) {
        const summary = await appState.processingHelper
          .getLLMHelper()
          .summarizeSession(text, appState.profileStore.promptContext())
        appState.sessionStore.setSummary(summary)
      }
    } catch (err) {
      console.error("Error summarizing session:", err)
    }
    appState.stopCluely()
    return appState.sessionStore.getState()
  })
  ipcMain.handle("get-session", async () => appState.sessionStore.getState())
  ipcMain.handle("get-session-history", async () => appState.sessionStore.getHistory())
  ipcMain.handle("get-session-by-id", async (_, id: string) => appState.sessionStore.getSession(id))

  // ===== Detectable (screen-capture visibility) toggle =====
  ipcMain.handle("get-detectable", async () => appState.isDetectable())
  ipcMain.handle("set-detectable", async (_, value: boolean) => {
    appState.setDetectable(!!value)
    return appState.isDetectable()
  })

  // ===== Clipboard =====
  // Copying is only allowed while the overlay is DETECTABLE. When the user has
  // Undetectable on, the overlay is hidden from screen capture and copy is refused.
  // Enforced here rather than only in the UI, so the rule holds even if a renderer
  // calls the channel directly.
  ipcMain.handle("clipboard-write", async (_, text: string) => {
    if (!appState.isDetectable()) {
      return { ok: false, reason: "undetectable" as const }
    }
    clipboard.writeText(typeof text === "string" ? text : String(text ?? ""))
    return { ok: true as const }
  })

  // ===== Transcript + insights (pushed from the overlay) =====
  ipcMain.handle("session-add-transcript", async (_, entry) => {
    appState.sessionStore.addTranscript({
      speaker: entry?.speaker || "Them",
      text: entry?.text || "",
      ts: entry?.ts || Date.now()
    })
  })
  ipcMain.handle("session-add-insight", async (_, entry) => {
    appState.sessionStore.addInsight({
      kind: entry?.kind || "note",
      label: entry?.label || "Note",
      text: entry?.text || "",
      ts: entry?.ts || Date.now()
    })
  })

  // ===== Live Insights (on-demand copilot actions) =====
  ipcMain.handle("run-insight", async (_, kind: string) => {
    const llm = appState.processingHelper.getLLMHelper()
    const transcript = appState.sessionStore.transcriptText()
    const text = await llm.runInsight(kind, transcript, appState.profileStore.promptContext())
    const labels: Record<string, string> = {
      say_next: "What should I say?",
      answer: "Answer",
      followups: "Follow-up questions",
      factcheck: "Fact-check",
      recap: "Recap",
      coach: "Coach me"
    }
    const insight = { kind, label: labels[kind] || "Insight", text, ts: Date.now() }
    appState.sessionStore.addInsight(insight)
    return insight
  })

  // Dashboard asks the overlay to (un)hide / start / stop from its UI.
  ipcMain.handle("show-overlay", async () => appState.showMainWindow())
  ipcMain.handle("hide-overlay", async () => appState.hideMainWindow())

  // ===== Ask anything (overlay input) =====
  ipcMain.handle("ask-copilot", async (_, question: string) => {
    const llm = appState.processingHelper.getLLMHelper()
    const transcript = appState.sessionStore.transcriptText()
    const text = await llm.askCopilot(question, transcript, appState.profileStore.promptContext())
    const insight = { kind: "ask", label: `You asked: ${question.slice(0, 40)}`, text, ts: Date.now() }
    appState.sessionStore.addInsight(insight)
    return insight
  })

  // ===== Audio prefs (sensitivity / gain / timing) =====
  ipcMain.handle("get-prefs", async () => appState.prefsStore.get())
  ipcMain.handle("save-prefs", async (_, patch) => {
    const prefs = appState.prefsStore.save(patch || {})
    appState.broadcast("prefs-changed", prefs)
    return prefs
  })
  ipcMain.handle("reset-prefs", async () => {
    const prefs = appState.prefsStore.reset()
    appState.broadcast("prefs-changed", prefs)
    return prefs
  })

  // ===== ⚡ Power Mode =====
  ipcMain.handle("get-power-mode", async () => appState.isPowerMode())
  ipcMain.handle("set-power-mode", async (_, on: boolean) => {
    appState.setPowerMode(!!on)
    return appState.isPowerMode()
  })

  // ===== Model options (pinned IDs + labels for the UI) =====
  ipcMain.handle("get-model-options", async () =>
    MODEL_TIERS.map((tier) => ({ tier, id: MODEL_IDS[tier], label: MODEL_LABELS[tier] }))
  )

  // ===== Modes =====
  ipcMain.handle("get-modes", async () => appState.modesStore.getModes())
  ipcMain.handle("get-active-mode", async () => appState.modesStore.getActive())
  ipcMain.handle("set-active-mode", async (_, id: string) => {
    const mode = appState.modesStore.setActive(id)
    appState.applyActiveMode()
    appState.broadcast("mode-changed", mode)
    return mode
  })
  ipcMain.handle("update-mode", async (_, id: string, patch: { prompt?: string; model?: string }) => {
    const modes = appState.modesStore.updateMode(id, patch)
    appState.applyActiveMode()
    return modes
  })
}
