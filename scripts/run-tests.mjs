import { spawn } from 'node:child_process'
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const testDirectory = mkdtempSync(path.join(tmpdir(), 'electorrent-tests-'))
try {
    // Node's fetch avoids mixing WDIO's older Undici dispatcher with Node 26.
    const env = { ...process.env, WDIO_USE_NATIVE_FETCH: '1', ELECTORRENT_TEST_TMPDIR: testDirectory }
    if (process.platform === 'darwin' && !process.argv.includes('--dist')) {
        // ChromeDriver's children can be blocked from reading or starting in Documents.
        if (!env.ELECTORRENT_TEST_APP) {
            env.ELECTORRENT_TEST_APP = path.join(testDirectory, 'app')
            cpSync(fileURLToPath(new URL('../app', import.meta.url)), env.ELECTORRENT_TEST_APP, { recursive: true })
        }
        const electron = env.ELECTORRENT_TEST_BINARY || createRequire(import.meta.url)('electron')
        const quote = value => "'" + value.replace(/'/g, "'\\''") + "'"
        env.ELECTORRENT_TEST_LAUNCHER = path.join(testDirectory, 'electron')
        writeFileSync(env.ELECTORRENT_TEST_LAUNCHER,
            `#!/bin/sh\ncd ${quote(testDirectory)} || exit 1\nexec ${quote(path.resolve(electron))} "$@"\n`, { mode: 0o755 })
    }

    const child = spawn(process.execPath, [
        fileURLToPath(new URL('../node_modules/@wdio/cli/bin/wdio.js', import.meta.url)),
        'run', './wdio.conf.ts', ...process.argv.slice(2),
    ], { stdio: 'inherit', env })
    process.exitCode = await new Promise((resolve, reject) => {
        child.once('error', reject)
        child.once('close', code => resolve(code ?? 1))
    })
} finally {
    rmSync(testDirectory, { recursive: true, force: true, maxRetries: 3 })
}
