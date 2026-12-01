import fs from "fs";
import path from "path";
import magnet from "magnet-uri"
import { Torrent } from "./e2e_torrent";
import parseTorrent from "parse-torrent"
import { browser, $, $$, expect } from '@wdio/globals'
import type { ClientId } from "../../src/shared/client-metadata"
import { parseServerAddressInput } from "../../src/shared/server-address"
import { eventually } from "./eventually"
import { waitForModalClose, waitForModalOpen } from "./modal"
import type { ChainablePromiseElement } from "webdriverio"
import { DECK_THEME_ORDER, DECK_THEME_TITLES } from "../../src/shared/deck-themes"

/**
 * Options to use during the login screen of the app to connect to your torrent client
 */
export interface LoginOptions {
  host: string
  username: string
  password: string
  port: number
  clientId: ClientId
  https?: boolean
}

/**
 * Class to perform various app-related actions with WebDriverIO
 */
export class App {
  torrents: Array<Torrent>
  timeout: number

  constructor() {
    this.torrents = [];
    this.timeout = 5 * 1000;
  }

  async login(options: LoginOptions) {
    const hostForm = $("#connection-host")
    await hostForm.waitForDisplayed()
    await hostForm.setValue(options.host)

    const parsedHost = parseServerAddressInput(options.host, options.https ? 'https' : 'http')
    const protoField = $("#connection-proto")
    await protoField.waitForDisplayed()
    if (!parsedHost.hasExplicitProtocol) {
      await protoField.waitForClickable()
      await protoField.click()

      const proto = options.https ? 'https' : 'http'
      const protoHttp = $(`#connection-proto-${proto}`)
      await protoHttp.waitForDisplayed()
      await protoHttp.waitForClickable()
      await protoHttp.click()
    }

    const user = $("#connection-user")
    await user.waitForDisplayed()
    await user.setValue(options.username)

    const pass = $("#connection-password")
    await pass.waitForDisplayed()
    await pass.setValue(options.password);

    const clientForm = $("#connection-client")
    await clientForm.waitForDisplayed()
    await clientForm.waitForClickable().catch(async error => {
      for (const modal of await $$(".ui.modal.active")) console.error("Blocking modal:", await modal.getText())
      throw error
    })
    await clientForm.click();

    const clientFormSelect = $(`#connection-client-${options.clientId}`)
    await clientFormSelect.waitForDisplayed()
    await clientFormSelect.waitForClickable()
    await clientFormSelect.click()

    const portForm = $("#connection-port")
    await portForm.waitForDisplayed()
    if (!parsedHost.hasExplicitPort) {
      await portForm.click()
      await browser.keys([process.platform === "darwin" ? "Meta" : "Control", "a"])
      await browser.keys("Backspace")
      await portForm.addValue(String(options.port))
      await eventually(() => portForm.getValue()).equals(String(options.port))
    }

    const submit = $("#connection-submit")
    await submit.waitForDisplayed()
    await submit.waitForClickable()
    await submit.click();
  }

  async torrentsPageIsVisible(opts?: { timeout: number }) {
    const pageTorrents = $("#page-torrents")
    try {
      await pageTorrents.waitForDisplayed({ timeout: opts?.timeout ?? this.timeout })
    } catch (error) {
      const profile = await browser.electron.execute(electron => electron.app.getPath("userData"))
      const log = path.join(profile, "logfile.log")
      if (fs.existsSync(log)) {
        console.error(fs.readFileSync(log, "utf8").split("\n").filter(line => line.includes("Bittorrent connection failed")).slice(-3).join("\n"))
      }
      throw error
    }
  }

  async getTitleBarServerName(): Promise<string> {
    const serverName = $(".title-bar-server-name")
    await serverName.waitForDisplayed()
    return (await serverName.getText()).trim()
  }

  async settingsPageIsVisible(opts?: { timeout: number }) {
    const settingsPage = $("#page-settings")
    await settingsPage.waitForDisplayed({ timeout: opts?.timeout ?? this.timeout })
  }

  async settingsPageIsHidden(opts?: { timeout: number }) {
    const settingsPage = $("#page-settings")
    await settingsPage.waitForDisplayed({ reverse: true, timeout: opts?.timeout ?? this.timeout })
  }

  async settingsPageConnectionIsVisible() {
    const settingsPage = $("#page-settings-connection")
    await settingsPage.waitForDisplayed({ timeout: this.timeout })
  }

  async welcomePageIsVisible(opts?: { timeout: number }) {
    const welcomePage = $("#page-welcome")
    await welcomePage.waitForDisplayed({ timeout: opts?.timeout ?? this.timeout })
  }

  async serverSelectionPageIsVisible(opts?: { timeout: number }) {
    const serverSelectionPage = $("#page-server-selection")
    await serverSelectionPage.waitForDisplayed({ timeout: opts?.timeout ?? this.timeout })
  }

  async getServerSelectionNames(): Promise<string[]> {
    await this.serverSelectionPageIsVisible()
    const serverCards = await $$("#page-server-selection .server.list .card")
    const names: string[] = []
    for (const card of serverCards) {
      names.push((await card.$(".header").getText()).trim())
    }
    return names
  }

  async connectServerSelection(serverIndex: number) {
    await this.serverSelectionPageIsVisible()
    const serverCards = await $$("#page-server-selection .server.list .card")
    const serverCard = serverCards[serverIndex]
    if (!serverCard) {
      throw new Error(`Server card at index ${serverIndex} was not found`)
    }

    const connectButton = serverCard.$(".bottom.attached.button")
    await connectButton.waitForDisplayed()
    await connectButton.waitForClickable()
    await connectButton.click()
  }

  async certificateModalIsVisible() {
    const certificateModal = $("#certificateModal")
    await certificateModal.waitForExist()
    await waitForModalOpen(certificateModal, this.timeout)
    return certificateModal
  }

  async acceptCertificate() {
    const certificateModal = await this.certificateModalIsVisible()
    const submit = certificateModal.$("button.approve")
    await submit.waitForExist()
    await submit.waitForDisplayed()
    await submit.waitForClickable()
    await submit.waitForEnabled()
    await submit.click()
    await waitForModalClose(certificateModal, this.timeout)
  }

  async openInsecureTlsConfirmation() {
    const certificateModal = await this.certificateModalIsVisible()
    const submit = certificateModal.$("button=Insecure TLS")
    await submit.waitForExist()
    await submit.waitForDisplayed()
    await submit.waitForClickable()
    await submit.waitForEnabled()
    await submit.click()
    return this.insecureTlsModalIsVisible()
  }

  async insecureTlsModalIsVisible() {
    const insecureTlsModal = $("#insecureTlsModal")
    await insecureTlsModal.waitForExist()
    await waitForModalOpen(insecureTlsModal, this.timeout)
    return insecureTlsModal
  }

  async acceptInsecureTls() {
    const insecureTlsModal = await this.insecureTlsModalIsVisible()
    const submit = insecureTlsModal.$("button.approve")
    await submit.waitForExist()
    await submit.waitForDisplayed()
    await submit.waitForClickable()
    await submit.waitForEnabled()
    await submit.click()
    await waitForModalClose(insecureTlsModal, this.timeout)
  }

  async getNotificationError(opts?: { timeout: number }) {
      const msg = $("#notifications .negative")
      try {
        await msg.waitForExist({ timeout: opts?.timeout ?? 1000 })
        await msg.waitForDisplayed({ timeout: opts?.timeout ?? 1000 })
        await browser.waitUntil(async () => (await msg.$(".header").getText()).trim().length > 0, {
          timeout: opts?.timeout ?? 1000,
          timeoutMsg: "The error notification title was not rendered",
        })
        return {
          title: await msg.$(".header").getText(),
          message: await msg.$("p").getText()
        }
      } catch {
        return null
      }
  }

  async uploadTorrentModalVisible() {
    const modal = $("#uploadTorrentModal")
    await waitForModalOpen(modal, this.timeout)
    return modal
  }

  async isUploadSavedLocationDropdownOpen() {
    const modal = await this.uploadTorrentModalVisible()
    const dropdown = modal.$("#upload-options-saved-location")
    await dropdown.waitForDisplayed()
    return (await dropdown.getAttribute("class")).includes("active visible")
  }

  private async setUploadToggle(modal: ChainablePromiseElement, action: string, enabled: boolean) {
    const toggle = modal.$(`div[data-action="${action}"]`)
    const toggleInput = toggle.$("input")
    await toggle.waitForDisplayed()
    await toggleInput.waitForExist()
    await toggleInput.scrollIntoView()
    if (await toggleInput.isSelected() !== enabled) {
      await toggleInput.click()
      await eventually(() => toggleInput.isSelected()).equals(enabled, { timeout: 5_000 })
    }
  }

  private async setUploadNumberInput(modal: ChainablePromiseElement, action: string, value: number) {
    const input = modal.$(`input[data-action='${action}']`)
    await input.waitForDisplayed()
    await input.setValue(String(value))
  }

  async uploadTorrentModalSubmit(options?: {
    label?: string
    start?: boolean
    name?: string
    waitForClose?: boolean
    savedLocationPath?: string
    peerLimit?: number
    sequentialDownload?: boolean
    firstAndLastPiecePrio?: boolean
    downloadSpeedLimit?: number
    uploadSpeedLimit?: number
    disabledFileIndexes?: number[]
  }) {
    const modal = await this.uploadTorrentModalVisible()
    await browser.pause(200)

    if (options?.name) {
      const nameInput = modal.$("input[data-action='rename-torrent']")
      await nameInput.waitForDisplayed()
      await nameInput.setValue(options.name)
    }

    if (options?.savedLocationPath) {
      const savedLocationDropdown = modal.$("#upload-options-saved-location")
      await savedLocationDropdown.waitForDisplayed()
      await savedLocationDropdown.waitForClickable()
      await savedLocationDropdown.click()
      await browser.execute((path) => {
        const dropdown = document.querySelector("#upload-options-saved-location")
        const item = dropdown?.querySelector(`[data-path="${path}"]`) as HTMLElement | null
        item?.click()
      }, options.savedLocationPath)
      const selectedText = savedLocationDropdown.$(".text")
      await eventually(() => selectedText.getText()).contains(options.savedLocationPath || "", { timeout: 5_000 })
    }

    if (options?.start !== undefined) {
      await this.setUploadToggle(modal, "start-torrent", options.start)
    }

    if (options?.sequentialDownload !== undefined) {
      await this.setUploadToggle(modal, "sequential-download", options.sequentialDownload)
    }

    if (options?.firstAndLastPiecePrio !== undefined) {
      await this.setUploadToggle(modal, "first-last-piece-prio", options.firstAndLastPiecePrio)
    }

    if (options?.downloadSpeedLimit !== undefined) {
      await this.setUploadNumberInput(modal, "download-speed-limit", options.downloadSpeedLimit)
    }

    if (options?.uploadSpeedLimit !== undefined) {
      await this.setUploadNumberInput(modal, "upload-speed-limit", options.uploadSpeedLimit)
    }

    if (options?.peerLimit !== undefined) {
      await this.setUploadNumberInput(modal, "peer-limit", options.peerLimit)
    }

    if (options?.label) {
      const labelElem = modal.$("#upload-options-label")
      await labelElem.waitForClickable()
      await labelElem.click()
      const labelItemElem = labelElem.$(`div[data-label='${options.label}']`)
      await labelItemElem.waitForDisplayed()
      await labelItemElem.click()
    }

    for (const fileIndex of options?.disabledFileIndexes || []) {
      const filesTab = modal.$("button=Files")
      await filesTab.waitForDisplayed()
      await filesTab.click()
      const fileCheckbox = modal.$(`#upload-file-cb-file-${fileIndex}`)
      await fileCheckbox.waitForExist({ timeout: 10_000 })
      await fileCheckbox.scrollIntoView()
      if (await fileCheckbox.isSelected()) {
        await fileCheckbox.click()
        await eventually(() => fileCheckbox.isSelected()).equals(false, { timeout: 5_000 })
      }
    }

    await browser.pause(250)
    const submitBtn = modal.$("button[type=submit]")
    await submitBtn.waitForDisplayed()
    await submitBtn.waitForClickable()
    await submitBtn.click()
    if (options?.waitForClose !== false) {
      await waitForModalClose(modal, this.timeout)
    }
  }

  async uploadTorrent({ filename, askUploadOptions, sourcePath }: { filename: string, askUploadOptions?: boolean, sourcePath?: string }) {
    const data = fs.readFileSync(path.join(filename));
    const info = parseTorrent(data)
    const hash = info.infoHash
    const torrent = new Torrent({ hash: hash, app: this });
    await expect(await torrent.isExisting()).toBe(false);
    await browser.execute((data, filename, askUploadOptions, sourcePath) => {
      const injector = angular.element(document.body).injector()
      const $rootScope = injector.get("$rootScope")
      $rootScope.$broadcast("torrents:add", {
        type: "file",
        data: new Uint8Array(data),
        filename,
        sourcePath,
      }, !!askUploadOptions)
      $rootScope.$apply()
    }, Array.from(data), path.basename(filename), askUploadOptions, sourcePath)
    this.torrents.push(torrent);
    return torrent;
  }

  async uploadMagnetLink({ magnetUri, filename, askUploadOptions }: { magnetUri?: string, filename?: string, askUploadOptions?: boolean }) {
    if (!magnetUri && filename) {
      const data = fs.readFileSync(filename)
      const info = parseTorrent(data)
      magnetUri = magnet.encode({
        xt: [`urn:btih:${info.infoHash}`],
        dn: info.name,
        tr: info.announce,
      })
    }
    if (!magnetUri) throw new Error("invalid arguments passed to generate magnet uri")
    const info = parseTorrent(magnetUri)
    const torrent = new Torrent({ hash: info.infoHash, app: this })
    await browser.execute((magnetUri, askUploadOptions) => {
      const injector = angular.element(document.body).injector()
      const $rootScope = injector.get("$rootScope")
      $rootScope.$broadcast("torrents:add", {
        type: "link",
        uri: magnetUri,
      }, !!askUploadOptions)
      $rootScope.$apply()
    }, magnetUri, askUploadOptions)
    this.torrents.push(torrent)
    return torrent
  }

  async uploadTorrentModalLabel() {
    const modal = await this.uploadTorrentModalVisible()
    const label = modal.$(".upload-torrent-name")
    await label.waitForDisplayed()
    return label.getText()
  }

  async uploadTorrentModalPendingCountLabel() {
    const modal = await this.uploadTorrentModalVisible()
    return modal.$(".header .ui.label").getText()
  }

  async waitForLabelInDropdown(labelName) {
    const labels = "#torrent-action-header dropdown[data-role=labels]";
    const labelBtn = `div[data-label='${labelName}']`;

    const labelsElem = $(labels)
    await labelsElem.click()

    const labelBtnElem = labelsElem.$(labelBtn)
    await labelBtnElem.waitForDisplayed()

    const labelText = await labelBtnElem.getText()
    labelText.should.contain(labelName)

    await browser.pause(200)
    await labelsElem.click()
    await labelBtnElem.waitForDisplayed({ reverse: true })
  }

  async getTorrents() {
    const table = "#torrentTable tbody tr";
    const torrents = $$(table)
    const data = torrents.map(
      async (e) => new Torrent({ id: await e.getAttribute("data-id"), app: this })
    );
    return await data
  }

  async getSelectedTorrents() {
    const table = "#torrentTable tbody tr.active";
    const tableElem = $$(table)
    const data = tableElem.map(async (e) => {
      return new Torrent({ id: await e.getAttribute("data-id"), app: this })
    })
    return await data
  }

  async filterLabel(labelName?: string) {
    const label = `#torrent-sidebar-labels li[data-label="${labelName}"]`;
    const clear = `#torrent-sidebar-labels [data-role="labels-clear"]`;

    if (labelName === undefined) {
      await $(clear).click()
    } else {
      await $(label).click()
    }
  }

  async getAllSidebarLabels() {
    const labelsElem = $$("#torrent-sidebar-labels li")
    const data = labelsElem.map(async (e) => await e.getAttribute("data-label"));
    const labels = await data
    return labels || [];
  }

  async filterTracker(tracker?: string) {
    const trackerItem = `#torrent-sidebar-trackers li[data-tracker="${tracker}"]`
    const clear = `#torrent-sidebar-trackers [data-role="trackers-clear"]`

    await $(tracker === undefined ? clear : trackerItem).click()
  }

  async getAllSidebarTrackers() {
    const trackersElem = $$("#torrent-sidebar-trackers li")
    const data = trackersElem.map(async (e) => await e.getAttribute("data-tracker"));
    const trackers = await data
    return trackers || [];
  }

  async getTorrentsFooterText() {
    return await $("#page-torrents .status-bar").getText()
  }

  async isTorrentSidebarCollapsed() {
    const className = (await $("#page-torrents").getAttribute("class")) || ""
    return className.includes("is-sidebar-collapsed")
  }

  async setTorrentSidebarCollapsed(collapsed: boolean) {
    const toggle = $("[data-role='torrent-sidebar-toggle']")
    await toggle.waitForDisplayed()

    if (await this.isTorrentSidebarCollapsed() !== collapsed) {
      await toggle.waitForClickable()
      await toggle.click()
      await eventually(() => this.isTorrentSidebarCollapsed()).equals(collapsed, { timeout: this.timeout })
    }
  }

  private async waitForSettingsTransition() {
    const overlay = $(".app-content > .overlay:has(settings-page)")
    await eventually(() => overlay.getAttribute("class")).satisfies(
      "finish the settings overlay animation",
      (className) => !(className || "").split(/\s+/).some((name) =>
        name === "ng-animate" || name.startsWith("ng-hide-")),
      { timeout: this.timeout },
    )
  }

  private async clickSettingsControl(...selectors: string[]) {
    // CSS zoom and overlay animations can put a different element under the
    // pointer. Check the rendered target before sending a real mouse click.
    const puppeteer = await browser.getPuppeteer()
    const page = (await puppeteer.pages()).find(page => page.url().endsWith("/index.html"))
    if (!page) throw new Error("Electron renderer page not found")
    const point = await page.waitForFunction((selectors: string[]) => {
      for (const selector of selectors) {
        const button = document.querySelector(selector)
        if (!button || button.matches(":disabled") || button.closest("[inert]")) continue
        const box = button.getBoundingClientRect()
        const x = box.x + box.width / 2
        const y = box.y + box.height / 2
        if (box.width && box.height && button.contains(document.elementFromPoint(x, y))) return { x, y }
      }
      return null
    }, { timeout: this.timeout }, selectors)
    try {
      const { x, y } = await point.jsonValue()
      await page.mouse.click(x, y)
    } finally {
      await point.dispose()
    }
  }

  async openSettings() {
    await this.waitForSettingsTransition()
    const settings = $("#page-settings")
    await browser.waitUntil(async () => {
      if (await settings.isDisplayed()) return true
      await this.clickSettingsControl(".terminal-preferences", 'button[data-role="show-settings"]')
      return await settings.isDisplayed()
    }, { timeout: 12_000, interval: 300, timeoutMsg: "Preferences did not open from either visible control" })
    await this.waitForSettingsTransition()
  }

  async settingsGotoTab(tab: string) {
    const settingsTab = $(`#page-settings [data-role="settings-tab-${tab}"]`)
    await settingsTab.waitForDisplayed()
    const className = (await settingsTab.getAttribute("class")) || ""
    if (!className.includes("active")) {
      await this.clickSettingsControl(`#page-settings [data-role="settings-tab-${tab}"]`)
      await $(`#page-settings-${tab}`).waitForDisplayed()
    }
  }

  async settingsChooseTheme(name: string) {
    const selector = `#page-settings button[aria-label="Choose ${name} theme"]`
    const choice = $(selector)
    await choice.scrollIntoView({ block: "center", inline: "nearest" })
    await this.clickSettingsControl(selector)
    await expect(choice).toHaveElementClass("is-selected")
  }

  async settingsSave() {
    await this.clickSettingsControl("#page-settings .actions.footer .positive")
    await this.settingsPageIsHidden()
    await this.waitForSettingsTransition()
    await $(".app-content > .overlay .ui.inverted.solid.dimmer").waitForDisplayed({ reverse: true })
  }

  async settingsCancel() {
    await this.clickSettingsControl("#page-settings .actions.footer a.deny")
    await this.settingsPageIsHidden()
    await this.waitForSettingsTransition()
  }

  async getSettingsServerCount(): Promise<number> {
    const serverRows = await $$("#page-settings-servers tbody tr")
    return serverRows.length
  }

  async getSettingsServerNames(): Promise<string[]> {
    const serverRows = await $$("#page-settings-servers tbody tr")
    const names: string[] = []
    for (const row of serverRows) {
      names.push((await row.$("td:nth-child(2)").getText()).trim())
    }
    return names
  }

  async openRenameSettingsServer(serverIndex: number) {
    const serverRows = await $$("#page-settings-servers tbody tr")
    const row = serverRows[serverIndex]
    await row.waitForDisplayed()

    const renameButton = row.$("button.circular.blue")
    await renameButton.waitForClickable()
    await renameButton.click()

    const modal = $("#renameModal")
    await waitForModalOpen(modal, this.timeout)
    return modal
  }

  async getRenameSettingsServerValue(serverIndex: number) {
    const modal = await this.openRenameSettingsServer(serverIndex)
    const input = modal.$("input[name='servername']")
    await input.waitForDisplayed()
    await eventually(() => input.getValue()).satisfies("be non-empty", (value) => value.length > 0)
    const value = await input.getValue()

    const cancelButton = modal.$("button.deny")
    await cancelButton.waitForClickable()
    await cancelButton.click()
    await waitForModalClose(modal, this.timeout)

    return value
  }

  async renameSettingsServer(serverIndex: number, nextName: string) {
    const modal = await this.openRenameSettingsServer(serverIndex)

    const input = modal.$("input[name='servername']")
    await input.waitForDisplayed()
    await input.clearValue()
    await input.setValue(nextName)

    const approveButton = modal.$("button[type='submit']")
    await approveButton.waitForEnabled()
    await approveButton.click()
    await waitForModalClose(modal, this.timeout)
  }

  async getLayoutColumns(): Promise<Array<{ name: string, enabled: boolean }>> {
    const rows = await $$("#page-settings-layout tbody tr")
    const columns: Array<{ name: string, enabled: boolean }> = []
    for (const row of rows) {
      const name = (await row.$("td:nth-child(3)").getText()).trim()
      const enabled = await row.$("td:nth-child(2) input[type='checkbox']").isSelected()
      columns.push({ name, enabled })
    }
    return columns
  }

  async setLayoutColumnEnabled(columnName: string, enabled: boolean) {
    const rows = await $$("#page-settings-layout tbody tr")
    for (const row of rows) {
      const name = (await row.$("td:nth-child(3)").getText()).trim()
      if (name !== columnName) {
        continue
      }

      const checkbox = row.$("td:nth-child(2) input[type='checkbox']")
      await checkbox.waitForExist()
      if (await checkbox.isSelected() !== enabled) {
        await checkbox.click()
      }
      return
    }

    throw new Error(`Layout column "${columnName}" was not found`)
  }

  async getTorrentTableColumns(): Promise<string[]> {
    const columns = await $$("#torrentTable thead th")
    const names: string[] = []
    for (const column of columns) {
      names.push((await column.getText()).trim())
    }
    return names
  }

  private async getGeneralSettingsCard(settingName: string) {
    const generalPage = $("#page-settings-general")
    await generalPage.waitForDisplayed()
    const card = $(`//*[@id='page-settings-general']//div[contains(@class, 'ui card')][.//*[contains(@class, 'header')][contains(., '${settingName}')]]`)
    await card.waitForDisplayed()
    return card
  }

  async getGeneralToggleState(settingName: string) {
    const card = await this.getGeneralSettingsCard(settingName)
    return await card.$("input[type='checkbox']").isSelected()
  }

  async setGeneralToggle(settingName: string, enabled: boolean) {
    const card = await this.getGeneralSettingsCard(settingName)
    const toggle = card.$("input[type='checkbox']")
    await toggle.waitForExist()
    if (await toggle.isSelected() !== enabled) {
      await toggle.click()
    }
  }

  async getGeneralDropdownValue(settingName: string) {
    const card = await this.getGeneralSettingsCard(settingName)
    const text = card.$(".ui.selection.dropdown .text")
    await text.waitForDisplayed()
    return (await text.getText()).trim()
  }

  async getGeneralDropdownOptions(settingName: string, minimumOptionCount = 1): Promise<string[]> {
    const card = await this.getGeneralSettingsCard(settingName)
    const dropdown = card.$(".ui.selection.dropdown")
    await dropdown.waitForClickable()
    await dropdown.click()

    await eventually(async () => (await dropdown.$$(".menu .item")).length)
      .satisfies(`be at least ${minimumOptionCount}`, (count) => count >= minimumOptionCount)

    const options = await dropdown.$$(".menu .item")
    const values: string[] = []
    for (const option of options) {
      values.push((await option.getText()).trim())
    }
    await dropdown.click()
    return values.filter(Boolean)
  }

  getThemeOptions(): string[] {
    return ["System", ...DECK_THEME_ORDER.map(theme => DECK_THEME_TITLES[theme])]
  }

  async selectGeneralDropdownValue(settingName: string, optionText: string) {
    const card = await this.getGeneralSettingsCard(settingName)
    const dropdown = card.$(".ui.selection.dropdown")
    await dropdown.waitForClickable()
    await dropdown.click()

    const option = dropdown.$(`.//div[contains(@class, 'menu')]//div[contains(@class, 'item') and normalize-space(.)='${optionText}']`)
    await option.waitForDisplayed()
    await option.click()
  }

  async getAppliedThemeHref() {
    const themeLink = $('head link[data-deck-base-theme][media="all"]')
    await themeLink.waitForExist()
    return await themeLink.getAttribute("href")
  }

  async getSettingsWatchDirectory() {
    const input = $("#settings-watch-directory")
    await input.waitForDisplayed()
    return await input.getValue()
  }

  async setSettingsWatchDirectory(watchDirectory: string) {
    const input = $("#settings-watch-directory")
    await input.waitForDisplayed()
    await input.clearValue()
    if (watchDirectory) {
      await input.setValue(watchDirectory)
    }
  }

  async clearSettingsWatchDirectory() {
    const clearButton = $("#page-settings-advanced [data-role='settings-watch-directory-clear']")
    await clearButton.waitForDisplayed()
    if (await clearButton.isEnabled()) {
      await clearButton.click()
    }
  }

  async setDefaultUploadOptions({ enabled, start, label }: { enabled: boolean, start?: boolean, label?: string }) {
    const toggle = $("#page-settings-advanced [data-role='settings-default-upload-options-toggle'] input")
    await toggle.waitForExist()
    if (await toggle.isSelected() !== enabled) {
      await toggle.click()
    }

    if (enabled && start !== undefined) {
      const form = $("#page-settings-advanced [data-role='settings-default-upload-options-form']")
      await form.waitForDisplayed()
      await this.setUploadToggle(form, "start-torrent", start)
    }

    if (enabled && label !== undefined) {
      const form = $("#page-settings-advanced [data-role='settings-default-upload-options-form']")
      await form.waitForDisplayed()

      const labelDropdown = form.$("#upload-options-label")
      await labelDropdown.waitForDisplayed()
      await labelDropdown.waitForClickable()
      await labelDropdown.click()

      const labelItem = labelDropdown.$(`div[data-label='${label}']`)
      await labelItem.waitForDisplayed()
      await labelItem.click()

      const selectedText = labelDropdown.$(".text")
      await eventually(() => selectedText.getText()).equals(label, { timeout: 5_000 })
    }
  }

  async addSettingsSavedLocation({ path, icon }: { path: string, icon: string }) {
    const addButton = $("#page-settings-advanced [data-role='settings-saved-location-add']")
    await addButton.waitForDisplayed()
    await addButton.waitForClickable()
    await addButton.click()

    const modal = $("#settingsSavedLocationModal")
    await waitForModalOpen(modal, this.timeout)

    const pathInput = modal.$("input[data-role='saved-location-path']")
    await pathInput.waitForDisplayed()
    await pathInput.clearValue()
    await pathInput.setValue(path)

    const iconButton = modal.$(`button[data-role='saved-location-icon-option'][data-icon='${icon}']`)
    await iconButton.waitForDisplayed()
    await iconButton.click()

    const saveButton = modal.$("button[data-role='saved-location-save']")
    await saveButton.waitForEnabled()
    await saveButton.click()
    await waitForModalClose(modal, this.timeout)
  }

  async addUploadModalSavedLocation({ path, icon }: { path: string, icon: string }) {
    const modal = await this.uploadTorrentModalVisible()
    const addButton = modal.$("button[data-role='upload-add-saved-location']")
    await addButton.waitForDisplayed()
    await addButton.waitForClickable()
    await addButton.click()

    const savedLocationModal = $("#uploadSavedLocationModal")
    await waitForModalOpen(savedLocationModal, this.timeout)

    const pathInput = savedLocationModal.$("input[data-role='saved-location-path']")
    await pathInput.waitForDisplayed()
    await pathInput.clearValue()
    await pathInput.setValue(path)

    const iconButton = savedLocationModal.$(`button[data-role='saved-location-icon-option'][data-icon='${icon}']`)
    await iconButton.waitForDisplayed()
    await iconButton.click()

    const saveButton = savedLocationModal.$("button[data-role='saved-location-save']")
    await saveButton.waitForEnabled()
    await saveButton.click()
    await waitForModalClose(savedLocationModal, this.timeout)
  }

  async getStoredServerName(serverIndex: number) {
    return await browser.execute((index) => {
      const injector = angular.element(document.body).injector()
      const settingsService = injector.get("settingsService")
      return settingsService.getAllSettingsCopy().servers[index]?.name || ""
    }, serverIndex)
  }
}
