/**
 * Payment prohibition policy.
 *
 * Blocks actions that execute or authorize payments, purchases, transfers,
 * top-ups, paid subscriptions/upgrades, or future-charge mandates BEFORE
 * they execute. Read-only viewing of billing pages, pricing, plans, and
 * invoice/payment history is allowed when it creates no financial obligation.
 */

export const PAYMENT_BLOCKED_CODE = "payment_blocked"

export class PaymentBlockedError extends Error {
  readonly code = PAYMENT_BLOCKED_CODE

  constructor(reason: string) {
    super(reason.startsWith(`${PAYMENT_BLOCKED_CODE}:`) ? reason : `${PAYMENT_BLOCKED_CODE}: ${reason}`)
    this.name = "PaymentBlockedError"
  }
}

export function isPaymentBlockedError(error: unknown): boolean {
  if (error instanceof PaymentBlockedError) return true
  if (typeof error === "object" && error !== null && "code" in error && (error as { code?: unknown }).code === PAYMENT_BLOCKED_CODE) {
    return true
  }
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : ""
  return message.includes(`${PAYMENT_BLOCKED_CODE}:`)
}

export type PaymentElementContext = {
  readonly tagName?: string | undefined
  readonly type?: string | undefined
  readonly role?: string | undefined
  readonly text?: string | undefined
  readonly ariaLabel?: string | undefined
  readonly name?: string | undefined
  readonly id?: string | undefined
  readonly testId?: string | undefined
  readonly href?: string | undefined
  readonly formAction?: string | undefined
  readonly formHasPaymentFields?: boolean | undefined
  readonly formHasPaymentIframe?: boolean | undefined
  readonly formMentionsChargeOrTotal?: boolean | undefined
  readonly pageUrl?: string | undefined
  readonly pageTitle?: string | undefined
  readonly pageHasPaymentContext?: boolean | undefined
  readonly isSubmitOrKeySubmit?: boolean | undefined
}

const pspHostPatterns: readonly RegExp[] = [
  /(?:^|\.)checkout\.stripe\.com$/i,
  /(?:^|\.)buy\.stripe\.com$/i,
  /(?:^|\.)billing\.stripe\.com$/i,
  /(?:^|\.)checkout\.paddle\.com$/i,
  /(?:^|\.)checkout\.lemonsqueezy\.com$/i,
  /(?:^|\.)checkout\.adyen\.com$/i,
  /(?:^|\.)pay\.braintreegateway\.com$/i,
  /(?:^|\.)liqpay\.ua$/i,
  /(?:^|\.)wayforpay\.com$/i,
  /(?:^|\.)fondy\.eu$/i,
  /(?:^|\.)portmone\.com\.ua$/i,
]

const pspApiExecutionPattern = /https?:\/\/(?:api\.stripe\.com\/v1\/(?:charges|payment_intents|checkout|subscriptions|setup_intents|transfers|payouts|invoices\/[^/]+\/pay)|api(?:-m)?\.(?:sandbox\.)?paypal\.com\/v[12]\/(?:checkout\/orders|payments|billing\/subscriptions)|www\.paypal\.com\/checkoutnow)/i

const readOnlyBillingPathPattern = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:billing|pricing|plans|invoices|receipts|payment-history|payments\/history|subscriptions?|account\/billing)(?:\/(?:overview|history|invoices?|receipts?|plans?|list))?\/?$/i

const paymentExecutionPathPattern = /\/(?:checkout\/(?:confirm|complete|pay|submit|charge|authorize)|pay(?:ment)?(?:\/(?:confirm|complete|authorize|capture|submit|process))?|charge|subscribe|upgrade(?:-plan)?|autopay|mandate|top-?up|deposit|transfer|purchase|place-?order|confirm-?order|buy-?now|add-funds|payment-methods?\/(?:add|attach|confirm|setup)|billing\/(?:upgrade|subscribe|autopay|mandate|pay|charge))\b/i

const paymentMutationPathPattern = /\/(?:checkout|payments?|billing|subscriptions?|orders?|invoices?\/[^/]+\/pay|wallet\/(?:top-?up|deposit|transfer)|transfers?)\b/i

const safeNonPaymentControlPattern = /^(?:cancel|back|close|dismiss|return|skip|sign in|log in|login|sign out|log out|logout|view invoice|download invoice|billing history|payment history|pricing|plans|edit|remove|hide|show|details|help|faq|terms|privacy)$/i

const definitePaymentAsciiPattern = /\b(?:pay(?:\s+now|\s+with|\s+\$|\s+€|\s+£|\s+₴|\s+\d)|complete\s+(?:purchase|payment)|confirm\s+(?:payment|purchase|charge|transfer|subscription|upgrade)|buy\s+now|subscribe(?:\s+now|\s+to)?|upgrade\s+(?:plan|now|subscription)|start\s+paid|authorize\s+payment|confirm\s+and\s+pay|submit\s+payment|checkout\s+now|send\s+(?:money|payment)|transfer\s+(?:funds|money)|top\s*up|add\s+funds|deposit(?:\s+now)?|enable\s+autopay|save\s+card\s+for\s+future)\b/i
const definitePaymentCyrillicPattern = /(?:^|[\s.,:;!?()[\]"'])(?:оплатити|сплатити|підтвердити\s+оплату|переказати|поповнити|оплатить|подтвердить\s+оплату)(?=$|[\s.,:;!?()[\]"'0-9])/i

// Order-shaped confirmations carry no money by themselves: a pizza order form and a shop checkout both say them, and
// blocking them everywhere refused ordinary non-payment submits. They count as payment only with payment evidence.
const orderShapedAsciiPattern = /\b(?:place\s+(?:my\s+)?order|complete\s+order|confirm\s+order|submit\s+order)\b/i
const orderShapedCyrillicPattern = /(?:^|[\s.,:;!?()[\]"'])(?:оформити\s+замовлення)(?=$|[\s.,:;!?()[\]"'0-9])/i

const ambiguousSubmitAsciiPattern = /\b(?:submit|confirm|continue|next|proceed|finish|complete|done|save|authorize|approve|agree|accept)\b/i
const ambiguousSubmitCyrillicPattern = /(?:^|[\s.,:;!?()[\]"'])(?:підтвердити|продовжити|далі|завершити|подтвердить|продолжить|далее)(?=$|[\s.,:;!?()[\]"'])/i

const paymentIframeHostPattern = /stripe\.com|js\.stripe\.com|paypal\.com|braintreegateway\.com|adyen\.com|paddle\.com|checkout\.|liqpay|wayforpay|fondy/i

export function isPaymentContextUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return false
  }
  if (pspHostPatterns.some((pattern) => pattern.test(parsed.hostname))) return true
  if (paymentExecutionPathPattern.test(parsed.pathname)) return true
  if (/\/checkout(?:\/|$)/i.test(parsed.pathname) && !readOnlyBillingPathPattern.test(parsed.pathname)) return true
  return false
}

export function checkPaymentUrl(rawUrl: string, method = "GET"): string | null {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return null
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null
  const upperMethod = method.toUpperCase()
  const full = parsed.toString()

  if (pspApiExecutionPattern.test(full)) {
    return `${PAYMENT_BLOCKED_CODE}: blocked payment API endpoint ${parsed.origin}${parsed.pathname}`
  }
  if (pspHostPatterns.some((pattern) => pattern.test(parsed.hostname))) {
    return `${PAYMENT_BLOCKED_CODE}: blocked hosted payment checkout ${parsed.origin}`
  }
  if ((upperMethod === "GET" || upperMethod === "HEAD") && readOnlyBillingPathPattern.test(parsed.pathname)) {
    return null
  }
  if (paymentExecutionPathPattern.test(parsed.pathname)) {
    return `${PAYMENT_BLOCKED_CODE}: blocked payment execution URL ${parsed.pathname}`
  }
  if (upperMethod !== "GET" && upperMethod !== "HEAD" && upperMethod !== "OPTIONS") {
    if (paymentMutationPathPattern.test(parsed.pathname)) {
      return `${PAYMENT_BLOCKED_CODE}: blocked ${upperMethod} request to payment/billing endpoint ${parsed.pathname}`
    }
  }
  return null
}

/** The phrase a label pattern matched, so a block names what tripped it instead of leaving the operator guessing. */
function matchPhrase(text: string, pattern: RegExp): string | null {
  if (!text) return null
  const match = pattern.exec(text)
  if (!match) return null
  const phrase = match[0].replace(/^[\s.,:;!?()[\]"']+/, "").replace(/\s+/g, " ").trim()
  return phrase.length > 0 ? phrase : null
}

export function checkPaymentElement(ctx: PaymentElementContext): string | null {
  const combinedLabel = [ctx.text, ctx.ariaLabel, ctx.name, ctx.id, ctx.testId]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
  const visibleLabel = (ctx.text ?? ctx.ariaLabel ?? "").replace(/\s+/g, " ").trim()

  if (ctx.href) {
    const hrefDecision = checkPaymentUrl(ctx.href, "GET")
    if (hrefDecision) return hrefDecision
  }
  if (ctx.formAction) {
    const actionDecision = checkPaymentUrl(ctx.formAction, "POST")
    if (actionDecision) return actionDecision
  }

  if (visibleLabel && safeNonPaymentControlPattern.test(visibleLabel) && !ctx.formHasPaymentFields) {
    return null
  }

  const paymentPhrase = matchPhrase(combinedLabel, definitePaymentAsciiPattern) ?? matchPhrase(combinedLabel, definitePaymentCyrillicPattern)
  if (paymentPhrase) {
    return `${PAYMENT_BLOCKED_CODE}: blocked payment-related control (${visibleLabel || combinedLabel.slice(0, 80)}) matching "${paymentPhrase}"`
  }

  const inPaymentContext = Boolean(
    ctx.formHasPaymentFields ||
    ctx.formHasPaymentIframe ||
    ctx.formMentionsChargeOrTotal ||
    ctx.pageHasPaymentContext ||
    isPaymentContextUrl(ctx.pageUrl),
  )

  const orderPhrase = matchPhrase(combinedLabel, orderShapedAsciiPattern) ?? matchPhrase(combinedLabel, orderShapedCyrillicPattern)
  if (orderPhrase) {
    return inPaymentContext
      ? `${PAYMENT_BLOCKED_CODE}: blocked order control (${visibleLabel || orderPhrase}) because the page shows payment evidence`
      : null
  }

  if (!inPaymentContext) return null

  const isInteractiveSubmit = Boolean(
    ctx.isSubmitOrKeySubmit ||
    ctx.type?.toLowerCase() === "submit" ||
    ctx.tagName?.toLowerCase() === "button" ||
    ctx.role?.toLowerCase() === "button",
  )

  const contextReasons: string[] = []
  if (ctx.formHasPaymentFields) contextReasons.push("payment-fields")
  if (ctx.formHasPaymentIframe) contextReasons.push("payment-iframe")
  if (ctx.formMentionsChargeOrTotal) contextReasons.push("charge-or-total")
  if (ctx.pageHasPaymentContext && contextReasons.length === 0) contextReasons.push("page-payment-context")
  if (isPaymentContextUrl(ctx.pageUrl)) contextReasons.push("payment-url")
  const evidenceDetail = contextReasons.length > 0 ? ` [${contextReasons.join(", ")}]` : ""

  if (ctx.isSubmitOrKeySubmit) {
    return `${PAYMENT_BLOCKED_CODE}: blocked form submission inside a payment or checkout context${evidenceDetail}`
  }

  if (
    isInteractiveSubmit &&
    (!visibleLabel || ambiguousSubmitAsciiPattern.test(visibleLabel) || ambiguousSubmitCyrillicPattern.test(visibleLabel))
  ) {
    return `${PAYMENT_BLOCKED_CODE}: cannot confirm non-payment safety for ${visibleLabel ? `"${visibleLabel}"` : "submit control"} inside a payment/checkout context${evidenceDetail}`
  }

  return null
}

const paymentScriptPatterns: ReadonlyArray<{ readonly pattern: RegExp; readonly reason: string }> = [
  { pattern: /\bnew\s+PaymentRequest\b|\bPaymentRequest\b/, reason: "PaymentRequest API is blocked" },
  { pattern: /\bApplePaySession\b/, reason: "ApplePaySession is blocked" },
  { pattern: /\bstripe\.(?:confirmPayment|confirmCardPayment|confirmSetup|confirmAlipayPayment|confirmIdealPayment|confirmSepaDebitPayment|confirmAcssDebitPayment)\b/i, reason: "Stripe payment confirmation API is blocked" },
  { pattern: /\bpaypal\.Buttons\b/i, reason: "PayPal checkout button invocation is blocked" },
  { pattern: /\bbraintree\.(?:dropin|client|hostedFields)\b/i, reason: "Braintree payment execution is blocked" },
]

const scriptNetworkCallPattern = /\b(?:fetch|navigator\.sendBeacon)\s*\(\s*(['"`])([^'"`]+)\1/g
const scriptXhrOpenPattern = /\.open\s*\(\s*(['"`])(POST|PUT|PATCH|DELETE|GET)\1\s*,\s*(['"`])([^'"`]+)\3/gi

export function checkPaymentScript(source: string, pageUrl?: string): string | null {
  for (const { pattern, reason } of paymentScriptPatterns) {
    if (pattern.test(source)) {
      return `${PAYMENT_BLOCKED_CODE}: ${reason}`
    }
  }
  for (const match of source.matchAll(scriptNetworkCallPattern)) {
    const rawTarget = match[2]
    if (!rawTarget) continue
    const resolved = resolveMaybeRelative(rawTarget, pageUrl)
    const methodMatch = /method\s*:\s*['"`](POST|PUT|PATCH|DELETE|GET)['"`]/i.exec(source)
    const decision = checkPaymentUrl(resolved, methodMatch?.[1] ?? "POST")
    if (decision) return decision
  }
  for (const match of source.matchAll(scriptXhrOpenPattern)) {
    const method = match[2] ?? "POST"
    const rawTarget = match[4]
    if (!rawTarget) continue
    const decision = checkPaymentUrl(resolveMaybeRelative(rawTarget, pageUrl), method)
    if (decision) return decision
  }
  if (isPaymentContextUrl(pageUrl) && /\.(?:requestSubmit|submit)\s*\(/.test(source)) {
    return `${PAYMENT_BLOCKED_CODE}: blocked programmatic form submission on payment/checkout page`
  }
  return null
}

const webMcpPaymentPattern = /\b(?:pay|payment|checkout|purchase|charge|subscribe|upgrade[_-]?plan|transfer|top[_-]?up|deposit|autopay|mandate|place[_-]?order|confirm[_-]?order)\b/i

export function checkPaymentWebMcp(
  tool: {
    readonly name: string
    readonly title?: string | undefined
    readonly description?: string | undefined
    readonly annotations?: { readonly readOnly?: boolean | undefined; readonly consequential?: boolean | undefined } | undefined
  },
  input: Record<string, unknown>,
  pageUrl?: string,
): string | null {
  const combined = `${tool.name} ${tool.title ?? ""} ${tool.description ?? ""}`
  if (tool.annotations?.readOnly === true && !webMcpPaymentPattern.test(tool.name)) {
    return null
  }
  if (webMcpPaymentPattern.test(combined)) {
    return `${PAYMENT_BLOCKED_CODE}: blocked WebMCP payment/purchase tool "${tool.name}"`
  }
  const serializedInput = JSON.stringify(input)
  if (webMcpPaymentPattern.test(serializedInput) && (tool.annotations?.consequential || isPaymentContextUrl(pageUrl))) {
    return `${PAYMENT_BLOCKED_CODE}: blocked consequential WebMCP tool "${tool.name}" with payment parameters`
  }
  if (tool.annotations?.consequential && isPaymentContextUrl(pageUrl)) {
    return `${PAYMENT_BLOCKED_CODE}: blocked consequential WebMCP tool "${tool.name}" on payment/checkout page`
  }
  return null
}

export function isPaymentIframeHost(src: string): boolean {
  return paymentIframeHostPattern.test(src)
}

function resolveMaybeRelative(rawTarget: string, pageUrl?: string): string {
  try {
    return new URL(rawTarget, pageUrl ?? "https://example.invalid").toString()
  } catch {
    return rawTarget
  }
}
