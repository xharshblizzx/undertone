import { GoogleGenerativeAI, GenerativeModel } from "@google/generative-ai"
import fs from "fs"
import { app } from "electron"
import { spawn } from "child_process"
import { AudioTranscriber } from "./AudioTranscriber"
import { MODEL_IDS, resolveModel } from "./models"

// Opus deep answers can run long; cap them so a stuck CLI never hangs the UI.
const POWER_TIMEOUT_MS = 180_000

/** Who a live turn came from: system audio = the interviewer, mic = the user. */
export type UtteranceSpeaker = "interviewer" | "candidate" | "unknown"

interface OllamaResponse {
  response: string
  done: boolean
}

export class LLMHelper {
  private model: GenerativeModel | null = null
  private readonly systemPrompt = `You are Wingman AI, a helpful, proactive assistant for any kind of problem or situation (not just coding). For any user input, analyze the situation, provide a clear problem statement, relevant context, and suggest several possible responses or actions the user could take next. Always explain your reasoning. Present your suggestions as a list of options or next steps.`
  private useOllama: boolean = false
  private ollamaModel: string = "llama3.2"
  private ollamaUrl: string = "http://localhost:11434"

  // --- Claude Code CLI provider ---
  // Routes all LLM calls through the locally-installed `claude` binary in
  // headless print mode, using the user's existing Claude Code subscription.
  // No API key required.
  private useClaude: boolean = false
  private claudeBin: string = "claude"
  private claudeModel: string = MODEL_IDS.sonnet
  // Faster/cheaper model for the live-audio path where latency matters most.
  private claudeFastModel: string = MODEL_IDS.haiku

  // Local on-device speech-to-text (whisper.cpp). Lazily created.
  private transcriber: AudioTranscriber | null = null

  // Active "Mode": a meeting-context prompt + preferred model injected into
  // every live answer/insight so the copilot adapts (interview, coding, sales…).
  private modePrompt: string = ""
  private modeModel: string = ""

  public setActiveMode(prompt: string, model?: string): void {
    this.modePrompt = prompt || ""
    this.modeModel = model ? resolveModel(model, "haiku") : ""
  }

  private liveModel(): string {
    return this.modeModel || this.claudeFastModel
  }

  // ⚡ Power Mode: big tasks get Opus 5.5 and full-depth answers instead of
  // live-speed brevity. Live audio keeps the fast model for question detection;
  // a detected question is then deepened with Opus (see deepAnswer()).
  private powerMode: boolean = false

  public setPowerMode(on: boolean): void {
    this.powerMode = !!on
    console.log(`[LLMHelper] Power Mode ${this.powerMode ? "ON (" + MODEL_IDS.opus + ")" : "off"}`)
  }

  public isPowerMode(): boolean {
    return this.powerMode
  }

  // ===== Session prep (JD, resume, cover letter, notes, extra files) =====
  // Live answers use the compact candidate BRIEF (fast, focused); deep/power
  // answers also get the full documents. Raw docs stay in the main process.
  private prepHeader: string = ""
  private prepDocs: string = ""
  private prepBrief: string = ""

  public setSessionPrep(prep: { header: string; docs: string } | null): void {
    this.prepHeader = prep?.header || ""
    this.prepDocs = prep?.docs || ""
    this.prepBrief = ""
  }

  public setSessionBrief(brief: string): void {
    this.prepBrief = (brief || "").trim()
  }

  public hasSessionPrep(): boolean {
    return Boolean(this.prepDocs)
  }

  private static readonly AS_CANDIDATE = `You are speaking AS the candidate in these documents. Answer in FIRST PERSON, the way they would say it out loud, using ONLY their real experience, projects, employers, metrics and skills from the resume/notes. Tailor each answer to what the job description asks for. Never invent employers, titles, numbers, dates or projects that aren't in the documents — if something isn't covered, answer honestly or pivot to the closest real experience.`

  /**
   * Prompt block for the current session's prep. `full` adds the raw documents
   * (deep/power answers); otherwise the compact brief is used, falling back to a
   * capped slice of the documents until the brief is ready.
   */
  private prepBlock(full = false): string {
    if (!this.prepDocs) return ""
    const head = this.prepHeader ? `${this.prepHeader}\n` : ""
    const brief = this.prepBrief ? `Candidate brief (prepared from their resume and the job description):\n${this.prepBrief}\n\n` : ""
    const docs = full
      ? `Full documents:\n${this.prepDocs.slice(0, 40_000)}\n\n`
      : this.prepBrief
        ? ""
        : `Candidate documents:\n${this.prepDocs.slice(0, 12_000)}\n\n`
    return `${head}${LLMHelper.AS_CANDIDATE}\n\n${brief}${docs}`
  }

  /** One-time, per-session candidate brief (Sonnet). Makes every live answer faster and more specific. */
  public async generateBrief(): Promise<string> {
    if (!this.prepDocs) return ""
    const mode = this.modePrompt ? `Active mode instructions:\n${this.modePrompt}\n\n` : ""
    const prompt = `${mode}${this.prepHeader ? this.prepHeader + "\n\n" : ""}${this.prepDocs}

Prepare a compact INTERVIEW BRIEF for this candidate — a cheat sheet a live copilot will use to answer as them in real time. Use ONLY facts from the documents above; never invent anything. Keep it under ~700 words, dense, scannable. Sections (skip any the documents don't support):

## 30-second pitch
"Tell me about yourself" in first person, natural spoken style, tailored to this role.

## Role fit
The job description's top requirements → the candidate's matching evidence (one bullet each; mark real gaps as GAP).

## Story bank
5-6 STAR stories from their real experience. For each: a short title, the competencies it proves (ownership, conflict, failure, leadership, impact, ambiguity…), then Situation / Task / Action / Result in one line each with real numbers.

## Numbers & tech to drop
Concrete metrics, tools and technologies worth mentioning.

## Gaps & tough questions
Likely concerns (gaps, short tenures, missing skills) and an honest, confident framing for each.

## Why this company / role
Specific reasons grounded in the job description and their notes/cover letter.

## Questions to ask
3 sharp questions for the interviewer.

Return only the brief in markdown.`
    return this.callClaudeCLI(prompt, [], this.claudeModel, POWER_TIMEOUT_MS)
  }

  /** Model for deliberate actions (ask, insights, screenshots). */
  private deliberateModel(): string {
    return this.powerMode ? MODEL_IDS.opus : this.liveModel()
  }

  // Power Mode output contract: depth over brevity, adapted to the task type.
  private static readonly POWER_STYLE = `POWER MODE — this is a big task, so depth beats brevity. Give a complete, expert answer, structured with short headings and bullets so it stays scannable:
- Coding / algorithm problem: restate the problem and constraints, state assumptions, explain the approach (and why it beats brute force), give the FULL working solution in one fenced code block with a language tag, then time/space complexity, edge cases and how the code handles them, and a quick dry run or test cases.
- System design: clarify requirements and scale, then high-level architecture, APIs, data model, storage choices, scaling and caching, failure handling, key tradeoffs, and bottlenecks to watch.
- Behavioral: a complete first-person STAR answer that sounds spoken, the competency it demonstrates, and two likely follow-up questions with short answers.
- Anything else: a thorough, well-organized answer that fully resolves it.
Lead with the answer itself. Do not ask which approach the user wants and do not offer to do it for them. Never invent experience, employers, or numbers that aren't in the provided context.`

  // Interview-copilot classifier: the app listens for the WHOLE interview, so it
  // must NOT answer everything. It decides whether the latest utterance is the
  // interviewer asking a question (-> answer it) or the candidate answering
  // (-> evaluate it), or neither (-> stay silent).
  private readonly interviewPrompt = `You are an interview copilot that listens to a live interview CONTINUOUSLY. You are given a short transcript of the LATEST thing said (audio may be imperfect) plus optional recent context. You must NOT answer everything — decide which case applies and reply with ONLY a JSON object:

{
  "kind": "question" | "candidate_answer" | "other",
  "response": "..."
}

CRITICAL STYLE: write "response" as the EXACT words the candidate says OUT LOUD, in FIRST PERSON ("I"), natural and conversational — like a real person thinking and talking, NOT a study guide. No headings, no bullet dumps. It should sound like a smart human answering in the moment.

Rules (this is live — be quick but human):
- "question" that is BEHAVIORAL/HR (e.g. "your weakness", "tell me about yourself", "a conflict you had", "why this company"): answer in first person with genuine self-awareness and a brief concrete example. Sound authentic and human, ~40-80 words. Start naturally, e.g. "Honestly, one thing I've been working on is…" and end on a positive/growth note.
- "question" that is MATH / QUANTITATIVE / ESTIMATION: think out loud in first person, step by step, THEN give the final answer. E.g. "Okay, so first I'd… then… which gives me… so the answer is 42." Show the actual working briefly and end with the concrete result.
- "question" that is TECHNICAL / CODING / SYSTEM DESIGN: say your approach in first person, then the key point — "I'd go with X because Y. The core idea is…". Include a tiny code snippet ONLY if essential. Keep it tight (~60-90 words) but human.
- "candidate_answer": the CANDIDATE is answering/explaining (a statement, not a question). Give a SHORT coaching verdict only, under ~30 words: if wrong/missing, say exactly what to fix; if solid, say "✓ solid" (+ at most one tweak). Do NOT write a full answer here.
- "other": greetings, small talk, logistics, silence, filler → set "response" to "". ALSO "other": the interviewer sharing their own story or experience, describing the company/role/team, or making a remark — anything that does not ask the candidate something. Never restate the interviewer's words as the candidate's own.
- Only choose "question" when the speaker actually asks the candidate something or invites them to respond — direct ("why this role?") or indirect ("tell me about…", "walk me through…", "I'd love to hear how you…").

Use the recent context to tell a question apart from an answer, and to keep answers consistent. Return ONLY the JSON, no markdown fences.`

  constructor(
    apiKey?: string,
    useOllama: boolean = false,
    ollamaModel?: string,
    ollamaUrl?: string,
    useClaude: boolean = false,
    claudeModel?: string,
    claudeBin?: string
  ) {
    this.useOllama = useOllama
    this.useClaude = useClaude

    if (useClaude) {
      this.claudeModel = resolveModel(claudeModel, "sonnet")
      this.claudeFastModel = resolveModel(process.env.CLAUDE_FAST_MODEL, "haiku")
      this.claudeBin = claudeBin || "claude"
      console.log(`[LLMHelper] Using Claude Code CLI (deep: ${this.claudeModel}, fast: ${this.claudeFastModel})`)
    } else if (useOllama) {
      this.ollamaUrl = ollamaUrl || "http://localhost:11434"
      this.ollamaModel = ollamaModel || "gemma:latest" // Default fallback
      console.log(`[LLMHelper] Using Ollama with model: ${this.ollamaModel}`)

      // Auto-detect and use first available model if specified model doesn't exist
      this.initializeOllamaModel()
    } else if (apiKey) {
      const genAI = new GoogleGenerativeAI(apiKey)
      this.model = genAI.getGenerativeModel({ model: "gemini-2.0-flash" })
      console.log("[LLMHelper] Using Google Gemini")
    } else {
      throw new Error("Provide a Gemini API key, enable Ollama, or enable Claude CLI mode")
    }
  }

  /**
   * Invoke the local `claude` CLI in headless print mode.
   * The prompt is sent over stdin to avoid shell-escaping / arg-length limits.
   * When imagePaths are supplied, the Read tool is allow-listed so Claude can
   * open the local screenshot files itself (no permission prompt hangs).
   */
  /**
   * A directory with no CLAUDE.md at or above it, used as the cwd for `claude -p`.
   * Resolved lazily because app paths are only available after the app is ready.
   */
  private neutralCwd(): string {
    try {
      // userData, not a subfolder of it: the screenshots directory lives directly
      // under userData, so using userData keeps attached images inside cwd and the
      // Read tool can open them.
      const dir = app.getPath("userData")
      fs.mkdirSync(dir, { recursive: true })
      return dir
    } catch {
      return process.cwd()
    }
  }

  private callClaudeCLI(prompt: string, imagePaths: string[] = [], modelOverride?: string, timeoutMs?: number): Promise<string> {
    return new Promise((resolve, reject) => {
      // --strict-mcp-config + empty config skips loading global MCP servers,
      // which otherwise add seconds of startup to every headless call.
      const args = [
        "-p",
        "--model", modelOverride || (this.powerMode ? MODEL_IDS.opus : this.claudeModel),
        "--strict-mcp-config",
        "--mcp-config", '{"mcpServers":{}}'
      ]
      if (imagePaths.length > 0) {
        args.push("--allowedTools", "Read")
      }

      let fullPrompt = prompt
      if (imagePaths.length > 0) {
        const list = imagePaths.map((p) => `- ${p}`).join("\n")
        fullPrompt +=
          `\n\nRead each of these local files and use their contents to answer:\n${list}`
      }

      const child = spawn(this.claudeBin, args, {
        env: process.env,
        // Run OUTSIDE the project directory. Without this, `claude -p` inherits
        // Electron's cwd (the repo), loads the project's CLAUDE.md, and answers as a
        // coding agent working on this codebase — e.g. "I've loaded the context for
        // free-cluely ... would you like to debug an issue, implement a feature ...".
        // That leaked into copilot answers instead of interview replies.
        // userData has no CLAUDE.md above it, and it CONTAINS the screenshots dir, so
        // the Read tool can still open attached images without escaping cwd.
        cwd: this.neutralCwd(),
        stdio: ["pipe", "pipe", "pipe"]
      })

      // Optional hard stop (used by Power Mode) so a stuck call can't leave the
      // UI "thinking" forever.
      let timedOut = false
      const timer = timeoutMs
        ? setTimeout(() => {
            timedOut = true
            child.kill("SIGTERM")
          }, timeoutMs)
        : null

      let stdout = ""
      let stderr = ""
      child.stdout.on("data", (d) => {
        stdout += d.toString()
      })
      child.stderr.on("data", (d) => {
        stderr += d.toString()
      })
      child.on("error", (err) => {
        if (timer) clearTimeout(timer)
        reject(
          new Error(
            `Failed to launch Claude CLI ("${this.claudeBin}"). Is Claude Code installed and on PATH? ${err.message}`
          )
        )
      })
      child.on("close", (code) => {
        if (timer) clearTimeout(timer)
        if (timedOut) {
          reject(new Error(`Claude CLI timed out after ${Math.round((timeoutMs || 0) / 1000)}s`))
          return
        }
        if (code === 0) {
          resolve(stdout.trim())
        } else {
          reject(new Error(`Claude CLI exited with code ${code}: ${stderr.trim() || stdout.trim()}`))
        }
      })

      child.stdin.write(fullPrompt)
      child.stdin.end()
    })
  }

  // Whisper hallucinates stock phrases on near-silence (it was trained on
  // subtitles). Strip sound tags and drop these so we never answer noise.
  private static readonly HALLUCINATIONS = new Set([
    "thank you",
    "thank you.",
    "thanks for watching",
    "thanks for watching!",
    "subscribe",
    "please subscribe",
    "like and subscribe",
    "don't forget to subscribe",
    "thank you for watching",
    "you",
    "bye",
    "bye.",
    "okay",
    "ok",
    "so",
    "yeah",
    "mm",
    "mmm",
    "hmm",
    "uh",
    "um",
    "subtitles by the amara.org community",
    "transcription by castingwords"
  ])

  /** Normalize a whisper transcript; returns "" when it's noise, not speech. */
  public static cleanTranscript(raw: string): string {
    let text = (raw || "")
      .replace(/\[[^\]]*\]/g, " ") // [BLANK_AUDIO], [MUSIC]
      .replace(/\([^)]*\)/g, " ") // (tense music), (silence)
      .replace(/\*[^*]*\*/g, " ") // *applause*
      .replace(/(^|\s)-\s+/g, " ") // whisper's "- Hello. - Hi." speaker-change dashes
      .replace(/\s+/g, " ")
      .trim()
    const key = text.toLowerCase().replace(/[.!?,]+$/g, "").trim()
    if (!key || LLMHelper.HALLUCINATIONS.has(key)) return ""
    // A lone short token is almost always an artifact.
    if (key.split(" ").length < 2 && key.length < 6) return ""
    return text
  }

  /** Speech-to-text only (no classification): a cleaned transcript, or "" for noise. */
  public async transcribeAudioBase64(data: string, mimeType: string): Promise<string> {
    const raw = await this.getTranscriber().transcribeBase64(data, mimeType)
    return LLMHelper.cleanTranscript(raw)
  }

  private getTranscriber(): AudioTranscriber {
    if (!this.transcriber) {
      this.transcriber = new AudioTranscriber()
    }
    return this.transcriber
  }

  /** Whether local speech-to-text is set up (whisper model present). */
  public isAudioReady(): boolean {
    try {
      return this.getTranscriber().isReady()
    } catch {
      return false
    }
  }

  private async fileToGenerativePart(imagePath: string) {
    const imageData = await fs.promises.readFile(imagePath)
    return {
      inlineData: {
        data: imageData.toString("base64"),
        mimeType: "image/png"
      }
    }
  }

  private cleanJsonResponse(text: string): string {
    // Remove markdown code block syntax if present
    text = text.replace(/^```(?:json)?\n/, '').replace(/\n```$/, '');
    // Remove any leading/trailing whitespace
    text = text.trim();
    return text;
  }

  private async callOllama(prompt: string): Promise<string> {
    try {
      const response = await fetch(`${this.ollamaUrl}/api/generate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: this.ollamaModel,
          prompt: prompt,
          stream: false,
          options: {
            temperature: 0.7,
            top_p: 0.9,
          }
        }),
      })

      if (!response.ok) {
        throw new Error(`Ollama API error: ${response.status} ${response.statusText}`)
      }

      const data: OllamaResponse = await response.json()
      return data.response
    } catch (error) {
      console.error("[LLMHelper] Error calling Ollama:", error)
      throw new Error(`Failed to connect to Ollama: ${error.message}. Make sure Ollama is running on ${this.ollamaUrl}`)
    }
  }

  private async checkOllamaAvailable(): Promise<boolean> {
    try {
      const response = await fetch(`${this.ollamaUrl}/api/tags`)
      return response.ok
    } catch {
      return false
    }
  }

  private async initializeOllamaModel(): Promise<void> {
    try {
      const availableModels = await this.getOllamaModels()
      if (availableModels.length === 0) {
        console.warn("[LLMHelper] No Ollama models found")
        return
      }

      // Check if current model exists, if not use the first available
      if (!availableModels.includes(this.ollamaModel)) {
        this.ollamaModel = availableModels[0]
        console.log(`[LLMHelper] Auto-selected first available model: ${this.ollamaModel}`)
      }

      // Test the selected model works
      const testResult = await this.callOllama("Hello")
      console.log(`[LLMHelper] Successfully initialized with model: ${this.ollamaModel}`)
    } catch (error) {
      console.error(`[LLMHelper] Failed to initialize Ollama model: ${error.message}`)
      // Try to use first available model as fallback
      try {
        const models = await this.getOllamaModels()
        if (models.length > 0) {
          this.ollamaModel = models[0]
          console.log(`[LLMHelper] Fallback to: ${this.ollamaModel}`)
        }
      } catch (fallbackError) {
        console.error(`[LLMHelper] Fallback also failed: ${fallbackError.message}`)
      }
    }
  }

  public async extractProblemFromImages(imagePaths: string[]) {
    try {
      const prompt = `${this.systemPrompt}\n\nYou are a wingman. Please analyze these images and extract the following information in JSON format:\n{
  "problem_statement": "A clear statement of the problem or situation depicted in the images.",
  "context": "Relevant background or context from the images.",
  "suggested_responses": ["First possible answer or action", "Second possible answer or action", "..."],
  "reasoning": "Explanation of why these suggestions are appropriate."
}\nImportant: Return ONLY the JSON object, without any markdown formatting or code blocks.`

      if (this.useClaude) {
        const raw = await this.callClaudeCLI(prompt, imagePaths)
        return JSON.parse(this.cleanJsonResponse(raw))
      }

      const imageParts = await Promise.all(imagePaths.map(path => this.fileToGenerativePart(path)))
      const result = await this.model.generateContent([prompt, ...imageParts])
      const response = await result.response
      const text = this.cleanJsonResponse(response.text())
      return JSON.parse(text)
    } catch (error) {
      console.error("Error extracting problem from images:", error)
      throw error
    }
  }

  public async generateSolution(problemInfo: any) {
    const prompt = `${this.systemPrompt}\n\nGiven this problem or situation:\n${JSON.stringify(problemInfo, null, 2)}\n\nPlease provide your response in the following JSON format:\n{
  "solution": {
    "code": "The code or main answer here.",
    "problem_statement": "Restate the problem or situation.",
    "context": "Relevant background/context.",
    "suggested_responses": ["First possible answer or action", "Second possible answer or action", "..."],
    "reasoning": "Explanation of why these suggestions are appropriate."
  }
}\nImportant: Return ONLY the JSON object, without any markdown formatting or code blocks.`

    console.log("[LLMHelper] Calling LLM for solution...");
    try {
      if (this.useClaude) {
        const raw = await this.callClaudeCLI(prompt)
        const parsed = JSON.parse(this.cleanJsonResponse(raw))
        console.log("[LLMHelper] Parsed Claude response:", parsed)
        return parsed
      }
      const result = await this.model.generateContent(prompt)
      console.log("[LLMHelper] Gemini LLM returned result.");
      const response = await result.response
      const text = this.cleanJsonResponse(response.text())
      const parsed = JSON.parse(text)
      console.log("[LLMHelper] Parsed LLM response:", parsed)
      return parsed
    } catch (error) {
      console.error("[LLMHelper] Error in generateSolution:", error);
      throw error;
    }
  }

  public async debugSolutionWithImages(problemInfo: any, currentCode: string, debugImagePaths: string[]) {
    try {
      const prompt = `${this.systemPrompt}\n\nYou are a wingman. Given:\n1. The original problem or situation: ${JSON.stringify(problemInfo, null, 2)}\n2. The current response or approach: ${currentCode}\n3. The debug information in the provided images\n\nPlease analyze the debug information and provide feedback in this JSON format:\n{
  "solution": {
    "code": "The code or main answer here.",
    "problem_statement": "Restate the problem or situation.",
    "context": "Relevant background/context.",
    "suggested_responses": ["First possible answer or action", "Second possible answer or action", "..."],
    "reasoning": "Explanation of why these suggestions are appropriate."
  }
}\nImportant: Return ONLY the JSON object, without any markdown formatting or code blocks.`

      if (this.useClaude) {
        const raw = await this.callClaudeCLI(prompt, debugImagePaths)
        const parsed = JSON.parse(this.cleanJsonResponse(raw))
        console.log("[LLMHelper] Parsed Claude debug response:", parsed)
        return parsed
      }

      const imageParts = await Promise.all(debugImagePaths.map(path => this.fileToGenerativePart(path)))
      const result = await this.model.generateContent([prompt, ...imageParts])
      const response = await result.response
      const text = this.cleanJsonResponse(response.text())
      const parsed = JSON.parse(text)
      console.log("[LLMHelper] Parsed debug LLM response:", parsed)
      return parsed
    } catch (error) {
      console.error("Error debugging solution with images:", error)
      throw error
    }
  }

  /**
   * Classify the latest utterance and respond appropriately:
   *  - question       -> an answer the candidate can say
   *  - candidate_answer -> a short evaluation of what the candidate said
   *  - other          -> stay silent
   * `context` is a short rolling transcript so an answer can be judged against
   * the question that preceded it. Skips empty / non-speech transcripts cheaply.
   */
  public async respondToUtterance(
    transcript: string,
    context?: string,
    speaker: UtteranceSpeaker = "unknown"
  ): Promise<{ text: string; timestamp: number; transcript?: string; kind: "question" | "candidate_answer" | "other" }> {
    const cleaned = LLMHelper.cleanTranscript(transcript);
    const wordCount = cleaned ? cleaned.split(/\s+/).length : 0;
    if (wordCount < 2) {
      return { text: "", timestamp: Date.now(), transcript: cleaned, kind: "other" };
    }
    const ctx = context && context.trim() ? `Recent context (older first):\n"""${context.trim()}"""\n\n` : "";
    const mode = this.modePrompt ? `Active mode instructions:\n${this.modePrompt}\n\n` : "";
    // System audio carries only the far side of the call, so everything heard is the
    // interviewer: without this hint the classifier "graded" the interviewer's own
    // remarks as if the candidate had said them.
    const who = speaker === "interviewer"
      ? `SPEAKER: this audio is the INTERVIEWER's side of the call only — the candidate's own voice is never in it. Never use "candidate_answer"; choose "question" or "other".\n\n`
      : "";
    const prompt = `${this.interviewPrompt}\n\n${mode}${this.prepBlock(false)}${ctx}${who}Latest turn (one speaker's complete utterance, stitched from consecutive speech segments):\n"""${cleaned}"""`;
    // Use the mode's model (falls back to the fast model) — live audio is latency-sensitive.
    const raw = await this.callClaudeCLI(prompt, [], this.liveModel());
    try {
      const parsed = JSON.parse(this.cleanJsonResponse(raw));
      let kind: "question" | "candidate_answer" | "other" =
        (parsed.kind === "question" || parsed.kind === "candidate_answer") ? parsed.kind : "other";
      if (speaker === "interviewer" && kind === "candidate_answer") kind = "other";
      return { text: kind === "other" ? "" : (parsed.response || "").toString(), timestamp: Date.now(), transcript: cleaned, kind };
    } catch {
      // If the model didn't return clean JSON, treat the raw text as an answer.
      return { text: raw.trim(), timestamp: Date.now(), transcript: cleaned, kind: "question" };
    }
  }

  // On-demand "Live Insights" the user triggers from the overlay. All run on
  // the fast model against the current transcript, personalized with profile.
  public async runInsight(
    kind: string,
    transcript: string,
    profileContext = ""
  ): Promise<string> {
    const convo = transcript.trim()
      ? `Conversation so far (most recent last):\n"""${transcript.trim()}"""`
      : "No conversation captured yet."
    const who = profileContext ? `${profileContext}\n\n` : ""

    const prompts: Record<string, string> = {
      say_next: `You are a live copilot in the user's ear during a conversation/interview. Based on the conversation, suggest exactly what the user should say next. Write it in FIRST PERSON as their spoken words, natural and confident, ~40-70 words. No preamble.`,
      answer: `You are an interview copilot. Answer the interviewer's most recent question the way the USER should say it out loud — first person, natural, specific. If it's behavioral, include a crisp example; if technical/math, reason briefly then give the answer. ~60-90 words.`,
      followups: `Do NOT answer the interviewer's question. Instead, suggest 3 sharp follow-up questions the USER could ask the INTERVIEWER right now to sound engaged and dig deeper. Output exactly 3 lines, each starting with "- ", each a question the user can say verbatim. No heading, no commentary, nothing else.`,
      factcheck: `Fact-check the most recent factual claim(s) in the conversation. State whether each is accurate, correct any errors, and keep it to 2-4 short lines. If nothing checkable was said, reply "Nothing to fact-check yet."`,
      recap: `Give a tight recap of the conversation so far: 3-5 bullet points capturing the key points, decisions, and any open items. Be concise.`,
      coach: `You are an interview coach. Evaluate how the USER has been answering so far: what's landing, what to improve, and one concrete tip for the rest of the conversation. 3-4 short lines, direct and encouraging.`
    }

    const instruction = prompts[kind] || prompts.say_next
    const mode = this.modePrompt ? `Active mode instructions:\n${this.modePrompt}\n\n` : ""
    // NOTE: do not say "avoid markdown" flatly here — several of the instructions above
    // explicitly ask for bullet lines (followups, recap, coach), and a blanket ban made
    // the model answer in prose instead of following its own format.
    // The task instruction goes LAST, after the mode prompt and the transcript. When it
    // sat in the middle, the mode prompt + conversation dominated it and buttons like
    // "Follow-up questions" answered the interviewer instead of doing their own job.
    const prompt = `${who}${mode}${this.prepBlock(false)}${convo}\n\nYOUR TASK (this overrides the general mode instructions above): ${instruction}\n\nFollow that format exactly. Return only the text to show the user, with no preamble and no closing question back to the user. Simple "- " bullet lines are fine; code MUST go in a fenced code block with a language tag.`
    const finalPrompt = this.powerMode
      ? `${prompt}\n\nPOWER MODE: ignore any word limits above. Be thorough and complete — this is a big task — while keeping the requested format.`
      : prompt
    return this.callClaudeCLI(finalPrompt, [], this.deliberateModel(), this.powerMode ? POWER_TIMEOUT_MS : undefined)
  }

  /** Free-form "Ask anything" from the overlay input, using mode + live transcript. */
  public async askCopilot(question: string, transcript = "", profileContext = ""): Promise<string> {
    const who = profileContext ? `${profileContext}\n\n` : ""
    const mode = this.modePrompt ? `Active mode instructions:\n${this.modePrompt}\n\n` : ""
    const convo = transcript.trim() ? `Live conversation so far:\n"""${transcript.trim()}"""\n\n` : ""
    const style = this.powerMode
      ? LLMHelper.POWER_STYLE
      : `Answer directly and concisely for live use — first person if it's something they'd say out loud. Give the answer itself: do not list options, do not ask which approach they want, do not offer to do it for them. No preamble. Avoid markdown formatting, except that actual code MUST go in a fenced code block with a language tag.`
    const prompt = `${who}${mode}${this.prepBlock(this.powerMode)}${convo}The user asks: "${question}"\n\n${style}`
    return this.callClaudeCLI(prompt, [], this.deliberateModel(), this.powerMode ? POWER_TIMEOUT_MS : undefined)
  }

  /**
   * Power Mode, stage 2 of live audio: the fast model already detected that the
   * interviewer asked a question — answer it in full depth with Opus.
   */
  public async deepAnswer(question: string, context = "", profileContext = ""): Promise<string> {
    const who = profileContext ? `${profileContext}\n\n` : ""
    const mode = this.modePrompt ? `Active mode instructions:\n${this.modePrompt}\n\n` : ""
    const ctx = context.trim() ? `Recent conversation (older first):\n"""${context.trim()}"""\n\n` : ""
    const prompt = `${who}${mode}${this.prepBlock(true)}${ctx}The interviewer just asked (live transcript, may contain recognition errors):\n"""${question}"""\n\nAnswer it as the candidate.\n\n${LLMHelper.POWER_STYLE}`
    return this.callClaudeCLI(prompt, [], MODEL_IDS.opus, POWER_TIMEOUT_MS)
  }

  /** Generate a structured post-session summary from the transcript. */
  public async summarizeSession(transcript: string, profileContext = ""): Promise<string> {
    if (!transcript.trim()) return ""
    const who = profileContext ? `${profileContext}\n\n` : ""
    const prompt = `${who}${this.prepHeader ? this.prepHeader + "\n\n" : ""}Summarize this conversation/interview into clean notes with short markdown sections: "## Key points" (bullets), "## Questions asked" (bullets), and "## Action items / follow-ups" (bullets). Be concise and useful.\n\nTranscript:\n"""${transcript.trim()}"""`
    return this.callClaudeCLI(prompt, [], this.claudeFastModel)
  }

  public async analyzeAudioFile(audioPath: string, context?: string) {
    try {
      if (this.useClaude) {
        const transcript = await this.getTranscriber().transcribeFile(audioPath);
        return this.respondToUtterance(transcript, context);
      }
      const audioData = await fs.promises.readFile(audioPath);
      const audioPart = {
        inlineData: {
          data: audioData.toString("base64"),
          mimeType: "audio/mp3"
        }
      };
      const prompt = `${this.systemPrompt}\n\nDescribe this audio clip in a short, concise answer. In addition to your main answer, suggest several possible actions or responses the user could take next based on the audio. Do not return a structured JSON object, just answer naturally as you would to a user.`;
      const result = await this.model.generateContent([prompt, audioPart]);
      const response = await result.response;
      const text = response.text();
      return { text, timestamp: Date.now() };
    } catch (error) {
      console.error("Error analyzing audio file:", error);
      throw error;
    }
  }

  public async analyzeAudioFromBase64(data: string, mimeType: string, context?: string) {
    try {
      if (this.useClaude) {
        const transcript = await this.getTranscriber().transcribeBase64(data, mimeType);
        return this.respondToUtterance(transcript, context);
      }
      const audioPart = {
        inlineData: {
          data,
          mimeType
        }
      };
      const prompt = `${this.systemPrompt}\n\nDescribe this audio clip in a short, concise answer. In addition to your main answer, suggest several possible actions or responses the user could take next based on the audio. Do not return a structured JSON object, just answer naturally as you would to a user and be concise.`;
      const result = await this.model.generateContent([prompt, audioPart]);
      const response = await result.response;
      const text = response.text();
      return { text, timestamp: Date.now() };
    } catch (error) {
      console.error("Error analyzing audio from base64:", error);
      throw error;
    }
  }

  public async analyzeImageFile(imagePath: string) {
    try {
      // Deliberately does NOT use `systemPrompt`. That prompt tells the model to
      // "suggest several possible responses or actions ... as a list of options",
      // which is why the screenshot button used to describe the screen and then ask
      // which direction the user wanted instead of just solving the problem.
      // Mirrors askCopilot(): active mode instructions + answer directly.
      const mode = this.modePrompt
        ? `Active mode instructions:\n${this.modePrompt}\n\n`
        : "";

      const prompt = `${mode}${this.prepBlock(this.powerMode)}A screenshot of the user's screen is attached.

Work out what is being asked on that screen — a coding problem, an exam question, an error message, a form, a diagram — and ANSWER IT. Give the actual solution, immediately.

Hard rules:
- Do NOT describe or narrate the screenshot.
- Do NOT offer a list of options, next steps, or things the user "could" do.
- Do NOT ask which approach they want, and do NOT offer to write it for them. They already asked by taking the screenshot. Just produce the answer.
- Lead with the answer, not with context.

If the screen shows a code editor with a starter template, function signature or class stub, write the full solution into that exact template, in that exact language. If code is part of the answer, put it in a single fenced code block with the correct language tag. Give the time and space complexity when it's an algorithm problem.

If the screen genuinely contains no question or task, say that in one line and stop.`;

      if (this.useClaude) {
        // Use the active mode's model (e.g. sonnet for DSA Solver) rather than the
        // default; solving a screenshot is a reasoning task, not a quick reply.
        // Power Mode upgrades screenshot solving to Opus with full-depth output.
        const finalPrompt = this.powerMode ? `${prompt}\n\n${LLMHelper.POWER_STYLE}` : prompt;
        const model = this.powerMode ? MODEL_IDS.opus : this.modeModel || this.claudeModel;
        const text = await this.callClaudeCLI(finalPrompt, [imagePath], model, this.powerMode ? POWER_TIMEOUT_MS : undefined);
        return { text, timestamp: Date.now() };
      }

      const imageData = await fs.promises.readFile(imagePath);
      const imagePart = {
        inlineData: {
          data: imageData.toString("base64"),
          mimeType: "image/png"
        }
      };
      const result = await this.model.generateContent([prompt, imagePart]);
      const response = await result.response;
      const text = response.text();
      return { text, timestamp: Date.now() };
    } catch (error) {
      console.error("Error analyzing image file:", error);
      throw error;
    }
  }

  public async chatWithGemini(message: string): Promise<string> {
    try {
      if (this.useClaude) {
        return this.callClaudeCLI(message);
      } else if (this.useOllama) {
        return this.callOllama(message);
      } else if (this.model) {
        const result = await this.model.generateContent(message);
        const response = await result.response;
        return response.text();
      } else {
        throw new Error("No LLM provider configured");
      }
    } catch (error) {
      console.error("[LLMHelper] Error in chatWithGemini:", error);
      throw error;
    }
  }

  public async chat(message: string): Promise<string> {
    return this.chatWithGemini(message);
  }

  public isUsingOllama(): boolean {
    return this.useOllama;
  }

  public async getOllamaModels(): Promise<string[]> {
    if (!this.useOllama) return [];
    
    try {
      const response = await fetch(`${this.ollamaUrl}/api/tags`);
      if (!response.ok) throw new Error('Failed to fetch models');
      
      const data = await response.json();
      return data.models?.map((model: any) => model.name) || [];
    } catch (error) {
      console.error("[LLMHelper] Error fetching Ollama models:", error);
      return [];
    }
  }

  public getCurrentProvider(): "ollama" | "gemini" | "claude" {
    if (this.useClaude) return "claude";
    return this.useOllama ? "ollama" : "gemini";
  }

  public getCurrentModel(): string {
    if (this.useClaude) return `claude:${this.claudeModel}`;
    return this.useOllama ? this.ollamaModel : "gemini-2.0-flash";
  }

  public async switchToOllama(model?: string, url?: string): Promise<void> {
    this.useOllama = true;
    if (url) this.ollamaUrl = url;
    
    if (model) {
      this.ollamaModel = model;
    } else {
      // Auto-detect first available model
      await this.initializeOllamaModel();
    }
    
    console.log(`[LLMHelper] Switched to Ollama: ${this.ollamaModel} at ${this.ollamaUrl}`);
  }

  public async switchToGemini(apiKey?: string): Promise<void> {
    if (apiKey) {
      const genAI = new GoogleGenerativeAI(apiKey);
      this.model = genAI.getGenerativeModel({ model: "gemini-2.0-flash" });
    }
    
    if (!this.model && !apiKey) {
      throw new Error("No Gemini API key provided and no existing model instance");
    }
    
    this.useOllama = false;
    console.log("[LLMHelper] Switched to Gemini");
  }

  public async testConnection(): Promise<{ success: boolean; error?: string }> {
    try {
      if (this.useClaude) {
        const text = await this.callClaudeCLI("Reply with the single word: OK");
        return text ? { success: true } : { success: false, error: "Empty response from Claude CLI" };
      }
      if (this.useOllama) {
        const available = await this.checkOllamaAvailable();
        if (!available) {
          return { success: false, error: `Ollama not available at ${this.ollamaUrl}` };
        }
        // Test with a simple prompt
        await this.callOllama("Hello");
        return { success: true };
      } else {
        if (!this.model) {
          return { success: false, error: "No Gemini model configured" };
        }
        // Test with a simple prompt
        const result = await this.model.generateContent("Hello");
        const response = await result.response;
        const text = response.text(); // Ensure the response is valid
        if (text) {
          return { success: true };
        } else {
          return { success: false, error: "Empty response from Gemini" };
        }
      }
    } catch (error) {
      return { success: false, error: error.message };
    }
  }
} 