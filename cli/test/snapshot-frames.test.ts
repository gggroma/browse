import { describe, expect, test } from "bun:test"
import type { Page } from "patchright-core"
import { createSnapshotHelpers } from "../src/snapshot.ts"
import type { SnapshotCaptureSettings } from "../src/snapshot/types.ts"
import { AriaSnapshotRedactionError, isRedactionCleanupFailure } from "../src/snapshot/aria-snapshot.ts"
import { frameCaptureTimeoutMs, frameFailureNote, frameSkipNote } from "../src/snapshot/frames.ts"

test("find searches beyond maxItems, budgets matches before context and leaves the diff baseline intact", async () => {
  const entries = ["First", "Next", "Submit", "Submit again"].map((name, index) => ({
    role: "button", name, depth: 0, selector: "#button" + index,
  }))
  let partial = false
  const frame = {
    evaluate: async (_capture: unknown, settings: SnapshotCaptureSettings) => ({
      entries: settings.findAll ? entries : entries.slice(0, settings.maxItems),
      truncated: settings.findAll ? partial : entries.length > settings.maxItems,
    }),
  }
  const page = { mainFrame: () => frame, url: () => "about:blank", on() {}, off() {} } as unknown as Page
  const selectors = new Map()
  const { snapshot } = createSnapshotHelpers(page, { selectors })
  const options = { maxItems: 1 }
  expect(await snapshot(options)).not.toContain("Submit")
  const one = await snapshot({ ...options, find: "submit" })
  expect(one).toContain('button "Submit"')
  expect(one).not.toContain("Next")
  expect(one).not.toContain("Submit again")
  expect(one).toContain("2 matching snapshot lines (showing first 1)")
  const id = one.match(/ref=(e\d+)/)?.[1]
  expect(selectors.get(id)?.selector).toBe("#button2")
  const both = await snapshot({ find: /Submit/g, maxItems: 2 })
  expect(both).toContain("Submit again")
  expect(both).toContain("ref=" + id)
  expect(both).not.toContain("Next")
  const context = await snapshot({ find: "Submit again", maxItems: 2 })
  expect(context).toContain('button "Submit"')
  partial = true
  const miss = await snapshot({ find: "truncated", maxItems: 1 })
  expect(miss).toContain("Partial search")
  expect(miss).toContain("No snapshot lines matched")
  expect(await snapshot({ ...options, diff: true })).toContain("0 additions, 0 removals")
})

describe("aria snapshot redaction failures", () => {
  test("a cleanup failure for a captured frame fails the call", () => {
    expect(isRedactionCleanupFailure(new AriaSnapshotRedactionError([new Error("off_ timed out")], false))).toBe(true)
  })

  test("a cleanup failure after a failed capture stays a note", () => {
    // The read never completed, so the frame's content is not used; a frame that hung through its own cleanup
    // must not take the rest of the snapshot down with it.
    expect(isRedactionCleanupFailure(new AriaSnapshotRedactionError([new Error("read timed out"), new Error("off_ timed out")], true))).toBe(false)
  })

  test("lookalike errors are not cleanup failures", () => {
    expect(isRedactionCleanupFailure(new Error("browse could not confirm ARIA snapshot value-redaction cleanup"))).toBe(false)
    expect(isRedactionCleanupFailure(new AggregateError([], "aggregate"))).toBe(false)
    expect(isRedactionCleanupFailure("browse could not confirm ARIA snapshot value-redaction cleanup")).toBe(false)
  })
})

describe("frame failure notes", () => {
  test("classifies a destroyed or closed frame", () => {
    expect(frameFailureNote(new Error("Execution context was destroyed."))).toBe("the frame changed while capturing")
    expect(frameFailureNote(new Error("Frame was detached"))).toBe("the frame changed while capturing")
    expect(frameFailureNote(new Error("Target page, context or browser has been closed"))).toBe("the frame changed while capturing")
  })

  test("classifies a timeout and anything else", () => {
    expect(frameFailureNote(new Error("Frame snapshot timed out after 1000ms"))).toBe("the frame did not answer in time")
    expect(frameFailureNote(new Error("Cannot evaluate in this document"))).toBe("the frame could not be read")
  })

  test("each frame gets at least a second or an even share of what is left", () => {
    expect(frameCaptureTimeoutMs(30_000, 8)).toBe(3_750)
    expect(frameCaptureTimeoutMs(2_000, 8)).toBe(1_000)
    expect(frameCaptureTimeoutMs(10_000, 1)).toBe(10_000)
    expect(frameCaptureTimeoutMs(5_000, 0)).toBe(5_000)
    expect(frameCaptureTimeoutMs(700, 8)).toBe(700)
  })

  test("skip notes count frames, not lines", () => {
    expect(frameSkipNote(1, "maxItems reached")).toBe("- ... 1 iframe content not captured (maxItems reached)")
    expect(frameSkipNote(3, "snapshot deadline reached")).toBe("- ... 3 iframe contents not captured (snapshot deadline reached)")
  })
})
