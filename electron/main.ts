import { app, BrowserWindow, Tray, Menu, nativeImage, session, desktopCapturer, screen } from "electron"
import path from "path"
import { initializeIpcHandlers } from "./ipcHandlers"
import { WindowHelper } from "./WindowHelper"
import { ScreenshotHelper } from "./ScreenshotHelper"
import { ShortcutsHelper } from "./shortcuts"
import { ProcessingHelper } from "./ProcessingHelper"
import { SessionStore } from "./SessionStore"
import { ProfileStore } from "./ProfileStore"
import { ModesStore } from "./ModesStore"
import { PrefsStore } from "./PrefsStore"
import { sanitizePrep, prepHasDocs, summarizePrep, prepHeader, buildPrepDocs } from "./ContextDocs"

const isDevMode = process.env.NODE_ENV === "development"
const RENDERER_URL = isDevMode ? "http://localhost:5180" : `file://${path.join(__dirname, "../dist/index.html")}`

export class AppState {
  private static instance: AppState | null = null

  private windowHelper: WindowHelper
  private screenshotHelper: ScreenshotHelper
  public shortcutsHelper: ShortcutsHelper
  public processingHelper: ProcessingHelper
  private tray: Tray | null = null

  // Dashboard (main app window) + shared session/profile state.
  private dashboardWindow: BrowserWindow | null = null
  public sessionStore: SessionStore = new SessionStore()
  public profileStore: ProfileStore = new ProfileStore()
  public modesStore: ModesStore = new ModesStore()
  public prefsStore: PrefsStore = new PrefsStore()
  private detectable: boolean = false
  // ⚡ Power Mode — Opus 5.5 for big tasks. Session-only: always off at launch.
  private powerMode: boolean = false

  // View management
  private view: "queue" | "solutions" = "queue"

  private problemInfo: {
    problem_statement: string
    input_format: Record<string, any>
    output_format: Record<string, any>
    constraints: Array<Record<string, any>>
    test_cases: Array<Record<string, any>>
  } | null = null // Allow null

  private hasDebugged: boolean = false

  // Processing events
  public readonly PROCESSING_EVENTS = {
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

  constructor() {
    // Initialize WindowHelper with this
    this.windowHelper = new WindowHelper(this)

    // Initialize ScreenshotHelper
    this.screenshotHelper = new ScreenshotHelper(this.view)

    // Initialize ProcessingHelper
    this.processingHelper = new ProcessingHelper(this)

    // Initialize ShortcutsHelper
    this.shortcutsHelper = new ShortcutsHelper(this)

    // Broadcast every session change to both windows so they stay in sync.
    this.sessionStore.on("update", (state) => {
      this.broadcast("session-update", state)
    })

    // Apply the saved active mode to the LLM at startup.
    this.applyActiveMode()
  }

  /** Push the active mode's prompt + preferred model into the LLM helper. */
  public applyActiveMode(): void {
    const mode = this.modesStore.getActive()
    this.processingHelper.getLLMHelper().setActiveMode(mode.prompt, mode.model)
  }

  /** Send an event to both the dashboard and overlay renderers. */
  public broadcast(channel: string, payload?: unknown): void {
    const targets = [this.dashboardWindow, this.getMainWindow()]
    for (const win of targets) {
      if (win && !win.isDestroyed()) {
        win.webContents.send(channel, payload)
      }
    }
  }

  public getDashboardWindow(): BrowserWindow | null {
    return this.dashboardWindow
  }

  public createDashboardWindow(): void {
    if (this.dashboardWindow && !this.dashboardWindow.isDestroyed()) {
      this.dashboardWindow.show()
      this.dashboardWindow.focus()
      return
    }
    this.dashboardWindow = new BrowserWindow({
      width: 1040,
      height: 720,
      minWidth: 720,
      minHeight: 520,
      show: true,
      backgroundColor: "#0a0c10",
      titleBarStyle: "hiddenInset",
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        contextIsolation: true,
        nodeIntegration: false
      }
    })
    const url = `${RENDERER_URL}${RENDERER_URL.includes("?") ? "&" : "?"}w=dashboard`
    this.dashboardWindow.loadURL(url).catch((err) => console.error("[dashboard] load failed", err))
    this.dashboardWindow.on("closed", () => {
      this.dashboardWindow = null
    })
  }

  /** Start a session: create it, reveal the overlay, tell it to start listening. */
  /**
   * Start a session, optionally with prep docs (JD, resume, cover letter, notes,
   * files). With no docs (quick start / shortcut) the remembered resume is used.
   * The candidate brief is generated in the background; until it's ready, live
   * answers fall back to a capped slice of the raw documents.
   */
  public startCluely(rawPrep?: unknown): void {
    let prep = sanitizePrep(rawPrep)
    const profile = this.profileStore.get()

    if (prep.rememberResume && prep.resume) {
      this.profileStore.save({ resumeText: prep.resume, resumeName: profile.resumeName || "Saved resume" })
    } else if (!prepHasDocs(prep) && profile.resumeText) {
      prep = { ...prep, resume: profile.resumeText }
    }

    if (prep.modeId && this.modesStore.getModes().some((m) => m.id === prep.modeId)) {
      const mode = this.modesStore.setActive(prep.modeId)
      this.applyActiveMode()
      this.broadcast("mode-changed", mode)
    }

    const title = [prep.company, prep.role].filter(Boolean).join(" · ") || undefined
    const hasDocs = prepHasDocs(prep)
    const session = this.sessionStore.start(title, hasDocs ? summarizePrep(prep) : null)
    const llm = this.processingHelper.getLLMHelper()
    llm.setSessionPrep(hasDocs ? { header: prepHeader(prep), docs: buildPrepDocs(prep) } : null)

    this.showMainWindow()
    this.broadcast("start-listening")

    if (hasDocs) {
      const sessionId = session.id
      llm
        .generateBrief()
        .then((brief) => {
          // Ignore if the user already ended/replaced this session.
          if (this.sessionStore.getState().id !== sessionId || !brief) return
          llm.setSessionBrief(brief)
          this.sessionStore.setBrief(sessionId, "ready", brief)
        })
        .catch((err) => {
          console.error("Candidate brief failed:", err)
          this.sessionStore.setBrief(sessionId, "error")
        })
    }
  }

  public stopCluely(): void {
    this.broadcast("stop-listening")
    this.sessionStore.end()
    this.processingHelper.getLLMHelper().setSessionPrep(null)
    this.hideMainWindow()
  }

  public isDetectable(): boolean {
    return this.detectable
  }

  /** Detectable = visible to screen-capture. Off (default) keeps the overlay hidden from shares. */
  public setDetectable(detectable: boolean): void {
    this.detectable = detectable
    const win = this.getMainWindow()
    if (win && !win.isDestroyed()) {
      win.setContentProtection(!detectable)
    }
    this.broadcast("detectable-changed", detectable)
  }

  public isPowerMode(): boolean {
    return this.powerMode
  }

  public setPowerMode(on: boolean): void {
    this.powerMode = !!on
    this.processingHelper.getLLMHelper().setPowerMode(this.powerMode)
    this.broadcast("power-changed", this.powerMode)
  }

  public static getInstance(): AppState {
    if (!AppState.instance) {
      AppState.instance = new AppState()
    }
    return AppState.instance
  }

  // Getters and Setters
  public getMainWindow(): BrowserWindow | null {
    return this.windowHelper.getMainWindow()
  }

  public getView(): "queue" | "solutions" {
    return this.view
  }

  public setView(view: "queue" | "solutions"): void {
    this.view = view
    this.screenshotHelper.setView(view)
  }

  public isVisible(): boolean {
    return this.windowHelper.isVisible()
  }

  public getScreenshotHelper(): ScreenshotHelper {
    return this.screenshotHelper
  }

  public getProblemInfo(): any {
    return this.problemInfo
  }

  public setProblemInfo(problemInfo: any): void {
    this.problemInfo = problemInfo
  }

  public getScreenshotQueue(): string[] {
    return this.screenshotHelper.getScreenshotQueue()
  }

  public getExtraScreenshotQueue(): string[] {
    return this.screenshotHelper.getExtraScreenshotQueue()
  }

  // Window management methods
  public createWindow(): void {
    this.windowHelper.createWindow()
  }

  public hideMainWindow(): void {
    this.windowHelper.hideMainWindow()
  }

  public showMainWindow(): void {
    this.windowHelper.showMainWindow()
    // Re-assert content protection every time the overlay is shown so the
    // Detectable toggle survives hide/show cycles.
    const win = this.getMainWindow()
    if (win && !win.isDestroyed()) {
      win.setContentProtection(!this.detectable)
    }
    // Start click-through; the renderer enables interaction on hover.
    this.windowHelper.setInteractive(false)
  }

  /** Solid-UI rectangles inside the overlay window, in window-relative CSS px. */
  private overlayHitRects: Array<{ x: number; y: number; w: number; h: number }> = []
  private overlayHitTimer: NodeJS.Timeout | null = null
  private overlayInteractiveState: boolean | null = null

  public setOverlayHitRects(
    rects: Array<{ x: number; y: number; w: number; h: number }>
  ): void {
    this.overlayHitRects = Array.isArray(rects) ? rects : []
  }

  /**
   * Decide overlay click-through from the OS cursor position rather than from DOM
   * mouse events. A click-through window only gets *forwarded* mouse messages, so
   * using those to un-block clicks was circular and unreliable. Polling the real
   * cursor needs nothing forwarded.
   */
  public startOverlayHitTracking(): void {
    if (this.overlayHitTimer) return

    this.overlayHitTimer = setInterval(() => {
      const win = this.getMainWindow()
      if (!win || win.isDestroyed()) return

      // Hidden overlay: keep it click-through so it can never eat a click.
      if (!win.isVisible()) {
        this.applyOverlayInteractive(false)
        return
      }

      const cursor = screen.getCursorScreenPoint()
      const bounds = win.getBounds()
      const x = cursor.x - bounds.x
      const y = cursor.y - bounds.y

      const overSolidUi = this.overlayHitRects.some(
        (r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h
      )
      this.applyOverlayInteractive(overSolidUi)
    }, 80)
  }

  public stopOverlayHitTracking(): void {
    if (!this.overlayHitTimer) return
    clearInterval(this.overlayHitTimer)
    this.overlayHitTimer = null
  }

  /** Only touch the window when the value actually changes. */
  private applyOverlayInteractive(interactive: boolean): void {
    if (this.overlayInteractiveState === interactive) return
    this.overlayInteractiveState = interactive
    this.setOverlayInteractive(interactive)
  }

  public setOverlayInteractive(interactive: boolean): void {
    this.windowHelper.setInteractive(interactive)
  }

  public toggleMainWindow(): void {
    this.windowHelper.toggleMainWindow()
    console.log(`Overlay toggled (⌘B / ⌘\\) — now ${this.windowHelper.isVisible() ? "shown" : "hidden"}`)
  }

  public setWindowDimensions(width: number, height: number): void {
    this.windowHelper.setWindowDimensions(width, height)
  }

  public clearQueues(): void {
    this.screenshotHelper.clearQueues()

    // Clear problem info
    this.problemInfo = null

    // Reset view to initial state
    this.setView("queue")
  }

  // Screenshot management methods
  public async takeScreenshot(): Promise<string> {
    if (!this.getMainWindow()) throw new Error("No main window available")

    // Only restore the dashboard if it was actually on screen beforehand.
    // Screenshots are usually triggered from the floating overlay, and
    // unconditionally calling showMainWindow() would pop the dashboard into
    // view mid-session — the opposite of what an unobtrusive overlay wants.
    const wasVisible = this.isVisible()

    const screenshotPath = await this.screenshotHelper.takeScreenshot(
      () => this.hideMainWindow(),
      () => {
        if (wasVisible) this.showMainWindow()
      }
    )

    return screenshotPath
  }

  public async getImagePreview(filepath: string): Promise<string> {
    return this.screenshotHelper.getImagePreview(filepath)
  }

  public async deleteScreenshot(
    path: string
  ): Promise<{ success: boolean; error?: string }> {
    return this.screenshotHelper.deleteScreenshot(path)
  }

  // New methods to move the window
  public moveWindowLeft(): void {
    this.windowHelper.moveWindowLeft()
  }

  public moveWindowRight(): void {
    this.windowHelper.moveWindowRight()
  }
  public moveWindowDown(): void {
    this.windowHelper.moveWindowDown()
  }
  public moveWindowUp(): void {
    this.windowHelper.moveWindowUp()
  }

  public centerAndShowWindow(): void {
    this.windowHelper.centerAndShowWindow()
  }

  /** Re-assert the overlay's window level so it stays above full-screen apps. */
  public refreshOverlayLevel(): void {
    this.windowHelper.applyFloatingLevel()
  }

  public createTray(): void {
    // Create a simple tray icon
    const image = nativeImage.createEmpty()
    
    // Try to use a system template image for better integration
    let trayImage = image
    try {
      // Create a minimal icon - just use an empty image and set the title
      trayImage = nativeImage.createFromBuffer(Buffer.alloc(0))
    } catch (error) {
      console.log("Using empty tray image")
      trayImage = nativeImage.createEmpty()
    }
    
    this.tray = new Tray(trayImage)
    
    const contextMenu = Menu.buildFromTemplate([
      {
        label: 'Show Interview Coder',
        click: () => {
          this.centerAndShowWindow()
        }
      },
      {
        label: 'Toggle Window',
        click: () => {
          this.toggleMainWindow()
        }
      },
      {
        type: 'separator'
      },
      {
        label: 'Take Screenshot (Cmd+H)',
        click: async () => {
          try {
            const screenshotPath = await this.takeScreenshot()
            const preview = await this.getImagePreview(screenshotPath)
            const mainWindow = this.getMainWindow()
            if (mainWindow) {
              mainWindow.webContents.send("screenshot-taken", {
                path: screenshotPath,
                preview
              })
            }
          } catch (error) {
            console.error("Error taking screenshot from tray:", error)
          }
        }
      },
      {
        type: 'separator'
      },
      {
        label: 'Quit',
        accelerator: 'Command+Q',
        click: () => {
          app.quit()
        }
      }
    ])
    
    this.tray.setToolTip('Interview Coder - Press Cmd+Shift+Space to show')
    this.tray.setContextMenu(contextMenu)
    
    // Set a title for macOS (will appear in menu bar)
    if (process.platform === 'darwin') {
      this.tray.setTitle('IC')
    }
    
    // Double-click to show window
    this.tray.on('double-click', () => {
      this.centerAndShowWindow()
    })
  }

  public setHasDebugged(value: boolean): void {
    this.hasDebugged = value
  }

  public getHasDebugged(): boolean {
    return this.hasDebugged
  }
}

// Application initialization
async function initializeApp() {
  // One Undertone at a time. A second launch (e.g. `npm start` while it's already
  // open) would otherwise run a full duplicate: two overlays, two listeners, and
  // double Claude calls. Instead it hands off to the running copy and exits.
  if (!app.requestSingleInstanceLock()) {
    console.log("Undertone is already running — focusing the existing window.")
    app.quit()
    return
  }

  const appState = AppState.getInstance()
  app.on("second-instance", () => {
    appState.createDashboardWindow() // shows + focuses the existing dashboard
  })

  // Initialize IPC handlers before window creation
  initializeIpcHandlers(appState)

  app.whenReady().then(() => {
    console.log("App is ready")

    // Enable system-audio (loopback) capture for getDisplayMedia so the app can
    // hear the *interviewer* (audio coming out of the speakers), not just the mic.
    // Falls back gracefully if loopback isn't supported on this macOS build.
    try {
      session.defaultSession.setDisplayMediaRequestHandler(
        (request, callback) => {
          desktopCapturer
            .getSources({ types: ["screen"] })
            .then((sources) => {
              callback({ video: sources[0], audio: "loopback" })
            })
            .catch((err) => {
              console.error("[main] desktopCapturer failed:", err)
              callback({})
            })
        },
        { useSystemPicker: false }
      )
    } catch (err) {
      console.error("[main] setDisplayMediaRequestHandler not available:", err)
    }

    // Create the floating overlay, then hide it — it appears on "Start Undertone".
    appState.createWindow()
    appState.hideMainWindow()
    // Drive overlay click-through from the real cursor position.
    appState.startOverlayHitTracking()
    // Apply the default detectable state (hidden from screen capture).
    appState.setDetectable(appState.isDetectable())
    // Show the dashboard (the main app window) on launch.
    appState.createDashboardWindow()
    appState.createTray()
    // Register global shortcuts using ShortcutsHelper
    appState.shortcutsHelper.registerGlobalShortcuts()
  })

  app.on("activate", () => {
    console.log("App activated")
    // Re-open the dashboard when the dock icon is clicked (macOS).
    appState.createDashboardWindow()
  })

  // Quit when all windows are closed, except on macOS
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit()
    }
  })

  // Don't leave the cursor-polling interval running past shutdown.
  app.on("will-quit", () => {
    appState.stopOverlayHitTracking()
  })

  // Keep the dock icon visible — the dashboard is a normal app window.
  app.commandLine.appendSwitch("disable-background-timer-throttling")
}

// Start the application
initializeApp().catch(console.error)
