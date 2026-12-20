import type { BrowserWindow, BrowserWindowConstructorOptions, Rectangle } from 'electron'

export interface StoredWindowState extends Rectangle {
    fullscreen?: boolean
    maximized?: boolean
}

interface WindowStateSettings {
    get: (key: string) => unknown
    put: (key: string, value: unknown) => void
    write: () => void
}

const WINDOW_STATE_KEY = 'windowsize'

function isObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function getNumber(value: Record<string, unknown>, key: keyof Rectangle): number | undefined {
    const property = value[key]
    return typeof property === 'number' ? property : undefined
}

function getStoredBounds(value: unknown): Partial<Rectangle> {
    if (!isObject(value)) {
        return {}
    }

    const bounds: Partial<Rectangle> = {}
    for (const key of ['x', 'y', 'width', 'height'] as const) {
        const property = getNumber(value, key)
        if (property !== undefined) {
            bounds[key] = property
        }
    }

    return bounds
}

// How much of the window's top edge must be on a display for the user to grab it.
const MIN_VISIBLE_TITLE_BAR_WIDTH = 100
const TITLE_BAR_HEIGHT = 32

function isTitleBarVisible(bounds: Rectangle, workAreas: Rectangle[]) {
    const titleBarHeight = Math.min(bounds.height, TITLE_BAR_HEIGHT)
    const requiredWidth = Math.min(bounds.width, MIN_VISIBLE_TITLE_BAR_WIDTH)

    return workAreas.some((area) => {
        const overlapWidth = Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x)
        const overlapHeight = Math.min(bounds.y + titleBarHeight, area.y + area.height) - Math.max(bounds.y, area.y)
        return overlapWidth >= requiredWidth && overlapHeight > 0
    })
}

/**
 * Returns the stored bounds as window options. When display work areas are given,
 * the stored position is dropped (letting the OS place the window) if the window's
 * title bar would not be reachable, e.g. because the display it was on is gone.
 */
export function getWindowBoundsOptions(value: unknown, workAreas?: Rectangle[]): BrowserWindowConstructorOptions {
    const bounds = getStoredBounds(value)
    const { x, y, width = 0, height = 0 } = bounds

    if (workAreas && x !== undefined && y !== undefined && !isTitleBarVisible({ x, y, width, height }, workAreas)) {
        delete bounds.x
        delete bounds.y
    }

    return bounds
}

export function shouldRestoreFullscreen(value: unknown): boolean {
    return isObject(value) && value.fullscreen === true
}

export function shouldRestoreMaximized(value: unknown): boolean {
    return isObject(value) && value.maximized === true
}

/**
 * Restores the saved fullscreen/maximized state. Note that Electron shows a hidden
 * window when it is maximized or made fullscreen.
 */
export function restoreWindowDisplayState(window: Pick<BrowserWindow, 'maximize' | 'setFullScreen'>, value: unknown) {
    if (shouldRestoreFullscreen(value)) {
        window.setFullScreen(true)
    } else if (shouldRestoreMaximized(value)) {
        window.maximize()
    }
}

export function getStoredWindowState(settings: Pick<WindowStateSettings, 'get'>): unknown {
    return settings.get(WINDOW_STATE_KEY)
}

export function saveWindowState(window: BrowserWindow, settings: WindowStateSettings) {
    const fullscreen = window.isFullScreen()
    const windowState: StoredWindowState = {
        ...window.getNormalBounds(),
        fullscreen,
        maximized: window.isMaximized(),
    }

    settings.put(WINDOW_STATE_KEY, windowState)
    settings.write()
}
