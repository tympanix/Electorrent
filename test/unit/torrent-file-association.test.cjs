/* eslint-disable @typescript-eslint/no-require-imports -- Platform registration is tested without changing host OS defaults. */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function setup(platform, { packaged = true, previous, appImage } = {}) {
  const files = new Map(previous ? [['/profile/torrent-file-handler.json', JSON.stringify(previous)]] : [])
  const calls = []; const opened = []; const copied = []
  const modules = {
    // These mocked platform fixtures use POSIX paths even on a Windows test host.
    path: require('node:path').posix,
    electron: { app: { isPackaged: packaged, getVersion: () => '2.19.0', getPath: name => name === 'home' ? '/home/user' : '/profile' }, shell: { openExternal: async url => opened.push(url) } },
    fs: { existsSync: name => files.has(name) || name === '/installed/newer', promises: {
      readFile: async name => { if (!files.has(name)) throw Error('missing'); return files.get(name) },
      writeFile: async (name, value) => files.set(name, value), mkdir: async () => {},
      copyFile: async (source, destination) => copied.push([source, destination]),
    } },
    util: { promisify: () => async (command, args) => {
      calls.push({ command, args });
      return { stdout: command === 'powershell.exe' ? 'choose-in-settings\n' : args[0] === 'query' ? 'com.github.tympanix.electorrent.desktop\n' : '' }
    } },
  }
  const exports = {}
  const compiled = ts.transpileModule(fs.readFileSync('src/main/lib/torrent-file-association.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText
  vm.runInNewContext(compiled, { exports, Buffer, Error, process: { platform, execPath: '/Applications/Electorrent.app/Contents/MacOS/electorrent', resourcesPath: '/resources', env: appImage ? { APPIMAGE: appImage } : {} }, require: name => modules[name] || require(name) })
  return { api: exports, files, calls, opened, copied }
}

test('development Electron never claims torrent files', async () => {
  const f = setup('darwin', { packaged: false })
  await assert.rejects(f.api.setTorrentFileAssociation(), /Install the packaged Electorrent app/)
  assert.equal(f.calls.length, 0)
})
test('macOS registers the actual installed bundle and records its version', async () => {
  const f = setup('darwin')
  await f.api.setTorrentFileAssociation()
  assert.equal(f.calls[0].args.at(-1), '/Applications/Electorrent.app')
  assert.match(f.calls[0].args[3], /setDefaultApplicationAtURLToOpenContentTypeCompletionHandler/)
  assert.match(f.calls[0].args[3], /if \(!isSelected\(\)\) throw/)
  assert.equal(JSON.parse(f.files.get('/profile/torrent-file-handler.json')).version, '2.19.0')
})
test('an older copy does not replace an installed newer handler', async () => {
  const f = setup('darwin', { previous: { version: '2.20.0', executable: '/installed/newer' } })
  assert.equal(await f.api.setTorrentFileAssociation(), 'newer-version')
  assert.equal(f.calls.length, 0)
})
test('Linux uses the persistent AppImage and safely quotes desktop executable paths', async () => {
  const f = setup('linux', { appImage: '/home/user/Electorrent Sample 100%.AppImage' })
  await f.api.setTorrentFileAssociation()
  const desktop = f.files.get('/home/user/.local/share/applications/com.github.tympanix.electorrent.desktop')
  assert.match(desktop, /Exec="\/home\/user\/Electorrent Sample 100%%\.AppImage" %F/)
  assert.match(desktop, /^Icon=com\.github\.tympanix\.electorrent$/m)
  assert.deepEqual(f.copied, [['/resources/electorrent.png', '/home/user/.local/share/icons/hicolor/256x256/apps/com.github.tympanix.electorrent.png']])
  assert.equal(JSON.parse(f.files.get('/profile/torrent-file-handler.json')).executable, '/home/user/Electorrent Sample 100%.AppImage')
  assert.equal(f.calls[0].args[2], 'application/x-bittorrent')
})
test('Windows registers its executable, preserves UserChoice, and opens Default Apps on request', async () => {
  const f = setup('win32')
  await f.api.setTorrentFileAssociation()
  assert.equal(f.opened.length, 1)
  const script = Buffer.from(f.calls[0].args.at(-1), 'base64').toString('utf16le')
  assert.match(script, /Electorrent\.torrent/)
  assert.match(script, /HKCU:\\Software\\Classes/)
  assert.match(script, /Get-ItemProperty[^\n]+UserChoice/)
  assert.doesNotMatch(script, /(?:Set-Item|New-Item|Remove-Item)[^\n]+UserChoice/)
})
