import { describe, expect, test } from "bun:test"
import type { Locator, Page } from "patchright-core"
import { createAuthHelper, generateStrongPassword } from "../src/auth/automation.ts"
import { ExecuteSandbox } from "../src/execute.ts"

type MockDomState = {
  url: string
  username: string
  password: string
  autofilled: boolean
  activeAccount: string
  activeRole: string
  errorText: string
  authenticated: boolean
  storedCredentials: Array<{ id: string; password: string; name?: string }>
  silentCredential?: { id: string; password: string } | null
}

function createMockAuthPage(initial: Partial<MockDomState> = {}) {
  const state: MockDomState = {
    url: initial.url ?? "https://app.example.test/login",
    username: initial.username ?? "",
    password: initial.password ?? "",
    autofilled: initial.autofilled ?? false,
    activeAccount: initial.activeAccount ?? "",
    activeRole: initial.activeRole ?? "",
    errorText: initial.errorText ?? "",
    authenticated: initial.authenticated ?? false,
    storedCredentials: initial.storedCredentials ?? [],
    silentCredential: initial.silentCredential ?? null,
  }
  const clicks: string[] = []
  const fills: Array<{ selector: string; value: string }> = []

  const makeLocator = (selector: string): Locator => {
    const loc = {
      first: () => loc,
      count: async () => {
        if (selector === ".authed-badge") return state.authenticated ? 1 : 0
        if (selector === ".auth-error") return state.errorText ? 1 : 0
        return 1
      },
      textContent: async () => {
        if (selector === ".auth-error") return state.errorText
        return ""
      },
      fill: async (value: string) => {
        fills.push({ selector, value })
        if (/password|new-password/i.test(selector)) {
          state.password = value
        } else {
          state.username = value
        }
      },
      click: async () => {
        clicks.push(selector)
        if (selector === "button[type='submit']" || selector === "#submit" || selector.includes("submit")) {
          if (state.password && state.username) {
            state.authenticated = true
            state.activeAccount = state.username
          }
        }
        if (selector === "#logout") {
          state.authenticated = false
          state.activeAccount = ""
          state.password = ""
          state.autofilled = false
        }
        if (selector === "#account-admin") {
          state.activeAccount = "admin@example.test"
          state.activeRole = "admin"
        }
      },
      press: async (key: string) => {
        clicks.push(`${selector}:${key}`)
        if (key === "Enter" && state.password && state.username) {
          state.authenticated = true
          state.activeAccount = state.username
        }
      },
    }
    return loc as unknown as Locator
  }

  const page = {
    url: () => state.url,
    locator: (selector: string) => makeLocator(selector),
    evaluate: async (fn: (arg?: unknown) => unknown, arg?: unknown) => {
      const source = fn.toString()
      if (source.includes("hasPasswordField") && source.includes("hasCredentialApi")) {
        return {
          hasUsernameField: true,
          currentUsername: state.username,
          hasPasswordField: true,
          passwordFilled: state.password.length > 0,
          passwordAutofilled: state.autofilled,
          hasCredentialApi: true,
        }
      }
      if (source.includes("mediation") && source.includes("silent")) {
        const cred = state.silentCredential ?? state.storedCredentials.find((c) => !state.username || c.id === state.username)
        if (!cred) return false
        if (!state.username) state.username = cred.id
        state.password = cred.password
        return true
      }
      if (source.includes("PasswordCredential") && source.includes("credentials?.store")) {
        const entry = arg as { id: string; password: string; name?: string }
        state.storedCredentials.push(entry)
        return true
      }
      return await fn(arg)
    },
  } as unknown as Page

  return { page, state, clicks, fills }
}

describe("auth automation helper", () => {
  test("1. fills password field directly without triggering handoff and registers secret", async () => {
    const { page, state } = createMockAuthPage()
    const secrets: string[] = []
    let handoffCount = 0
    const auth = createAuthHelper({
      page,
      registerSecret: (value) => secrets.push(value),
      handoff: async () => { handoffCount += 1 },
    })

    const result = await auth.fillPassword("input[type='password']", "Sup3rS3cret!Pass", {
      expectedOrigins: ["https://app.example.test"],
    })

    expect(result).toEqual({ filled: true, origin: "https://app.example.test" })
    expect(state.password).toBe("Sup3rS3cret!Pass")
    expect(handoffCount).toBe(0)
    expect(secrets).toEqual(["Sup3rS3cret!Pass"])
  })

  test("2. logs in with browser-autofilled saved credentials and verifies origin", async () => {
    const { page, state } = createMockAuthPage({
      username: "user@example.test",
      password: "AutofilledPassword123!",
      autofilled: true,
    })
    let handoffCount = 0
    const auth = createAuthHelper({
      page,
      registerSecret: () => {},
      handoff: async () => { handoffCount += 1 },
    })

    const result = await auth.loginWithSavedCredentials({
      expectedOrigins: ["https://app.example.test"],
      authenticatedSelector: ".authed-badge",
    })

    expect(result).toEqual({
      status: "authenticated",
      origin: "https://app.example.test",
      account: "user@example.test",
      usedHandoff: false,
      credentialSource: "autofill",
    })
    expect(handoffCount).toBe(0)
    expect(state.authenticated).toBe(true)
  })

  test("3 & 4. creates test account, stores credential natively without returning password, and re-logs in", async () => {
    const { page, state } = createMockAuthPage({ url: "https://app.example.test/signup" })
    const secrets: string[] = []
    const auth = createAuthHelper({
      page,
      registerSecret: (value) => secrets.push(value),
    })

    const created = await auth.createTestAccount({
      expectedOrigins: ["https://app.example.test"],
      prefix: "qa",
      domain: "example.test",
      role: "member",
      verify: () => state.authenticated,
    })

    expect(created.status).toBe("created")
    expect(created.verified).toBe(true)
    expect(created.role).toBe("member")
    expect(created.credentialSaveState).toBe("stored-via-credential-api")
    expect(created.programmaticallyVerifiable).toBe(true)
    expect(created.usedHandoff).toBe(false)
    expect(secrets).toHaveLength(1)
    expect(JSON.stringify(created)).not.toContain(secrets[0]!)
    expect(state.storedCredentials).toHaveLength(1)
    expect(state.storedCredentials[0]?.id).toBe(created.account)

    // Simulate logging out and logging back in using the natively stored credential.
    state.url = "https://app.example.test/login"
    state.authenticated = false
    state.username = ""
    state.password = ""
    state.autofilled = false

    const relogin = await auth.loginWithSavedCredentials({
      expectedOrigins: ["https://app.example.test"],
      account: created.account,
      authenticatedSelector: ".authed-badge",
    })
    expect(relogin.status).toBe("authenticated")
    expect(relogin.credentialSource).toBe("credential-api")
    expect(relogin.account).toBe(created.account)
  })

  test("5. switches accounts via native switcher and via logout->login while verifying role", async () => {
    const { page, state } = createMockAuthPage({
      activeAccount: "user@example.test",
      activeRole: "member",
      authenticated: true,
      storedCredentials: [{ id: "admin@example.test", password: "AdminSavedPassword!" }],
    })
    const auth = createAuthHelper({ page, registerSecret: () => {} })

    const switched = await auth.switchAccount({
      expectedOrigins: ["https://app.example.test"],
      targetAccount: "admin@example.test",
      expectedRole: "admin",
      switcherSelector: "#account-menu",
      accountOptionSelector: "#account-admin",
      readActiveAccount: async () => ({ account: state.activeAccount, role: state.activeRole }),
    })
    expect(switched).toEqual({
      status: "switched",
      origin: "https://app.example.test",
      activeAccount: "admin@example.test",
      activeRole: "admin",
      usedHandoff: false,
    })

    // Logout -> login fallback
    state.activeAccount = "user@example.test"
    state.activeRole = "member"
    const switchedViaLogout = await auth.switchAccount({
      expectedOrigins: ["https://app.example.test"],
      targetAccount: "admin@example.test",
      logoutSelector: "#logout",
      loginOptions: { authenticatedSelector: ".authed-badge" },
      readActiveAccount: async () => ({ account: state.activeAccount }),
    })
    expect(switchedViaLogout.status).toBe("switched")
    expect(switchedViaLogout.activeAccount).toBe("admin@example.test")
  })

  test("6. hands off only for locked password manager or passkey OS confirmation and resumes", async () => {
    const { page, state } = createMockAuthPage({ url: "https://app.example.test/login" })
    const handoffMessages: string[] = []
    const auth = createAuthHelper({
      page,
      registerSecret: () => {},
      handoff: async (msg) => {
        handoffMessages.push(msg ?? "")
        // Simulate user unlocking password manager / completing passkey prompt.
        state.username = "locked@example.test"
        state.password = "UnlockedPass!"
        state.authenticated = true
      },
    })

    const unlocked = await auth.loginWithSavedCredentials({
      expectedOrigins: ["https://app.example.test"],
      authenticatedSelector: ".authed-badge",
    })
    expect(unlocked.status).toBe("authenticated")
    expect(unlocked.usedHandoff).toBe(true)
    expect(handoffMessages[0]).toContain("Unlock or select the saved credentials")

    state.authenticated = false
    const passkey = await auth.loginWithPasskey({
      expectedOrigins: ["https://app.example.test"],
      allowedSsoOrigins: ["https://idp.example.test"],
      triggerSelector: "#passkey-btn",
      settleMs: 1,
      verify: () => state.authenticated,
    })
    expect(passkey).toEqual({ status: "authenticated", origin: "https://app.example.test", usedHandoff: true })
  })

  test("rejects origin mismatch before filling credentials", async () => {
    const { page } = createMockAuthPage({ url: "https://phishing.evil.test/login" })
    const auth = createAuthHelper({ page, registerSecret: () => {} })

    await expect(
      auth.fillPassword("input[type='password']", "SecretValue123!", { expectedOrigins: ["https://app.example.test"] }),
    ).rejects.toThrow("Origin mismatch")
  })

  test("generates strong unique passwords locally", () => {
    const a = generateStrongPassword(20)
    const b = generateStrongPassword(20)
    expect(a).not.toBe(b)
    expect(a.length).toBe(20)
  })
})

describe("always-on session secret redaction", () => {
  test("7. scrubs registered secrets from values, logs, warnings, errors, and aftermath even when network capture is off", () => {
    const sandbox = new ExecuteSandbox({ endpointUrl: "http://127.0.0.1:0" })
    const secret = "TestSecret_XYZ_987654"
    sandbox.registerSecret(secret)

    // Access private helpers via sandbox methods to verify always-on redaction without network capture.
    expect(sandbox.redactNetworkCaptureText(`Leak: ${secret}`)).toBe("Leak: [redacted]")
    const redactedValue = (sandbox as unknown as { redactValue: (v: unknown) => unknown }).redactValue({
      token: secret,
      nested: `Bearer ${secret}`,
    })
    expect(redactedValue).toEqual({ token: "[redacted]", nested: "Bearer [redacted]" })

    const redactedLogs = (sandbox as unknown as {
      redactLogs: (logs: Array<{ source: "sandbox"; type: string; text: string; location?: { url: string; lineNumber: number; columnNumber: number } }>) => Array<{ text: string; location?: { url: string } }>
    }).redactLogs([
      { source: "sandbox", type: "log", text: `pwd=${secret}`, location: { url: `https://app.example.test/?secret=${secret}`, lineNumber: 1, columnNumber: 1 } },
    ])
    expect(redactedLogs[0]?.text).toBe("pwd=[redacted]")
    expect(redactedLogs[0]?.location?.url).not.toContain(secret)

    const redactedAftermath = (sandbox as unknown as {
      redactAftermath: (a: { startUrl: string; endUrl: string; navigations: string[]; consoleErrorCount: number; pageErrorCount: number; handoffs: number }) => { startUrl: string; endUrl: string; navigations: string[] }
    }).redactAftermath({
      startUrl: `https://app.example.test/?password=${secret}`,
      endUrl: `https://app.example.test/done#token=${secret}`,
      navigations: [`https://app.example.test/callback?code=${secret}`],
      consoleErrorCount: 0,
      pageErrorCount: 0,
      handoffs: 0,
    })
    expect(redactedAftermath.startUrl).not.toContain(secret)
    expect(redactedAftermath.endUrl).not.toContain(secret)
    expect(redactedAftermath.navigations[0]).not.toContain(secret)
  })
})
