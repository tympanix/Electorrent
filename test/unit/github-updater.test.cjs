/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS VM harness supplies mocked native Electron modules. */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const { EventEmitter } = require('node:events')
const ts = require('typescript')
const { buildUpdateUrl } = require('../../src/main/lib/update-url.ts')

function fixture(packaged = true, platform = 'win32', response) {
  const updater = new EventEmitter()
  let checks = 0
  const installs = []
  const feeds = []
  const opened = []
  updater.setFeedURL = info => feeds.push(info.url)
  updater.checkForUpdates = async () => { checks++ }
  updater.quitAndInstall = (...args) => { installs.push(args) }
  const statuses = []
  const downloads = []
  const window = {
    webContents: {
      send: (_channel, status) => statuses.push(status),
      downloadURL: url => downloads.push(url),
      session: new EventEmitter(),
    },
    setProgressBar() {},
    isDestroyed: () => false,
  }
  const modules = {
    electron: { autoUpdater: updater, shell: { openPath: async value => { opened.push(value); return '' } }, app: { isPackaged: packaged, getVersion: () => '2.17.1', getPath: () => '/downloads', commandLine: { hasSwitch: () => true } } },
    './update-url': { buildUpdateUrl },
    '@shared/ipc': { IPC_CHANNELS: { updates: { status: 'status' }, notifications: { push: 'notify' } } },
    './electorrent': { getWindow: () => null },
    './logger': { error() {}, verbose() {} },
    '@cypress/request': (_url, callback) => {
      if (typeof response === 'function') return response(callback)
      callback(null, { statusCode: response?.statusCode ?? 200 }, response?.body ?? JSON.stringify({ name: '99.0.0', url: 'http://localhost/download' }))
    },
  }
  const source = fs.readFileSync('src/main/lib/update.ts', 'utf8')
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText
  const exports = {}
  vm.runInNewContext(compiled, { exports, URL, require: name => modules[name] || require(name), process: { env: {}, platform, arch: 'arm64' } })
  return { api: exports, updater, window, statuses, downloads, checks: () => checks, installs: () => installs, feeds, opened }
}

test('installed Windows uses the Electorrent Squirrel feed and restarts after the download', () => {
  const f = fixture()
  f.api.initialise(f.window)
  assert.deepEqual(f.feeds, ['https://electorrent.vercel.app/update/win32/2.17.1'])
  f.api.checkForUpdates(true)
  assert.equal(f.checks(), 1)
  f.updater.emit('update-available')
  assert.equal(f.statuses.at(-1).type, 'downloading')
  f.updater.emit('update-downloaded', {}, 'Notes', '2.18.0', new Date(), 'https://example.org/releases/2.18.0')
  const status = f.statuses.at(-1)
  assert.equal(status.type, 'downloaded')
  assert.equal(status.data.manual, false)
  assert.equal(status.data.latestVersion, '2.18.0')
  assert.equal(status.data.installedVersion, '2.17.1')
  f.api.quitAndInstall()
  assert.deepEqual(f.installs(), [[]])
})

test('development builds skip network update checks', () => {
  const f = fixture(false)
  f.api.initialise(f.window)
  f.api.checkForUpdates(true)
  assert.equal(f.checks(), 0)
  assert.equal(f.statuses.at(-1).type, 'error')
})

test('a recreated window receives the actionable update status', () => {
  const f = fixture()
  f.api.initialise(f.window)
  f.window.isDestroyed = () => true
  const statuses = []
  const replacement = { ...f.window, isDestroyed: () => false,
    webContents: { ...f.window.webContents, send: (_channel, status) => statuses.push(status) } }
  f.api.setWindow(replacement)
  f.updater.emit('update-downloaded', {}, '', '2.20.0', new Date(), '')
  assert.equal(statuses.at(-1).type, 'downloaded')
  assert.equal(statuses.at(-1).data.latestVersion, '2.20.0')
})

test('explicit legacy test feed offers a download without invoking native updater', () => {
  const f = fixture(false)
  f.api.initialise(f.window, 'http://localhost/update')
  f.api.checkForUpdates(true)
  assert.deepEqual(f.downloads, [])
  f.api.downloadUpdateAfterApproval()
  assert.deepEqual(f.downloads, ['http://localhost/download'])
  assert.equal(f.checks(), 0)
})

test('installed macOS offers a manual update before downloading its DMG', () => {
  const asset = 'https://github.com/tympanix/Electorrent/releases/download/v99.0.0/Electorrent-99.0.0-arm64.dmg'
  const f = fixture(true, 'darwin', { body: JSON.stringify({ name: 'v99.0.0', url: asset }) })
  f.api.initialise(f.window)
  f.api.checkForUpdates(true)
  assert.equal(f.statuses.at(-1).type, 'available')
  assert.equal(f.statuses.at(-1).data.manual, true)
  assert.deepEqual(f.downloads, [])
  f.api.downloadUpdateAfterApproval()
  assert.deepEqual(f.downloads, [asset])
})

for (const url of [
  'https://example.org/Electorrent-99.0.0-arm64.dmg',
  'https://github.com/tympanix/Electorrent/releases/download/v99.0.0/Electorrent-99.0.0.exe',
  'https://github.com/tympanix/Electorrent/releases/download/v98.0.0/Electorrent-98.0.0-arm64.dmg',
]) {
  test(`manual updates reject mismatched release assets: ${url}`, () => {
    const f = fixture(true, 'darwin', { body: JSON.stringify({ name: 'v99.0.0', url }) })
    f.api.initialise(f.window)
    f.api.checkForUpdates(true)
    assert.equal(f.statuses.at(-1).type, 'error')
    f.api.downloadUpdateAfterApproval()
    assert.deepEqual(f.downloads, [])
  })
}

test('only the most recent check can offer or install a manual update', () => {
  const callbacks = []
  const f = fixture(false, 'linux', done => callbacks.push(done))
  f.api.initialise(f.window, 'http://localhost/update')
  f.api.checkForUpdates(true)
  f.api.checkForUpdates(true)
  callbacks[1](null, { statusCode: 204 }, '')
  callbacks[0](null, { statusCode: 200 }, JSON.stringify({ name: '99.0.0', url: 'http://localhost/download' }))
  assert.equal(f.statuses.at(-1).type, 'up-to-date')
  f.api.downloadUpdateAfterApproval()
  f.api.manualQuitAndUpdate()
  assert.deepEqual(f.downloads, [])
})

test('rechecking the feed invalidates a previously downloaded installer before its response arrives', () => {
  const callbacks = []
  const f = fixture(false, 'darwin', done => callbacks.push(done))
  const url = 'http://localhost/download'
  f.api.initialise(f.window, 'http://localhost/update')
  f.api.checkForUpdates(true)
  callbacks[0](null, { statusCode: 200 }, JSON.stringify({ name: '99.0.0', url }))
  f.api.downloadUpdateAfterApproval()
  const item = new EventEmitter()
  item.getURLChain = () => [url]
  item.getTotalBytes = () => 20
  item.getFilename = () => 'test.dmg'
  item.setSavePath = () => {}
  item.getSavePath = () => '/downloads/test.dmg'
  f.window.webContents.session.emit('will-download', {}, item, f.window.webContents)
  item.emit('done', {}, 'completed')
  assert.equal(f.statuses.at(-1).type, 'downloaded')
  f.api.downloadUpdateAfterApproval()
  assert.deepEqual(f.downloads, [url])
  f.api.checkForUpdates(true)
  f.api.manualQuitAndUpdate()
  callbacks[1](null, { statusCode: 204 }, '')
  f.api.manualQuitAndUpdate()
  assert.deepEqual(f.opened, [])
})

test('an external test-feed override cannot replace the packaged Windows update channel', () => {
  const f = fixture(true, 'win32')
  f.api.initialise(f.window, 'https://example.org/update')
  assert.deepEqual(f.feeds, ['https://electorrent.vercel.app/update/win32/2.17.1'])
  f.api.checkForUpdates(true)
  f.api.checkForUpdates(true)
  assert.equal(f.checks(), 1)
  f.updater.emit('update-downloaded', {}, '', '99.0.0', new Date(), '')
  f.api.checkForUpdates(true)
  f.api.quitAndInstall()
  assert.deepEqual(f.installs(), [])
})

for (const response of [{ statusCode: 503, body: 'Unavailable' }, { statusCode: 200, body: '{invalid JSON' }, { statusCode: 200, body: '{}' }]) {
  test(`invalid manual update response reports an actionable error: ${response.body}`, () => {
    const f = fixture(false, undefined, response)
    f.api.initialise(f.window, 'http://localhost/update')
    assert.doesNotThrow(() => f.api.checkForUpdates(true))
    assert.equal(f.statuses.at(-1).type, 'error')
  })
}

test('native updater progress and errors are safe after the app window closes', () => {
  const f = fixture()
  f.api.initialise(f.window)
  f.window.isDestroyed = () => true
  f.window.setProgressBar = () => { throw new Error('Object has been destroyed') }
  assert.doesNotThrow(() => {
    f.updater.emit('download-progress', { percent: 50 })
    f.updater.emit('update-downloaded', { version: '2.20.0' })
    f.updater.emit('error', new Error('Offline'))
  })
})

test('cancelled manual downloads leave the downloading state and unknown-size progress stays finite', () => {
  const f = fixture(false)
  f.api.initialise(f.window, 'http://localhost/update')
  f.api.checkForUpdates(true)
  f.api.downloadUpdateAfterApproval()
  const item = new EventEmitter()
  item.getURLChain = () => ['http://localhost/download']
  item.getTotalBytes = () => 0
  item.getFilename = () => 'update.zip'
  item.getReceivedBytes = () => 10
  item.setSavePath = () => {}
  const progress = []
  f.window.setProgressBar = value => progress.push(value)
  f.window.webContents.session.emit('will-download', {}, item, f.window.webContents)
  item.emit('updated')
  assert.ok(progress.every(Number.isFinite))
  item.emit('done', {}, 'cancelled')
  assert.equal(progress.at(-1), -1)
  assert.equal(f.statuses.at(-1).type, 'error')
  assert.match(f.statuses.at(-1).message, /cancelled/)
})
