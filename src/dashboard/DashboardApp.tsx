import React, { useEffect, useState } from "react"
import Onboarding from "./Onboarding"
import Home from "./Home"
import ActiveSession from "./ActiveSession"
import Settings from "./Settings"
import SessionSetup, { SessionPrepInput } from "./SessionSetup"
import { useSession, SessionState } from "./useSession"

type View = "loading" | "onboarding" | "home" | "setup" | "session" | "settings"

/**
 * The dashboard window (Cluely v2): onboarding → home → live session.
 * Shares session state with the floating overlay through the main process.
 */
const DashboardApp: React.FC = () => {
  const [view, setView] = useState<View>("loading")
  const [name, setName] = useState("")
  const [viewingPast, setViewingPast] = useState<SessionState | null>(null)
  const liveSession = useSession()

  useEffect(() => {
    window.electronAPI.getProfile().then((p) => {
      setName(p?.name || "")
      setView(p?.onboarded ? "home" : "onboarding")
    })
  }, [])

  // When a live session becomes active, jump into the session view.
  useEffect(() => {
    if (liveSession.active && view !== "onboarding") {
      setViewingPast(null)
      setView("session")
    }
  }, [liveSession.active])

  const handleStart = async (prep?: SessionPrepInput) => {
    await window.electronAPI.startCluely(prep)
    setViewingPast(null)
    setView("session")
  }

  const handleStop = async () => {
    await window.electronAPI.stopCluely()
    setView("home")
  }

  const openPastSession = async (id: string) => {
    const s = await window.electronAPI.getSessionById(id)
    if (s) {
      setViewingPast(s)
      setView("session")
    }
  }

  if (view === "loading") {
    return <div className="min-h-screen bg-[#0a0c10]" />
  }

  if (view === "onboarding") {
    return (
      <Onboarding
        onDone={() =>
          window.electronAPI.getProfile().then((p) => {
            setName(p?.name || "")
            setView("home")
          })
        }
      />
    )
  }

  const shownSession = viewingPast || liveSession

  return (
    <div className="min-h-screen bg-[#0a0c10]">
      {/* Draggable title strip (frameless inset) */}
      <div className="h-10 w-full" style={{ WebkitAppRegion: "drag" } as React.CSSProperties} />
      <div className="max-w-3xl mx-auto px-6 pb-10">
        {view === "settings" ? (
          <Settings onBack={() => setView("home")} />
        ) : view === "setup" ? (
          <SessionSetup onStart={handleStart} onCancel={() => setView("home")} />
        ) : view === "session" ? (
          <div>
            {/* Always give a way out of the session view. Previously this row only
                rendered for past sessions, so during a LIVE session there was no
                route back to home and no way to reach Settings at all. */}
            <div className="flex items-center justify-between mb-4">
              <button
                onClick={() => setView("home")}
                className="text-white/50 hover:text-white text-sm"
              >
                ‹ Back to home
              </button>
              <button
                onClick={() => setView("settings")}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-white/60 hover:text-white hover:bg-white/10 transition-colors"
                title="Settings & Modes"
              >
                ⚙️
              </button>
            </div>
            <ActiveSession session={shownSession} onStop={handleStop} />
          </div>
        ) : (
          <Home
            name={name}
            onStart={() => setView("setup")}
            onOpenSession={openPastSession}
            onOpenSettings={() => setView("settings")}
          />
        )}
      </div>
    </div>
  )
}

export default DashboardApp
