import { beforeEach, describe, expect, test } from "bun:test"
import { installChrome, settle, type StubEvent } from "../chrome-stub"
import { installFakeRelaySocket } from "../relay-stub"

const stub = installChrome()
;(globalThis as { __OPENCODE_BROWSER_BUILD__?: string }).__OPENCODE_BROWSER_BUILD__ = "test"
const TOKEN = "test-token-0123456789abcdefghijklmnopqrstuv"
const PORT = 19909
const socket = installFakeRelaySocket({ port: PORT, token: TOKEN })

await stub.chrome.storage.local.set({ agentRelayPort: PORT, agentRelayTokens: { [`127.0.0.1:${PORT}`]: TOKEN } })
const { createAgentRelay } = await import("../../src/background/agent-relay")
const relay = createAgentRelay({ changed: () => {}, badgesChanged: () => {} })

async function until(check: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 300 && !(await check()); i++) await settle()
  expect(await check()).toBe(true)
}

const event = (path: string) => path.split(".").reduce<any>((value, key) => value[key], stub.chrome) as StubEvent
let nextCommand = 1
async function command(method: string, params: Record<string, unknown>) {
  const id = nextCommand++
  socket().deliver({ id, method, params })
  await until(() => socket().received.some((message) => message.id === id))
  const reply = socket().received.find((message) => message.id === id)!
  expect(reply.error).toBeUndefined()
  return reply.result as Record<string, unknown>
}

beforeEach(async () => {
  stub.state.windows.clear()
  stub.state.tabs.clear()
  stub.state.groups.clear()
  stub.state.calls.length = 0
  stub.state.activations.length = 0
  stub.state.focusedWindowId = undefined
  socket().received.length = 0
  await stub.chrome.storage.local.remove(["agentTabsWindow", "agentTabsGrouping", "agentTabsGroupCollapse", "agentGroupAnchorTabs"])
  await stub.chrome.storage.session.remove("agentWindowId")
})

await until(() => relay.state().status === "connected")

describe("Opera Tab Islands 2-tab minimum fallback", () => {
  test("pairs an inert anchor tab when 1-tab grouping dissolves and cleans it up on detach", async () => {
    await stub.chrome.storage.local.set({ agentTabsGrouping: "session" })
    const user = await stub.chrome.windows.create({ url: "https://user.example/", focused: true })
    event("tabs.onActivated").emit({ tabId: user.tabs[0]!.id, windowId: user.id })

    const originalGroup = stub.chrome.tabs.group
    const originalGet = stub.chrome.tabGroups.get
    const dissolvedGroups = new Set<number>()
    let nextGhostId = 90000
    stub.chrome.tabs.group = async (options) => {
      const count = Array.isArray(options.tabIds) ? options.tabIds.length : 1
      if (options.groupId === undefined && count === 1) {
        const ghost = nextGhostId++
        dissolvedGroups.add(ghost)
        return ghost
      }
      return originalGroup(options)
    }
    stub.chrome.tabGroups.get = async (id) => {
      if (dissolvedGroups.has(id)) throw new Error(`No group with id: ${id}.`)
      return originalGet(id)
    }

    try {
      const { tabId } = (await command("tabs.create", { url: "https://example.com/", active: false })) as { tabId: number }
      await command("debugger.attach", { tabId })
      const { groupId } = (await command("tabs.group", { tabId, sessionId: "a-opera-anchor" })) as { groupId: number }

      const members = await stub.chrome.tabs.query({ groupId })
      expect(members).toHaveLength(2)
      const anchor = members.find((t) => t.id !== tabId)
      expect(anchor?.url).toContain("group-anchor.html")

      const result = await command("session.group", { sessionId: "a-opera-anchor", tabIds: [tabId], title: "A", collapsed: true })
      expect(result.groups).toEqual([expect.objectContaining({ id: groupId, title: "A", collapsed: true, tabIds: [tabId] })])

      await command("debugger.detach", { tabId })
      await until(() => !stub.state.tabs.has(tabId) && !stub.state.tabs.has(anchor!.id))
      expect(stub.state.groups.has(groupId)).toBe(false)
    } finally {
      stub.chrome.tabs.group = originalGroup
      stub.chrome.tabGroups.get = originalGet
    }
  })
})
