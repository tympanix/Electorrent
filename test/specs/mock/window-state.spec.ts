import chai from "chai"
import type { BrowserWindow, Rectangle } from "electron"
import {
  getWindowBoundsOptions,
  restoreWindowDisplayState,
  saveWindowState,
  shouldRestoreFullscreen,
  shouldRestoreMaximized,
  type StoredWindowState,
} from "../../../src/main/lib/window-state"
import { configureSpec } from "../../framework/fixture"

const assert: Chai.AssertStatic = chai.assert

interface WindowFlags {
  fullscreen: boolean
  maximized: boolean
}

function persistWindowState(bounds: Rectangle, flags: WindowFlags): StoredWindowState {
  let storedKey: string | undefined
  let storedValue: unknown
  let writes = 0
  const window = {
    getNormalBounds: () => bounds,
    isFullScreen: () => flags.fullscreen,
    isMaximized: () => flags.maximized,
  } as BrowserWindow
  const settings = {
    get: () => null,
    put: (key: string, value: unknown) => {
      storedKey = key
      storedValue = value
    },
    write: () => {
      writes += 1
    },
  }

  saveWindowState(window, settings)

  assert.equal(storedKey, "windowsize")
  assert.equal(writes, 1)
  return storedValue as StoredWindowState
}

function assertRestoredBounds(state: StoredWindowState, bounds: Rectangle) {
  assert.deepEqual(getWindowBoundsOptions(state), bounds)
}

describe("window state", function () {
  configureSpec({ login: false })

  it("persists ordinary window bounds", function () {
    const bounds = { x: 120, y: 90, width: 900, height: 650 }
    const stored = persistWindowState(bounds, { fullscreen: false, maximized: false })

    assert.deepEqual(stored, { ...bounds, fullscreen: false, maximized: false })
    assertRestoredBounds(stored, bounds)
    assert.isFalse(shouldRestoreMaximized(stored))
    assert.isFalse(shouldRestoreFullscreen(stored))
  })

  it("persists maximized state with normal bounds", function () {
    const bounds = { x: 140, y: 110, width: 920, height: 670 }
    const stored = persistWindowState(bounds, { fullscreen: false, maximized: true })

    assert.deepEqual(stored, { ...bounds, fullscreen: false, maximized: true })
    assertRestoredBounds(stored, bounds)
    assert.isTrue(shouldRestoreMaximized(stored))
    assert.isFalse(shouldRestoreFullscreen(stored))
  })

  it("persists fullscreen state with normal bounds", function () {
    const bounds = { x: 160, y: 130, width: 940, height: 690 }
    const stored = persistWindowState(bounds, { fullscreen: true, maximized: false })

    assert.deepEqual(stored, { ...bounds, fullscreen: true, maximized: false })
    assertRestoredBounds(stored, bounds)
    assert.isFalse(shouldRestoreMaximized(stored))
    assert.isTrue(shouldRestoreFullscreen(stored))
  })

  it("keeps the stored position when the window is on a display", function () {
    const workAreas = [{ x: 0, y: 0, width: 1920, height: 1080 }, { x: -1280, y: 0, width: 1280, height: 1024 }]

    assert.deepEqual(getWindowBoundsOptions({ x: 120, y: 90, width: 900, height: 650 }, workAreas),
      { x: 120, y: 90, width: 900, height: 650 })
    assert.deepEqual(getWindowBoundsOptions({ x: -1100, y: 40, width: 900, height: 650 }, workAreas),
      { x: -1100, y: 40, width: 900, height: 650 })
    // Partially off-screen, but enough of the title bar is still reachable.
    assert.deepEqual(getWindowBoundsOptions({ x: 1700, y: 500, width: 900, height: 650 }, workAreas),
      { x: 1700, y: 500, width: 900, height: 650 })
  })

  it("drops the stored position when the window would be off-screen", function () {
    const workAreas = [{ x: 0, y: 0, width: 1920, height: 1080 }]

    // The secondary display the window was on has been disconnected.
    assert.deepEqual(getWindowBoundsOptions({ x: -1100, y: 40, width: 900, height: 650 }, workAreas),
      { width: 900, height: 650 })
    // Only a sliver of the title bar remains visible.
    assert.deepEqual(getWindowBoundsOptions({ x: 1880, y: 40, width: 900, height: 650 }, workAreas),
      { width: 900, height: 650 })
    // The title bar is above the work area.
    assert.deepEqual(getWindowBoundsOptions({ x: 100, y: -400, width: 900, height: 650 }, workAreas),
      { width: 900, height: 650 })
  })

  it("restores fullscreen and maximized display state", function () {
    const calls: string[] = []
    const window = {
      maximize: () => calls.push("maximize"),
      setFullScreen: (flag: boolean) => calls.push(`fullscreen:${flag}`),
    }

    restoreWindowDisplayState(window, { fullscreen: false, maximized: false })
    assert.deepEqual(calls, [])

    restoreWindowDisplayState(window, { fullscreen: false, maximized: true })
    assert.deepEqual(calls, ["maximize"])

    restoreWindowDisplayState(window, { fullscreen: true, maximized: true })
    assert.deepEqual(calls, ["maximize", "fullscreen:true"])
  })
})
