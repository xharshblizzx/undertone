// captureScreen.ts
//
// Screen capture that tolerates destination paths containing spaces.
//
// Why this exists: `screenshot-desktop`'s macOS backend sanitizes the filename with
// `replace(/[^a-zA-Z0-9._\-/]/g, "")`, which strips spaces. Every screenshot we take
// lands under `app.getPath("userData")` — i.e. `~/Library/Application Support/<app>/…` —
// so the space in "Application Support" was silently removed, `screencapture` was handed
// a directory that does not exist, and the capture failed (the ENOENT-style screenshot bug).
//
// On macOS we therefore invoke `screencapture` ourselves via execFile, which passes argv
// straight to the kernel with no shell and no sanitizing, so spaces are safe. We also use
// an absolute path to the binary because a GUI-launched Electron app does not reliably
// inherit a useful PATH (same reason AudioTranscriber pins /opt/homebrew/bin).

import { execFile } from "node:child_process"
import { promisify } from "node:util"
import fs from "node:fs"
import screenshot from "screenshot-desktop"

const execFileAsync = promisify(execFile)

/** Absolute path so we don't depend on PATH inside a GUI-launched Electron app. */
const MACOS_SCREENCAPTURE = "/usr/sbin/screencapture"

/**
 * Capture the current screen to `destPath` as a PNG.
 *
 * @param destPath Absolute destination path ending in `.png`. May contain spaces.
 * @returns The path actually written.
 */
export async function captureScreenToFile(destPath: string): Promise<string> {
  if (process.platform === "darwin") {
    await captureOnMacOS(destPath)
  } else {
    // The sanitizing bug is macOS-only; other platforms keep the library path.
    // `format: "png"` matters — the library defaults to jpg regardless of extension.
    await screenshot({ filename: destPath, format: "png" })
  }

  await assertNonEmptyFile(destPath)
  return destPath
}

async function captureOnMacOS(destPath: string): Promise<void> {
  try {
    // -x = silent (no shutter sound), -t png = PNG rather than the jpg default.
    await execFileAsync(MACOS_SCREENCAPTURE, ["-x", "-t", "png", destPath])
  } catch (error) {
    throw new Error(
      `screencapture failed: ${errorMessage(error)}. ` +
        `If this keeps happening, grant Screen Recording permission to this app in ` +
        `System Settings → Privacy & Security → Screen Recording, then restart it.`
    )
  }
}

/**
 * `screencapture` can exit 0 while writing nothing when Screen Recording permission
 * is missing, so a successful exit code alone is not proof of a usable screenshot.
 */
async function assertNonEmptyFile(filePath: string): Promise<void> {
  let size: number
  try {
    size = (await fs.promises.stat(filePath)).size
  } catch {
    // `screencapture` exits 0 in both of these cases, so we cannot tell them
    // apart from the exit code alone. Name both rather than guess.
    throw new Error(
      `Screenshot was not written to ${filePath}. Either the destination folder is ` +
        `missing/unwritable, or Screen Recording permission is not granted ` +
        `(System Settings → Privacy & Security → Screen Recording).`
    )
  }

  if (size === 0) {
    try {
      await fs.promises.unlink(filePath)
    } catch {
      // Best effort cleanup of the empty file; the thrown error below is what matters.
    }
    throw new Error(
      `Screenshot came back empty. Grant Screen Recording permission in ` +
        `System Settings → Privacy & Security → Screen Recording, then restart the app.`
    )
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
