// `npm start`: preflight checks, then launch Vite + Electron. If Undertone is
// already running, bring its window to the front instead of failing with
// "Port 5180 is already in use".
const net = require("net")
const path = require("path")
const { execFileSync, spawn } = require("child_process")

require("./preflight") // exits non-zero if Electron can't be repaired

const PORT = 5180
const root = path.join(__dirname, "..")

// Vite may listen on ::1 only, so probe both loopback addresses by connecting.
function acceptsConnections(port, host) {
  return new Promise((resolve) => {
    const sock = net.connect({ port, host })
    sock.setTimeout(500)
    sock.once("connect", () => { sock.destroy(); resolve(true) })
    sock.once("timeout", () => { sock.destroy(); resolve(false) })
    sock.once("error", () => resolve(false))
  })
}

async function portInUse(port) {
  const results = await Promise.all(["127.0.0.1", "::1"].map((h) => acceptsConnections(port, h)))
  return results.some(Boolean)
}

function cluelyRunning() {
  try {
    execFileSync("pgrep", ["-f", path.join(root, "node_modules", "electron", "dist")], { stdio: "ignore" })
    return true
  } catch {
    return false
  }
}

function portOwner(port) {
  try {
    return execFileSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN"], { encoding: "utf8" }).trim()
  } catch {
    return ""
  }
}

async function main() {
  if (await portInUse(PORT)) {
    if (cluelyRunning()) {
      // A second Electron instance hits the single-instance lock, which focuses
      // the running dashboard and exits.
      const electron = require(path.join(root, "node_modules", "electron"))
      spawn(electron, ["."], { cwd: root, stdio: "ignore", env: { ...process.env, NODE_ENV: "development" } })
      console.log("\nUndertone is already running — brought its window to the front.")
      console.log("To restart it, press Ctrl+C in the terminal where it is running, then run npm start again.\n")
      return
    }
    console.error(`\nPort ${PORT} is in use by another program, so Undertone can't start:\n${portOwner(PORT)}`)
    console.error("Stop that program (or a leftover Undertone terminal with Ctrl+C) and run npm start again.\n")
    process.exitCode = 1
    return
  }
  const child = spawn("npm", ["run", "app:dev"], { cwd: root, stdio: "inherit" })
  // Ctrl+C reaches the whole process group; wait for the child to shut down.
  const ignore = () => {}
  process.on("SIGINT", ignore)
  process.on("SIGTERM", () => child.kill("SIGTERM"))
  child.on("exit", (code, signal) => {
    process.exitCode = code ?? (signal ? 1 : 0)
  })
}

main()
