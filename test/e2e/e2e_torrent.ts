import { App } from "./e2e_app"
import { ClickOptions } from "webdriverio";
import { browser, $, $$ } from '@wdio/globals'
import { eventually } from "./eventually"
import { clickVisibleElement } from "./geometry"
import { waitForModalClose, waitForModalOpen } from "./modal"

export type ColumnName = "statusMessage" | "decodedName" | "size" | "downloadSpeed" | "uploadSpeed" | "uploaded" | "downloadLimit" | "uploadLimit" | "percent" | "label" | "dateAdded" | "dateCompleted" | "peersConnected" | "seedsConnected" | "torrentQueueOrder" | "eta" | "ratio" | "ratioLimit"

export class Torrent {
  app: App
  id?: string
  hash: string
  query: string
  timeout: number

  constructor({ id, hash, app }: { id?: string, hash?: string, app: App }) {
    this.app = app;
    this.id = id;
    this.hash = hash || id || "";
    this.query = id
      ? `#torrentTable tbody tr[data-id="${id}"]`
      : `#torrentTable tbody tr[data-info-hash="${hash}"]`;
    this.timeout = 10 * 1000;
  }

  async isExisting() {
    const elem = $(this.query)
    return await elem.isExisting()
  }

  async waitForExist({ timeout = this.timeout } = {}) {
    const elem = $(this.query)
    await elem.waitForExist({ timeout: timeout })
  }

  async waitForGone() {
    const elem = $(this.query)
    await elem.waitForExist({ timeout: this.timeout, reverse: true })
  }

  async getAllColumns(): Promise<Record<string, string>> {
    const elem = $$(this.query + " td")
    const columns = {}
    for await (const e of elem) {
      const colName = await e.getAttribute("data-col")
      const colText = colName === "decodedName"
        ? await e.$(".torrent-name-content").getText() : await e.getText()
      columns[colName] = colText
    }
    return columns
  }

  async getColumn(column: ColumnName) {
    const torrent = $(this.query)
    const elem = torrent.$(`td[data-col='${column}']${column === "decodedName" ? " .torrent-name-content" : ""}`)
    return await elem.getText()
  }

  async waitForState(state: string, { timeout = this.timeout } = {}) {
    return this.waitForStates([state], { timeout })
  }

  async waitForStates(states: string[], { timeout = this.timeout } = {}) {
    await eventually(() => this.getColumn("statusMessage")).satisfies(
      `include one of ${states.join(", ")}`,
      (status) => states.some((state) => status.toLowerCase().includes(state.toLowerCase())),
      { timeout },
    )
  }

  async waitForDownloading({ timeout = 20 * 1000 } = {}) {
    const downloadingState = $("#page-torrents li[data-state=downloading]")
    await downloadingState.click()

    const elem = $(this.query)
    try {
      await elem.waitForExist({
        timeout,
        timeoutMsg: `Torrent ${this.id || this.hash} did not appear in the downloading filter within ${timeout}ms`,
      })
    } catch (err: any) {
      const allState = $("#page-torrents li[data-state=all]")
      await allState.click()
      const currentValue = await elem.isExisting() ? await this.getColumn("statusMessage") : "<missing>"
      throw new Error(`${err.message}. Current State column: ${currentValue || "<empty>"}`)
    }
  }

  async performAction({ action, state, timeout = this.timeout }) {
    const button = `#torrent-action-header a[data-role=${action}]`;

    const elem = $(this.query)
    await elem.waitForExist({ timeout: this.timeout })
    await this.select()

    const buttonElem = $(button)
    await buttonElem.waitForEnabled()
    await buttonElem.click()
    if (state) {
      await this.waitForState(state, { timeout })
    }
  }

  async delete() {
    await this.confirmDelete();
    await this.waitForGone();
  }

  async openDeleteConfirmation() {
    await this.clickContextMenu("delete");

    const modal = $("#deleteTorrentModal");
    await waitForModalOpen(modal, this.timeout);
    return modal;
  }

  async confirmDelete() {
    const modal = await this.openDeleteConfirmation();
    const submit = modal.$("button.approve");
    await submit.waitForDisplayed();
    await submit.waitForClickable();
    await submit.waitForEnabled();
    await submit.click();
    await waitForModalClose(modal, this.timeout);
  }

  async openSetLocationModal() {
    await this.clickContextMenu("set-location")

    const modal = $("#setLocationModal");
    await waitForModalOpen(modal, this.timeout);
    return modal;
  }

  async openSetSpeedLimitModal() {
    await this.clickContextMenu("set-speed-limits")

    const modal = $("#setSpeedLimitModal");
    await waitForModalOpen(modal, this.timeout);
    return modal;
  }

  async openSetRatioModal() {
    await this.clickContextMenu("set-ratio")

    const modal = $("#torrent-set-ratio-modal");
    await waitForModalOpen(modal, this.timeout);
    return modal;
  }

  async openDetailsPanel() {
    await clickVisibleElement(`${this.query} .torrent-details-trigger`)

    const panel = $("[data-role='torrent-details-panel']")
    await panel.waitForDisplayed({ timeout: this.timeout })
    return panel
  }

  async openDetailsTab(tab: "info" | "files" | "peers" | "trackers") {
    const panel = $("[data-role='torrent-details-panel']")
    await panel.waitForDisplayed({ timeout: this.timeout })

    const tabButton = panel.$(`[data-role='torrent-details-tab-${tab}']`)
    await tabButton.waitForDisplayed({ timeout: this.timeout })
    await tabButton.click()
    return panel
  }

  async closeDetailsPanel() {
    const selector = "[data-role='torrent-details-panel']"
    const panel = $(selector)
    const puppeteer = await browser.getPuppeteer()
    const renderer = (await puppeteer.pages()).find(page => page.url().startsWith("file:") && page.url().endsWith("/index.html"))
    if (!renderer) throw new Error("Electron renderer page not found")
    const closeButton = await renderer.waitForSelector(`${selector} [data-role='torrent-details-close']`, { visible: true, timeout: this.timeout })
    if (!closeButton) throw new Error("Torrent details close button unavailable")
    // Use the actual viewport location of the zoomed control. ChromeDriver
    // can report an offset center and hit the menu or the detail body instead.
    try {
      await closeButton.scrollIntoView()
      await renderer.waitForFunction(button => {
        const box = button.getBoundingClientRect()
        return button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
      }, { timeout: this.timeout }, closeButton)
      await closeButton.click()
    } finally {
      await closeButton.dispose()
    }
    await panel.waitForDisplayed({ timeout: this.timeout, reverse: true })
  }

  async getDetailsFieldValue(fieldId: string) {
    const panel = $("[data-role='torrent-details-panel']")
    await panel.waitForDisplayed({ timeout: this.timeout })

    const field = $(`[data-role='torrent-details-field'][data-field-id='${fieldId}'] .value`)
    await field.waitForDisplayed({ timeout: this.timeout })
    const text = await field.getText()
    if (text) {
      return text
    }
    return (await field.getHTML()).replace(/<[^>]*>/g, "").trim()
  }

  async setLocation(location: string) {
    const modal = await this.openSetLocationModal();
    const dropdown = modal.$("#set-location-dropdown");
    await dropdown.waitForDisplayed();
    await dropdown.waitForClickable();
    await dropdown.click();

    const locationItem = dropdown.$(`[data-path="${location}"]`);
    await locationItem.waitForDisplayed();
    await locationItem.waitForClickable();
    await locationItem.click();

    const approve = modal.$("button[data-role='set-location-apply']");
    await approve.waitForEnabled();
    await approve.click();
    await waitForModalClose(modal, this.timeout);
  }

  async setSpeedLimits({ downloadSpeedLimit, uploadSpeedLimit }: { downloadSpeedLimit?: number, uploadSpeedLimit?: number }) {
    const modal = await this.openSetSpeedLimitModal();
    if (downloadSpeedLimit !== undefined) {
      const input = modal.$("input[data-role='torrent-speed-limit-download']");
      await input.waitForDisplayed();
      await input.click();
      await input.clearValue();
      await input.setValue(String(downloadSpeedLimit));
      await eventually(() => input.getValue()).equals(String(downloadSpeedLimit));
    }
    if (uploadSpeedLimit !== undefined) {
      const input = modal.$("input[data-role='torrent-speed-limit-upload']");
      await input.waitForDisplayed();
      await input.click();
      await input.clearValue();
      await input.setValue(String(uploadSpeedLimit));
      await eventually(() => input.getValue()).equals(String(uploadSpeedLimit));
    }

    const approve = modal.$("button[data-role='torrent-speed-limit-apply']");
    await approve.waitForEnabled();
    await approve.click();
    await waitForModalClose(modal, this.timeout);

    await eventually(() => this.getSpeedLimitModalValues()).satisfies(
      "reflect the requested speed limits",
      (values) => {
        if (downloadSpeedLimit !== undefined && values.download !== String(downloadSpeedLimit)) {
          return false
        }
        if (uploadSpeedLimit !== undefined && values.upload !== String(uploadSpeedLimit)) {
          return false
        }
        return true
      },
      { timeout: 20 * 1000 },
    )
  }

  async getSpeedLimitModalValues() {
    const modal = await this.openSetSpeedLimitModal();
    const download = await modal.$("input[data-role='torrent-speed-limit-download']").getValue();
    const upload = await modal.$("input[data-role='torrent-speed-limit-upload']").getValue();
    const cancel = modal.$("button.deny");
    await cancel.waitForClickable();
    await cancel.click();
    await waitForModalClose(modal, this.timeout);
    return { download, upload };
  }

  async setRatioLimit(ratioLimit: number) {
    const modal = await this.openSetRatioModal();
    const input = modal.$("input[data-role='torrent-set-ratio-value']");
    await input.waitForDisplayed();
    await input.clearValue();
    await input.setValue(String(ratioLimit));

    const approve = modal.$("button[data-role='torrent-set-ratio-apply']");
    await approve.waitForEnabled();
    await approve.click();
    await waitForModalClose(modal, this.timeout);
  }

  async getRatioModalValue() {
    const modal = await this.openSetRatioModal();
    const ratio = await modal.$("input[data-role='torrent-set-ratio-value']").getValue();
    const cancel = modal.$("button.deny");
    await cancel.waitForClickable();
    await cancel.click();
    await waitForModalClose(modal, this.timeout);
    return ratio;
  }

  async stop({ state = "Stopped", timeout = this.timeout } = {}) {
    await this.performAction({ action: "stop", state: state, timeout })
  }

  async resume({ state = "Downloading", timeout = this.timeout, waitForState = true } = {}) {
    await this.performAction({ action: "resume", state: waitForState ? state : undefined, timeout })
  }

  async getLabel() {
    const cols = await this.getAllColumns();
    return cols["label"]
  }

  async openLabelsDropdown() {
    const elem = $(this.query)
    await elem.waitForExist()
    await elem.waitForDisplayed()
    await this.select()

    const labelsElem = $("#torrent-action-header dropdown[data-role=labels]")
    await labelsElem.waitForDisplayed()
    await labelsElem.waitForClickable()
    await labelsElem.click()

    return labelsElem
  }

  async newLabel(labelName: string) {
    const labelsElem = await this.openLabelsDropdown()

    const newLabelelem = labelsElem.$("div[data-role=new-label]")
    await newLabelelem.waitForDisplayed()
    await newLabelelem.click()

    const modal = $("#newLabelModal")
    await waitForModalOpen(modal, this.timeout)

    const labelNameElem = modal.$("input[name=label]")
    await labelNameElem.setValue(labelName)

    const submit = modal.$("button[type='submit']")
    await submit.waitForDisplayed()
    await submit.waitForClickable()
    await submit.waitForEnabled()
    await submit.click()
    await waitForModalClose(modal, this.timeout)

    await eventually(() => this.getLabel()).equals(labelName)
  }

  async changeLabel(labelName: string) {
    const labelsElem = await this.openLabelsDropdown()

    const labelItemElem = labelsElem.$(`div[data-label='${labelName}']`)
    await labelItemElem.waitForDisplayed()
    await labelItemElem.click()
    await labelItemElem.waitForDisplayed({ reverse: true })

    await eventually(() => this.getLabel()).equals(labelName)
  }

  async removeLabel() {
    const labelsElem = await this.openLabelsDropdown()

    const removeLabelElem = labelsElem.$("div[data-role=remove-label]")
    await removeLabelElem.waitForDisplayed()
    await removeLabelElem.click()
    await removeLabelElem.waitForDisplayed({ reverse: true })

    await eventually(async () => (await this.getLabel()).trim()).equals("")
  }

  async click(options: ClickOptions) {
    const elem = $(this.query)
    await elem.click(options)
  }

  async select() {
    const targetId = await $(this.query).getAttribute("data-id")
    for (const row of await $$("#torrentTable tr.active[data-id]")) {
      if (await row.getAttribute("data-id") !== targetId) {
        const selectedCheckbox = row.$(".terminal-row-check")
        await selectedCheckbox.waitForClickable()
        await selectedCheckbox.click()
        await eventually(() => selectedCheckbox.getAttribute("aria-pressed")).equals("false")
      }
    }
    const checkbox = $(this.query).$(".terminal-row-check")
    await checkbox.waitForClickable()
    if (await checkbox.getAttribute("aria-pressed") !== "true") {
      await checkbox.click()
    }
    await eventually(() => checkbox.getAttribute("aria-pressed")).equals("true")
  }

  async openContextMenu({ x = 0, y = 0 }: Partial<ClickOptions> = {}) {
    const parentWindow = await browser.getWindowHandle()
    for (let attempt = 0; attempt < 3; attempt++) {
      const existingWindowHandles = new Set(await browser.getWindowHandles())
      await clickVisibleElement(`${this.query} [data-col="decodedName"] .torrent-name-content`, "right", { x, y })
      try {
        const contextMenuWindow = await browser.waitUntil(async () => {
          const handles = await browser.getWindowHandles()
          return handles.find((handle) => !existingWindowHandles.has(handle))
        }, { timeout: attempt === 2 ? this.timeout : 1000 })
        await browser.switchToWindow(contextMenuWindow)
        const contextMenu = $("#contextmenu > .ui.menu")
        await contextMenu.waitForDisplayed({ timeout: attempt === 2 ? this.timeout : 1000 })
        await contextMenu.waitForClickable({ timeout: attempt === 2 ? this.timeout : 1000 })
        return { parentWindow, contextMenuWindow }
      } catch (error) {
        await browser.switchToWindow(parentWindow)
        if (attempt === 2) {
          throw error
        }
      }
    }
  }

  async clickContextMenu(roleName: string) {
    const button = `#contextmenu a[data-role=${roleName}]`;

    const { parentWindow, contextMenuWindow } = await this.openContextMenu()

    const buttonElem = $(button)
    const visible = await buttonElem.isDisplayed()

    if (!visible) {
      // if not directly visible, move to submenu by hovering mouse
      const submenu = buttonElem.$("..").$("..")
      await submenu.moveTo()
      const firstItem = submenu.$(".item:first-child")
      await firstItem.moveTo()
    }

    await buttonElem.waitForClickable()
    try {
      await buttonElem.click()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!/no such window|target window already closed|web view not found/i.test(message)) {
        throw error
      }
    } finally {
      await browser.switchToWindow(parentWindow)
    }
    await browser.waitUntil(async () => !(await browser.getWindowHandles()).includes(contextMenuWindow))
  }

  async checkInState(states: string[]) {
    const allStates = [...new Set(["all", "downloading", "finished", "seeding", "error", ...states])];

    for (const state of allStates.reverse()) {
      const stateBtn = $(`#page-torrents li[data-state=${state}]`)
      await stateBtn.click()
      await browser.pause(50)
      const elem = $(this.query)
      await elem.waitForExist({ reverse: !states.includes(state) })
    }
  }

  async checkInFilterLabel(labelName) {
    const allLabels = await this.app.getAllSidebarLabels();
    for (const label of allLabels) {
      await this.app.filterLabel(label);
      const elem = $(this.query)

      if (labelName === label) {
        await elem.waitForExist()
      } else {
        await elem.waitForExist({ reverse: true })
      }
    }
    await this.app.filterLabel()
  }
}
