/**
 * The agent guide, in one place: the MCP server's initialize instructions and `browse --help` use the same sentences,
 * so the two cannot drift. Keep the help version short and indented for a terminal.
 */
export const whatBrowseIs = `browse drives the user's real Chrome-family browser through the browse extension, so logins, extensions and open tabs are already there and the user can watch or take over.`

export const inspectActVerify = `Use one loop: inspect, act, verify.
- Inspect with \`await snapshot()\` before choosing anything. Prefer the returned refs: \`await ref("e12").click()\`. Fall back to accessible locators (\`page.getByRole(...)\`, \`getByLabel(...)\`), then CSS.
- Search dense pages with \`snapshot({ find: "Submit", context: 0, maxItems: 5 })\`. Scope partial searches to a smaller region. Wait for distinctive destination content after navigation.
- Act with the narrowest stable control, and keep dependent steps in one \`execute\` while transient UI is open.
- In background tabs, prefer \`locator.press("Enter")\` for a unique visible, enabled native link. For a visible, enabled native checkbox or radio, read \`isChecked()\`, press Space only to change the checkbox or select an unchecked radio, then verify. Keep clicks for pointer-specific behavior. Check the result before retrying.
- Verify with a fresh page read (\`page.url()\`, a heading, or a new snapshot). A click that returned, or a handoff the user acknowledged, is not proof the task succeeded.
- Refs belong to the page that was snapshotted: snapshot again after \`targetUrl\`/\`targetIndex\` selects another tab, or the refs are unknown.
- When a submit's result disagrees with what you typed, read the values the page itself will send (\`page.evaluate(() => { const f = document.querySelector("form"); return f ? Array.from(new FormData(f).entries()) : [] })\`) before blaming input: a site's own submit handler can blank or rewrite fields the browser filled correctly.
- Write bulk text with \`fill("value")\`, not per-character typing, and hand \`screenshotWithLabels().image\` (a Buffer) straight to \`files.write\`; stringifying or re-encoding it can exhaust the script budget.
- \`page.setContent()\` on a tab whose current document came from a form POST leaves every later locator unresolved on that page - even \`locator.evaluate()\` hangs and no action timeout ends it, so the script burns its whole budget. Navigate that tab first (\`page.goto("about:blank")\` or the target URL), or use a fresh tab, before injecting content.`

export const handoffAdvice = `Proceed autonomously through login pages, password fields, saved credentials, SSO account selection, account switching, and starting passkey login using \`auth\` (\`auth.loginWithSavedCredentials\`, \`auth.fillPassword\`, \`auth.createTestAccount\`, \`auth.loginWithPasskey\`, \`auth.switchAccount\`) or standard Playwright actions. Never stop merely because a login page or password field is present. Call \`handoff("what the user should do")\` and wait only when a person must act — unlocking a locked password manager, completing OS/browser passkey PIN/biometric/security-key verification, 2FA/MFA, an interactive captcha, or confirming a native save-password prompt. Pass \`start\` for an action that itself blocks. Never solve a captcha yourself and never retry-loop a blocked site. All payment execution, purchases, transfers, top-ups, paid subscriptions/upgrades, and payment authorizations are prohibited (\`payment_blocked\`); read-only viewing of billing, pricing, and invoices is allowed. Order-shaped controls (\`Submit order\`, \`Place order\`) are blocked only where the page shows payment evidence — card fields, a payment-provider iframe, totals, or a payment/checkout URL — so an ordinary order form submits normally, and a blocked control names the phrase that matched.`

export const sessionAdvice = `Each agent has its own current session when the client names the agent (OpenCode does), so bare calls don't land on another agent's page. When the client doesn't name agents, \`status\` reports \`sharedSession: true\` and all agents on this server share one current session, so when several (such as subagents) use it each should \`session_new\` its own and pass \`session\` on every call. When finished, \`session_reset\` (or \`session_delete\`) your own session; keep a session only when follow-up work is expected.`

/** The `browse --help` version of the guide: what browse is, one script, the loop, handoff, and cleanup. */
export const agentHelp = `AGENT GUIDE
  browse drives the user's real Chrome-family browser through the browse extension, so logins,
  extensions and open tabs are already there and the user can watch or take over. Agents normally
  use the MCP server (\`browse mcp\`); the same loop works from a terminal.

  Write one Playwright script to a file and run it:
    browse execute --file script.js
  It receives browser, context, page, state, snapshot(), ref() and handoff(). \`return\` a value to
  get it back.

  Inspect, act, verify:
  - \`await snapshot()\` before choosing anything; click the returned refs (\`await ref("e12").click()\`).
  - Fall back to accessible locators (\`page.getByRole(...)\`), then CSS.
  - Keep dependent steps in one script while transient UI is open.
  - Search dense pages with \`snapshot({ find: "Submit", context: 0, maxItems: 5 })\`.
    Scope partial searches to a smaller region. Wait for distinctive destination content after navigation.
  - On a unique visible, enabled native link, press Enter for fast background navigation.
    For native checkboxes and radios, check state before and after pressing Space.
  - Verify with a fresh page read (\`page.url()\`, a heading, a new snapshot); a click that returned
    proves nothing.

  When only a person must act (locked password manager unlock, OS passkey PIN/biometrics, 2FA,
  captcha, or native password-save prompt), call \`handoff("what to do")\` and wait. Never
  solve a captcha yourself, and never execute or authorize payments (\`payment_blocked\`).

  Pass \`--session\` to keep one session across calls. \`browse session reset\` or \`browse session delete\`
  it when done; keep a session only for follow-up work.`
