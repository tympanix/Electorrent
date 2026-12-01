import { app, autoUpdater, dialog, shell, type BrowserWindow } from 'electron'
import fs from 'fs'
import path from 'path'
import request from '@cypress/request'
import semver from 'semver'

import { IPC_CHANNELS } from '@shared/ipc'
import * as electorrent from './electorrent'
import logger from './logger'
import { buildUpdateUrl } from './update-url'

const RELEASES_URL = 'https://github.com/tympanix/Electorrent/releases'
const ENDPOINT = 'https://electorrent.vercel.app/'
const UPDATE_CONNECTION_ERROR = 'Could not check version automatically. Please visit the website instead'
const version = app.getVersion()

let updateUrl: string | null = null
let mainWindow: BrowserWindow | null = null
let update: any = null
let downloadedUpdate: string | null = null
let pendingManualDownloadUrl: string | null = null
let verbose = false
let useSquirrel = false
let manualDownloadInProgress = false
let checkSequence = 0
let testFeedOrigin: string | null = null
let nativeUpdateReady = false
let nativeCheckInProgress = false

export function setWindow(window: BrowserWindow) {
    mainWindow = window
}

export function checkForUpdates(notifyVerbose: boolean) {
    verbose = notifyVerbose === true

    if (!updateUrl) {
        if (verbose) sendUpdateStatus({ type: 'error', message: 'Automatic updates are available in supported installed releases.' })
        return
    }
    if (process.env.SNAP) {
        if (verbose) sendUpdateStatus({ type: 'error', message: 'This installation is updated by the Snap package manager.' })
        return
    }
    if (useSquirrel) {
        if (nativeCheckInProgress) return
        nativeCheckInProgress = true
        nativeUpdateReady = false
        autoUpdater.checkForUpdates()
    } else {
        manualUpdater()
    }
}

export function initialise(initWindow: BrowserWindow, customUpdateUrl?: string) {
    setWindow(initWindow)
    updateUrl = app.isPackaged ? buildUpdateUrl(ENDPOINT, process.platform, version, process.arch) : null
    // The headless update tests serve their metadata and fixture from one loopback origin.
    if (customUpdateUrl && app.commandLine.hasSwitch('test')) {
        try {
            const feed = new URL(customUpdateUrl)
            if (['localhost', '127.0.0.1', '[::1]'].includes(feed.hostname) && ['http:', 'https:'].includes(feed.protocol)
                && !feed.username && !feed.password) {
                testFeedOrigin = feed.origin
                updateUrl = feed.href
            }
        } catch {
            logger.verbose('Ignoring invalid test update feed')
        }
    }
    useSquirrel = process.platform === 'win32' && !testFeedOrigin
    if (useSquirrel && updateUrl) {
        squirrelUpdater(updateUrl)
    } else if (updateUrl) {
        manualDownloader()
    }
}

export function manualQuitAndUpdate() {
    if (!downloadedUpdate) return
    const updatePath = downloadedUpdate

    if (process.platform === 'linux') {
        // AppImages are downloaded without the executable bit.
        try {
            fs.chmodSync(updatePath, 0o755)
        } catch (error) {
            logger.error('Could not make the AppImage executable', error)
            shell.showItemInFolder(updatePath)
            return
        }
    }
    void shell.openPath(updatePath).then(error => {
        if (error) {
            logger.error('Could not open downloaded update', error)
            shell.showItemInFolder(updatePath)
        } else {
            app.quit()
        }
    })
}

export function quitAndInstall() {
    if (useSquirrel && nativeUpdateReady) autoUpdater.quitAndInstall()
}

export function downloadUpdateAfterApproval() {
    if (!pendingManualDownloadUrl || manualDownloadInProgress || !mainWindow || mainWindow.isDestroyed()) return
    manualDownloadInProgress = true
    sendUpdateStatus({ type: 'downloading' })
    downloadUpdate(pendingManualDownloadUrl)
}

export function openUpdateFilePath() {
    if (!downloadedUpdate) return
    shell.showItemInFolder(downloadedUpdate)
}

function downloadUpdate(url: string) {
    if (!mainWindow || mainWindow.isDestroyed()) return
    try {
        mainWindow.webContents.downloadURL(url)
    } catch (error) {
        manualDownloadInProgress = false
        logger.error('Could not start update download', error)
        notifyConnectionError()
    }
}

function setProgressBar(value: number) {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setProgressBar(value)
}

function notifyUpdateDownloaded(filePath: string) {
    pendingManualDownloadUrl = null
    downloadedUpdate = filePath

    sendUpdateStatus({
        type: 'downloaded',
        data: {
            releaseNotes: update.notes,
            releaseName: update.name,
            releaseDate: update.pub_date,
            updateUrl: update.url,
            manual: true,
            installedVersion: version,
            latestVersion: update.name,
            downloaded: true,
        },
    })
}

function manualDownloader() {
    mainWindow?.webContents.session.on('will-download', (_event, item, contents) => {
        if (!manualDownloadInProgress || contents !== mainWindow?.webContents || !pendingManualDownloadUrl
            || !item.getURLChain().includes(pendingManualDownloadUrl)) return
        const totalBytes = item.getTotalBytes()
        const filename = testFeedOrigin ? item.getFilename() : path.basename(new URL(pendingManualDownloadUrl).pathname)
        const filePath = path.join(app.getPath('downloads'), filename)

        item.setSavePath(filePath)

        item.on('updated', () => {
            setProgressBar(totalBytes > 0 ? item.getReceivedBytes() / totalBytes : 2)
        })

        item.on('done', (_event, state) => {
            manualDownloadInProgress = false
            setProgressBar(-1)

            if (state === 'interrupted') {
                logger.error('The download update was interrupted', state)
                dialog.showErrorBox('Download error', `The download of ${item.getFilename()} was interrupted`)
                sendUpdateStatus({ type: 'error', message: 'The update download was interrupted. Check your connection and try again.' })
            }

            if (state === 'completed') {
                notifyUpdateDownloaded(item.getSavePath())
            } else if (state === 'cancelled') {
                sendUpdateStatus({ type: 'error', message: 'The update download was cancelled. Check for updates to try again.' })
            }
        })
    })
}

function validManualAsset(candidate: string, releaseVersion: string) {
    const url = new URL(candidate)
    if (testFeedOrigin) return url.origin === testFeedOrigin && !url.username && !url.password
    const prefix = `${RELEASES_URL}/download/v${releaseVersion}/Electorrent-${releaseVersion}`
    if (process.platform === 'linux') return candidate === `${prefix}.AppImage`
    if (process.platform === 'darwin') {
        return candidate === `${prefix}-universal.dmg`
            || (process.arch === 'arm64' && candidate === `${prefix}-arm64.dmg`)
    }
    return false
}

function manualUpdater() {
    if (!updateUrl || manualDownloadInProgress) return
    const sequence = ++checkSequence
    pendingManualDownloadUrl = null
    downloadedUpdate = null
    update = null
    notifyCheckingUpdate()

    request({ url: updateUrl, timeout: 15000 }, function(error: Error | null, response: { statusCode: number }, body: string) {
        if (sequence !== checkSequence) return
        if (error || !response) {
            logger.error('Manual updater error', error)
            notifyUpdateError()
            return
        }

        if (response.statusCode === 204) {
            logger.verbose('Manual no new update available', response.statusCode)
            notifyUpToDate()
            return
        }

        if (response.statusCode === 200) {
            logger.verbose('Manual updater found update', response.statusCode)

            try {
                const info = JSON.parse(body)
                const newVersion = semver.clean(info.name)
                if (!newVersion || typeof info.url !== 'string' || !validManualAsset(info.url, newVersion)) {
                    throw new Error('Invalid update metadata')
                }
                if (semver.gt(newVersion, version)) {
                    update = info
                    pendingManualDownloadUrl = info.url
                    notifyUpdateAvailable()
                } else {
                    notifyUpToDate(newVersion)
                }
            } catch (error) {
                logger.error('Manual updater invalid response', error)
                notifyUpdateError()
            }
            return
        }
        notifyUpdateError()
    })
}

function notify({ title = '', message = '', type = 'info' }) {
    const win = electorrent.getWindow()
    if (!win || win.isDestroyed()) return

    win.webContents.send(IPC_CHANNELS.notifications.push, {
        title,
        message,
        type,
    })
}

function sendUpdateStatus(payload: unknown) {
    if (!mainWindow || mainWindow.isDestroyed()) return
    const status = payload as { data?: Record<string, unknown> }
    mainWindow.webContents.send(IPC_CHANNELS.updates.status, {
        ...status,
        data: { installedVersion: version, ...status.data },
    })
}

function notifyUpdateError() {
    sendUpdateStatus({
        type: 'error',
        message: 'Could not update Electorrent. Please visit the website instead',
    })
    notify({
        title: 'Update Error',
        message: 'Could not update Electorrent. Please visit the website instead',
        type: 'negative',
    })
}

function notifyCheckingUpdate() {
    if (!verbose) return

    sendUpdateStatus({
        type: 'checking',
    })
    notify({
        title: 'Checking for update',
        message: 'Checking for new updates',
        type: 'info',
    })
}

function notifyUpdateAvailable() {
    sendUpdateStatus({
        type: 'available',
        data: {
            releaseNotes: update && update.notes,
            releaseName: update && update.name,
            releaseDate: update && update.pub_date,
            updateUrl: update && update.url,
            manual: true,
            installedVersion: version,
            latestVersion: update && update.name,
        },
    })
    notify({
        title: 'Update Available!',
        message: 'A newer version is available. Choose Download Update to install it.',
        type: 'info',
    })
}

function notifyUpToDate(latestVersion = version) {
    if (!verbose) return

    sendUpdateStatus({
        type: 'up-to-date',
        data: { latestVersion, updateUrl: RELEASES_URL },
    })
    notify({
        title: 'Up to date!',
        message: 'Your version of Electorrent is up to date',
        type: 'positive',
    })
}

function notifyConnectionError() {
    sendUpdateStatus({
        type: 'error',
        message: UPDATE_CONNECTION_ERROR,
    })
    notify({
        title: 'Update Error',
        message: UPDATE_CONNECTION_ERROR,
        type: 'negative',
    })
}

function squirrelUpdater(feed: string) {
    autoUpdater.setFeedURL({ url: feed })
    autoUpdater.on('error', (error: Error) => {
        nativeCheckInProgress = false
        nativeUpdateReady = false
        logger.error('Squirrel update failed', error)
        notifyConnectionError()
    })
    autoUpdater.on('checking-for-update', notifyCheckingUpdate)
    autoUpdater.on('update-not-available', () => {
        nativeCheckInProgress = false
        nativeUpdateReady = false
        notifyUpToDate()
    })
    // Squirrel starts downloading as soon as its feed reports an update.
    autoUpdater.on('update-available', () => sendUpdateStatus({ type: 'downloading' }))
    autoUpdater.on('update-downloaded', (_event, releaseNotes, releaseName, releaseDate, updateURL) => {
        nativeCheckInProgress = false
        nativeUpdateReady = true
        sendUpdateStatus({
            type: 'downloaded',
            data: { releaseNotes, releaseName, releaseDate, updateUrl: updateURL, latestVersion: releaseName, manual: false, downloaded: true },
        })
    })
}
