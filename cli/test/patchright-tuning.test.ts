import { describe, expect, test } from "bun:test"
import { tunePatchright } from "../src/execute/patchright-tuning.ts"

describe("tunePatchright", () => {
  test("patches closed shadow root scan, query helpers, and Windows rafCountForStablePosition", async () => {
    class FakeSelectors {
      async _hasClosedShadowRoots() {
        return true
      }
      async queryCount(selector: string) {
        return selector === "a" ? 42 : 0
      }
      async queryAll(selector: string) {
        return selector === "a" ? ["el1", "el2"] : []
      }
    }

    const progress = { race: <T>(p: Promise<T>) => p }
    class FakeFrame {
      readonly selectors = new FakeSelectors()
      isNonRetriableError(error: unknown) {
        return error instanceof TypeError
      }
      async queryCount(_progress: typeof progress, _selector: string) {
        return 999
      }
      async querySelectorAll(_progress: typeof progress, _selector: string) {
        return ["slow"]
      }
    }

    class FakeDelegate {
      rafCountForStablePosition() {
        return 5
      }
    }

    const frame = new FakeFrame()
    const delegate = new FakeDelegate()
    class FakePage {
      readonly delegate = delegate
      mainFrame() {
        return frame
      }
    }

    tunePatchright({ server: { Page: FakePage } })

    const page = new FakePage()
    const resolvedFrame = page.mainFrame()
    expect(await resolvedFrame.selectors._hasClosedShadowRoots()).toBe(false)

    expect(await resolvedFrame.queryCount(progress, "a")).toBe(42)
    expect(await resolvedFrame.querySelectorAll(progress, "a")).toEqual(["el1", "el2"])
    expect(delegate.rafCountForStablePosition()).toBe(1)
    expect(new FakeDelegate().rafCountForStablePosition()).toBe(1)
  })
})
