import { DECK_THEME_ORDER, DECK_THEME_TITLES, getThemeBase } from '@shared/deck-themes'
import fs from 'fs'
import path from 'path'
import { nativeTheme } from 'electron'

import type { ColorTheme, ThemeInfo, ThemePreference } from '@shared/ipc-contract'

function resolveThemesDir() {
    const candidates = [
        path.join(__dirname, './css/themes'),
        path.join(__dirname, '../css/themes'),
    ]

    const directory = candidates.find((candidate: string) => fs.existsSync(candidate))
    if (!directory) {
        throw new Error(`Theme directory not found. Tried: ${candidates.join(', ')}`)
    }

    return directory
}

const DIR = resolveThemesDir()

export function getSystemTheme(): ColorTheme {
    return nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
}

export function resolveTheme(theme?: ThemePreference): ColorTheme {
    return theme === 'system' || !theme ? getSystemTheme() : getThemeBase(theme)
}

export default function themes(): ThemeInfo[] {
    const installedThemes = DECK_THEME_ORDER.map(theme => ({
        css: path.join(DIR, `${getThemeBase(theme)}.css`),
        basename: theme,
        theme: DECK_THEME_TITLES[theme],
    })).filter(theme => fs.existsSync(theme.css))

    return [
        {
            css: path.join(DIR, `${getSystemTheme()}.css`),
            basename: 'system',
            theme: 'System',
        },
        ...installedThemes,
    ]
}
