// ContextDocs.ts
// Session "prep" documents (job description, resume, cover letter, notes, extra
// files): local text extraction + validation + prompt formatting.
// Extraction uses tools already on macOS — no extra dependencies:
//   PDF            → pdftotext (poppler, Homebrew)
//   DOCX/DOC/RTF/… → textutil (built into macOS)
//   TXT/MD/…       → read directly

import { execFile } from "child_process"
import fs from "fs"
import path from "path"

export interface ExtraDoc {
  name: string
  text: string
}

export interface SessionPrep {
  company: string
  role: string
  modeId: string
  jobDescription: string
  resume: string
  coverLetter: string
  notes: string
  extras: ExtraDoc[]
  rememberResume: boolean
}

/** What the UI sees about a session's prep — never the raw documents. */
export interface PrepSummary {
  company: string
  role: string
  hasJobDescription: boolean
  hasResume: boolean
  hasCoverLetter: boolean
  hasNotes: boolean
  extras: string[] // file names
  briefStatus: "none" | "building" | "ready" | "error"
  brief: string
}

export interface ExtractedFile {
  name: string
  text: string
  chars: number
  truncated: boolean
  error?: string
}

const MAX_FILE_BYTES = 20 * 1024 * 1024
const MAX_TEXT_PER_FILE = 60_000
const MAX_EXTRAS = 8
const LIMITS = { short: 200, jobDescription: 30_000, resume: 30_000, coverLetter: 15_000, notes: 20_000, extra: 30_000 }

const PDF = new Set([".pdf"])
const TEXTUTIL = new Set([".docx", ".doc", ".rtf", ".rtfd", ".odt", ".html", ".htm", ".webarchive", ".wordml"])
const PLAIN = new Set([".txt", ".md", ".markdown", ".text", ".csv", ".json"])
export const ACCEPTED_EXTENSIONS = [...PDF, ...TEXTUTIL, ...PLAIN].map((e) => e.slice(1))

function firstExisting(paths: string[], fallback: string): string {
  return paths.find((p) => fs.existsSync(p)) || fallback
}
const PDFTOTEXT = firstExisting(["/opt/homebrew/bin/pdftotext", "/usr/local/bin/pdftotext"], "pdftotext")
const TEXTUTIL_BIN = "/usr/bin/textutil"

function run(bin: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    // execFile + args array: no shell, so file names can't inject commands.
    execFile(bin, args, { maxBuffer: 32 * 1024 * 1024, timeout: 30_000 }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message).toString().trim().slice(0, 300)))
      else resolve(stdout.toString())
    })
  })
}

function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\u0000/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

/** Extract plain text from one local file. Never throws — errors are returned per file. */
export async function extractFileText(filePath: string): Promise<ExtractedFile> {
  const name = path.basename(filePath)
  const ext = path.extname(filePath).toLowerCase()
  try {
    const stat = await fs.promises.stat(filePath)
    if (!stat.isFile()) return { name, text: "", chars: 0, truncated: false, error: "Not a file" }
    if (stat.size > MAX_FILE_BYTES) return { name, text: "", chars: 0, truncated: false, error: "File is over 20 MB" }

    let raw: string
    if (PDF.has(ext)) raw = await run(PDFTOTEXT, ["-layout", "-enc", "UTF-8", filePath, "-"])
    else if (TEXTUTIL.has(ext)) raw = await run(TEXTUTIL_BIN, ["-convert", "txt", "-stdout", filePath])
    else if (PLAIN.has(ext)) raw = await fs.promises.readFile(filePath, "utf-8")
    else return { name, text: "", chars: 0, truncated: false, error: `Unsupported file type (${ext || "none"})` }

    const text = tidy(raw)
    if (!text) {
      return {
        name,
        text: "",
        chars: 0,
        truncated: false,
        error: PDF.has(ext) ? "No text found — this PDF may be a scanned image" : "No text found in file"
      }
    }
    const truncated = text.length > MAX_TEXT_PER_FILE
    const capped = truncated ? text.slice(0, MAX_TEXT_PER_FILE) : text
    return { name, text: capped, chars: capped.length, truncated }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Could not read file"
    const friendly = PDF.has(ext) && !/ENOENT/.test(msg) ? "Couldn't read this PDF (it may be damaged or password-protected)" : msg
    return { name, text: "", chars: 0, truncated: false, error: friendly }
  }
}

function str(v: unknown, max: number): string {
  return typeof v === "string" ? v.trim().slice(0, max) : ""
}

/** Validate untrusted prep payload from the renderer. */
export function sanitizePrep(raw: unknown): SessionPrep {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  const extras = Array.isArray(r.extras) ? r.extras : []
  return {
    company: str(r.company, LIMITS.short),
    role: str(r.role, LIMITS.short),
    modeId: str(r.modeId, 64),
    jobDescription: str(r.jobDescription, LIMITS.jobDescription),
    resume: str(r.resume, LIMITS.resume),
    coverLetter: str(r.coverLetter, LIMITS.coverLetter),
    notes: str(r.notes, LIMITS.notes),
    extras: extras
      .slice(0, MAX_EXTRAS)
      .map((e) => {
        const o = (e && typeof e === "object" ? e : {}) as Record<string, unknown>
        return { name: str(o.name, 120) || "Document", text: str(o.text, LIMITS.extra) }
      })
      .filter((e) => e.text),
    rememberResume: r.rememberResume === true
  }
}

export function prepHasDocs(p: SessionPrep): boolean {
  return Boolean(p.jobDescription || p.resume || p.coverLetter || p.notes || p.extras.length)
}

export function summarizePrep(p: SessionPrep): PrepSummary {
  return {
    company: p.company,
    role: p.role,
    hasJobDescription: Boolean(p.jobDescription),
    hasResume: Boolean(p.resume),
    hasCoverLetter: Boolean(p.coverLetter),
    hasNotes: Boolean(p.notes),
    extras: p.extras.map((e) => e.name),
    briefStatus: prepHasDocs(p) ? "building" : "none",
    brief: ""
  }
}

/** One-line "who/where" header for prompts. */
export function prepHeader(p: SessionPrep): string {
  const bits = [p.role && `Role: ${p.role}`, p.company && `Company: ${p.company}`].filter(Boolean)
  return bits.length ? `Interview — ${bits.join(" · ")}` : ""
}

/** Labeled document bundle for prompts, capped to `maxChars` (resume and JD first). */
export function buildPrepDocs(p: SessionPrep, maxChars = 60_000): string {
  const sections: Array<[string, string]> = [
    ["RESUME", p.resume],
    ["JOB DESCRIPTION", p.jobDescription],
    ["COVER LETTER", p.coverLetter],
    ["CANDIDATE NOTES (stories, talking points, things to mention)", p.notes],
    ...p.extras.map((e): [string, string] => [`ADDITIONAL DOCUMENT: ${e.name}`, e.text])
  ]
  let out = ""
  for (const [label, text] of sections) {
    if (!text) continue
    const block = `=== ${label} ===\n${text}\n\n`
    if (out.length + block.length > maxChars) {
      const room = maxChars - out.length
      if (room > 500) out += block.slice(0, room) + "\n[…truncated]\n"
      break
    }
    out += block
  }
  return out.trim()
}
