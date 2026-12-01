import { $, $$, browser } from "@wdio/globals"
import type { Torrent } from "../../e2e"
import { clickVisibleElement } from "../../e2e/geometry"
import { eventually } from "../../e2e/eventually"
import { configureSpec, createUniqueLabel, getTestFixture } from "../../framework/fixture"
import { createTorrentFile } from "../../torrent"

describe("torrent library navigation", function () {
  configureSpec()

  it("recovers from a filtered search and browses consecutive transfers with the keyboard", async function () {
    this.timeout(90_000)
    const torrents: Torrent[] = []
    const empty = $(".library-empty")
    const search = $("input[search]")
    const clear = $("button=Clear filters")
    const rowSelector = "#torrentTable tbody tr[data-id]"

    try {
      await eventually(() => empty.$("h2").getText()).equals("No torrents yet")
      await empty.$("button=Add torrent").waitForDisplayed()
      for (const prefix of ["atlas", "harbor"]) {
        const filename = await createTorrentFile(getTestFixture().tracker, {
          torrentName: createUniqueLabel(prefix),
          files: { "first.txt": 1, "second.txt": 1 },
        })
        const torrent = await this.app.uploadTorrent({ filename })
        torrents.push(torrent)
        await torrent.waitForExist()
      }

      await search.setValue("atlas")
      await eventually(() => $(".library-results [role='status']").getText()).equals("Showing 1 of 2 torrents")
      await $("torrent-sidebar [data-state='error']").click()
      await eventually(() => empty.$("h2").getText()).equals("No matching torrents")
      await clickVisibleElement(".library-empty .library-action")
      await eventually(() => search.getValue()).equals("")
      await eventually(() => $$(rowSelector).length).equals(2)
      await $("torrent-sidebar [data-state='all'].active").waitForExist()

      const rows = await $$(rowSelector)
      const first = await rows[0].getAttribute("data-id")
      const second = await rows[1].getAttribute("data-id")
      await clickVisibleElement(`${rowSelector}[data-id="${first}"] .torrent-name-content`)
      const currentId = () => $(`${rowSelector}[aria-current='true']`).getAttribute("data-id")
      await eventually(currentId).equals(first)
      await browser.keys("ArrowDown")
      await eventually(currentId).equals(second)
      await browser.keys("ArrowUp")
      await eventually(currentId).equals(first)
      await eventually(() => $$(`${rowSelector}.active`).length).equals(0)
    } finally {
      if (await clear.isExisting()) await clear.click()
      const close = $("[data-role='torrent-details-close']")
      if (await close.isDisplayed()) await close.click()
      for (const torrent of torrents) if (await torrent.isExisting()) await torrent.delete()
    }
  })
})
