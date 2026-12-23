import React, { useEffect, useState } from "react"
import AudioSettings from "./AudioSettings"

interface Mode {
  id: string
  label: string
  model: string
  group: string
  prompt: string
}

interface SettingsProps {
  onBack: () => void
}

type Tab = "modes" | "audio" | "keybinds" | "profile"

const KEYBINDS: { label: string; keys: string[] }[] = [
  { label: "Toggle visibility of Undertone", keys: ["⌘", "\\"] },
  { label: "Toggle visibility (alias)", keys: ["⌘", "B"] },
  { label: "Start or stop an Undertone session", keys: ["⇧", "⌘", "\\"] },
  { label: "Ask about your screen / audio", keys: ["⌘", "↵"] },
  { label: "Take a screenshot", keys: ["⌘", "H"] },
  { label: "Reset / new", keys: ["⌘", "R"] },
  { label: "Move window up", keys: ["⌘", "↑"] },
  { label: "Move window down", keys: ["⌘", "↓"] },
  { label: "Move window left", keys: ["⌘", "←"] },
  { label: "Move window right", keys: ["⌘", "→"] }
]

/** Dashboard settings: Modes editor, Keybinds, Profile. */
const Settings: React.FC<SettingsProps> = ({ onBack }) => {
  const [tab, setTab] = useState<Tab>("modes")
  const [modes, setModes] = useState<Mode[]>([])
  const [activeId, setActiveId] = useState<string>("")
  const [selectedId, setSelectedId] = useState<string>("")
  const [draftPrompt, setDraftPrompt] = useState("")
  const [saved, setSaved] = useState(false)

  const [profile, setProfile] = useState({ name: "", industry: "", goal: "", context: "" })
  const [modelOptions, setModelOptions] = useState<{ tier: string; id: string; label: string }[]>([
    { tier: "haiku", id: "claude-haiku-5-5", label: "Haiku 5.5 · fast" },
    { tier: "sonnet", id: "claude-sonnet-5-5", label: "Sonnet 5.5 · deep" },
    { tier: "opus", id: "claude-opus-5-5", label: "Opus 5.5 · deepest" }
  ])

  useEffect(() => {
    window.electronAPI
      .getModelOptions?.()
      .then((opts) => opts?.length && setModelOptions(opts))
      .catch(() => {})
  }, [])

  useEffect(() => {
    Promise.all([window.electronAPI.getModes(), window.electronAPI.getActiveMode()]).then(([ms, active]) => {
      setModes(ms)
      setActiveId(active?.id || ms[0]?.id)
      setSelectedId(active?.id || ms[0]?.id)
      const sel = ms.find((m: Mode) => m.id === (active?.id || ms[0]?.id))
      setDraftPrompt(sel?.prompt || "")
    })
    window.electronAPI.getProfile().then((p) => p && setProfile({ name: p.name || "", industry: p.industry || "", goal: p.goal || "", context: p.context || "" }))
  }, [])

  const selected = modes.find((m) => m.id === selectedId)

  const selectMode = (id: string) => {
    setSelectedId(id)
    setDraftPrompt(modes.find((m) => m.id === id)?.prompt || "")
    setSaved(false)
  }

  const savePrompt = async () => {
    if (!selected) return
    const updated = await window.electronAPI.updateMode(selected.id, { prompt: draftPrompt })
    setModes(updated)
    setSaved(true)
    setTimeout(() => setSaved(false), 1500)
  }

  const setModel = async (model: string) => {
    if (!selected) return
    const updated = await window.electronAPI.updateMode(selected.id, { model })
    setModes(updated)
  }

  const setActive = async () => {
    if (!selected) return
    await window.electronAPI.setActiveMode(selected.id)
    setActiveId(selected.id)
  }

  const saveProfile = async () => {
    await window.electronAPI.saveProfile(profile)
    setSaved(true)
    setTimeout(() => setSaved(false), 1500)
  }

  return (
    <div className="text-white">
      <div className="flex items-center gap-4 mb-6">
        <button onClick={onBack} className="text-white/50 hover:text-white text-sm">
          ‹ Back
        </button>
        <h1 className="text-xl font-semibold">Undertone Settings</h1>
      </div>

      {/* Tabs */}
      <div className="inline-flex bg-white/5 rounded-lg p-1 mb-6 text-sm">
        {(["modes", "audio", "keybinds", "profile"] as Tab[]).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-4 py-1.5 rounded-md capitalize transition ${
              tab === t ? "bg-white/15 text-white" : "text-white/50 hover:text-white/80"
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === "modes" && (
        <div className="flex gap-5">
          {/* Mode list */}
          <div className="w-52 shrink-0 space-y-1">
            {modes.map((m) => (
              <button
                key={m.id}
                onClick={() => selectMode(m.id)}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm transition ${
                  selectedId === m.id ? "bg-white/10 text-white" : "text-white/60 hover:bg-white/5"
                }`}
              >
                <span className="truncate">{m.label}</span>
                {activeId === m.id && <span className="w-4 h-4 rounded-full bg-sky-500 text-[10px] flex items-center justify-center">✓</span>}
              </button>
            ))}
          </div>

          {/* Editor */}
          {selected && (
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-2xl font-semibold">{selected.label}</h2>
                <button
                  onClick={setActive}
                  disabled={activeId === selected.id}
                  className="bg-sky-500 hover:bg-sky-400 disabled:bg-white/10 disabled:text-white/40 rounded-lg px-4 py-1.5 text-sm font-medium"
                >
                  {activeId === selected.id ? "Active" : "Set active"}
                </button>
              </div>

              <label className="text-sm text-white/60">Model</label>
              <div className="flex gap-2 mt-1 mb-4">
                {modelOptions.map((opt) => (
                  <button
                    key={opt.tier}
                    onClick={() => setModel(opt.tier)}
                    title={opt.id}
                    className={`px-3 py-1.5 rounded-lg text-xs border transition ${
                      selected.model === opt.tier
                        ? "bg-white/15 border-white/25 text-white"
                        : "bg-white/5 border-white/10 text-white/60 hover:text-white/80"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <label className="text-sm text-white/60">Meeting context</label>
              <textarea
                value={draftPrompt}
                onChange={(e) => setDraftPrompt(e.target.value)}
                rows={12}
                className="w-full mt-1 bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-[13px] leading-relaxed text-white/90 outline-none focus:border-sky-400/50 resize-none"
              />
              <div className="flex items-center gap-3 mt-3">
                <button onClick={savePrompt} className="bg-white/10 hover:bg-white/20 rounded-lg px-4 py-2 text-sm font-medium">
                  Save context
                </button>
                {saved && <span className="text-emerald-300/80 text-sm">Saved</span>}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === "audio" && <AudioSettings />}

      {tab === "keybinds" && (
        <div className="max-w-xl">
          <p className="text-white/50 text-sm mb-4">Undertone works with these commands.</p>
          <div className="space-y-1">
            {KEYBINDS.map((k) => (
              <div key={k.label} className="flex items-center justify-between px-3 py-2.5 rounded-lg hover:bg-white/5">
                <span className="text-sm text-white/85">{k.label}</span>
                <div className="flex gap-1">
                  {k.keys.map((key, i) => (
                    <span key={i} className="bg-white/10 border border-white/10 rounded px-2 py-0.5 text-xs text-white/70">
                      {key}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "profile" && (
        <div className="max-w-lg space-y-4">
          <div>
            <label className="text-sm text-white/60">Name</label>
            <input
              value={profile.name}
              onChange={(e) => setProfile({ ...profile, name: e.target.value })}
              className="w-full mt-1 bg-white/5 border border-white/10 rounded-xl px-4 py-2.5 text-sm text-white outline-none focus:border-sky-400/50"
            />
          </div>
          <div>
            <label className="text-sm text-white/60">Field / industry</label>
            <input
              value={profile.industry}
              onChange={(e) => setProfile({ ...profile, industry: e.target.value })}
              className="w-full mt-1 bg-white/5 border border-white/10 rounded-xl px-4 py-2.5 text-sm text-white outline-none focus:border-sky-400/50"
            />
          </div>
          <div>
            <label className="text-sm text-white/60">Goal</label>
            <input
              value={profile.goal}
              onChange={(e) => setProfile({ ...profile, goal: e.target.value })}
              className="w-full mt-1 bg-white/5 border border-white/10 rounded-xl px-4 py-2.5 text-sm text-white outline-none focus:border-sky-400/50"
            />
          </div>
          <div>
            <label className="text-sm text-white/60">Context (resume highlights, target role…)</label>
            <textarea
              value={profile.context}
              onChange={(e) => setProfile({ ...profile, context: e.target.value })}
              rows={4}
              className="w-full mt-1 bg-white/5 border border-white/10 rounded-xl px-4 py-2.5 text-sm text-white outline-none focus:border-sky-400/50 resize-none"
            />
          </div>
          <div className="flex items-center gap-3">
            <button onClick={saveProfile} className="bg-white/10 hover:bg-white/20 rounded-lg px-4 py-2 text-sm font-medium">
              Save profile
            </button>
            {saved && <span className="text-emerald-300/80 text-sm">Saved</span>}
          </div>
        </div>
      )}
    </div>
  )
}

export default Settings
