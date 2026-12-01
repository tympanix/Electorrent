import chai from "chai"
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import { $, browser } from "@wdio/globals"
import { waitForModalClose, waitForModalOpen } from "../../e2e/modal"
import { configureSpec } from "../../framework/fixture"
import { buildUpdateUrl } from "../../../src/main/lib/update-url"
import { IPC_CHANNELS } from "../../../src/shared/ipc"

const assert: Chai.AssertStatic = chai.assert
const updatePort = 43871
const updateFilename = "electorrent-test-update.zip"
const updateContents = Buffer.from("Electorrent test update")
let updatePath: string | undefined

describe("software updates", function () {
  configureSpec({ login: false })

  const server = http.createServer((request, response) => {
    if (request.url === "/update") {
      response.writeHead(200, { "Content-Type": "application/json" })
      response.end(JSON.stringify({
        name: "99.0.0",
        url: `http://127.0.0.1:${updatePort}/download`,
        notes: "Local update server release notes",
        pub_date: "2026-07-13T00:00:00.000Z",
      }))
      return
    }

    if (request.url === "/download") {
      response.writeHead(200, {
        "Access-Control-Allow-Origin": "*",
        "Content-Disposition": `attachment; filename="${updateFilename}"`,
        "Content-Length": updateContents.length,
        "Content-Type": "application/octet-stream",
      })
      response.end(updateContents)
      return
    }

    response.writeHead(404)
    response.end()
  })

  before(async function () {
    const downloadsPath = await browser.electron.execute((electron) => electron.app.getPath("downloads"))
    updatePath = path.join(downloadsPath, updateFilename)
    fs.rmSync(updatePath, { force: true })

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject)
      server.listen(updatePort, "127.0.0.1", resolve)
    })
  })

  after(async function () {
    if (updatePath) {
      fs.rmSync(updatePath, { force: true })
    }
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  })

  it("shows installed and latest versions, then downloads only after confirmation", async function () {
    const helpMenu = $("//button[contains(@class, 'title-bar-menu-trigger') and normalize-space(.)='Help']")
    await helpMenu.waitForClickable()
    await helpMenu.click()

    const checkForUpdates = $("//button[contains(@class, 'title-bar-menu-item')]//*[normalize-space(.)='Check For Updates']/parent::button")
    await checkForUpdates.waitForClickable()
    await checkForUpdates.click()

    const modal = $("#updateModal")
    await waitForModalOpen(modal, 20_000)

    assert.equal(await modal.$(".header").getText(), "Software Updates")
    assert.include(await modal.$(".content").getText(), "99.0.0")
    assert.include(await modal.$(".content").getText(), "Installed version:")
    assert.equal(await modal.$("button.approve").getText(), "Download Update")
    assert.isDefined(updatePath)
    assert.isFalse(fs.existsSync(updatePath!), "checking must not start a download")
    await modal.$("button.approve").click()
    await browser.waitUntil(async () => (await modal.$("button.approve").getText()).includes("Open Downloaded Update"))
    assert.deepEqual(fs.readFileSync(updatePath!), updateContents)

    await modal.$("button.deny").click()
    await waitForModalClose(modal)
  })

  it("offers an in-app restart for a downloaded native update", async function () {
    // Exercise the renderer's real status subscription without installing a
    // fake update or terminating the test app.
    await browser.electron.execute((electron, channel) => {
      const window = electron.BrowserWindow.getAllWindows().find(window => window.webContents.getURL().startsWith("file:"))
      if (!window) throw new Error("Electron app window not found")
      window.webContents.send(channel, {
        type: "downloaded",
        data: { manual: false, downloaded: true, installedVersion: "2.19.9", latestVersion: "99.0.0" },
      })
    }, IPC_CHANNELS.updates.status)
    const modal = $("#updateModal")
    await waitForModalOpen(modal)
    assert.equal(await modal.$("button.approve").getText(), "Restart And Update")
    assert.include(await modal.$(".content").getText(), "restart and install it automatically")
    await modal.$("button.deny").click()
    await waitForModalClose(modal)
  })
})

describe("software update URL", function () {
  const endpoint = "https://electorrent.example/"

  const supportedPlatforms: Array<{
    platform: NodeJS.Platform
    architecture: string
    updatePath: string
  }> = [
    { platform: "darwin", architecture: "arm64", updatePath: "dmg_arm64" },
    { platform: "darwin", architecture: "x64", updatePath: "dmg" },
    { platform: "darwin", architecture: "unknown", updatePath: "dmg" },
    { platform: "win32", architecture: "x64", updatePath: "win32" },
    { platform: "linux", architecture: "x64", updatePath: "appimage" },
  ]

  for (const { platform, architecture, updatePath } of supportedPlatforms) {
    it(`builds the ${platform} ${architecture} update URL`, function () {
      assert.equal(buildUpdateUrl(endpoint, platform, "2.16.2", architecture), `${endpoint}update/${updatePath}/2.16.2`)
    })
  }

  it("returns null for an unsupported platform", function () {
    assert.isNull(buildUpdateUrl(endpoint, "aix", "2.16.2", "ppc64"))
  })
})
