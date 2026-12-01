import chai from "chai"
import { $, $$, browser } from "@wdio/globals"
import { configureSpec, getTestFixture } from "../../framework/fixture"
import { clickVisibleElement, visibleBounds } from "../../e2e/geometry"
import { eventually } from "../../e2e/eventually"
import { waitForModalOpen } from "../../e2e/modal"
import { createTorrentFile } from "../../torrent"

const assert: Chai.AssertStatic = chai.assert

describe("WebUI dashboard alignment", function () {
  configureSpec({ theme: "darkhand" })

  for (const [width, height] of [[1600, 900], [1280, 800], [1000, 760]]) {
    it(`keeps the overview and history above the footer at ${width}x${height}`, async function () {
      await browser.electron.execute((electron, width, height) => {
        const window = electron.BrowserWindow.getAllWindows().find(window => window.webContents.getURL().startsWith("file:"))
        if (!window) throw new Error("App window not found")
        window.setSize(width, height)
      }, width, height)
      await $(".dh-overview").waitForDisplayed()
      const rail = await visibleBounds(".status-bar")
      const overview = await visibleBounds(".dh-overview")
      const note = await visibleBounds(".dh-history-note")
      assert.isAtMost(overview.y + overview.height, rail.y, "statistics stay above the fixed status rail")
      assert.isAtMost(note.y + note.height, rail.y, "chart note is not clipped by the rail")
      const table = await visibleBounds(".main-content")
      assert.isBelow(table.height, 250, "a short library does not stretch into a tall empty table")
    })
  }

  it("uses the WebUI outline symbols and three clock labels", async function () {
    assert.equal(await $$(".dh-stat > i svg").length, 6)
    const labels = await $$(".dh-axis > span")
    assert.equal(await labels.length, 3)
    for (const label of labels) {
      const text = await label.getText()
      assert.match(text, /\d.*\d/)
      assert.notMatch(text, /ago|seconds|minutes/i)
    }
    const caption = await $(".dh-stat:nth-child(3) small").getText()
    assert.match(caption, /^\d+ ↓ · \d+ ↑$/)
  })

  it("keeps search and torrent rows reachable across the core themes in a compact window", async function () {
    this.timeout(90_000)
    const file = await createTorrentFile(getTestFixture().tracker, { fileSize: 1000 })
    const torrent = await this.app.uploadTorrent({ filename: file })
    await torrent.waitForExist()
    const puppeteer = await browser.getPuppeteer()
    const page = (await puppeteer.pages()).find(page => page.url().endsWith("/index.html"))
    if (!page) throw new Error("Electron renderer not found")

    try {
      await page.setViewport({ width: 620, height: 490, deviceScaleFactor: 1 })
      for (const theme of ["darkhand", "terminal", "matrix", "dark", "light", "ocean", "forest", "sunset"]) {
        await eventually(() => $("html").getAttribute("data-theme")).equals(theme)
        const search = ".deck-toolbar-search input"
        await clickVisibleElement(search)
        assert.isTrue(await $(search).isFocused(), theme)
        await browser.keys("Escape")
        const library = await visibleBounds("#page-torrents .main-content")
        const header = await visibleBounds("#torrentTable thead")
        assert.isAbove(Math.min(library.y + library.height, 490), header.y + header.height, theme)
        if (getTestFixture().client.features.torrentDetails) {
          const details = await torrent.openDetailsPanel()
          await browser.keys("Escape")
          await details.waitForDisplayed({ reverse: true })
        }
        if (theme !== "sunset") await browser.keys("t")
      }
    } finally {
      await browser.keys("d")
      await eventually(() => $("html").getAttribute("data-theme")).equals("darkhand")
      await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 })
      if (await torrent.isExisting()) {
        await clickVisibleElement(`${torrent.query} .terminal-row-check`)
        await clickVisibleElement("[data-role='selection-remove']")
        const modal = $("#deleteTorrentModal")
        await waitForModalOpen(modal, 10_000)
        await modal.$("[data-role='remove-torrent-only']").click()
        await torrent.waitForGone()
      }
    }
  })
})
