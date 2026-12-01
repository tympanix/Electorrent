import { browser, $$ } from "@wdio/globals"
import chai from "chai"
import chaiAsPromised from "chai-as-promised"
import fs from "node:fs"
import path from "node:path"
import { App, Torrent } from "../e2e"
import { DockerComposeService } from "../shared/compose"
import { setupMochaHooks, waitUntil } from "../testutil"
import { restartApplication } from "../shared/app.hook"
import type { TestClient } from "../clients"
import type { ElectorrentBridge, ThemePreference } from "../../src/shared/ipc-contract"
import { createDefaultSettings } from "../../src/shared/settings-defaults"

export interface TestFixture {
  client: TestClient
  backend?: DockerComposeService
  tracker?: DockerComposeService
  proxyPort: number
  app: App
}

type TestFixtureGlobal = typeof globalThis & {
  __electorrentTestFixture?: TestFixture
}

function fixtureGlobal() {
  return globalThis as TestFixtureGlobal
}

export function initializeTestFixture(value: Omit<TestFixture, "app">) {
  fixtureGlobal().__electorrentTestFixture = { ...value, app: new App() }
}

export function getTestFixture(): TestFixture {
  const fixture = fixtureGlobal().__electorrentTestFixture
  if (!fixture) {
    throw new Error("The test fixture has not been initialized by the WDIO service")
  }
  return fixture
}

export function configureSpec(options: { login?: boolean, clearTorrents?: boolean, theme?: ThemePreference } = {}) {
  setupMochaHooks()

  before(async function() {
    this.timeout(60 * 1000)
    chai.should()
    chai.use(chaiAsPromised)

    const current = getTestFixture()
    const userDataPath = await waitUntil(async () => {
        return await browser.electron.execute((electron) => electron.app.getPath("userData"))
    }, 10 * 1000)
    const settings = createDefaultSettings()
    if (options.theme) settings.ui.theme = options.theme
    await browser.execute((settings) => {
      const rendererWindow = window as unknown as Window & { electorrent: ElectorrentBridge }
      return rendererWindow.electorrent.bittorrent.disconnect()
        .then(() => rendererWindow.electorrent.settings.saveAll(settings))
    }, settings)
    fs.rmSync(path.join(userDataPath, "certs"), { recursive: true, force: true })
    await browser.execute(() => window.localStorage.clear())
    await restartApplication(this)

    if (process.env.ELECTORRENT_TEST_REDUCED_MOTION === "1") {
      const puppeteer = await browser.getPuppeteer()
      const page = (await puppeteer.pages()).find(page => page.url().startsWith("file:"))
      if (!page) throw new Error("Electron renderer page not found")
      await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }])
    }

    current.app = new App()
    this.app = current.app
    this.backend = current.backend
    this.retries(0)
    if (options.login !== false) {
      await current.app.login(current.client)
      await current.app.torrentsPageIsVisible()
      if (options.clearTorrents !== false) {
        await removeAllTorrents(current.app)
      }
    }
  })
}

async function removeAllTorrents(app: App) {
  const rows = await $$("[data-id]")
  const ids: string[] = []
  for (let index = 0; index < await rows.length; index += 1) {
    const id = await rows[index].getAttribute("data-id")
    if (id) {
      ids.push(id)
    }
  }
  for (const id of new Set(ids.filter((value): value is string => Boolean(value)))) {
    const torrent = new Torrent({ id, app })
    if (await torrent.isExisting()) {
      await torrent.delete()
    }
  }
}

export function requireFeature(isSupported: (client: TestClient) => boolean) {
  before(function() {
    if (!isSupported(getTestFixture().client)) {
      this.skip()
    }
  })
}

export function createUniqueLabel(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`
}

export function formatBytes(bytes: number, fractionSize = 1) {
  if (!bytes) {
    return "0 B"
  }

  const decimals = fractionSize < 0 ? 0 : fractionSize
  const sizes = ["B", "KB", "MB", "GB", "TB", "PB", "EB", "ZB", "YB"]
  const index = Math.floor(Math.log(bytes) / Math.log(1024))
  return `${parseFloat((bytes / Math.pow(1024, index)).toFixed(decimals))} ${sizes[index]}`
}

export function enabledFeaturePaths(features: Record<string, unknown>, prefix = ""): string[] {
  return Object.entries(features).flatMap(([key, value]) => {
    const featurePath = prefix ? `${prefix}.${key}` : key
    if (value === true) {
      return [featurePath]
    }
    if (value && typeof value === "object") {
      return enabledFeaturePaths(value as Record<string, unknown>, featurePath)
    }
    return []
  })
}
