import fs from "node:fs"
import { $, browser } from "@wdio/globals"
import parseTorrent from "parse-torrent"
import * as e2e from "../../e2e"
import { eventually } from "../../e2e/eventually"
import { dragVisibleElement, visibleBounds } from "../../e2e/geometry"
import { configureSpec, formatBytes, getTestFixture, requireFeature } from "../../framework/fixture"
import { createTorrentFile } from "../../torrent"

const tracker = getTestFixture().tracker
const trackerUrls = [
  "http://tracker-one.test:6969/announce",
  "http://tracker-two.test:6969/announce",
  "http://tracker-three.test:6969/announce",
]
describe("torrent details", function () {
  configureSpec({ theme: "darkhand" })
  requireFeature(({ features }) => features.torrentDetails === true)

  let torrent: e2e.Torrent
  let torrentMetadata: parseTorrent.Instance

  before(async function () {
    const filename = await createTorrentFile(tracker, {
      files: {
        "documents/readme.txt": 100_000,
        "documents/guides/setup.txt": 100_000,
        "media/preview.jpg": 100_000,
      },
      downloadSpeed: 1,
      uploadSpeed: 1,
      trackerUrls,
    })
    torrentMetadata = parseTorrent(fs.readFileSync(filename)) as parseTorrent.Instance
    torrent = await this.app.uploadTorrent({ filename })
    await torrent.waitForExist()
  })

  after(async function () {
    if (torrent && await torrent.isExisting()) {
      await torrent.delete()
    }
  })

  it("shows the connected torrent peer in the peers tab", async function () {
    this.timeout(60 * 1000)

    if (getTestFixture().client.features.torrentPeers !== true) {
      this.skip()
    }

    const filename = await createTorrentFile(tracker, {
      fileSize: 100_000,
      downloadSpeed: 1,
      uploadSpeed: 1,
      seedDelay: 15,
    })
    const peerTorrent = await this.app.uploadTorrent({ filename })
    await peerTorrent.waitForExist()

    let detailsPanelOpen = false
    try {
      const panel = await peerTorrent.openDetailsPanel()
      detailsPanelOpen = true
      await peerTorrent.openDetailsTab("peers")

      const peersTab = panel.$("[data-role='torrent-details-peers']")
      await eventually(async () => (await peersTab.$$("tbody td[data-col='ip']")).length).satisfies(
        "contain a connected peer row",
        (peerCount) => peerCount > 0,
        { timeout: 30_000 },
      )
    } finally {
      if (detailsPanelOpen) {
        await peerTorrent.closeDetailsPanel()
      }
      if (await peerTorrent.isExisting()) {
        await peerTorrent.delete()
      }
    }
  })

  it("hides unsupported peer and tracker tabs", async function () {
    if (getTestFixture().client.features.torrentPeers === true || getTestFixture().client.features.torrentTrackers === true) {
      return this.skip()
    }

    const panel = await torrent.openDetailsPanel()
    try {
      const peersTabExists = await panel.$("[data-role='torrent-details-tab-peers']").isExisting()
      const trackersTabExists = await panel.$("[data-role='torrent-details-tab-trackers']").isExisting()
      peersTabExists.should.equal(false)
      trackersTabExists.should.equal(false)
    } finally {
      await torrent.closeDetailsPanel()
    }
  })

  it("shows expected torrent information in the info tab", async function () {
    this.timeout(60 * 1000)

    const panel = await torrent.openDetailsPanel()
    const infoTab = panel.$("[data-role='torrent-details-info']")

    await eventually(() => infoTab.getText()).contains(torrentMetadata.infoHash, { timeout: 30_000 })

    const infoText = await infoTab.getText()
    infoText.should.contain(torrentMetadata.name || "")
    infoText.should.contain(torrentMetadata.infoHash)
    infoText.should.contain(formatBytes(torrentMetadata.length || 0))

    const hashValue = infoTab.$("[data-field-id='hash'] .torrent-details-field-copy")
    await hashValue.click()
    const clipboardText = await browser.electron.execute(async (electron) => await electron.clipboard.readText())
    clipboardText.should.equal(torrentMetadata.infoHash)

    await torrent.closeDetailsPanel()
  })

  it("navigates the detail tabs with the keyboard and returns focus to the library", async function () {
    const panel = await torrent.openDetailsPanel()
    const info = panel.$("[data-role='torrent-details-tab-info']")
    const files = panel.$("[data-role='torrent-details-tab-files']")
    const visibleTabs = await panel.$$("[role='tab']")
    const last = visibleTabs[(await visibleTabs.length) - 1]

    try {
      await info.click()
      await browser.keys("ArrowRight")
      await eventually(() => files.getAttribute("aria-selected")).equals("true")
      ;(await files.isFocused()).should.equal(true)
      await browser.keys("End")
      await eventually(() => last.getAttribute("aria-selected")).equals("true")
      await browser.keys("ArrowRight")
      await eventually(() => info.getAttribute("aria-selected")).equals("true")
      await browser.keys("Escape")
      await panel.waitForDisplayed({ reverse: true })
      ;(await $("#torrentTable").isFocused()).should.equal(true)
    } finally {
      if (await panel.isDisplayed()) await torrent.closeDetailsPanel()
    }
  })

  it("keeps all details tabs populated when switching between bottom and right", async function () {
    this.timeout(90_000)
    const features = getTestFixture().client.features
    if (features.torrentPeers !== true || features.torrentTrackers !== true) return this.skip()
    await browser.electron.execute((electron) => {
      const window = electron.BrowserWindow.getAllWindows().find(window => window.webContents.getURL().startsWith("file:"))
      if (!window) throw new Error("App window not found")
      window.setSize(1600, 1000)
    })
    const right = $(".dh-switches [aria-label='Details placement'] button:first-child")
    const bottom = $(".dh-switches [aria-label='Details placement'] button:last-child")
    await bottom.click()
    const panel = await torrent.openDetailsPanel()
    try {
      await eventually(() => panel.$("[data-role='torrent-details-info']").getText()).contains(torrentMetadata.infoHash)
      await right.click()
      await eventually(() => right.getAttribute("aria-pressed")).equals("true")
      // Angular applies ng-class through its animation queue after aria-pressed.
      // Wait for the visible layout, including on slower CI renderers.
      await eventually(async () => {
        const side = await visibleBounds(".torrent-details-panel")
        const library = await visibleBounds("#page-torrents .main-content")
        return side.x - (library.x + library.width)
      }).satisfies("keep details beside the library", (gap) => gap >= -1)
      const body = await visibleBounds(".torrent-details-panel-body")
      body.height.should.be.above(200, "right details body has usable height")
      await eventually(() => panel.$("[data-role='torrent-details-info']").getText()).contains(torrentMetadata.infoHash)

      await torrent.openDetailsTab("files")
      await eventually(() => panel.$("[data-role='torrent-details-files']").getText()).contains("readme.txt")

      ;(await visibleBounds("#torrentDetailsFilesTable")).width.should.be.at.most(body.width + 2)
      await torrent.openDetailsTab("peers")
      await panel.$("[data-role='torrent-details-peers']").waitForDisplayed()
      ;(await visibleBounds("[data-role='torrent-details-peers']")).height.should.be.above(100)
      await panel.$("#torrentDetailsPeersTable thead th[data-col='ip']").waitForDisplayed({ timeout: 30_000 })

      ;(await visibleBounds("#torrentDetailsPeersTable")).width.should.be.at.most(body.width + 2)
      await torrent.openDetailsTab("trackers")
      await eventually(() => panel.$("[data-role='torrent-details-trackers']").getText()).satisfies(
        "show every tracker in the right panel", text => trackerUrls.every(url => text.includes(url)),
      )
      const puppeteer = await browser.getPuppeteer()
      const page = (await puppeteer.pages()).find(page => page.url().startsWith("file:") && page.url().endsWith("/index.html"))
      if (!page) throw new Error("Electron renderer page not found")
      const overflow = await page.evaluate(() => {
        const container = document.querySelector('.torrent-details-trackers-content')!
        return container.scrollWidth - container.clientWidth
      })
      overflow.should.be.at.most(1, "all tracker fields fit without horizontal scrolling")
      const action = await visibleBounds("[data-role='torrent-tracker-remove']")
      const side = await visibleBounds(".torrent-details-panel")
      action.x.should.be.at.least(side.x)
      ;(action.x + action.width).should.be.at.most(side.x + side.width + 1)
      // Shrink both panes rather than only checking the wide desktop layout.
      await page.setViewport({ width: 1180, height: 900 })
      try {
        await eventually(() => page.evaluate(() => {
          const library = document.querySelector<HTMLElement>("#page-torrents .main-content")!
          const panel = document.querySelector<HTMLElement>(".torrent-details-trackers-content")!
          const table = library.querySelector("#torrentTable")!
          const headers = [...table.querySelectorAll("thead th")]
          const tableBounds = table.getBoundingClientRect()
          const panelBounds = panel.getBoundingClientRect()
          return innerWidth === 1180 && panelBounds.left >= tableBounds.right - 1
            && library.scrollWidth <= library.clientWidth + 1
            && panel.scrollWidth <= panel.clientWidth + 1
            && headers.length > 8 && headers.every(header => header.getBoundingClientRect().width >= 12)
        })).equals(true)
        const progress = await page.$("#torrentTable th[data-col='percent']")
        const divider = await progress?.$(".rz-handle")
        if (!progress || !divider) throw new Error("Progress column divider unavailable")
        const startWidth = (await progress.boundingBox())?.width ?? 0
        await divider.focus()
        await page.keyboard.press("ArrowRight")
        await eventually(async () => (await progress.boundingBox())?.width ?? 0)
          .satisfies("resize a middle column in the narrow library", width => width > startWidth + 2)
      } finally {
        await page.setViewport({ width: 1600, height: 1000 })
      }
      await bottom.click()
      await eventually(() => bottom.getAttribute("aria-pressed")).equals("true")
      ;(await visibleBounds(".torrent-details-panel-body")).height.should.be.above(100)
      await eventually(() => panel.$("[data-role='torrent-details-trackers']").getText()).contains(trackerUrls[0])
    } finally {
      await bottom.click()
      await eventually(async () => {
        const details = await visibleBounds(".torrent-details-panel")
        const library = await visibleBounds("#page-torrents .main-content")
        return details.x - library.x
      }).satisfies("finish returning details to the bottom", gap => Math.abs(gap) < 2)
      await torrent.closeDetailsPanel()
    }
  })

  for (const placement of ["bottom", "right"] as const) {
    it(`fits resized ${placement} details in a smaller window and restores the preferred size`, async function () {
      this.timeout(90_000)
      if (await $("html").getAttribute("data-theme") !== "darkhand") return this.skip()
      const puppeteer = await browser.getPuppeteer()
      const page = (await puppeteer.pages()).find(page => page.url().startsWith("file:") && page.url().endsWith("/index.html"))
      if (!page) throw new Error("Electron renderer page not found")
      const side = placement === "right"
      const panel = ".torrent-details-panel"
      const grip = `${panel} .torrent-details-panel-resizer`
      const toggle = `.dh-switches [aria-label='Details placement'] button:${side ? "first" : "last"}-child`
      const wide = { width: 1600, height: 1000 }
      const small = side ? { width: 1180, height: 900 } : { width: 1600, height: 640 }

      async function drag(delta: number) {
        const handle = await page!.waitForSelector(grip, { visible: true, timeout: 5000 })
        if (!handle) throw new Error("Details resize grip not found")
        try {
          const point = await handle.clickablePoint()
          await page!.mouse.move(point.x, point.y)
          await page!.mouse.down()
          try {
            await page!.mouse.move(point.x + (side ? delta : 0), point.y + (side ? 0 : delta))
          } finally {
            await page!.mouse.up()
          }
        } finally {
          await handle.dispose()
        }
      }

      const dimension = () => page.$eval(panel, (element, horizontal) => {
        const bounds = element.getBoundingClientRect()
        return horizontal ? bounds.width : bounds.height
      }, side)
      const bottom = $(".dh-switches [aria-label='Details placement'] button:last-child")
      await page.setViewport(wide)
      await $(toggle).click()
      await torrent.openDetailsPanel()
      try {
        await page.waitForFunction((selector, cursor) => {
          const handle = document.querySelector(selector)
          return handle && getComputedStyle(handle).cursor === cursor
        }, { timeout: 6000 }, grip, side ? "ew-resize" : "ns-resize")
        const original = await dimension()
        // Recover a known test baseline even when a previous attempt saved the maximum.
        if (original > (side ? 390 : 330)) await drag(side ? 240 : 200)
        const baseline = await dimension()
        await drag(side ? -360 : -260)
        const expanded = await dimension()
        expanded.should.be.above(baseline + 90, `grow the ${placement} details panel`)

        await page.setViewport(small)
        await page.waitForFunction((selector, horizontal, preferred) => {
          const bounds = document.querySelector(selector)!.getBoundingClientRect()
          const list = document.querySelector("#page-torrents .main-content")!.getBoundingClientRect()
          if (!horizontal) return bounds.height <= innerHeight * .48 + 2 && bounds.height < preferred - 30
          return bounds.width < preferred - 30 && list.width >= bounds.width && list.right <= bounds.left + 1
        }, { timeout: 6000 }, panel, side, expanded)
        await page.setViewport(wide)
        await page.waitForFunction((selector, horizontal, preferred) => {
          const bounds = document.querySelector(selector)!.getBoundingClientRect()
          return Math.abs((horizontal ? bounds.width : bounds.height) - preferred) <= 2
        }, { timeout: 6000 }, panel, side, expanded)
        await drag(expanded - original)
      } finally {
        await page.setViewport(wide)
        if (side) await bottom.click()
        if (await $(panel).isDisplayed()) await torrent.closeDetailsPanel()
      }
    })
  }

  it("shows expected torrent file information in the files tab", async function () {
    this.timeout(60 * 1000)

    const panel = await torrent.openDetailsPanel()
    await torrent.openDetailsTab("files")

    const filesTab = panel.$("[data-role='torrent-details-files']")
    const expectedFile = torrentMetadata.files?.[0]
    const expectedPath = expectedFile?.path || ""
    const torrentRoot = `${torrentMetadata.name || ""}/`
    const expectedRelativePath = expectedPath.startsWith(torrentRoot)
      ? expectedPath.slice(torrentRoot.length)
      : expectedPath
    const expectedPaths = new Set([expectedPath, expectedRelativePath].filter(Boolean))

    await eventually(() => filesTab.getText()).satisfies(
      `contain a client-normalized path for ${expectedPath}`,
      (text) => Array.from(expectedPaths).some((path) => text.includes(path)),
      { timeout: 30_000 },
    )

    const filesText = await filesTab.getText()
    Array.from(expectedPaths).some((path) => filesText.includes(path)).should.equal(true)
    filesText.should.contain(formatBytes(expectedFile?.length || 0))

    const progressBar = filesTab.$(".torrent-details-file-progress .bar")
    await progressBar.waitForExist({ timeout: 10_000 })

    const firstHeaderCheckbox = filesTab.$("thead th:first-child input[type='checkbox']")
    await firstHeaderCheckbox.waitForExist({ timeout: 10_000 })

    const folderRow = filesTab.$("tbody tr.torrent-details-folder-row")
    await folderRow.waitForDisplayed({ timeout: 10_000 })
    const visibleRowsBeforeCollapse = await filesTab.$$("tbody tr")
    const rowCountBeforeCollapse = await visibleRowsBeforeCollapse.length

    await folderRow.$(".torrent-details-folder-toggle").click()
    await eventually(async () => (await filesTab.$$("tbody tr")).length)
      .satisfies("decrease after collapsing a folder", (count) => count < rowCountBeforeCollapse)

    const search = filesTab.$("input[aria-label='Search torrent files']")
    await search.setValue("documents setup")
    await eventually(() => filesTab.$(".torrent-file-tools > [role='status']").getText()).equals("1 matching file")
    await eventually(() => filesTab.$("tbody tr[data-file-index] .torrent-details-file-name").getText()).contains("guides/setup.txt")
    await search.clearValue()
    await eventually(async () => (await filesTab.$$("tbody tr")).length)
      .satisfies("restore the collapsed tree", (count) => count < rowCountBeforeCollapse)

    await torrent.closeDetailsPanel()
  })

  it("confirms Deluge renames and limits file priority changes to matches", async function () {
    this.timeout(60_000)
    if (!getTestFixture().client.features.renameTorrentEntries) return this.skip()
    const filename = await createTorrentFile(tracker, { files: { "Bonus/scene.txt": 10_000, "Bonus2/scene.txt": 10_000 } })
    const transfer = await this.app.uploadTorrent({ filename })
    await transfer.waitForExist()
    const panel = await transfer.openDetailsPanel()
    try {
      await transfer.openDetailsTab("files")
      const files = panel.$("[data-role='torrent-details-files']")
      const rename = async (row: string, name: string) => {
        await files.$(`${row} .torrent-file-rename-button`).click()
        const form = files.$("form.torrent-file-rename")
        await form.$("input").setValue(name)
        await form.$("button[type='submit']").click()
        await form.waitForExist({ reverse: true })
      }
      const folder = "tr.torrent-details-folder-row[data-file-path$='/Bonus'], tr.torrent-details-folder-row[data-file-path='Bonus']"
      const folderRow = await files.$(folder)
      await folderRow.waitForDisplayed()
      const folderPath = await folderRow.getAttribute("data-file-path")
      await rename(`tr[data-file-path='${folderPath}']`, "Extras")
      await files.$("tr[data-file-path$='Extras/scene.txt']").waitForDisplayed()
      await files.$("tr[data-file-path$='Bonus2/scene.txt']").waitForDisplayed()
      await rename("tr[data-file-path$='Extras/scene.txt']", "alternate.txt")
      await files.$("tr[data-file-path$='Extras/alternate.txt']").waitForDisplayed()
      await files.$("tr[data-file-path$='Bonus2/scene.txt']").waitForDisplayed()

      const search = files.$("input[aria-label='Search torrent files']")
      await search.setValue("extras alternate")
      await eventually(() => files.$(".torrent-file-tools > [role='status']").getText()).equals("1 matching file")
      await files.$("select[aria-label='Priority for matching files']").selectByAttribute("value", "skip")
      const changed = files.$("tr[data-file-path$='Extras/alternate.txt'] [data-role='torrent-details-file-priority'] .text")
      await eventually(() => changed.getText()).equals("Skip")
      await search.clearValue()
      await files.$("select[aria-label='Filter files by download selection']").selectByAttribute("value", "skipped")
      await eventually(() => files.$(".torrent-file-tools > [role='status']").getText()).equals("1 matching file")
      await files.$("tr[data-file-path$='Bonus2/scene.txt']").waitForExist({ reverse: true })
    } finally {
      await transfer.closeDetailsPanel()
      if (await transfer.isExisting()) await transfer.delete()
    }
  })

  it("shows every torrent tracker in the trackers tab", async function () {
    this.timeout(60 * 1000)

    if (getTestFixture().client.features.torrentTrackers !== true) {
      return this.skip()
    }

    const panel = await torrent.openDetailsPanel()
    await torrent.openDetailsTab("trackers")

    const trackersTab = panel.$("[data-role='torrent-details-trackers']")
    await eventually(() => trackersTab.getText()).satisfies(
      "contain every configured tracker",
      (text) => trackerUrls.every((url) => text.includes(url)),
      { timeout: 30_000 },
    )

    const trackerRows = await trackersTab.$$("tbody tr[data-tracker-url]")
    const displayedUrls = await trackerRows.map((row) => row.getAttribute("data-tracker-url"))
    trackerUrls.forEach((url) => displayedUrls.should.contain(url))

    const trackersTable = trackersTab.$("[data-role='torrent-details-trackers-table']")
    const urlHeader = trackersTable.$("thead th:first-child")
    await urlHeader.click()
    const expectedOrder = [...displayedUrls].sort().reverse().join("\n")
    await eventually(async () => {
      const sortedRows = await trackersTable.$$("tbody tr[data-tracker-url]")
      return (await sortedRows.map((row) => row.getAttribute("data-tracker-url"))).join("\n")
    }).satisfies("sort tracker URLs descending after the header click", (order) => order === expectedOrder)

    const handle = urlHeader.$(".rz-handle")
    await handle.waitForDisplayed({ timeout: 10_000 })
    const initialWidth = (await urlHeader.getSize()).width
    await dragVisibleElement("[data-role='torrent-details-trackers-table'] thead th:first-child .rz-handle", 40)
    await eventually(async () => (await urlHeader.getSize()).width)
      .satisfies(`change by at least 10 from ${initialWidth}`, (nextWidth) => Math.abs(nextWidth - initialWidth) >= 10)

    const resizedWidth = (await urlHeader.getSize()).width

    await torrent.closeDetailsPanel()

    const reopenedPanel = await torrent.openDetailsPanel()
    await torrent.openDetailsTab("trackers")

    const reopenedTrackersTable = reopenedPanel.$("[data-role='torrent-details-trackers-table']")
    await reopenedTrackersTable.waitForDisplayed({ timeout: 30_000 })
    await eventually(async () => (await reopenedTrackersTable.$("thead th:first-child").getSize()).width)
      .satisfies("restore fitted tracker width after layout", width => Math.abs(width - resizedWidth) <= 1)

    await torrent.closeDetailsPanel()
  })

  it("retains the resized tracker actions column", async function () {
    this.timeout(60 * 1000)

    if (getTestFixture().client.features.torrentTrackerManagement !== true) {
      return this.skip()
    }

    const panel = await torrent.openDetailsPanel()
    await torrent.openDetailsTab("trackers")

    const trackersTable = panel.$("[data-role='torrent-details-trackers-table']")
    const headerSelector = "[data-role='torrent-details-trackers-table'] thead th.torrent-details-tracker-actions"
    const actionsHeader = $(headerSelector)
    await trackersTable.waitForDisplayed({ timeout: 30_000 })
    await actionsHeader.scrollIntoView({ block: "center", inline: "center" })
    const handle = actionsHeader.$(".rz-handle")
    await handle.waitForDisplayed({ timeout: 10_000 })
    await eventually(() => handle.getAttribute("role")).equals("separator")

    const getActionWidth = async () => (await visibleBounds(headerSelector)).width
    const initialWidth = await getActionWidth()
    await dragVisibleElement(`${headerSelector} .rz-handle`, -40)
    await eventually(getActionWidth).satisfies(`shrink by at least 10 from ${initialWidth}`, width => width <= initialWidth - 10)

    const resizedWidth = await getActionWidth()
    await torrent.closeDetailsPanel()

    const reopenedPanel = await torrent.openDetailsPanel()
    await torrent.openDetailsTab("trackers")

    const reopenedActionsHeader = reopenedPanel.$("[data-role='torrent-details-trackers-table'] thead th.torrent-details-tracker-actions")
    await reopenedActionsHeader.waitForDisplayed({ timeout: 30_000 })
    await eventually(getActionWidth)
      .satisfies("restore fitted actions width after layout", width => Math.abs(width - resizedWidth) <= 1)

    await torrent.closeDetailsPanel()
  })

  it("can resize columns in the files tab", async function () {
    this.timeout(60 * 1000)

    const panel = await torrent.openDetailsPanel()
    await torrent.openDetailsTab("files")

    const filesTable = panel.$("[data-role='torrent-details-files-table']")
    await filesTable.waitForDisplayed({ timeout: 30_000 })

    await eventually(async () => (await filesTable.$$("thead th")).length)
      .satisfies("be greater than 1", (count) => count > 1, { timeout: 30_000 })

    const headers = await filesTable.$$("thead th")
    const selectionHeader = headers[0]
    const selectionWidth = (await selectionHeader.getSize()).width
    selectionWidth.should.be.at.most(40)
    const selectionHandleDisplayed = await selectionHeader.$(".rz-handle").isDisplayed()
    const selectionSortIconExists = await selectionHeader.$(".sorting.icon").isExisting()
    selectionHandleDisplayed.should.equal(false)
    selectionSortIconExists.should.equal(false)

    const selectionCell = filesTable.$("tbody td[data-col='wanted']")
    const selectionCheckbox = selectionCell.$(".torrent-details-file-checkbox")
    const cellLocation = await selectionCell.getLocation()
    const cellSize = await selectionCell.getSize()
    const checkboxLocation = await selectionCheckbox.getLocation()
    const checkboxSize = await selectionCheckbox.getSize()
    checkboxLocation.x.should.be.at.least(cellLocation.x)
    checkboxLocation.y.should.be.at.least(cellLocation.y)
    const checkboxRight = checkboxLocation.x + checkboxSize.width
    const checkboxBottom = checkboxLocation.y + checkboxSize.height
    checkboxRight.should.be.at.most(cellLocation.x + cellSize.width)
    checkboxBottom.should.be.at.most(cellLocation.y + cellSize.height)

    const firstResizableHeader = headers[1]
    const controlledHeader = firstResizableHeader
    const handle = firstResizableHeader.$(".rz-handle")
    await handle.waitForDisplayed({ timeout: 10_000 })

    const initialWidth = (await controlledHeader.getSize()).width
    await dragVisibleElement("[data-role='torrent-details-files-table'] thead th:nth-child(2) .rz-handle", 40)

    await eventually(async () => (await controlledHeader.getSize()).width)
      .satisfies(`change by at least 10 from ${initialWidth}`, (nextWidth) => Math.abs(nextWidth - initialWidth) >= 10)

    const resizedWidth = (await controlledHeader.getSize()).width

    await torrent.closeDetailsPanel()

    const reopenedPanel = await torrent.openDetailsPanel()
    await torrent.openDetailsTab("files")

    const reopenedFilesTable = reopenedPanel.$("[data-role='torrent-details-files-table']")
    await reopenedFilesTable.waitForDisplayed({ timeout: 30_000 })
    const reopenedHeaders = await reopenedFilesTable.$$("thead th")
    await eventually(async () => (await reopenedHeaders[1].getSize()).width)
      .satisfies("restore fitted file width after layout", width => Math.abs(width - resizedWidth) <= 1)

    await torrent.closeDetailsPanel()
  })
})
