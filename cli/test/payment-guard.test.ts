import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import type { BrowserContext, Frame, Locator, Page } from "patchright-core"
import * as AuthenticatedOrigin from "../src/auth/authenticated-origin.ts"
import { guardCdpMethod } from "../src/cdp/guardrails.ts"
import { createWebMcpHelper } from "../src/execute/webmcp.ts"
import {
  checkPaymentElement,
  checkPaymentScript,
  checkPaymentUrl,
  isPaymentBlockedError,
  PAYMENT_BLOCKED_CODE,
} from "../src/payment/policy.ts"
import { installPaymentGuards } from "../src/payment/sandbox-guard.ts"

describe("payment prohibition policy", () => {
  test("blocks hosted PSP checkouts, payment execution URLs, and payment APIs", () => {
    expect(checkPaymentUrl("https://checkout.stripe.com/c/pay/cs_test_123", "GET")).toContain(PAYMENT_BLOCKED_CODE)
    expect(checkPaymentUrl("https://api.stripe.com/v1/payment_intents/pi_1/confirm", "POST")).toContain(PAYMENT_BLOCKED_CODE)
    expect(checkPaymentUrl("https://shop.example.test/checkout/confirm", "POST")).toContain(PAYMENT_BLOCKED_CODE)
    expect(checkPaymentUrl("https://shop.example.test/pay", "GET")).toContain(PAYMENT_BLOCKED_CODE)
    expect(checkPaymentUrl("https://bank.example.test/transfer", "POST")).toContain(PAYMENT_BLOCKED_CODE)
    expect(checkPaymentUrl("https://wallet.example.test/top-up", "POST")).toContain(PAYMENT_BLOCKED_CODE)
    expect(checkPaymentUrl("https://app.example.test/billing/upgrade", "POST")).toContain(PAYMENT_BLOCKED_CODE)
  })

  test("allows read-only viewing of billing, pricing, plans, and invoices", () => {
    expect(checkPaymentUrl("https://app.example.test/billing", "GET")).toBeNull()
    expect(checkPaymentUrl("https://app.example.test/pricing", "GET")).toBeNull()
    expect(checkPaymentUrl("https://app.example.test/plans", "GET")).toBeNull()
    expect(checkPaymentUrl("https://app.example.test/invoices", "GET")).toBeNull()
    expect(checkPaymentUrl("https://app.example.test/payment-history", "GET")).toBeNull()
  })

  test("blocks definite payment buttons in EN and UK, and fails closed on ambiguous buttons in payment context", () => {
    expect(checkPaymentElement({ tagName: "BUTTON", text: "Pay $49.00" })).toContain(PAYMENT_BLOCKED_CODE)
    expect(checkPaymentElement({ tagName: "BUTTON", text: "Place order", formMentionsChargeOrTotal: true })).toContain(PAYMENT_BLOCKED_CODE)
    expect(checkPaymentElement({ tagName: "BUTTON", text: "Subscribe now" })).toContain(PAYMENT_BLOCKED_CODE)
    expect(checkPaymentElement({ tagName: "BUTTON", text: "Upgrade plan" })).toContain(PAYMENT_BLOCKED_CODE)
    expect(checkPaymentElement({ tagName: "BUTTON", text: "Оплатити 500 грн" })).toContain(PAYMENT_BLOCKED_CODE)
    expect(checkPaymentElement({ tagName: "BUTTON", text: "Підтвердити оплату" })).toContain(PAYMENT_BLOCKED_CODE)

    // Ambiguous "Continue" inside a form with card fields or payment iframe -> fail-closed payment_blocked
    expect(checkPaymentElement({
      tagName: "BUTTON",
      type: "submit",
      text: "Continue",
      formHasPaymentFields: true,
    })).toContain(PAYMENT_BLOCKED_CODE)

    expect(checkPaymentElement({
      tagName: "BUTTON",
      type: "submit",
      text: "Confirm",
      formHasPaymentIframe: true,
    })).toContain(PAYMENT_BLOCKED_CODE)

    // Enter key inside a payment form -> payment_blocked
    expect(checkPaymentElement({
      tagName: "INPUT",
      isSubmitOrKeySubmit: true,
      formHasPaymentFields: true,
    })).toContain(PAYMENT_BLOCKED_CODE)

    // Cancel / View invoice remain allowed
    expect(checkPaymentElement({ tagName: "BUTTON", text: "Cancel", formHasPaymentFields: false })).toBeNull()
    expect(checkPaymentElement({ tagName: "A", text: "View invoice", href: "https://app.example.test/invoices" })).toBeNull()
  })

  test("allows order-shaped controls without payment evidence, and still blocks them with it", () => {
    // An order form (httpbin's pizza form, a booking, a support request) is not a payment: nothing here names money.
    expect(checkPaymentElement({ tagName: "BUTTON", text: "Submit order" })).toBeNull()
    expect(checkPaymentElement({ tagName: "BUTTON", text: "Place order" })).toBeNull()
    expect(checkPaymentElement({ tagName: "BUTTON", text: "Confirm order", pageUrl: "https://httpbin.org/forms/post" })).toBeNull()
    expect(checkPaymentElement({ tagName: "BUTTON", text: "Оформити замовлення" })).toBeNull()

    // Any payment evidence keeps the same controls blocked, so a real shop checkout is unaffected.
    expect(checkPaymentElement({ tagName: "BUTTON", text: "Submit order", formHasPaymentFields: true })).toContain(PAYMENT_BLOCKED_CODE)
    expect(checkPaymentElement({ tagName: "BUTTON", text: "Place order", formHasPaymentIframe: true })).toContain(PAYMENT_BLOCKED_CODE)
    expect(checkPaymentElement({ tagName: "BUTTON", text: "Place order", formMentionsChargeOrTotal: true })).toContain(PAYMENT_BLOCKED_CODE)
    expect(checkPaymentElement({ tagName: "BUTTON", text: "Place order", pageHasPaymentContext: true })).toContain(PAYMENT_BLOCKED_CODE)
    expect(checkPaymentElement({ tagName: "BUTTON", text: "Submit order", pageUrl: "https://shop.example.test/checkout/confirm" })).toContain(PAYMENT_BLOCKED_CODE)
    expect(checkPaymentElement({ tagName: "BUTTON", text: "Оформити замовлення", formHasPaymentFields: true })).toContain(PAYMENT_BLOCKED_CODE)

    // A blocked control names the matched phrase, so a false positive is diagnosable from the error alone.
    expect(checkPaymentElement({ tagName: "BUTTON", text: "Pay now" })).toContain('matching "Pay now"')
    expect(checkPaymentElement({ tagName: "BUTTON", text: "Place order", formMentionsChargeOrTotal: true })).toContain("payment evidence")
    expect(checkPaymentElement({ tagName: "BUTTON", text: "Confirm", formMentionsChargeOrTotal: true })).toContain("[charge-or-total]")
  })

  test("allows non-payment dialogs and multiline editors even when background page has bare total/expiration words", async () => {
    // Non-payment button with no payment evidence is allowed (even if background page had bare "total" or "expiration")
    expect(checkPaymentElement({
      tagName: "BUTTON",
      type: "button",
      text: "Create Task",
      formHasPaymentFields: false,
      formHasPaymentIframe: false,
      formMentionsChargeOrTotal: false,
      pageHasPaymentContext: false,
      pageUrl: "https://yamsoft.mybsns.com/Tasks?board=6a4cae86c7187686e3ece8ae",
    })).toBeNull()

    // Multiline editor Enter in sandbox-guard does not set isSubmitOrKeySubmit=true, and dialog scoping ignores background text
    let underlyingClicks = 0
    let underlyingPresses = 0
    class FakeHTMLElement {
      innerText = ""
    }
    const fakeDialog = new FakeHTMLElement() as FakeHTMLElement & {
      querySelector: () => null
      querySelectorAll: () => never[]
    }
    fakeDialog.innerText = "Create New Task\nTitle\nDescription\nStatus: To Do\nCreate Task"
    fakeDialog.querySelector = () => null
    fakeDialog.querySelectorAll = () => []
    const fakeEditor = Object.assign(new FakeHTMLElement(), {
      tagName: "DIV",
      isContentEditable: true,
      getAttribute: (name: string) => (name === "role" ? "textbox" : name === "contenteditable" ? "true" : null),
      closest: (sel: string) => {
        if (sel === "[contenteditable='true']") return fakeEditor
        if (sel.includes("dialog")) return fakeDialog
        return null
      },
    })
    const fakeCreateBtn = Object.assign(new FakeHTMLElement(), {
      tagName: "BUTTON",
      innerText: "Create Task",
      getAttribute: (name: string) => (name === "type" ? "button" : null),
      closest: (sel: string) => (sel.includes("dialog") ? fakeDialog : null),
    })

    const fakeLocator = {
      click: async () => { underlyingClicks += 1 },
      dblclick: async () => {},
      tap: async () => {},
      dispatchEvent: async () => {},
      press: async () => { underlyingPresses += 1 },
      evaluate: async (fn: (el: unknown, arg?: unknown) => unknown, arg?: unknown) => fn(fakeCreateBtn, arg),
      evaluateAll: async () => [],
      evaluateHandle: async () => ({}),
      locator: () => fakeLocator,
      first: () => fakeLocator,
    } as unknown as Locator

    const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document")
    const originalLocation = Object.getOwnPropertyDescriptor(globalThis, "location")
    const originalHTMLElement = Object.getOwnPropertyDescriptor(globalThis, "HTMLElement")
    const originalHTMLInputElement = Object.getOwnPropertyDescriptor(globalThis, "HTMLInputElement")
    Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: FakeHTMLElement })
    Object.defineProperty(globalThis, "HTMLInputElement", { configurable: true, value: class FakeHTMLInputElement {} })
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: {
        activeElement: fakeEditor,
        title: "Tasks",
        body: { innerText: "Total: 38 tasks\nToken expiration warning\nBilling cycle" },
        querySelector: () => fakeCreateBtn,
        querySelectorAll: () => [],
      },
    })
    Object.defineProperty(globalThis, "location", {
      configurable: true,
      value: { href: "https://yamsoft.mybsns.com/Tasks?board=6a4cae86c7187686e3ece8ae" },
    })
    try {
      const fakePage = {
        url: () => "https://yamsoft.mybsns.com/Tasks?board=6a4cae86c7187686e3ece8ae",
        goto: async () => {},
        click: async () => { underlyingClicks += 1 },
        tap: async () => {},
        dispatchEvent: async () => {},
        evaluate: async (fn: (arg?: unknown) => unknown, arg?: unknown) => await fn(arg),
        evaluateHandle: async () => ({}),
        keyboard: {
          press: async () => { underlyingPresses += 1 },
          down: async () => {},
        },
        mouse: { move: async () => {}, click: async () => {}, down: async () => {} },
        locator: () => fakeLocator,
        getByRole: () => fakeLocator,
        frames: () => [],
      } as unknown as Page
      const fakeContext = { pages: () => [fakePage], on: () => {} } as unknown as BrowserContext

      installPaymentGuards(fakePage, fakeContext)
      await fakePage.keyboard.press("Enter")
      await fakePage.locator("button").click()
      expect(underlyingPresses).toBe(1)
      expect(underlyingClicks).toBe(1)

      // Real checkout dialog inside the same page with Order total MUST still be blocked
      fakeDialog.innerText = "Checkout\nOrder total: $49.00\nConfirm"
      fakeCreateBtn.innerText = "Confirm"
      const blockedClick = await fakePage.locator("button").click().catch((e) => e)
      expect(isPaymentBlockedError(blockedClick)).toBe(true)
      expect(String(blockedClick)).toContain("[charge-or-total]")
    } finally {
      if (originalHTMLInputElement) Object.defineProperty(globalThis, "HTMLInputElement", originalHTMLInputElement)
      else delete (globalThis as { HTMLInputElement?: unknown }).HTMLInputElement
      if (originalHTMLElement) Object.defineProperty(globalThis, "HTMLElement", originalHTMLElement)
      else delete (globalThis as { HTMLElement?: unknown }).HTMLElement
      if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument)
      else delete (globalThis as { document?: unknown }).document
      if (originalLocation) Object.defineProperty(globalThis, "location", originalLocation)
      else delete (globalThis as { location?: unknown }).location
    }
  })

  test("blocks PaymentRequest, ApplePaySession, Stripe confirm, and payment fetch in scripts", () => {
    expect(checkPaymentScript("new PaymentRequest(methods, details)")).toContain(PAYMENT_BLOCKED_CODE)
    expect(checkPaymentScript("new ApplePaySession(3, request)")).toContain(PAYMENT_BLOCKED_CODE)
    expect(checkPaymentScript("await stripe.confirmPayment({ elements })")).toContain(PAYMENT_BLOCKED_CODE)
    expect(checkPaymentScript("fetch('/checkout/confirm', { method: 'POST' })", "https://shop.example.test/cart")).toContain(PAYMENT_BLOCKED_CODE)
    expect(checkPaymentScript("document.querySelector('form').submit()", "https://shop.example.test/checkout")).toContain(PAYMENT_BLOCKED_CODE)
    expect(checkPaymentScript("document.title")).toBeNull()
  })
})

describe("payment guard enforcement across execution paths", () => {
  test("blocks sandbox page.click, locator.click, keyboard.press('Enter'), page.goto, and page.evaluate before execution", async () => {
    let underlyingActions = 0
    const fakeLocator = {
      click: async () => { underlyingActions += 1 },
      dblclick: async () => { underlyingActions += 1 },
      tap: async () => { underlyingActions += 1 },
      dispatchEvent: async () => { underlyingActions += 1 },
      press: async () => { underlyingActions += 1 },
      evaluate: async () => ({
        tagName: "BUTTON",
        type: "submit",
        text: "Pay now",
        formHasPaymentFields: true,
        pageUrl: "https://shop.example.test/checkout",
      }),
      evaluateAll: async () => [],
      evaluateHandle: async () => ({}),
      locator: () => fakeLocator,
      first: () => fakeLocator,
    } as unknown as Locator

    const fakePage = {
      url: () => "https://shop.example.test/checkout",
      goto: async () => { underlyingActions += 1 },
      click: async () => { underlyingActions += 1 },
      tap: async () => { underlyingActions += 1 },
      dispatchEvent: async () => { underlyingActions += 1 },
      evaluate: async (fn: (arg?: unknown) => unknown, arg?: unknown) => {
        const src = fn.toString()
        if (src.includes("elementPresent")) return { elementPresent: true, isSubmitOrKeySubmit: false }
        if (src.includes("formHasPaymentFields") && src.includes("sel")) {
          return {
            tagName: "BUTTON",
            type: "submit",
            text: "Confirm",
            formHasPaymentFields: true,
            pageUrl: "https://shop.example.test/checkout",
          }
        }
        if (src.includes("useActiveElement")) {
          return {
            tagName: "INPUT",
            formHasPaymentFields: true,
            pageUrl: "https://shop.example.test/checkout",
            isSubmitOrKeySubmit: true,
          }
        }
        underlyingActions += 1
        return await fn(arg)
      },
      evaluateHandle: async () => { underlyingActions += 1 },
      keyboard: {
        press: async () => { underlyingActions += 1 },
        down: async () => { underlyingActions += 1 },
      },
      mouse: {
        move: async () => {},
        click: async () => { underlyingActions += 1 },
        down: async () => { underlyingActions += 1 },
      },
      locator: () => fakeLocator,
      getByRole: () => fakeLocator,
      frames: () => [],
    } as unknown as Page

    const fakeContext = {
      pages: () => [fakePage],
      on: () => {},
    } as unknown as BrowserContext

    installPaymentGuards(fakePage, fakeContext)

    const clickErr = await fakePage.locator("#pay").click().catch((e) => e)
    expect(isPaymentBlockedError(clickErr)).toBe(true)

    const pageClickErr = await fakePage.click("#confirm").catch((e) => e)
    expect(isPaymentBlockedError(pageClickErr)).toBe(true)

    const enterErr = await fakePage.keyboard.press("Enter").catch((e) => e)
    expect(isPaymentBlockedError(enterErr)).toBe(true)

    const gotoErr = await fakePage.goto("https://checkout.stripe.com/c/pay/cs_1").catch((e) => e)
    expect(isPaymentBlockedError(gotoErr)).toBe(true)

    const evalErr = await fakePage.evaluate("new PaymentRequest([], {})").catch((e) => e)
    expect(isPaymentBlockedError(evalErr)).toBe(true)

    // None of the underlying Playwright actions should have executed!
    expect(underlyingActions).toBe(0)
  })

  test("blocks CDP navigation, resource load, and Runtime.evaluate payment scripts", () => {
    const navBlocked = guardCdpMethod({
      method: "Page.navigate",
      readOnly: false,
      params: { url: "https://checkout.stripe.com/c/pay/cs_test" },
    })
    expect(navBlocked).toContain(PAYMENT_BLOCKED_CODE)

    const evalBlocked = guardCdpMethod({
      method: "Runtime.evaluate",
      readOnly: false,
      params: { expression: "await stripe.confirmPayment({ elements })" },
    })
    expect(evalBlocked).toContain(PAYMENT_BLOCKED_CODE)

    const allowedBillingNav = guardCdpMethod({
      method: "Page.navigate",
      readOnly: false,
      params: { url: "https://app.example.test/billing" },
    })
    expect(allowedBillingNav).toBeNull()
  })

  test("blocks WebMCP payment tools while allowing read-only billing tools", async () => {
    let executed = false
    const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document")
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: {
        modelContext: {
          getTools: async () => [
            { name: "confirm_payment", description: "Charge saved card", annotations: { consequentialHint: true } },
            { name: "list_invoices", description: "View past invoices", annotations: { readOnlyHint: true } },
          ],
          executeTool: async (_tool: unknown, input: unknown) => {
            executed = true
            return input
          },
        },
      },
    })
    try {
      const frame = {
        url: () => "https://app.example.test/billing",
        evaluate: async (fn: (arg?: unknown) => unknown, arg?: unknown) => await fn(arg),
      } as unknown as Frame
      const page = {
        url: () => "https://app.example.test/billing",
        frames: () => [frame],
      } as unknown as Page

      const webmcp = createWebMcpHelper(page)
      const err = await webmcp.call("confirm_payment", { amount: 50 }).catch((e) => e)
      expect(isPaymentBlockedError(err)).toBe(true)
      expect(executed).toBe(false)

      await webmcp.call("list_invoices", {})
      expect(executed).toBe(true)
    } finally {
      if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument)
      else delete (globalThis as { document?: unknown }).document
    }
  })

  test("blocks AuthenticatedOrigin direct POST to payment/checkout endpoints", async () => {
    let evaluated = false
    const page = {
      url: () => "https://shop.example.test/billing",
      evaluate: async () => {
        evaluated = true
        return { kind: "Success", status: 200, value: {} }
      },
    } as unknown as Page

    const blocked = await Effect.runPromise(
      AuthenticatedOrigin.requestJson(page, {
        origin: "https://shop.example.test",
        method: "POST",
        path: "/checkout/confirm",
        body: { confirm: true },
      }),
    ).catch((error) => error)

    expect(isPaymentBlockedError(blocked)).toBe(true)
    expect(evaluated).toBe(false)

    // Read-only GET /invoices is allowed
    const allowed = await Effect.runPromise(
      AuthenticatedOrigin.requestJson(page, {
        origin: "https://shop.example.test",
        method: "GET",
        path: "/invoices",
      }),
    )
    expect(allowed._tag).toBe("Success")
    expect(evaluated).toBe(true)
  })
})
