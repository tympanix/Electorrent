import chai from "chai"
import { $, $$, browser } from "@wdio/globals"
import { configureSpec, getTestFixture } from "../../framework/fixture"
import { eventually } from "../../e2e/eventually"
import { restartApplication } from "../../shared"
import { DECK_SPORTS_CLUBS, DECK_THEME_ORDER, DECK_THEME_TITLES } from "../../../src/shared/deck-themes"

import type { Torrent } from "../../e2e"
import { createTorrentFile } from "../../torrent"

const { assert } = chai

async function chooseSize(label: string) {
  const view = $("//button[contains(@class,'title-bar-menu-trigger') and normalize-space(.)='View']")
  if (await view.isDisplayed()) {
    await view.click()
    await $(`//button[contains(@class,'title-bar-menu-item')]//*[normalize-space(.)='${label}']/parent::button`).click()
  } else {
    // Terminal uses the OS menu instead of the in-window title bar.
    await browser.electron.execute((electron, label) => {
      const view = electron.Menu.getApplicationMenu()?.items.find(item => item.label === "View")
      const item = view?.submenu?.items.find(item => item.label === label)
      if (!item) throw new Error(`Native size menu item not found: ${label}`)
      item.click(item, electron.BrowserWindow.getFocusedWindow(), {} as Electron.KeyboardEvent)
    }, label)
  }
}

async function scale() {
  return Number((await $("#page-torrents .main-content").getCSSProperty("zoom")).value)
}

async function bounds(selector: string) {
  const puppeteer = await browser.getPuppeteer()
  const page = (await puppeteer.pages()).find(page => page.url().startsWith("file:"))
  const box = await (await page?.$(selector))?.boundingBox()
  if (!box) throw new Error(`No bounds for ${selector}`)
  return box
}

async function topMenuHeight() {
  return await $(".title-bar-menu").isDisplayed() ? (await bounds(".title-bar-menu")).height : 0
}

async function assertFits(selector: string, theme: string) {
  const puppeteer = await browser.getPuppeteer()
  const page = (await puppeteer.pages()).find(page => page.url().startsWith("file:"))
  if (!page) throw new Error("Renderer not found")
  await eventually(() => page.evaluate(selector => {
    const container = document.querySelector(selector)!
    return container.scrollWidth - container.clientWidth
  }, selector)).satisfies(`${theme}: table fits available space without horizontal scrolling`, overflow => overflow <= 1)
}

describe("main content size", function () {
  configureSpec({ theme: "darkhand" })
  let torrent: Torrent | undefined
  const trackerUrl = "http://tracker-one.test:6969/announce"

  before(async function () {
    await browser.electron.execute((electron) => {
      const window = electron.BrowserWindow.getAllWindows().find(window => window.webContents.getURL().startsWith("file:"))
      if (!window) throw new Error("Electron app window not found")
      window.setSize(1600, 900)
    })
    if (getTestFixture().client.features.torrentDetails && getTestFixture().client.features.torrentTrackers) {
      const filename = await createTorrentFile(getTestFixture().tracker, { fileSize: 100_000, trackerUrls: [trackerUrl] })
      torrent = await this.app.uploadTorrent({ filename })
      await torrent.waitForExist()
    }
  })

  after(async function () {
    if (torrent && await torrent.isExisting()) await torrent.delete()
  })

  it("uses the screenshot column order and concise headings by default", async function () {
    const headers = await $$("#torrentTable thead th")
    const names = await headers.map(header => header.getText())
    assert.deepEqual(names.map(name => name.trim().toLowerCase()), [
      "torrent", "state", "size", "progress", "↓ download", "↑ upload", "eta", "ratio", "seeds", "peers", "seed time", "uploaded",
    ])
    assert.equal(await scale(), .8)
  })

  it("scales content in saved ten-point steps without changing the top bar or sidebar", async function () {
    this.timeout(90_000)
    const sidebarWidth = (await bounds("torrent-sidebar")).width
    const menuHeight = await topMenuHeight()
    const heightAt80 = (await bounds("#torrentTable thead")).height
    try {
      await chooseSize("Increase Content Size (10%)")
      await eventually(scale).equals(.9)
      await chooseSize("Increase Content Size (10%)")
      await eventually(scale).equals(1)
      assert.isAtLeast((await bounds("#torrentTable thead")).height, heightAt80 * 1.25 - 2)
      assert.equal((await bounds("torrent-sidebar")).width, sidebarWidth)
      assert.equal(await topMenuHeight(), menuHeight)
      await restartApplication(this)
      await this.app.torrentsPageIsVisible()
      assert.equal(await scale(), 1)
      for (let i = 0; i < 6; i++) await chooseSize("Decrease Content Size (10%)")
      await eventually(scale).equals(.5)
      for (let i = 0; i < 9; i++) await chooseSize("Increase Content Size (10%)")
      await eventually(scale).equals(1.3)
    } finally {
      await chooseSize("Reset Content Size (80%)")
      await eventually(scale).equals(.8)
    }
  })

  for (const theme of DECK_THEME_ORDER) {
    it(`keeps content sizing and detail columns readable in ${DECK_THEME_TITLES[theme]}`, async function () {
      await this.app.openSettings()
      await this.app.settingsGotoTab("general")
      await this.app.settingsChooseTheme(DECK_THEME_TITLES[theme])
      await this.app.settingsSave()
      await this.app.torrentsPageIsVisible()
      assert.equal(await $("html").getAttribute("data-theme"), theme)
      if (theme === "valentine") {
        // Rounded form controls and the Settings panel use different theme radii.
        // Check both corners of the panel through their actual pointer targets.
        await this.app.openSettings()
        await this.app.settingsGotoTab("advanced")
        await this.app.settingsGotoTab("general")
        await this.app.settingsCancel()
        await this.app.torrentsPageIsVisible()
      }
      const rail = await bounds(".status-bar")
      const sync = await bounds(".status-bar .status-sync")
      const ip = await bounds(".status-bar .status-ip")
      if (theme === "darkhand") {
        const sidebar = await bounds("torrent-sidebar")
        assert.isAtMost(sidebar.y + sidebar.height, rail.y, "Darkhand: sidebar stays above the full-width rail")
      }
      if (theme === "dark") {
        const sidebar = await bounds("torrent-sidebar")
        const library = await bounds("#page-torrents .main-content")
        const dial = await bounds(".midnight-sky svg")
        assert.isAtLeast(sidebar.x, library.x + library.width - 1, "Midnight navigation sits to the right")
        assert.isAbove(dial.y, library.y, "Midnight telemetry follows the list")
      } else if (theme === "light") {
        const ledger = $("#page-torrents .main-content")
        assert.include(String((await ledger.getCSSProperty("background-image")).value), "linear-gradient(90deg")
      } else if (theme === "ocean") {
        const instruments = await bounds(".ocean-instruments")
        const library = await bounds("#page-torrents .main-content")
        assert.isAtLeast(instruments.x, library.x + library.width - 1, "Ocean instruments leave the library its own pane")
        await $(".ocean-sonar").waitForDisplayed()
        await $(".ocean-trace svg").waitForDisplayed()
      } else if (theme === "sunset") {
        const nav = await bounds("torrent-sidebar")
        const library = await bounds("#page-torrents .main-content")
        assert.isAtLeast(nav.width, library.width, "Sunset uses a horizontal navigation rail")
        await $(".sunset-ticket-strip .sunset-masthead").waitForDisplayed()
      } else if (theme in DECK_SPORTS_CLUBS) {
        const stadium = ".sports-venue-art img"
        await eventually(async () => Number(await $(stadium).getProperty("naturalWidth")))
          .satisfies(`${theme}: load venue art`, width => width > 0)
        const masthead = await bounds(".sports-facts-masthead")
        assert.isAbove((await bounds(stadium)).width, masthead.width / 2, `${theme}: venue art spans the masthead`)
        await $(".sports-masthead-title strong").waitForDisplayed()
      }
      if (getTestFixture().client.features.freeDiskSpace) {
        const disk = await bounds(".status-bar .status-free-space")
        assert.isAtLeast(disk.x, rail.x, `${theme}: disk inside rail`)
        assert.isAtLeast(disk.y, rail.y, `${theme}: disk below rail top`)
        assert.isAtMost(disk.y + disk.height, rail.y + rail.height + 1, `${theme}: disk inside rail height`)
        assert.isAbove(sync.x, disk.x, `${theme}: sync follows disk`)
      }
      assert.isAtLeast(sync.x, rail.x, `${theme}: sync inside rail`)
      assert.isAbove(ip.x, sync.x, `${theme}: IP follows sync`)
      assert.isAtMost(ip.x + ip.width, rail.x + rail.width + 1, `${theme}: IP inside rail`)

      // Reuse the theme sweep instead of opening Settings another 38 times.
      if (torrent) {
        const panel = await torrent.openDetailsPanel()
        try {
          await torrent.openDetailsTab("trackers")
          await eventually(() => panel.$("[data-role='torrent-details-trackers']").getText()).contains(trackerUrl)
          assert.isAbove((await bounds("#torrentDetailsTrackersTable thead th[data-col='url']")).width, 30, `${theme}: URL column available`)
          await assertFits(".torrent-details-trackers-content", theme)
        } finally {
          await torrent.closeDetailsPanel()
        }
      }

      await assertFits("#page-torrents .main-content", theme)
      assert.equal(await scale(), .8, theme)
      const sidebarWidth = (await bounds("torrent-sidebar")).width
      const menuHeight = await topMenuHeight()
      const height = (await bounds("#torrentTable thead")).height
      try {
        await chooseSize("Increase Content Size (10%)")
        await eventually(scale).equals(.9)
        assert.isAtLeast((await bounds("#torrentTable thead")).height, height * 1.125 - 2, theme)
        await assertFits("#page-torrents .main-content", theme)
        assert.closeTo((await bounds("torrent-sidebar")).width, sidebarWidth, 1, theme)
        assert.equal(await topMenuHeight(), menuHeight, theme)
      } finally {
        await chooseSize("Reset Content Size (80%)")
        await eventually(scale).equals(.8)
      }
    })
  }
})
