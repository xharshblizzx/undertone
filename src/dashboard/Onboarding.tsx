import React, { useState } from "react"

interface OnboardingProps {
  onDone: () => void
}

const INDUSTRIES = [
  "Sales / GTM",
  "Recruiting",
  "Finance",
  "Consulting",
  "Engineering",
  "Marketing",
  "Management",
  "Legal",
  "Design",
  "Product",
  "Operations",
  "HR",
  "Other"
]

const GOALS = ["Looking for a job", "Sales calls", "Meetings", "Studying / learning"]

/** Local sign-in + personalization. Stored on-device; no server, no password. */
const Onboarding: React.FC<OnboardingProps> = ({ onDone }) => {
  const [step, setStep] = useState(0)
  const [name, setName] = useState("")
  const [industry, setIndustry] = useState("")
  const [goal, setGoal] = useState("")
  const [context, setContext] = useState("")

  const finish = async () => {
    await window.electronAPI.saveProfile({ name, industry, goal, context, onboarded: true })
    onDone()
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#0a0c10] text-white px-6">
      <div className="w-full max-w-lg">
        <div className="text-center mb-8">
          <div className="inline-flex items-center gap-2 text-xl font-semibold">
            <span className="w-7 h-7 rounded-lg bg-gradient-to-br from-sky-400 to-indigo-500 flex items-center justify-center text-sm">✦</span>
            Undertone
          </div>
        </div>

        {step === 0 && (
          <div className="animate-[fadeIn_.2s_ease]">
            <h1 className="text-3xl font-semibold mb-1">Welcome</h1>
            <p className="text-white/50 mb-6">Let's personalize your copilot. This stays on your device.</p>
            <label className="block text-sm text-white/60 mb-2">What's your name?</label>
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Alex"
              className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-[15px] outline-none focus:border-sky-400/50 mb-6"
            />
            <button
              onClick={() => setStep(1)}
              disabled={!name.trim()}
              className="w-full bg-white text-black font-medium rounded-xl py-3 disabled:opacity-40 transition"
            >
              Continue
            </button>
          </div>
        )}

        {step === 1 && (
          <div className="animate-[fadeIn_.2s_ease]">
            <h1 className="text-3xl font-semibold mb-1">Tell us more</h1>
            <p className="text-white/50 mb-6">What industry are you in?</p>
            <div className="flex flex-wrap gap-2 mb-8">
              {INDUSTRIES.map((opt) => (
                <button
                  key={opt}
                  onClick={() => setIndustry(opt)}
                  className={`px-3.5 py-2 rounded-full text-sm border transition ${
                    industry === opt
                      ? "bg-white text-black border-white"
                      : "bg-white/5 text-white/80 border-white/10 hover:border-white/25"
                  }`}
                >
                  {opt}
                </button>
              ))}
            </div>
            <div className="flex gap-3">
              <button onClick={() => setStep(0)} className="px-5 py-3 rounded-xl border border-white/10 text-white/70">
                Back
              </button>
              <button
                onClick={() => setStep(2)}
                disabled={!industry}
                className="flex-1 bg-white text-black font-medium rounded-xl py-3 disabled:opacity-40"
              >
                Continue
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="animate-[fadeIn_.2s_ease]">
            <h1 className="text-3xl font-semibold mb-1">What are you using it for?</h1>
            <p className="text-white/50 mb-6">This tunes the kind of help you get.</p>
            <div className="flex flex-wrap gap-2 mb-6">
              {GOALS.map((opt) => (
                <button
                  key={opt}
                  onClick={() => setGoal(opt)}
                  className={`px-3.5 py-2 rounded-full text-sm border transition ${
                    goal === opt
                      ? "bg-white text-black border-white"
                      : "bg-white/5 text-white/80 border-white/10 hover:border-white/25"
                  }`}
                >
                  {opt}
                </button>
              ))}
            </div>
            <label className="block text-sm text-white/60 mb-2">
              Anything else? (target role, resume highlights, product) — optional
            </label>
            <textarea
              value={context}
              onChange={(e) => setContext(e.target.value)}
              rows={3}
              placeholder="e.g. Applying for Cloud Security Engineer roles; strengths in AWS, IAM, incident response."
              className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-sm outline-none focus:border-sky-400/50 mb-6 resize-none"
            />
            <div className="flex gap-3">
              <button onClick={() => setStep(1)} className="px-5 py-3 rounded-xl border border-white/10 text-white/70">
                Back
              </button>
              <button
                onClick={finish}
                disabled={!goal}
                className="flex-1 bg-gradient-to-r from-sky-400 to-indigo-500 text-white font-medium rounded-xl py-3 disabled:opacity-40"
              >
                Finish setup
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export default Onboarding
