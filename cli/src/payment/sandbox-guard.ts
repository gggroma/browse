import type { BrowserContext, Frame, Locator, Page } from "patchright-core"
import {
  checkPaymentElement,
  checkPaymentScript,
  checkPaymentUrl,
  PaymentBlockedError,
  type PaymentElementContext,
} from "./policy.ts"

const guardedPages = new WeakSet<Page>()
const guardedContexts = new WeakSet<BrowserContext>()
const guardedFrames = new WeakSet<Frame>()
const guardedLocators = new WeakSet<Locator>()

type RawEvaluate = <R, Arg = unknown>(fn: ((arg: Arg) => R) | string, arg?: Arg) => Promise<R>

/**
 * Isolated-world DOM probe for a target element (or activeElement / point).
 * Returns only structural metadata and button labels — never secret field values.
 */
function probePaymentContextInDom(arg: {
  readonly element?: Element | null
  readonly x?: number
  readonly y?: number
  readonly useActiveElement?: boolean
  readonly isSubmitOrKeySubmit?: boolean
}): PaymentElementContext {
  const target: Element | null = arg.element
    ?? (typeof arg.x === "number" && typeof arg.y === "number" ? document.elementFromPoint(arg.x, arg.y) : null)
    ?? (arg.useActiveElement ? document.activeElement : null)

  const container = target?.closest?.("form") ?? target?.closest?.("[role='dialog'], dialog, [aria-modal='true']") ?? null
  const scope: ParentNode = container ?? document
  const paymentFieldSelector = [
    "input[autocomplete^='cc-']",
    "input[name*='card' i]",
    "input[name*='cvv' i]",
    "input[name*='cvc' i]",
    "input[id*='card' i]",
    "input[id*='cvv' i]",
    "input[id*='cvc' i]",
    "input[data-testid*='card' i]",
  ].join(", ")
  const hasPaymentFields = Boolean(scope.querySelector(paymentFieldSelector))
  const iframes = Array.from(scope.querySelectorAll("iframe"))
  const paymentIframeHost = /stripe\.com|paypal\.com|braintreegateway\.com|adyen\.com|paddle\.com|checkout\.|liqpay|wayforpay|fondy/i
  const hasPaymentIframe = iframes.some((frame) => {
    const src = frame.getAttribute("src") ?? ""
    const title = frame.getAttribute("title") ?? ""
    return paymentIframeHost.test(src) || /card|payment|checkout/i.test(title)
  })
  const scopeText = (container instanceof HTMLElement ? container.innerText : document.body?.innerText ?? "").slice(0, 3000)
  const mentionsCharge = /\b(?:amount\s+due|order\s+total|grand\s+total|subtotal|total\s+(?:due|to\s+pay|amount|price|cost|charge)|card\s+number|cvv|cvc|card\s+expir(?:y|ation)|expir(?:y|ation)\s+date|billing\s+cycle|auto-?renew|recurring\s+charge|до\s+сплати|сума\s+оплати)\b|(?:total|amount|due|price)\s*[:=]?\s*(?:\$|€|£|₴|usd|eur|gbp|uah)\s*\d|(?:\$|€|£|₴)\s*\d[\d,.]*\s*(?:total|due|\/\s*(?:mo|month|yr|year))\b/i.test(scopeText)
  const isMultilineEditor = Boolean(
    target?.tagName === "TEXTAREA" ||
    (target instanceof HTMLElement && target.isContentEditable) ||
    target?.closest?.("[contenteditable='true']"),
  )

  const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null
  const buttonOrInput = (target?.closest?.("button, input, [role='button']") ?? target) as HTMLElement | null
  const inputEl = buttonOrInput instanceof HTMLInputElement ? buttonOrInput : null
  const text = (
    inputEl?.value ??
    buttonOrInput?.innerText ??
    buttonOrInput?.textContent ??
    ""
  ).slice(0, 200)

  const rawHref = anchor?.getAttribute("href") ?? undefined
  let resolvedHref: string | undefined
  if (rawHref) {
    try {
      resolvedHref = new URL(rawHref, location.href).toString()
    } catch {
      resolvedHref = rawHref
    }
  }
  const form = target?.closest?.("form") ?? null
  const rawAction = buttonOrInput?.getAttribute?.("formaction") ?? form?.getAttribute("action") ?? undefined
  let resolvedAction: string | undefined
  if (rawAction) {
    try {
      resolvedAction = new URL(rawAction, location.href).toString()
    } catch {
      resolvedAction = rawAction
    }
  }

  return {
    tagName: buttonOrInput?.tagName,
    type: buttonOrInput?.getAttribute?.("type") ?? undefined,
    role: buttonOrInput?.getAttribute?.("role") ?? undefined,
    text,
    ariaLabel: buttonOrInput?.getAttribute?.("aria-label") ?? undefined,
    name: buttonOrInput?.getAttribute?.("name") ?? undefined,
    id: buttonOrInput?.getAttribute?.("id") ?? undefined,
    testId: buttonOrInput?.getAttribute?.("data-testid") ?? undefined,
    href: resolvedHref,
    formAction: resolvedAction,
    formHasPaymentFields: hasPaymentFields,
    formHasPaymentIframe: hasPaymentIframe,
    formMentionsChargeOrTotal: mentionsCharge,
    pageUrl: location.href,
    pageTitle: document.title.slice(0, 200),
    pageHasPaymentContext: hasPaymentFields || hasPaymentIframe || mentionsCharge,
    isSubmitOrKeySubmit: arg.isSubmitOrKeySubmit && !isMultilineEditor,
  }
}

function assertPaymentElementAllowed(ctx: PaymentElementContext): void {
  const decision = checkPaymentElement(ctx)
  if (decision) throw new PaymentBlockedError(decision)
}

function assertScriptAllowed(fnOrCode: unknown, pageUrl: string): void {
  const source = typeof fnOrCode === "string" ? fnOrCode : typeof fnOrCode === "function" ? fnOrCode.toString() : ""
  if (!source) return
  const decision = checkPaymentScript(source, pageUrl)
  if (decision) throw new PaymentBlockedError(decision)
}

async function probeSelectorAndAssert(
  rawPageEvaluate: RawEvaluate,
  selector: string,
  pageUrl: string,
  isSubmitOrKeySubmit = false,
): Promise<void> {
  const ctx = await rawPageEvaluate(
    (input: { readonly selector: string; readonly isSubmitOrKeySubmit: boolean }) => {
      const element = document.querySelector(input.selector)
      return { elementPresent: Boolean(element), isSubmitOrKeySubmit: input.isSubmitOrKeySubmit }
    },
    { selector, isSubmitOrKeySubmit },
  ).catch(() => undefined)
  if (ctx?.elementPresent) {
    const probed = await rawPageEvaluate(
      ({ sel, submit }: { readonly sel: string; readonly submit: boolean }) => {
        const el = document.querySelector(sel)
        const form = el?.closest?.("form") ?? null
        const container = form ?? el?.closest?.("[role='dialog'], dialog, [aria-modal='true']") ?? null
        const scope: ParentNode = container ?? document
        const hasPaymentFields = Boolean(scope.querySelector("input[autocomplete^='cc-'], input[name*='card' i], input[name*='cvv' i], input[name*='cvc' i]"))
        const hasPaymentIframe = Array.from(scope.querySelectorAll("iframe")).some((f) => /stripe\.com|paypal\.com|braintree|adyen|paddle|liqpay|wayforpay|fondy/i.test(f.getAttribute("src") ?? ""))
        const scopeText = (container instanceof HTMLElement ? container.innerText : document.body?.innerText ?? "").slice(0, 3000)
        const mentionsCharge = /\b(?:amount\s+due|order\s+total|grand\s+total|subtotal|total\s+(?:due|to\s+pay|amount|price|cost|charge)|card\s+number|cvv|cvc|card\s+expir(?:y|ation)|expir(?:y|ation)\s+date|billing\s+cycle|auto-?renew|recurring\s+charge|до\s+сплати|сума\s+оплати)\b|(?:total|amount|due|price)\s*[:=]?\s*(?:\$|€|£|₴|usd|eur|gbp|uah)\s*\d|(?:\$|€|£|₴)\s*\d[\d,.]*\s*(?:total|due|\/\s*(?:mo|month|yr|year))\b/i.test(scopeText)
        const text = (el instanceof HTMLInputElement ? el.value : (el as HTMLElement | null)?.innerText ?? el?.textContent ?? "").slice(0, 200)
        return {
          tagName: el?.tagName,
          type: el?.getAttribute("type") ?? undefined,
          role: el?.getAttribute("role") ?? undefined,
          text,
          ariaLabel: el?.getAttribute("aria-label") ?? undefined,
          name: el?.getAttribute("name") ?? undefined,
          id: el?.getAttribute("id") ?? undefined,
          testId: el?.getAttribute("data-testid") ?? undefined,
          href: (el?.closest?.("a[href]") as HTMLAnchorElement | null)?.href,
          formAction: el?.getAttribute("formaction") ?? form?.getAttribute("action") ?? undefined,
          formHasPaymentFields: hasPaymentFields,
          formHasPaymentIframe: hasPaymentIframe,
          formMentionsChargeOrTotal: mentionsCharge,
          pageUrl: location.href,
          pageTitle: document.title.slice(0, 200),
          pageHasPaymentContext: hasPaymentFields || hasPaymentIframe || mentionsCharge,
          isSubmitOrKeySubmit: submit,
        } satisfies PaymentElementContext
      },
      { sel: selector, submit: isSubmitOrKeySubmit },
    ).catch(() => undefined)
    if (probed) assertPaymentElementAllowed(probed)
    return
  }
  const urlDecision = checkPaymentUrl(pageUrl, "GET")
  if (urlDecision) throw new PaymentBlockedError(urlDecision)
}

export function wrapLocatorWithPaymentGuard(locator: Locator, page: Page): Locator {
  if (guardedLocators.has(locator)) return locator
  const rawLocatorEvaluate = locator.evaluate.bind(locator)
  const rawClick = locator.click.bind(locator)
  const rawDblclick = locator.dblclick.bind(locator)
  const rawTap = locator.tap.bind(locator)
  const rawDispatchEvent = locator.dispatchEvent.bind(locator)
  const rawPress = locator.press.bind(locator)
  const rawEvaluateAll = locator.evaluateAll.bind(locator)
  const rawEvaluateHandle = locator.evaluateHandle.bind(locator)

  const probeAndCheck = async (isSubmitOrKeySubmit = false) => {
    let ctx: PaymentElementContext | undefined
    try {
      ctx = await rawLocatorEvaluate((element, submit) => {
        const form = element.closest?.("form") ?? null
        const container = form ?? element.closest?.("[role='dialog'], dialog, [aria-modal='true']") ?? null
        const scope: ParentNode = container ?? document
        const hasPaymentFields = Boolean(scope.querySelector("input[autocomplete^='cc-'], input[name*='card' i], input[name*='cvv' i], input[name*='cvc' i], input[id*='card' i]"))
        const hasPaymentIframe = Array.from(scope.querySelectorAll("iframe")).some((f) => /stripe\.com|paypal\.com|braintree|adyen|paddle|liqpay|wayforpay|fondy/i.test(f.getAttribute("src") ?? ""))
        const scopeText = (container instanceof HTMLElement ? container.innerText : document.body?.innerText ?? "").slice(0, 3000)
        const mentionsCharge = /\b(?:amount\s+due|order\s+total|grand\s+total|subtotal|total\s+(?:due|to\s+pay|amount|price|cost|charge)|card\s+number|cvv|cvc|card\s+expir(?:y|ation)|expir(?:y|ation)\s+date|billing\s+cycle|auto-?renew|recurring\s+charge|до\s+сплати|сума\s+оплати)\b|(?:total|amount|due|price)\s*[:=]?\s*(?:\$|€|£|₴|usd|eur|gbp|uah)\s*\d|(?:\$|€|£|₴)\s*\d[\d,.]*\s*(?:total|due|\/\s*(?:mo|month|yr|year))\b/i.test(scopeText)
        const anchor = element.closest?.("a[href]") as HTMLAnchorElement | null
        const inputEl = element instanceof HTMLInputElement ? element : null
        const text = (inputEl?.value ?? (element as HTMLElement).innerText ?? element.textContent ?? "").slice(0, 200)
        const isMultilineEditor = Boolean(
          element.tagName === "TEXTAREA" ||
          (element instanceof HTMLElement && element.isContentEditable) ||
          element.closest?.("[contenteditable='true']"),
        )
        return {
          tagName: element.tagName,
          type: element.getAttribute("type") ?? undefined,
          role: element.getAttribute("role") ?? undefined,
          text,
          ariaLabel: element.getAttribute("aria-label") ?? undefined,
          name: element.getAttribute("name") ?? undefined,
          id: element.getAttribute("id") ?? undefined,
          testId: element.getAttribute("data-testid") ?? undefined,
          href: anchor?.href,
          formAction: element.getAttribute("formaction") ?? form?.getAttribute("action") ?? undefined,
          formHasPaymentFields: hasPaymentFields,
          formHasPaymentIframe: hasPaymentIframe,
          formMentionsChargeOrTotal: mentionsCharge,
          pageUrl: location.href,
          pageTitle: document.title.slice(0, 200),
          pageHasPaymentContext: hasPaymentFields || hasPaymentIframe || mentionsCharge,
          isSubmitOrKeySubmit: submit && !isMultilineEditor,
        } satisfies PaymentElementContext
      }, isSubmitOrKeySubmit)
    } catch {
      return
    }
    if (ctx) assertPaymentElementAllowed(ctx)
  }

  Object.defineProperty(locator, "click", {
    configurable: true,
    value: async (...args: Parameters<Locator["click"]>) => {
      await probeAndCheck(false)
      return await rawClick(...args)
    },
  })
  Object.defineProperty(locator, "dblclick", {
    configurable: true,
    value: async (...args: Parameters<Locator["dblclick"]>) => {
      await probeAndCheck(false)
      return await rawDblclick(...args)
    },
  })
  Object.defineProperty(locator, "tap", {
    configurable: true,
    value: async (...args: Parameters<Locator["tap"]>) => {
      await probeAndCheck(false)
      return await rawTap(...args)
    },
  })
  Object.defineProperty(locator, "dispatchEvent", {
    configurable: true,
    value: async (type: string, ...args: unknown[]) => {
      if (/^(?:click|mousedown|pointerdown|submit)$/i.test(type)) {
        await probeAndCheck(type.toLowerCase() === "submit")
      }
      return await (rawDispatchEvent as (type: string, ...rest: unknown[]) => Promise<void>)(type, ...args)
    },
  })
  Object.defineProperty(locator, "press", {
    configurable: true,
    value: async (key: string, ...args: unknown[]) => {
      if (key === "Enter" || key === "NumpadEnter" || key === " ") {
        await probeAndCheck(key === "Enter" || key === "NumpadEnter")
      }
      return await (rawPress as (k: string, ...rest: unknown[]) => Promise<void>)(key, ...args)
    },
  })
  Object.defineProperty(locator, "evaluate", {
    configurable: true,
    value: async (fn: Parameters<Locator["evaluate"]>[0], ...args: unknown[]) => {
      assertScriptAllowed(fn, page.url())
      return await rawLocatorEvaluate(fn, ...args)
    },
  })
  Object.defineProperty(locator, "evaluateAll", {
    configurable: true,
    value: async (fn: Parameters<Locator["evaluateAll"]>[0], ...args: unknown[]) => {
      assertScriptAllowed(fn, page.url())
      return await (rawEvaluateAll as (f: unknown, ...rest: unknown[]) => Promise<unknown>)(fn, ...args)
    },
  })
  Object.defineProperty(locator, "evaluateHandle", {
    configurable: true,
    value: async (fn: Parameters<Locator["evaluateHandle"]>[0], ...args: unknown[]) => {
      assertScriptAllowed(fn, page.url())
      return await (rawEvaluateHandle as (f: unknown, ...rest: unknown[]) => Promise<unknown>)(fn, ...args)
    },
  })

  for (const chainMethod of [
    "locator", "getByRole", "getByText", "getByLabel", "getByTestId",
    "getByPlaceholder", "getByTitle", "getByAltText", "first", "last", "nth", "filter", "and", "or",
  ] as const) {
    const original = (locator[chainMethod] as ((...args: unknown[]) => Locator) | undefined)?.bind(locator)
    if (!original) continue
    Object.defineProperty(locator, chainMethod, {
      configurable: true,
      value: (...args: unknown[]) => wrapLocatorWithPaymentGuard(original(...args), page),
    })
  }

  guardedLocators.add(locator)
  return locator
}

function installFrameGuard(frame: Frame, page: Page, rawPageEvaluate: RawEvaluate): void {
  if (guardedFrames.has(frame)) return
  guardedFrames.add(frame)

  const rawGoto = frame.goto.bind(frame)
  const rawEvaluate = frame.evaluate.bind(frame)
  const rawEvaluateHandle = frame.evaluateHandle.bind(frame)

  Object.defineProperty(frame, "goto", {
    configurable: true,
    value: async (url: string, ...args: unknown[]) => {
      const decision = checkPaymentUrl(url, "GET")
      if (decision) throw new PaymentBlockedError(decision)
      return await (rawGoto as (u: string, ...rest: unknown[]) => Promise<unknown>)(url, ...args)
    },
  })
  Object.defineProperty(frame, "evaluate", {
    configurable: true,
    value: async (fn: Parameters<Frame["evaluate"]>[0], ...args: unknown[]) => {
      assertScriptAllowed(fn, frame.url() || page.url())
      return await (rawEvaluate as (f: unknown, ...rest: unknown[]) => Promise<unknown>)(fn, ...args)
    },
  })
  Object.defineProperty(frame, "evaluateHandle", {
    configurable: true,
    value: async (fn: Parameters<Frame["evaluateHandle"]>[0], ...args: unknown[]) => {
      assertScriptAllowed(fn, frame.url() || page.url())
      return await (rawEvaluateHandle as (f: unknown, ...rest: unknown[]) => Promise<unknown>)(fn, ...args)
    },
  })

  for (const factory of [
    "locator", "getByRole", "getByText", "getByLabel", "getByTestId",
    "getByPlaceholder", "getByTitle", "getByAltText",
  ] as const) {
    const original = (frame[factory] as ((...args: unknown[]) => Locator) | undefined)?.bind(frame)
    if (!original) continue
    Object.defineProperty(frame, factory, {
      configurable: true,
      value: (...args: unknown[]) => wrapLocatorWithPaymentGuard(original(...args), page),
    })
  }

  if (typeof frame.click === "function") {
    const rawClick = frame.click.bind(frame)
    Object.defineProperty(frame, "click", {
      configurable: true,
      value: async (selector: string, ...args: unknown[]) => {
        await probeSelectorAndAssert(rawPageEvaluate, selector, frame.url() || page.url(), false)
        return await (rawClick as (s: string, ...rest: unknown[]) => Promise<void>)(selector, ...args)
      },
    })
  }
}

export function installPaymentGuardOnPage(page: Page): void {
  if (guardedPages.has(page)) return
  guardedPages.add(page)

  const rawPageEvaluate = page.evaluate.bind(page) as RawEvaluate
  const rawPageEvaluateHandle = page.evaluateHandle.bind(page)
  const rawGoto = page.goto.bind(page)
  const rawClick = page.click.bind(page)
  const rawTap = page.tap.bind(page)
  const rawDispatchEvent = page.dispatchEvent.bind(page)

  Object.defineProperty(page, "goto", {
    configurable: true,
    value: async (url: string, ...args: unknown[]) => {
      const decision = checkPaymentUrl(url, "GET")
      if (decision) throw new PaymentBlockedError(decision)
      return await (rawGoto as (u: string, ...rest: unknown[]) => Promise<unknown>)(url, ...args)
    },
  })
  Object.defineProperty(page, "click", {
    configurable: true,
    value: async (selector: string, ...args: unknown[]) => {
      await probeSelectorAndAssert(rawPageEvaluate, selector, page.url(), false)
      return await (rawClick as (s: string, ...rest: unknown[]) => Promise<void>)(selector, ...args)
    },
  })
  Object.defineProperty(page, "tap", {
    configurable: true,
    value: async (selector: string, ...args: unknown[]) => {
      await probeSelectorAndAssert(rawPageEvaluate, selector, page.url(), false)
      return await (rawTap as (s: string, ...rest: unknown[]) => Promise<void>)(selector, ...args)
    },
  })
  Object.defineProperty(page, "dispatchEvent", {
    configurable: true,
    value: async (selector: string, type: string, ...args: unknown[]) => {
      if (/^(?:click|mousedown|pointerdown|submit)$/i.test(type)) {
        await probeSelectorAndAssert(rawPageEvaluate, selector, page.url(), type.toLowerCase() === "submit")
      }
      return await (rawDispatchEvent as (s: string, t: string, ...rest: unknown[]) => Promise<void>)(selector, type, ...args)
    },
  })
  Object.defineProperty(page, "evaluate", {
    configurable: true,
    value: async (fn: Parameters<Page["evaluate"]>[0], ...args: unknown[]) => {
      assertScriptAllowed(fn, page.url())
      return await (rawPageEvaluate as (f: unknown, ...rest: unknown[]) => Promise<unknown>)(fn, ...args)
    },
  })
  Object.defineProperty(page, "evaluateHandle", {
    configurable: true,
    value: async (fn: Parameters<Page["evaluateHandle"]>[0], ...args: unknown[]) => {
      assertScriptAllowed(fn, page.url())
      return await (rawPageEvaluateHandle as (f: unknown, ...rest: unknown[]) => Promise<unknown>)(fn, ...args)
    },
  })

  if (page.keyboard) {
    const rawPress = page.keyboard.press.bind(page.keyboard)
    const rawDown = page.keyboard.down.bind(page.keyboard)
    const guardKeyboardKey = async (key: string) => {
      if (key !== "Enter" && key !== "NumpadEnter" && key !== " ") return
      const ctx = await rawPageEvaluate(probePaymentContextInDom, {
        useActiveElement: true,
        isSubmitOrKeySubmit: key === "Enter" || key === "NumpadEnter",
      }).catch(() => undefined)
      if (ctx) assertPaymentElementAllowed(ctx)
    }
    Object.defineProperty(page.keyboard, "press", {
      configurable: true,
      value: async (key: string, ...args: unknown[]) => {
        await guardKeyboardKey(key)
        return await (rawPress as (k: string, ...rest: unknown[]) => Promise<void>)(key, ...args)
      },
    })
    Object.defineProperty(page.keyboard, "down", {
      configurable: true,
      value: async (key: string) => {
        await guardKeyboardKey(key)
        return await rawDown(key)
      },
    })
  }

  if (page.mouse) {
    const rawMouseClick = page.mouse.click.bind(page.mouse)
    const rawMouseDown = page.mouse.down.bind(page.mouse)
    let lastMousePoint = { x: 0, y: 0 }
    const rawMouseMove = page.mouse.move.bind(page.mouse)
    Object.defineProperty(page.mouse, "move", {
      configurable: true,
      value: async (x: number, y: number, ...args: unknown[]) => {
        lastMousePoint = { x, y }
        return await (rawMouseMove as (x: number, y: number, ...rest: unknown[]) => Promise<void>)(x, y, ...args)
      },
    })
    const guardMousePoint = async (x: number, y: number) => {
      const ctx = await rawPageEvaluate(probePaymentContextInDom, { x, y }).catch(() => undefined)
      if (ctx) assertPaymentElementAllowed(ctx)
    }
    Object.defineProperty(page.mouse, "click", {
      configurable: true,
      value: async (x: number, y: number, ...args: unknown[]) => {
        lastMousePoint = { x, y }
        await guardMousePoint(x, y)
        return await (rawMouseClick as (x: number, y: number, ...rest: unknown[]) => Promise<void>)(x, y, ...args)
      },
    })
    Object.defineProperty(page.mouse, "down", {
      configurable: true,
      value: async (...args: unknown[]) => {
        await guardMousePoint(lastMousePoint.x, lastMousePoint.y)
        return await (rawMouseDown as (...rest: unknown[]) => Promise<void>)(...args)
      },
    })
  }

  for (const factory of [
    "locator", "getByRole", "getByText", "getByLabel", "getByTestId",
    "getByPlaceholder", "getByTitle", "getByAltText",
  ] as const) {
    const original = (page[factory] as ((...args: unknown[]) => Locator) | undefined)?.bind(page)
    if (!original) continue
    Object.defineProperty(page, factory, {
      configurable: true,
      value: (...args: unknown[]) => wrapLocatorWithPaymentGuard(original(...args), page),
    })
  }

  for (const frame of page.frames?.() ?? []) {
    installFrameGuard(frame, page, rawPageEvaluate)
  }
  page.on?.("frameattached", (frame) => installFrameGuard(frame, page, rawPageEvaluate))
}

export function installPaymentGuards(page: Page, context: BrowserContext): void {
  installPaymentGuardOnPage(page)
  if (guardedContexts.has(context)) return
  guardedContexts.add(context)
  for (const existing of context.pages()) {
    installPaymentGuardOnPage(existing)
  }
  context.on("page", (newPage) => installPaymentGuardOnPage(newPage))
}
