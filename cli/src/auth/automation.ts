import crypto from "node:crypto"
import type { Locator, Page } from "patchright-core"
import { checkUrl, parseOriginPatterns } from "./domain-policy.ts"

export type AuthOriginOptions = {
  readonly expectedOrigins?: readonly string[] | undefined
  readonly allowedSsoOrigins?: readonly string[] | undefined
  readonly strict?: boolean | undefined
}

export type AuthVerifyResult = {
  readonly ok: boolean
  readonly origin: string
  readonly matchedScope: "primary" | "sso" | "unrestricted" | "mismatch"
  readonly reason?: string | undefined
}

export type SavedCredentialLoginOptions = AuthOriginOptions & {
  readonly account?: string | undefined
  readonly usernameSelector?: string | undefined
  readonly passwordSelector?: string | undefined
  readonly submitSelector?: string | undefined
  readonly authenticatedSelector?: string | undefined
  readonly verify?: (() => Promise<boolean> | boolean) | undefined
  readonly handoffOnLocked?: boolean | undefined
  readonly handoffMessage?: string | undefined
  readonly timeoutMs?: number | undefined
}

export type SavedCredentialLoginResult = {
  readonly status: "already_authenticated" | "authenticated" | "missing_credentials" | "handoff_required" | "unverified"
  readonly origin: string
  readonly account?: string | undefined
  readonly usedHandoff: boolean
  readonly credentialSource?: "autofill" | "credential-api" | "user-unlock" | "none" | undefined
}

export type CreateTestAccountOptions = AuthOriginOptions & {
  readonly email?: string | undefined
  readonly username?: string | undefined
  readonly prefix?: string | undefined
  readonly domain?: string | undefined
  readonly role?: string | undefined
  readonly displayName?: string | undefined
  readonly usernameSelector?: string | undefined
  readonly passwordSelector?: string | undefined
  readonly confirmPasswordSelector?: string | undefined
  readonly extraFields?: ReadonlyArray<{ readonly selector: string; readonly value: string }> | undefined
  readonly submitSelector?: string | undefined
  readonly verify?: (() => Promise<boolean> | boolean) | undefined
  readonly handoffForSave?: boolean | undefined
  readonly timeoutMs?: number | undefined
}

export type CreateTestAccountResult = {
  readonly status: "created" | "unverified"
  readonly origin: string
  readonly account: string
  readonly role?: string | undefined
  readonly verified: boolean
  readonly credentialSaveState: "stored-via-credential-api" | "browser-prompt-expected" | "unverified"
  readonly programmaticallyVerifiable: boolean
  readonly usedHandoff: boolean
}

export type PasskeyLoginOptions = AuthOriginOptions & {
  readonly triggerSelector?: string | undefined
  readonly trigger?: (() => Promise<void> | void) | undefined
  readonly settleMs?: number | undefined
  readonly verify?: (() => Promise<boolean> | boolean) | undefined
  readonly errorSelector?: string | undefined
  readonly handoffMessage?: string | undefined
  readonly timeoutMs?: number | undefined
}

export type PasskeyLoginResult = {
  readonly status: "authenticated" | "cancelled" | "failed" | "handoff_required"
  readonly origin: string
  readonly usedHandoff: boolean
  readonly detail?: string | undefined
}

export type SwitchAccountOptions = AuthOriginOptions & {
  readonly targetAccount: string
  readonly expectedRole?: string | undefined
  readonly readActiveAccount?: (() => Promise<{ readonly account?: string | undefined; readonly role?: string | undefined } | string | undefined>) | undefined
  readonly switcherSelector?: string | undefined
  readonly accountOptionSelector?: string | undefined
  readonly logoutSelector?: string | undefined
  readonly loginOptions?: SavedCredentialLoginOptions | undefined
}

export type SwitchAccountResult = {
  readonly status: "already_active" | "switched" | "failed"
  readonly origin: string
  readonly activeAccount?: string | undefined
  readonly activeRole?: string | undefined
  readonly usedHandoff: boolean
}

export type AuthHelper = {
  readonly verifyOrigin: (expectedOrigins: readonly string[], options?: Omit<AuthOriginOptions, "expectedOrigins">) => AuthVerifyResult
  readonly fillPassword: (target: string | Locator, value: string, options?: AuthOriginOptions) => Promise<{ readonly filled: true; readonly origin: string }>
  readonly loginWithSavedCredentials: (options?: SavedCredentialLoginOptions) => Promise<SavedCredentialLoginResult>
  readonly createTestAccount: (options: CreateTestAccountOptions) => Promise<CreateTestAccountResult>
  readonly loginWithPasskey: (options?: PasskeyLoginOptions) => Promise<PasskeyLoginResult>
  readonly switchAccount: (options: SwitchAccountOptions) => Promise<SwitchAccountResult>
}

export function generateStrongPassword(length = 20): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ"
  const lower = "abcdefghijkmnopqrstuvwxyz"
  const digits = "23456789"
  const symbols = "!@#$%^&*_-+="
  const all = upper + lower + digits + symbols
  const chars = [
    upper[crypto.randomInt(upper.length)]!,
    lower[crypto.randomInt(lower.length)]!,
    digits[crypto.randomInt(digits.length)]!,
    symbols[crypto.randomInt(symbols.length)]!,
  ]
  while (chars.length < length) {
    chars.push(all[crypto.randomInt(all.length)]!)
  }
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1)
    ;[chars[i], chars[j]] = [chars[j]!, chars[i]!]
  }
  return chars.join("")
}

function originOf(rawUrl: string): string {
  try {
    return new URL(rawUrl).origin
  } catch {
    return "null"
  }
}

export function createAuthHelper(deps: {
  readonly page: Page
  readonly registerSecret: (value: string) => void
  readonly handoff?: ((message?: string, options?: { readonly timeoutMs?: number }) => Promise<void>) | undefined
}): AuthHelper {
  const { page, registerSecret, handoff } = deps

  const verifyOrigin: AuthHelper["verifyOrigin"] = (expectedOrigins, options = {}) => {
    const currentUrl = page.url()
    const origin = originOf(currentUrl)
    if (expectedOrigins.length === 0) {
      return { ok: true, origin, matchedScope: "unrestricted" }
    }
    const primaryRules = parseOriginPatterns(expectedOrigins)
    if (checkUrl(currentUrl, primaryRules).allowed) {
      return { ok: true, origin, matchedScope: "primary" }
    }
    const ssoOrigins = options.allowedSsoOrigins ?? []
    if (ssoOrigins.length > 0 && checkUrl(currentUrl, parseOriginPatterns(ssoOrigins)).allowed) {
      return { ok: true, origin, matchedScope: "sso" }
    }
    const reason = `Origin mismatch: current page ${origin} is not in expected origins (${expectedOrigins.join(", ")})`
    if (options.strict !== false) {
      throw new Error(reason)
    }
    return { ok: false, origin, matchedScope: "mismatch", reason }
  }

  const checkOriginIfProvided = (options?: AuthOriginOptions): string => {
    if (options?.expectedOrigins && options.expectedOrigins.length > 0) {
      return verifyOrigin(options.expectedOrigins, {
        allowedSsoOrigins: options.allowedSsoOrigins,
        strict: options.strict,
      }).origin
    }
    return originOf(page.url())
  }

  const isAuthenticated = async (options?: {
    readonly authenticatedSelector?: string | undefined
    readonly verify?: (() => Promise<boolean> | boolean) | undefined
  }): Promise<boolean> => {
    if (options?.verify) {
      return Boolean(await options.verify())
    }
    if (options?.authenticatedSelector) {
      return (await page.locator(options.authenticatedSelector).count().catch(() => 0)) > 0
    }
    return false
  }

  const fillPassword: AuthHelper["fillPassword"] = async (target, value, options) => {
    const origin = checkOriginIfProvided(options)
    registerSecret(value)
    const locator = typeof target === "string" ? page.locator(target) : target
    await locator.fill(value)
    return { filled: true, origin }
  }

  const probeFormState = async (usernameSelector?: string, passwordSelector?: string) => {
    return await page.evaluate((sel) => {
      const userEl = (sel.usernameSelector
        ? document.querySelector(sel.usernameSelector)
        : document.querySelector("input[autocomplete='username'], input[type='email'], input[name*='user' i], input[name*='email' i]")) as HTMLInputElement | null
      const passEl = (sel.passwordSelector
        ? document.querySelector(sel.passwordSelector)
        : document.querySelector("input[type='password']")) as HTMLInputElement | null
      let autofilled = false
      if (passEl) {
        try {
          autofilled = passEl.matches(":-webkit-autofill")
        } catch {
          autofilled = false
        }
      }
      return {
        hasUsernameField: Boolean(userEl),
        currentUsername: userEl?.value ?? "",
        hasPasswordField: Boolean(passEl),
        passwordFilled: Boolean(passEl && passEl.value.length > 0),
        passwordAutofilled: autofilled,
        hasCredentialApi: typeof navigator !== "undefined" && Boolean(navigator.credentials?.get),
      }
    }, { usernameSelector, passwordSelector })
  }

  const trySilentCredentialApi = async (usernameSelector?: string, passwordSelector?: string): Promise<boolean> => {
    return await page.evaluate(async (sel) => {
      const creds = navigator.credentials as (CredentialsContainer & {
        get?: (options?: { password?: boolean; mediation?: string }) => Promise<{ id?: string; password?: string } | null>
      }) | undefined
      if (!creds?.get) return false
      try {
        const cred = await creds.get({ password: true, mediation: "silent" })
        if (!cred?.password) return false
        const userEl = (sel.usernameSelector
          ? document.querySelector(sel.usernameSelector)
          : document.querySelector("input[autocomplete='username'], input[type='email'], input[name*='user' i], input[name*='email' i]")) as HTMLInputElement | null
        const passEl = (sel.passwordSelector
          ? document.querySelector(sel.passwordSelector)
          : document.querySelector("input[type='password']")) as HTMLInputElement | null
        if (!passEl) return false
        if (userEl && cred.id && !userEl.value) {
          userEl.value = cred.id
          userEl.dispatchEvent(new Event("input", { bubbles: true }))
          userEl.dispatchEvent(new Event("change", { bubbles: true }))
        }
        passEl.value = cred.password
        passEl.dispatchEvent(new Event("input", { bubbles: true }))
        passEl.dispatchEvent(new Event("change", { bubbles: true }))
        return true
      } catch {
        return false
      }
    }, { usernameSelector, passwordSelector }).catch(() => false)
  }

  const submitLoginForm = async (submitSelector?: string, passwordSelector?: string) => {
    if (submitSelector) {
      await page.locator(submitSelector).click()
      return
    }
    const defaultSubmit = page.locator("form button[type='submit'], form input[type='submit'], button[type='submit']").first()
    if ((await defaultSubmit.count().catch(() => 0)) > 0) {
      await defaultSubmit.click()
      return
    }
    const passLoc = page.locator(passwordSelector ?? "input[type='password']").first()
    await passLoc.press("Enter")
  }

  const loginWithSavedCredentials: AuthHelper["loginWithSavedCredentials"] = async (options = {}) => {
    const origin = checkOriginIfProvided(options)
    if (await isAuthenticated(options)) {
      return { status: "already_authenticated", origin, account: options.account, usedHandoff: false }
    }

    let state = await probeFormState(options.usernameSelector, options.passwordSelector)
    if (options.account && state.hasUsernameField && state.currentUsername !== options.account) {
      const userLocator = page.locator(
        options.usernameSelector ?? "input[autocomplete='username'], input[type='email'], input[name*='user' i], input[name*='email' i]",
      ).first()
      await userLocator.fill(options.account)
      state = await probeFormState(options.usernameSelector, options.passwordSelector)
    }

    let credentialSource: SavedCredentialLoginResult["credentialSource"] = state.passwordFilled ? "autofill" : "none"
    if (!state.passwordFilled && state.hasCredentialApi) {
      const filledFromApi = await trySilentCredentialApi(options.usernameSelector, options.passwordSelector)
      if (filledFromApi) {
        credentialSource = "credential-api"
        state = await probeFormState(options.usernameSelector, options.passwordSelector)
      }
    }

    let usedHandoff = false
    if (!state.passwordFilled) {
      if (options.handoffOnLocked !== false && handoff) {
        const message = options.handoffMessage?.trim()
          || `Unlock or select the saved credentials for ${origin}${options.account ? ` (${options.account})` : ""}, then click Continue.`
        await handoff(message, options.timeoutMs === undefined ? undefined : { timeoutMs: options.timeoutMs })
        usedHandoff = true
        if (await isAuthenticated(options)) {
          return {
            status: "authenticated",
            origin,
            account: options.account ?? (state.currentUsername || undefined),
            usedHandoff,
            credentialSource: "user-unlock",
          }
        }
        state = await probeFormState(options.usernameSelector, options.passwordSelector)
        if (state.passwordFilled) credentialSource = "user-unlock"
      } else {
        return {
          status: options.handoffOnLocked === false ? "missing_credentials" : "handoff_required",
          origin,
          account: options.account ?? (state.currentUsername || undefined),
          usedHandoff: false,
          credentialSource: "none",
        }
      }
    }

    if (!state.passwordFilled) {
      return {
        status: "missing_credentials",
        origin,
        account: options.account ?? (state.currentUsername || undefined),
        usedHandoff,
        credentialSource: "none",
      }
    }

    await submitLoginForm(options.submitSelector, options.passwordSelector)
    if (options.verify || options.authenticatedSelector) {
      const verified = await isAuthenticated(options)
      return {
        status: verified ? "authenticated" : "unverified",
        origin,
        account: options.account ?? (state.currentUsername || undefined),
        usedHandoff,
        credentialSource,
      }
    }
    return {
      status: "authenticated",
      origin,
      account: options.account ?? (state.currentUsername || undefined),
      usedHandoff,
      credentialSource,
    }
  }

  const createTestAccount: AuthHelper["createTestAccount"] = async (options) => {
    const origin = checkOriginIfProvided(options)
    const account = options.email
      ?? options.username
      ?? `${options.prefix ?? "test"}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}@${options.domain ?? "example.test"}`
    const password = generateStrongPassword(20)
    registerSecret(password)

    const userLocator = page.locator(
      options.usernameSelector ?? "input[autocomplete='username'], input[type='email'], input[name*='email' i], input[name*='user' i]",
    ).first()
    await userLocator.fill(account)

    const passLocator = page.locator(
      options.passwordSelector ?? "input[autocomplete='new-password'], input[type='password']",
    ).first()
    await passLocator.fill(password)

    if (options.confirmPasswordSelector) {
      await page.locator(options.confirmPasswordSelector).first().fill(password)
    }

    for (const extra of options.extraFields ?? []) {
      await page.locator(extra.selector).first().fill(extra.value)
    }

    const storedViaApi = await page.evaluate(async (entry) => {
      const ctor = (globalThis as { PasswordCredential?: new (data: { id: string; password: string; name?: string }) => Credential }).PasswordCredential
      if (!ctor || !navigator.credentials?.store) return false
      try {
        await navigator.credentials.store(new ctor({
          id: entry.id,
          password: entry.password,
          ...(entry.name ? { name: entry.name } : {}),
        }))
        return true
      } catch {
        return false
      }
    }, { id: account, password, name: options.displayName ?? account }).catch(() => false)

    await submitLoginForm(options.submitSelector, options.passwordSelector)

    let usedHandoff = false
    if (options.handoffForSave && handoff) {
      await handoff(
        `Confirm saving the new test account (${account}) in the browser password manager if prompted, then click Continue.`,
        options.timeoutMs === undefined ? undefined : { timeoutMs: options.timeoutMs },
      )
      usedHandoff = true
    }

    const verified = options.verify ? Boolean(await options.verify()) : false
    const credentialSaveState: CreateTestAccountResult["credentialSaveState"] = storedViaApi
      ? "stored-via-credential-api"
      : options.handoffForSave
      ? "browser-prompt-expected"
      : "unverified"

    return {
      status: options.verify && !verified ? "unverified" : "created",
      origin,
      account,
      ...(options.role ? { role: options.role } : {}),
      verified,
      credentialSaveState,
      programmaticallyVerifiable: storedViaApi,
      usedHandoff,
    }
  }

  const loginWithPasskey: AuthHelper["loginWithPasskey"] = async (options = {}) => {
    const origin = checkOriginIfProvided(options)
    if (options.trigger) {
      await options.trigger()
    } else if (options.triggerSelector) {
      await page.locator(options.triggerSelector).first().click()
    }

    await new Promise((resolve) => setTimeout(resolve, options.settleMs ?? 1_500))

    const readFailure = async (): Promise<"cancelled" | "failed" | undefined> => {
      if (!options.errorSelector) return undefined
      const text = (await page.locator(options.errorSelector).first().textContent().catch(() => null))?.trim() ?? ""
      if (!text) return undefined
      return /cancel|aborted|dismissed|notallowederror|скасовано/i.test(text) ? "cancelled" : "failed"
    }

    const initialFailure = await readFailure()
    if (initialFailure) {
      return { status: initialFailure, origin, usedHandoff: false }
    }
    if (options.verify && await options.verify()) {
      return { status: "authenticated", origin, usedHandoff: false }
    }

    if (!handoff) {
      return { status: "handoff_required", origin, usedHandoff: false }
    }

    await handoff(
      options.handoffMessage?.trim()
        || `Complete the passkey verification (PIN, biometrics, or security key) for ${origin}, then click Continue.`,
      options.timeoutMs === undefined ? undefined : { timeoutMs: options.timeoutMs },
    )

    const postFailure = await readFailure()
    if (postFailure) {
      return { status: postFailure, origin, usedHandoff: true }
    }
    if (options.verify) {
      const ok = Boolean(await options.verify())
      return { status: ok ? "authenticated" : "failed", origin, usedHandoff: true }
    }
    return { status: "authenticated", origin, usedHandoff: true }
  }

  const readActive = async (options: SwitchAccountOptions) => {
    if (!options.readActiveAccount) return {}
    const current = await options.readActiveAccount()
    if (typeof current === "string") return { account: current }
    return current ?? {}
  }

  const switchAccount: AuthHelper["switchAccount"] = async (options) => {
    const origin = checkOriginIfProvided(options)
    const before = await readActive(options)
    if (
      before.account === options.targetAccount &&
      (!options.expectedRole || before.role === options.expectedRole)
    ) {
      return {
        status: "already_active",
        origin,
        activeAccount: before.account,
        ...(before.role ? { activeRole: before.role } : {}),
        usedHandoff: false,
      }
    }

    let usedHandoff = false
    if (options.switcherSelector && options.accountOptionSelector) {
      await page.locator(options.switcherSelector).first().click()
      await page.locator(options.accountOptionSelector).first().click()
    } else if (options.logoutSelector) {
      await page.locator(options.logoutSelector).first().click()
      const loginResult = await loginWithSavedCredentials({
        expectedOrigins: options.expectedOrigins,
        allowedSsoOrigins: options.allowedSsoOrigins,
        account: options.targetAccount,
        ...options.loginOptions,
      })
      usedHandoff = loginResult.usedHandoff
    } else {
      throw new Error("switchAccount requires either (switcherSelector + accountOptionSelector) or logoutSelector")
    }

    const after = await readActive(options)
    const accountMatches = !options.readActiveAccount || after.account === options.targetAccount
    const roleMatches = !options.expectedRole || after.role === options.expectedRole
    return {
      status: accountMatches && roleMatches ? "switched" : "failed",
      origin,
      ...(after.account ? { activeAccount: after.account } : {}),
      ...(after.role ? { activeRole: after.role } : {}),
      usedHandoff,
    }
  }

  return {
    verifyOrigin,
    fillPassword,
    loginWithSavedCredentials,
    createTestAccount,
    loginWithPasskey,
    switchAccount,
  }
}
