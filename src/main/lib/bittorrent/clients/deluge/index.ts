import request from "@cypress/request"

import type { BittorrentFilePriority, BittorrentFileSelection, BittorrentRenameTorrentEntryRequest, BittorrentServerConfig, BittorrentTorrentDetailsData, BittorrentTorrentDetailsFile, BittorrentTorrentDetailsTracker, BittorrentTorrentPeer, TorrentClientConnection } from "@shared/ipc-contract"
import {
    defer,
    HTTP_LOGIN_TIMEOUT,
    HTTP_REQUEST_TIMEOUT,
    serverUrl,
} from "@main/lib/bittorrent/helpers"
import type { BittorrentRuntime } from "@main/lib/bittorrent/types"
import type { TorrentActionItem } from "@shared/torrent-actions"

const DELUGE_TORRENT_FIELDS = [
    "auto_managed",
    "completed_time",
    "distributed_copies",
    "download_payload_rate",
    "eta",
    "is_auto_managed",
    "label",
    "max_connections",
    "max_download_speed",
    "max_upload_speed",
    "name",
    "num_files",
    "num_peers",
    "num_seeds",
    "progress",
    "queue",
    "ratio",
    "save_path",
    "seeds_peers_ratio",
    "seeding_time",
    "storage_mode",
    "stop_at_ratio",
    "stop_ratio",
    "state",
    "time_added",
    "total_done",
    "total_peers",
    "total_remaining",
    "total_seeds",
    "total_uploaded",
    "total_wanted",
    "tracker_host",
    "upload_payload_rate",
]

const DELUGE_TORRENT_DETAIL_FIELDS = [
    ...DELUGE_TORRENT_FIELDS,
    "active_time",
    "all_time_download",
    "comment",
    "creator",
    "finished_time",
    "is_finished",
    "is_seed",
    "last_seen_complete",
    "max_upload_slots",
    "message",
    "move_completed",
    "move_completed_path",
    "next_announce",
    "num_pieces",
    "owner",
    "piece_length",
    "prioritize_first_last",
    "prioritize_first_last_pieces",
    "private",
    "remove_at_ratio",
    "seed_mode",
    "seeding_time",
    "sequential_download",
    "shared",
    "super_seeding",
    "seed_rank",
    "time_since_download",
    "time_since_transfer",
    "time_since_upload",
    "total_payload_download",
    "total_payload_upload",
    "tracker",
    "tracker_status",
]

const DELUGE_TORRENT_FILES_FIELDS = ["files", "file_progress", "file_priorities"]
const DELUGE_FILE_PRIORITIES: readonly BittorrentFilePriority[] = Object.freeze([
    { id: "skip", label: "Skip", value: 0, wanted: false },
    { id: "low", label: "Low", value: 1, wanted: true },
    { id: "normal", label: "Normal", value: 4, wanted: true },
    { id: "high", label: "High", value: 7, wanted: true },
])
const LEGACY_DELUGE_FILE_PRIORITIES: readonly BittorrentFilePriority[] = Object.freeze([
    { id: "skip", label: "Skip", value: 0, wanted: false },
    { id: "normal", label: "Normal", value: 1, wanted: true },
    { id: "high", label: "High", value: 5, wanted: true },
    { id: "highest", label: "Highest", value: 7, wanted: true },
])
const DELUGE_PRIORITY_GROUPS = [0, 1, 1, 1, 4, 7, 7, 7]
const LEGACY_DELUGE_PRIORITY_GROUPS = [0, 1, 5, 5, 5, 5, 5, 7]

export class DelugeRuntime implements BittorrentRuntime {
    readonly actions: TorrentActionItem[] = [
        { role: "start", label: "Start", action: "resume", icon: "play" },
        { role: "stop", label: "Pause", action: "pause", icon: "pause" },
        { role: "details", label: "Details", icon: "info circle" },
        { role: "verify", label: "Verify", action: "verify", icon: "checkmark" },
        { label: "Move Queue Up", action: "queueUp", icon: "arrow up" },
        { label: "Move Queue Down", action: "queueDown", icon: "arrow down" },
        { label: "Queue Top", action: "queueTop", icon: "chevron circle up" },
        { label: "Queue Bottom", action: "queueBottom", icon: "chevron circle down" },
        { role: "set-speed-limits", label: "Set Speed Limits", icon: "dashboard" },
        { role: "set-ratio", label: "Set Ratio", icon: "percent" },
        { role: "remove", label: "Remove", action: "remove", icon: "remove" },
        { label: "Remove and delete", action: "removeAndDelete", icon: "trash", role: "delete", deletesLocalData: true },
    ]
    private url(server: BittorrentServerConfig, endpoint?: string) {
        return serverUrl(server, endpoint)
    }

    private requestId = 0

    private rpcUrl = ""

    private requestOptions: Record<string, any> = {}

    private acceptSessionCookies(response: any) {
        const serverTime = Date.parse(response?.headers?.date)
        const skew = Date.now() - serverTime
        const headers = response?.headers?.["set-cookie"]
        const jar = this.requestOptions.jar
        if (!Number.isFinite(skew) || Math.abs(skew) < 60_000 || !Array.isArray(headers) || !jar) return

        // Deluge sends an absolute Expires date. Interpret its lifetime using the
        // server's Date header so a fast local clock does not discard a new login.
        for (const header of headers) {
            const cookie = request.cookie(header)
            if (!cookie || cookie.maxAge != null || !(cookie.expires instanceof Date)) continue
            cookie.expires = new Date(cookie.expires.getTime() + skew)
            jar.setCookie(cookie, this.rpcUrl, { ignoreError: true })
        }
    }

    private supportsLabels = false
    private legacyPriorityScale = false

    private lastLabels: string[] = []

    private downloadLocation: string | null = null

    private get filePriorities() {
        return this.legacyPriorityScale ? LEGACY_DELUGE_FILE_PRIORITIES : DELUGE_FILE_PRIORITIES
    }

    private get normalFilePriority() {
        return this.legacyPriorityScale ? 1 : 4
    }

    private getUploadOptions(options?: Record<string, any>) {
        if (!options) {
            return {}
        }

        const fileSelection = Array.isArray(options.fileSelection)
            ? options.fileSelection as BittorrentFileSelection[]
            : []
        const filePriorities = fileSelection.length > 0
            ? fileSelection.reduce<number[]>((priorities, file) => {
                priorities[file.index] = file.wanted ? this.normalFilePriority : 0
                return priorities
            }, [])
            : undefined

        return Object.fromEntries(
            Object.entries({
                download_location: options.saveLocation || undefined,
                add_paused: options.startTorrent === undefined ? undefined : !options.startTorrent,
                max_connections: options.peerLimit,
                max_download_speed: options.downloadSpeedLimit,
                max_upload_speed: options.uploadSpeedLimit,
                prioritize_first_last_pieces: options.firstAndLastPiecePrio,
                label: options.category,
                file_priorities: filePriorities,
            }).filter(([, value]) => value !== undefined && value !== null),
        )
    }

    private rpc(method: string, params: any[], cb: (err: any, value?: any) => void, timeout = HTTP_REQUEST_TIMEOUT) {
        request({
            ...this.requestOptions,
            timeout,
            method: "POST",
            json: true,
            gzip: true,
            url: this.rpcUrl,
            body: {
                method,
                params,
                id: this.requestId++,
            },
        }, (err: any, res: any, body: any) => {
            if (err) {
                cb(err)
                return
            }

            this.acceptSessionCookies(res)

            if (!res || res.statusCode !== 200) {
                cb(new Error("Invalid response from deluge API"))
                return
            }

            if (!body || typeof body !== "object" || Array.isArray(body)) {
                cb(new Error("Invalid response from deluge API"))
                return
            }

            if (body.error) {
                const message = body.error.message || "Deluge API request failed"
                cb(Object.assign(new Error(message), {
                    code: /not authenticated/i.test(message) ? "DELUGE_SESSION_EXPIRED" : "DELUGE_RPC_ERROR",
                    method,
                }))
                return
            }

            if (!Object.prototype.hasOwnProperty.call(body, "result")) {
                cb(new Error("Invalid response from deluge API"))
                return
            }

            cb(null, body?.result)
        })
    }

    private async addUploadedTorrent(path: string, config: Record<string, any>): Promise<string> {
        const options: Record<string, any> = {
            file_priorities: [],
            add_paused: false,
            pre_allocate_storage: false,
            max_connections: -1,
            max_download_speed: -1,
            max_upload_slots: -1,
            max_upload_speed: -1,
            prioritize_first_last_pieces: false,
            ...config,
        }
        delete options.label

        const result = await defer<unknown>((done) => this.rpc("web.add_torrents", [[{ path, options }]], done))
        const added = Array.isArray(result) && result.length === 1 ? result[0] : null
        if (Array.isArray(added) && added[0] === true && typeof added[1] === "string" && added[1].trim()) {
            return added[1]
        }
        const reason = Array.isArray(added) && added[0] === false && typeof added[1] === "string" && added[1].trim()
        throw new Error(reason || "Deluge did not confirm the add. The torrent may already exist or its metadata may be invalid.")
    }

    private async applyUploadedTorrentLabel(hash: string | undefined, label?: string) {
        if (!label) {
            return
        }

        if (!hash) {
            throw new Error("Unable to determine the uploaded torrent hash")
        }

        await this.setLabel([hash], label)
    }

    private isMagnetUrl(uri: string) {
        return uri.toLowerCase().startsWith("magnet:?")
    }

    private async getCoreConfigValues(keys: string[]) {
        return defer<Record<string, any>>((done) => this.rpc("core.get_config_values", [keys], done))
    }

    private async resolveMagnetConfig(config?: Record<string, any>) {
        if (config?.download_location) {
            return config
        }

        const coreConfig = await this.getCoreConfigValues(["download_location"])
        if (!coreConfig?.download_location) {
            throw new Error("Missing download location in Deluge core config")
        }

        return {
            download_location: coreConfig.download_location,
            ...config,
        }
    }

    private async getHosts() {
        return defer<any[]>((done) => this.rpc("web.get_hosts", [], done))
    }

    async connect(server: BittorrentServerConfig): Promise<TorrentClientConnection> {
        this.rpcUrl = this.url(server, "json")
        this.requestId = 0
        this.requestOptions = {
            timeout: HTTP_REQUEST_TIMEOUT,
            ca: server.certificateData,
            strictSSL: server.tlsSecurity !== "insecure",
            jar: request.jar(),
        }

        const authenticated = await defer<boolean>((done) => this.rpc("auth.login", [server.password], done, HTTP_LOGIN_TIMEOUT))
        if (!authenticated) {
            throw new Error("Invalid credentials")
        }

        const hosts = await this.getHosts()
        const hostId = hosts[0]?.[0]
        if (!hostId) {
            throw new Error("Deluge did not return any hosts")
        }

        const methods = await defer<string[]>((done) => this.rpc("web.connect", [hostId], done))
        const hostStatus = await defer<string[]>((done) => this.rpc("web.get_host_status", [hostId], done))
        const version = hostStatus?.[hostStatus.length - 1]
        if (typeof version !== "string" || !version.trim()) {
            throw new Error("Deluge did not return its version")
        }
        this.legacyPriorityScale = version.trim().startsWith("1.")

        try {
            const enabledPlugins = await defer<string[]>((done) => this.rpc("core.get_enabled_plugins", [], done))
            this.supportsLabels = Array.isArray(enabledPlugins) && enabledPlugins.includes("Label")
        } catch {
            this.supportsLabels = false
        }

        const coreConfig = await this.getCoreConfigValues(["download_location"])
        this.downloadLocation = typeof coreConfig?.download_location === "string" && coreConfig.download_location.trim()
            ? coreConfig.download_location
            : null

        return {
            version: version.trim(),
            features: {
                magnetLinks: Array.isArray(methods) && methods.includes("core.add_torrent_magnet"),
                labels: this.supportsLabels,
                uploadFileSelection: true,
                filePriorities: this.filePriorities,
                renameTorrentEntries: true,
                torrentDetails: true,
                torrentPeers: true,
                torrentTrackers: true,
                torrentTrackerManagement: true,
                speedLimits: true,
                ratioLimits: true,
                freeDiskSpace: true,
                uploadOptions: {
                    saveLocation: true,
                    category: this.supportsLabels,
                    startTorrent: true,
                    peerLimit: true,
                    firstAndLastPiecePrio: true,
                    downloadSpeedLimit: true,
                    uploadSpeedLimit: true,
                },
            },
        }
    }

    async getSnapshot(): Promise<any> {
        const fields = this.supportsLabels
            ? DELUGE_TORRENT_FIELDS
            : DELUGE_TORRENT_FIELDS.filter((field) => field !== "label")
        const [snapshot, labels, freeDiskSpace] = await Promise.all([
            defer<Record<string, any>>((done) => this.rpc("web.update_ui", [fields, {}], done)),
            this.getSnapshotLabels(),
            this.getFreeDiskSpace().catch(() => null),
        ])

        if (snapshot?.connected === false) {
            throw new Error("Deluge Web is disconnected from its daemon")
        }
        if (!snapshot || typeof snapshot.torrents !== "object" || snapshot.torrents === null || Array.isArray(snapshot.torrents)) {
            throw new Error("Invalid torrent snapshot from Deluge")
        }

        return {
            ...snapshot,
            labels,
            freeDiskSpace,
        }
    }

    private async getSnapshotLabels(): Promise<string[]> {
        if (!this.supportsLabels) return []
        // The torrent snapshot is authoritative for connection health. Transient
        // plugin failures should not remove the user's labels or reconnect Web.
        const labels = await defer<string[]>((done) => this.rpc("label.get_labels", [], done, 5000))
            .catch(() => null)
        if (Array.isArray(labels)) this.lastLabels = labels.filter(label => typeof label === "string")
        return this.lastLabels
    }

    private async getFreeDiskSpace(): Promise<number | null> {
        if (!this.downloadLocation) {
            return null
        }

        const value = await defer<number | string | null>((done) => this.rpc("core.get_free_space", [this.downloadLocation], done, 5000))
        if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null
        const numeric = typeof value === "number" ? value : Number(value)
        return Number.isFinite(numeric) && numeric >= 0 ? numeric : null
    }

    async getTorrentDetails(hash: string): Promise<BittorrentTorrentDetailsData> {
        const details = await defer<Record<string, any>>((done) => this.rpc("web.get_torrent_status", [hash, DELUGE_TORRENT_DETAIL_FIELDS], done))
        return {
            info: {
                hash,
                savePath: details.save_path ?? null,
                pieceSize: details.piece_length ?? null,
                totalDownloaded: details.total_done ?? null,
                totalUploaded: details.total_uploaded ?? null,
                uploadLimit: details.max_upload_speed ?? null,
                downloadLimit: details.max_download_speed ?? null,
                timeElapsed: details.active_time ?? null,
                seedingTime: details.seeding_time ?? null,
                connectionsLimit: details.max_connections ?? null,
                shareRatio: details.ratio ?? null,
                ratioLimit: details.stop_at_ratio ? (details.stop_ratio ?? null) : null,
                additionDate: details.time_added ?? null,
                completionDate: details.completed_time ?? null,
                downloadSpeed: details.download_payload_rate ?? null,
                eta: details.eta ?? null,
                lastSeen: details.last_seen_complete ?? null,
                peers: details.num_peers ?? null,
                peersTotal: details.total_peers ?? null,
                piecesTotal: details.num_pieces ?? null,
                seeds: details.num_seeds ?? null,
                seedsTotal: details.total_seeds ?? null,
                totalSize: details.total_wanted ?? null,
                uploadSpeed: details.upload_payload_rate ?? null,
                trackerHost: details.tracker_host ?? null,
                distributedCopies: details.distributed_copies ?? null,
                owner: details.owner ?? null,
                superSeeding: details.super_seeding ?? null,
                seedRank: details.seed_rank ?? null,
                message: details.message ?? null,
                timeSinceTransfer: details.time_since_transfer ?? null,
                allTimeDownloaded: details.all_time_download ?? null,
                payloadDownloaded: details.total_payload_download ?? null,
                payloadUploaded: details.total_payload_upload ?? null,
                totalRemaining: details.total_remaining ?? null,
                finishedTime: details.finished_time ?? null,
                storageMode: details.storage_mode ?? null,
                autoManaged: details.is_auto_managed ?? details.auto_managed ?? null,
                finished: details.is_finished ?? null,
                seed: details.is_seed ?? null,
                maxUploadSlots: details.max_upload_slots ?? null,
                moveCompleted: details.move_completed ?? null,
                moveCompletedPath: details.move_completed_path ?? null,
                nextAnnounce: details.next_announce ?? null,
                prioritizeFirstLast: details.prioritize_first_last ?? details.prioritize_first_last_pieces ?? null,
                sequentialDownload: details.sequential_download ?? null,
                shared: details.shared ?? null,
                removeAtRatio: details.remove_at_ratio ?? null,
                seedMode: details.seed_mode ?? null,
                private: details.private ?? null,
                numFiles: details.num_files ?? null,
                tracker: details.tracker ?? null,
                trackerStatus: details.tracker_status ?? null,
                comment: details.comment ?? null,
                creator: details.creator ?? null,
                timeSinceDownload: details.time_since_download ?? null,
                timeSinceUpload: details.time_since_upload ?? null,
            },
        }
    }

    async getTorrentFiles(hash: string): Promise<BittorrentTorrentDetailsFile[]> {
        const details = await this.getTorrentFileStatus(hash)
        const files = Array.isArray(details.files) ? details.files : []
        const fileProgress = Array.isArray(details.file_progress) ? details.file_progress : []
        const filePriorities = Array.isArray(details.file_priorities) ? details.file_priorities : []
        const groups = this.legacyPriorityScale ? LEGACY_DELUGE_PRIORITY_GROUPS : DELUGE_PRIORITY_GROUPS

        return files.map((file: any, position: number) => {
            const index = file.index == null ? position : Number(file.index)
            const rawPriority = filePriorities[index] != null ? Number(filePriorities[index]) : undefined
            const priority = rawPriority === undefined ? undefined : groups[rawPriority] ?? rawPriority
            return {
                index,
                path: file.path || "",
                name: (file.path || "").split(/[/\\]/).pop() || "",
                size: typeof file.size === "number" ? file.size : (parseInt(String(file.size), 10) || 0),
                progress: Math.max(0, Math.min(1, Number(fileProgress[index]) || 0)),
                priority,
                wanted: priority !== 0,
            }
        })
    }

    private getTorrentFileStatus(hash: string) {
        return defer<Record<string, any>>((done) => this.rpc("web.get_torrent_status", [hash, DELUGE_TORRENT_FILES_FIELDS], done))
    }

    async setTorrentFilePriority(hash: string, fileIndexes: number[], priorityId: string): Promise<void> {
        const priority = this.filePriorities.find((item) => item.id === priorityId)
        if (!priority) throw new Error(`Unsupported Deluge file priority: ${priorityId}`)
        if (!fileIndexes.length) return

        const details = await this.getTorrentFileStatus(hash)
        const files = Array.isArray(details.files) ? details.files : []
        const priorities: number[] = Array.isArray(details.file_priorities) && details.file_priorities.length
            ? [...details.file_priorities] : files.map(() => this.normalFilePriority)
        fileIndexes.forEach((index) => {
            if (Number.isInteger(index) && index >= 0 && index < priorities.length) priorities[index] = priority.value
        })
        const result = await defer<unknown>((done) => this.rpc("core.set_torrent_options", [[hash], { file_priorities: priorities }], done))
        if (result === false) throw new Error("Deluge declined the file priority change")
    }

    async renameTorrentEntry({ id, path, name, index }: BittorrentRenameTorrentEntryRequest): Promise<void> {
        if (!name || /^\.+$/.test(name) || /[/\\]/.test(name) || [...name].some(char => char.charCodeAt(0) < 32)) {
            throw new Error("Enter a name without folder separators or control characters")
        }
        if (index !== undefined && (!Number.isInteger(index) || index < 0)) throw new Error("Invalid torrent file index")
        const source = path.replace(/\\/g, "/").replace(/\/+$/, "")
        if (source.split("/").some(part => !part || part === "." || part === "..")) throw new Error("Invalid file or folder path")
        const destination = source.slice(0, source.lastIndexOf("/") + 1) + name
        const files = await this.getTorrentFiles(id)
        const expected = new Map<number, string>()
        for (const file of files) {
            const current = file.path.replace(/\\/g, "/")
            if (index === undefined ? current.startsWith(source + "/") : index === file.index && current === source) {
                expected.set(file.index, destination + current.slice(source.length))
            }
        }
        if (!expected.size) throw new Error("The file or folder has moved. Refresh and try again.")
        if (source === destination) return
        const destinationKey = destination.toLowerCase()
        if (files.some(file => {
            const current = file.path.replace(/\\/g, "/").toLowerCase()
            return !expected.has(file.index) && (current === destinationKey || current.startsWith(destinationKey + "/"))
        })) throw new Error("A file or folder with that name already exists")

        const result = index === undefined
            ? await defer<unknown>(done => this.rpc("core.rename_folder", [id, source + "/", destination + "/"], done))
            : await defer<unknown>(done => this.rpc("core.rename_files", [id, [[index, destination]]], done))
        if (result === false) throw new Error("Deluge declined the rename")

        for (let attempt = 0; attempt < 10; attempt++) {
            if (attempt > 0) await new Promise<void>(resolve => setTimeout(resolve, 300))
            const current = await this.getTorrentFiles(id)
            const confirmed = current.filter(file => expected.get(file.index) === file.path.replace(/\\/g, "/"))
            if (confirmed.length === expected.size) return
        }
        throw new Error("Deluge has not confirmed the new name yet")
    }

    async getTorrentPeers(hash: string): Promise<BittorrentTorrentPeer[]> {
        const details = await defer<Record<string, any>>((done) => this.rpc("web.get_torrent_status", [hash, ["peers"]], done))
        return (Array.isArray(details.peers) ? details.peers : []).map((peer: any) => ({
            ip: typeof peer.ip === "string" ? peer.ip : "",
            port: Number(peer.port) || undefined,
            client: typeof peer.client === "string" ? peer.client : "",
            progress: Number(peer.progress) || (peer.seed ? 1 : 0),
            downloadSpeed: Number(peer.down_speed) || 0,
            uploadSpeed: Number(peer.up_speed) || 0,
            country: typeof peer.country === "string" ? peer.country : undefined,
        }))
    }

    async getTorrentTrackers(hash: string): Promise<BittorrentTorrentDetailsTracker[]> {
        const details = await defer<Record<string, any>>((done) => this.rpc("web.get_torrent_status", [hash, ["trackers", "tracker_status"]], done))
        const status = typeof details.tracker_status === "string" ? details.tracker_status : undefined
        return (Array.isArray(details.trackers) ? details.trackers : []).flatMap((tracker: any) => {
            if (typeof tracker?.url !== "string") {
                return []
            }
            return [{
                url: tracker.url,
                tier: tracker.tier != null && Number.isFinite(Number(tracker.tier)) ? Number(tracker.tier) : undefined,
                status,
            }]
        })
    }

    async addTorrentTracker(hash: string, url: string): Promise<void> {
        const trackers = await this.getTorrentTrackers(hash)
        await this.setTorrentTrackers(hash, [...trackers, { url, tier: this.nextTrackerTier(trackers) }])
    }

    async editTorrentTracker(hash: string, url: string, newUrl: string): Promise<void> {
        const trackers = await this.getTorrentTrackers(hash)
        let found = false
        const changed = trackers.map((tracker) => {
            if (tracker.url !== url) return tracker
            found = true
            return { ...tracker, url: newUrl }
        })
        if (!found) throw new Error("Deluge tracker was not found")
        await this.setTorrentTrackers(hash, changed)
    }

    async removeTorrentTracker(hash: string, url: string): Promise<void> {
        const trackers = await this.getTorrentTrackers(hash)
        const changed = trackers.filter((tracker) => tracker.url !== url)
        if (changed.length === trackers.length) throw new Error("Deluge tracker was not found")
        await this.setTorrentTrackers(hash, changed)
    }

    private setTorrentTrackers(hash: string, trackers: BittorrentTorrentDetailsTracker[]): Promise<void> {
        const values = trackers.map((tracker, index) => ({
            url: tracker.url,
            tier: typeof tracker.tier === "number" ? tracker.tier : index,
        }))
        return defer((done) => this.rpc("core.set_torrent_trackers", [hash, values], done))
    }

    private nextTrackerTier(trackers: BittorrentTorrentDetailsTracker[]): number {
        return trackers.reduce((max, tracker) => Math.max(max, Number(tracker.tier) || 0), -1) + 1
    }

    async addTorrentUrl(uri: string, options?: Record<string, any>): Promise<void> {
        const uploadOptions = this.getUploadOptions(options)

        if (this.isMagnetUrl(uri)) {
            const magnetOptions = await this.resolveMagnetConfig(uploadOptions)
            const hash = await this.addUploadedTorrent(uri, magnetOptions)
            await this.applyUploadedTorrentLabel(hash, magnetOptions.label)
            return
        }

        const uploadPath = await defer<string>((done) => this.rpc("web.download_torrent_from_url", [uri, ""], done))
        const hash = await this.addUploadedTorrent(uploadPath, uploadOptions)
        await this.applyUploadedTorrentLabel(hash, uploadOptions.label)
    }

    async uploadTorrent(buffer: Uint8Array, filename: string, options?: Record<string, any>): Promise<void> {
        const uploadOptions = this.getUploadOptions(options)
        const { label, ...torrentOptions } = uploadOptions
        // Use the same authenticated JSON endpoint as every other core action.
        // A reverse proxy may expose /json without forwarding Deluge's /upload.
        const hash = await defer<string>((done) => this.rpc("core.add_torrent_file", [
            filename || "upload.torrent", Buffer.from(buffer).toString("base64"), torrentOptions,
        ], done))
        if (typeof hash !== "string" || !hash.trim()) {
            throw new Error("Deluge did not add the torrent. It may already exist or the torrent file may be invalid.")
        }
        await this.applyUploadedTorrentLabel(hash, label)
    }

    resume(hashes: string[]): Promise<void> {
        return defer((done) => this.rpc("core.resume_torrent", [hashes], done))
    }

    pause(hashes: string[]): Promise<void> {
        return defer((done) => this.rpc("core.pause_torrent", [hashes], done))
    }

    verify(hashes: string[]): Promise<void> {
        return defer((done) => this.rpc("core.force_recheck", [hashes], done))
    }

    remove(hashes: string[]): Promise<void> {
        return this.removeTorrents(hashes, false)
    }

    removeAndDelete(hashes: string[]): Promise<void> {
        return this.removeTorrents(hashes, true)
    }

    private async removeTorrents(hashes: string[], deleteData: boolean): Promise<void> {
        await Promise.all(hashes.map(async (hash) => {
            const removed = await defer((done) => this.rpc("core.remove_torrent", [hash, deleteData], done))
            // An acknowledged RPC can still report that this torrent was not
            // removed. Reject the action so its caller reports that failure.
            if (removed !== true) {
                throw new Error(`Deluge did not remove torrent ${hash}. The torrent may already be missing or the server refused removal.`)
            }
        }))
    }

    queueUp(hashes: string[]): Promise<void> {
        return defer((done) => this.rpc("core.queue_up", [hashes], done))
    }

    queueDown(hashes: string[]): Promise<void> {
        return defer((done) => this.rpc("core.queue_down", [hashes], done))
    }

    queueTop(hashes: string[]): Promise<void> {
        return defer((done) => this.rpc("core.queue_top", [hashes], done))
    }

    queueBottom(hashes: string[]): Promise<void> {
        return defer((done) => this.rpc("core.queue_bottom", [hashes], done))
    }

    async setLabel(hashes: string[], label: string, create?: boolean): Promise<void> {
        if (!this.supportsLabels) {
            throw new Error("Deluge labels require the Label plugin to be enabled")
        }

        if (create === true) {
            await defer((done) => this.rpc("label.add", [label], done))
        }

        await Promise.all(hashes.map((hash) => defer((done) => this.rpc("label.set_torrent", [hash, label], done))))
    }

    setSpeedLimits(hashes: string[], options: Record<string, any>): Promise<void> {
        const torrentOptions: Record<string, number> = {}
        if (options.downloadSpeedLimit !== undefined) {
            torrentOptions.max_download_speed = options.downloadSpeedLimit > 0 ? Number(options.downloadSpeedLimit) : -1
        }
        if (options.uploadSpeedLimit !== undefined) {
            torrentOptions.max_upload_speed = options.uploadSpeedLimit > 0 ? Number(options.uploadSpeedLimit) : -1
        }

        return defer((done) => this.rpc("core.set_torrent_options", [hashes, torrentOptions], done)).then(() => undefined)
    }

    async setRatioLimit(hashes: string[], options: Record<string, any>): Promise<void> {
        const torrentOptions = {
            stop_at_ratio: true,
            stop_ratio: Number(options.ratioLimit),
        }

        return defer((done) => this.rpc("core.set_torrent_options", [hashes, torrentOptions], done)).then(() => undefined)
    }
}
