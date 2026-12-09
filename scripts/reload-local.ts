import path from "node:path"
import { readFileSync } from "node:fs"
import { verifiedRelayEndpoint } from "../cli/src/relay/port.ts"
import { relayAuthorization } from "../cli/src/relay/secrets.ts"

// The local relay verifies idle state while blocking admission, then reloads only the selected browser.
const root = path.resolve(import.meta.dir, "..")
const args = Bun.argv.slice(2)
const forceReload = args.includes("--force")
const positional = args.filter(arg => arg !== "--force")
if (positional.length > 1) throw new Error("Usage: bun scripts/reload-local.ts [browser-id] [--force]")
const requestedBrowser = positional[0]
const build = (JSON.parse(readFileSync(path.join(root, "dist", "build.json"), "utf8")) as { build?: unknown }).build
if (typeof build !== "string" || !build.trim()) throw new Error("Build the repository extension first")
const endpoint = await verifiedRelayEndpoint()
if (!endpoint) throw new Error("The configured relay is unavailable or cannot be verified")
const headers = { authorization: relayAuthorization(), "content-type": "application/json" }
type Status = { connected?: boolean; pairingState?: string; origin?: string; build?: string; browsers?: { id: string; connected: boolean; build?: string | null }[] }
let status: Status = {}
// A managed relay restart, or the reconnect right after a reload, leaves the paired extension offline or briefly
// absent until it answers again. Wait it out instead of failing on the first look; the bound keeps a genuinely
// missing or unpairable extension a clear failure rather than a hang.
for (let attempt = 0; attempt < 45; attempt++) {
  const response = await fetch(`${endpoint}/extension/status`, { headers, redirect: "error", signal: AbortSignal.timeout(5000) })
  if (!response.ok) throw new Error(`Cannot inspect extension status: HTTP ${response.status}`)
  status = await response.json() as Status
  if (status.connected && (status.browsers ?? []).some(browser => browser.connected)) break
  if (!status.connected && status.pairingState !== "paired-offline" && status.pairingState !== "connected") break
  await Bun.sleep(1000)
}
const connected = status.browsers?.filter(browser => browser.connected) ?? []
if (!status.connected || status.origin !== "chrome-extension://afeafocngkodbmaipcngoamamfmekgfo") {
  throw new Error("Expected the connected Browse-Agents extension with the local unpacked identity; "
    + "on Windows run ./scripts/reload-local.ps1, which points at the isolated runtime (a bare bun/node run "
    + "uses another relay and reports a misleading disconnect)")
}
const selected = requestedBrowser
  ? connected.find(browser => browser.id === requestedBrowser)
  : connected.length === 1 ? connected[0] : undefined
if (!selected) {
  throw new Error(requestedBrowser
    ? `Browse-Agents browser is not connected: ${requestedBrowser}`
    : "Multiple Browse-Agents browsers are connected; pass the intended browser id")
}
if (selected.build === build) {
  console.log(`${selected.id} already connected on ${build}.`)
  process.exit(0)
}
// Another chat's attached target, recording, handoff or CDP client clears within seconds to minutes, so the guarded
// refusal is waited out instead of failing the whole activation. Any other refusal still fails immediately, and the
// wait is bounded: the relay's own idle check, not this loop, is what decides when the reload may run.
const waitMs = Number(process.env.BROWSE_RELOAD_WAIT_MS ?? 150000)
const deadline = Date.now() + (Number.isFinite(waitMs) && waitMs > 0 ? waitMs : 150000)
for (let attempt = 1; ; attempt++) {
  const response = await fetch(`${endpoint}/extension/reload-safe`, {
    method: "POST", headers, body: JSON.stringify({ browser: selected.id, build, ...(forceReload ? { force: true } : {}) }),
    redirect: "error", signal: AbortSignal.timeout(30000),
  })
  if (response.status === 404) throw new Error("The running relay lacks guarded reload; restart it after browser work is idle")
  const result = await response.json() as { reloaded?: boolean; build?: string; error?: string }
  if (response.ok && result.reloaded === true && result.build === build) {
    console.log(`Browse-Agents reloaded and verified in ${selected.id}: ${build}${attempt > 1 ? ` (after ${attempt - 1} busy ${attempt === 2 ? "retry" : "retries"})` : ""}`)
    break
  }
  const error = result.error ?? `Reload was not verified (HTTP ${response.status}); update the relay first`
  if (!/browser work is active|timed out waiting for accepted work/i.test(error)) throw new Error(error)
  if (Date.now() >= deadline) {
    throw new Error(`${error}; gave up after ${attempt} attempts (set BROWSE_RELOAD_WAIT_MS to wait longer)`)
  }
  if (attempt === 1) console.log("Other browser work is active; waiting for it to go idle before reloading...")
  await Bun.sleep(3000)
}
