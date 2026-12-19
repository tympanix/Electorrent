import type {
    BittorrentFilePriority,
    BittorrentFileSelection,
    BittorrentServerConfig,
    BittorrentTorrentDetailsData,
    BittorrentTorrentDetailsFile,
    BittorrentTorrentPeer,
    BittorrentTorrentDetailsTracker,
    TorrentClientConnection,
} from "@shared/ipc-contract"
import type { BittorrentRuntime } from "@main/lib/bittorrent/types"
import type { TorrentActionItem } from "@shared/torrent-actions"
import parseTorrent from "parse-torrent"

const PRIORITY_SKIP = 0
const PRIORITY_NORMAL = 1
const MOCK_FILE_PRIORITIES: readonly BittorrentFilePriority[] = Object.freeze([
    { id: "skip", label: "Skip", value: 0, wanted: false },
    { id: "normal", label: "Normal", value: 1, wanted: true },
    { id: "high", label: "High", value: 6, wanted: true },
    { id: "maximum", label: "Maximum", value: 7, wanted: true },
])

interface MockTorrent {
    added_on: number
    category: string
    completion_on?: number
    dl_speed: number
    eta: number
    name: string
    num_complete: number
    num_incomplete: number
    num_leechs: number
    num_seeds: number
    priority: number
    progress: number
    ratio: number
    ratio_limit?: number
    save_path: string
    seq_dl: boolean
    size: number
    state: string
    total_downloaded: number
    total_size: number
    total_uploaded: number
    up_speed: number
}

interface MockTorrentFile {
    index: number
    name: string
    size: number
    progress: number
    availability: number
    priority: number
    is_seed: boolean
}

interface MockRuntimeStore {
    torrents: Map<string, MockTorrent>
    files: Map<string, MockTorrentFile[]>
    trackers: Map<string, BittorrentTorrentDetailsTracker[]>
    removedHashes: string[]
    /** Test hook: artificial latency for snapshot requests, emulating a slow server. */
    snapshotDelayMs: number
}

type MockTorrentInput = Partial<MockTorrent> & {
    hash?: string
    files?: MockTorrentFile[]
    trackers?: BittorrentTorrentDetailsTracker[]
}

export class MockBittorrentRuntime implements BittorrentRuntime {
    readonly actions: TorrentActionItem[] = [
        { role: "start", label: "Start", action: "resume", icon: "play" },
        { role: "stop", label: "Pause", action: "pause", icon: "pause" },
        { role: "details", label: "Details", icon: "info circle" },
        { role: "verify", label: "Recheck", action: "recheck", icon: "checkmark" },
        { label: "Queue", menu: [
            { label: "Move Up Queue", action: "increasePrio", icon: "arrow up" },
            { label: "Move Queue Down", action: "decreasePrio", icon: "arrow down" },
            { label: "Queue Top", action: "topPrio", icon: "chevron circle up" },
            { label: "Queue Bottom", action: "bottomPrio", icon: "chevron circle down" },
        ] },
        { label: "Sequential Download", action: "toggleSequentialDownload", checkProperty: "sequentialDownload" },
        { role: "set-location", label: "Set Location", icon: "folder open" },
        { role: "set-label", label: "Set Label", icon: "tag" },
        { role: "set-speed-limits", label: "Set Speed Limits", icon: "dashboard" },
        { role: "set-ratio", label: "Set Ratio", icon: "percent" },
        { role: "remove", label: "Remove", action: "delete", icon: "remove" },
        { label: "Remove And Delete", action: "deleteAndRemove", icon: "trash", role: "delete" },
        { label: "Debug", menu: [
            {
                label: "Generate 100 Mock Torrents",
                action: "generateMockedTorrents",
                icon: "bug",
                requiresTorrentSelection: false,
            },
        ] },
    ]
    private static stores = new Map<string, MockRuntimeStore>()

    private connected = false
    private store?: MockRuntimeStore

    async connect(server: BittorrentServerConfig): Promise<TorrentClientConnection> {
        const key = this.getServerKey(server)
        let store = MockBittorrentRuntime.stores.get(key)
        if (!store) {
            store = {
                torrents: new Map<string, MockTorrent>(),
                files: new Map<string, MockTorrentFile[]>(),
                trackers: new Map<string, BittorrentTorrentDetailsTracker[]>(),
                removedHashes: [],
                snapshotDelayMs: 0,
            }
            MockBittorrentRuntime.stores.set(key, store)
        }

        this.store = store
        this.connected = true

        return {
            version: "1.0.0",
            features: {
                magnetLinks: true,
                labels: true,
                fileSelection: true,
                filePriorities: MOCK_FILE_PRIORITIES,
                uploadFileSelection: true,
                setLocation: true,
                torrentDetails: true,
                torrentPeers: true,
                torrentTrackers: true,
                torrentTrackerManagement: true,
                ratioLimits: true,
                freeDiskSpace: true,
                uploadOptions: {
                    saveLocation: true,
                    renameTorrent: true,
                    category: true,
                    startTorrent: true,
                    skipCheck: true,
                    sequentialDownload: true,
                    firstAndLastPiecePrio: true,
                    downloadSpeedLimit: true,
                    uploadSpeedLimit: true,
                },
            },
        }
    }

    async disconnect(): Promise<void> {
        this.connected = false
    }

    async getSnapshot(fullUpdate?: boolean): Promise<any> {
        this.assertConnected()
        const delay = this.store!.snapshotDelayMs
        if (delay > 0) {
            await new Promise((resolve) => setTimeout(resolve, delay))
            this.assertConnected()
        }
        const torrents = Object.fromEntries(this.torrents.entries())
        const removed = this.removedHashes.splice(0)

        return {
            categories: this.getCategories(),
            full_update: fullUpdate !== false,
            server_state: {
                free_space_on_disk: 500 * 1024 * 1024 * 1024,
            },
            torrents,
            torrents_removed: removed,
        }
    }

    async addTorrentUrl(uri: string, options?: Record<string, any>): Promise<void> {
        this.assertConnected()
        try {
            const parsed = parseTorrent(uri)
            await this.addTorrent(options?.renameTorrent || parsed.name || uri.replace(/^magnet:\?xt=urn:btih:/, "Mock Magnet "), {
                hash: parsed.infoHash,
                files: this.createFilesFromUploadSelection(options?.fileSelection),
                trackers: this.createTrackersFromTorrentMetadata(parsed),
            })
        } catch {
            await this.addTorrent(options?.renameTorrent || uri.replace(/^magnet:\?xt=urn:btih:/, "Mock Magnet "), {
                files: this.createFilesFromUploadSelection(options?.fileSelection),
            })
        }
    }

    async uploadTorrent(buffer: Uint8Array, filename: string, options?: Record<string, any>): Promise<void> {
        this.assertConnected()
        const parsed = parseTorrent(Buffer.from(buffer))
        const parsedFiles = "files" in parsed && Array.isArray(parsed.files) ? parsed.files : undefined
        await this.addTorrent(options?.renameTorrent || parsed.name || filename.replace(/\.torrent$/i, ""), {
            hash: parsed.infoHash,
            files: this.createFilesFromUploadSelection(options?.fileSelection)
                || this.createFilesFromTorrentMetadata(parsedFiles),
            trackers: this.createTrackersFromTorrentMetadata(parsed),
        })
    }

    async addMockedTorrent(_hashes: string[], input: MockTorrentInput = {}): Promise<string> {
        this.assertConnected()

        const index = this.torrents.size + 1
        const hash = input.hash || this.createHash(index)
        const progress = input.progress ?? 0
        const size = input.size ?? 1024 * 1024 * 1024
        const name = input.name || `Mock Torrent ${index.toString().padStart(3, "0")}`
        const addedOn = input.added_on ?? (1_700_000_000 + index)

        this.torrents.set(hash, {
            added_on: addedOn,
            category: input.category ?? `mock-label-${index % 5}`,
            completion_on: input.completion_on ?? (progress === 1 ? addedOn + 3600 : undefined),
            dl_speed: input.dl_speed ?? (progress === 1 ? 0 : index * 1024),
            eta: input.eta ?? (progress === 1 ? 0 : index * 60),
            name,
            num_complete: input.num_complete ?? (20 + index),
            num_incomplete: input.num_incomplete ?? (3 + (index % 7)),
            num_leechs: input.num_leechs ?? (1 + (index % 5)),
            num_seeds: input.num_seeds ?? (4 + (index % 9)),
            priority: input.priority ?? index,
            progress,
            ratio: input.ratio ?? Number((index / 10).toFixed(2)),
            ratio_limit: input.ratio_limit,
            save_path: input.save_path ?? "/mock/downloads",
            seq_dl: input.seq_dl ?? (index % 2 === 0),
            size,
            state: input.state ?? (progress === 1 ? "uploading" : "downloading"),
            total_downloaded: input.total_downloaded ?? Math.floor(size * progress),
            total_size: input.total_size ?? size,
            total_uploaded: input.total_uploaded ?? (index * 256 * 1024),
            up_speed: input.up_speed ?? (index * 256),
        })
        this.files.set(hash, input.files || this.createFiles(name, size, progress))
        this.trackers.set(hash, input.trackers || [])
        return hash
    }

    async generateMockedTorrents(): Promise<void> {
        const firstIndex = this.torrents.size + 1
        for (let offset = 0; offset < 100; offset += 1) {
            await this.addMockedTorrent([], this.createGeneratedMockTorrent(firstIndex + offset))
        }
    }

    async setMockedSnapshotDelay(_hashes: string[], delayMs = 0): Promise<void> {
        this.assertConnected()
        this.store!.snapshotDelayMs = Math.max(0, Number(delayMs) || 0)
    }

    async clearMockedTorrents(): Promise<void> {
        this.assertConnected()
        this.removedHashes.push(...this.torrents.keys())
        this.torrents.clear()
        this.files.clear()
        this.trackers.clear()
    }

    async resume(hashes: string[]): Promise<void> {
        this.updateState(hashes, "downloading")
    }

    async resumeAll(): Promise<void> {
        await this.resume(Array.from(this.torrents.keys()))
    }

    async pause(hashes: string[]): Promise<void> {
        this.updateState(hashes, "pausedDL")
    }

    async pauseAll(): Promise<void> {
        await this.pause(Array.from(this.torrents.keys()))
    }

    async recheck(hashes: string[]): Promise<void> {
        void hashes
        this.assertConnected()
    }

    async increasePrio(hashes: string[]): Promise<void> {
        this.adjustPriority(hashes, -1)
    }

    async decreasePrio(hashes: string[]): Promise<void> {
        this.adjustPriority(hashes, 1)
    }

    async topPrio(hashes: string[]): Promise<void> {
        this.setPriority(hashes, 0)
    }

    async bottomPrio(hashes: string[]): Promise<void> {
        this.setPriority(hashes, this.torrents.size + 1)
    }

    async toggleSequentialDownload(hashes: string[]): Promise<void> {
        this.assertConnected()
        hashes.forEach((hash) => {
            const torrent = this.torrents.get(hash)
            if (torrent) {
                torrent.seq_dl = !torrent.seq_dl
            }
        })
    }

    async delete(hashes: string[]): Promise<void> {
        this.assertConnected()
        hashes.forEach((hash) => {
            if (this.torrents.delete(hash)) {
                this.files.delete(hash)
                this.trackers.delete(hash)
                this.removedHashes.push(hash)
            }
        })
    }

    async deleteAndRemove(hashes: string[]): Promise<void> {
        await this.delete(hashes)
    }

    async setCategory(hashes: string[], category: string): Promise<void> {
        this.assertConnected()
        hashes.forEach((hash) => {
            const torrent = this.torrents.get(hash)
            if (torrent) {
                torrent.category = category
            }
        })
    }

    async setLocation(hashes: string[], location: string): Promise<void> {
        this.assertConnected()
        hashes.forEach((hash) => {
            const torrent = this.torrents.get(hash)
            if (torrent) {
                torrent.save_path = location
            }
        })
    }

    async getTorrentFiles(hash: string): Promise<BittorrentTorrentDetailsFile[]> {
        this.assertConnected()
        return (this.files.get(hash) || []).map((file) => ({
            index: file.index,
            path: file.name,
            name: file.name.split(/[/\\]/).pop() || "",
            size: file.size,
            progress: file.progress,
            availability: file.availability,
            wanted: file.priority !== PRIORITY_SKIP,
            priority: file.priority,
            isSeed: file.is_seed,
        }))
    }

    async getTorrentPeers(hash: string): Promise<BittorrentTorrentPeer[]> {
        this.assertConnected()
        if (!this.torrents.has(hash)) {
            throw new Error("Mock torrent not found")
        }

        return [{
            ip: "8.8.8.8",
            port: 6881,
            client: "Mock Peer 1.0",
            progress: 0.75,
            downloadSpeed: 128 * 1024,
            uploadSpeed: 32 * 1024,
            downloaded: 750 * 1024 * 1024,
            uploaded: 250 * 1024 * 1024,
            connection: "Outgoing",
            flags: "Interested, encrypted",
        }, {
            ip: "192.168.1.2",
            port: 51413,
            client: "Local Peer",
            progress: 0.5,
            downloadSpeed: 0,
            uploadSpeed: 0,
            connection: "Incoming",
            flags: "Local",
        }]
    }

    async getTorrentTrackers(hash: string): Promise<BittorrentTorrentDetailsTracker[]> {
        this.assertConnected()
        return (this.trackers.get(hash) || []).map((tracker) => ({ ...tracker }))
    }

    async addTorrentTracker(hash: string, url: string): Promise<void> {
        this.assertConnected()
        const trackers = this.trackers.get(hash) || []
        if (trackers.some((tracker) => tracker.url === url)) throw new Error("Tracker already exists")
        trackers.push({ url, tier: trackers.length, status: "Working" })
        this.trackers.set(hash, trackers)
    }

    async editTorrentTracker(hash: string, url: string, newUrl: string): Promise<void> {
        this.assertConnected()
        const trackers = this.trackers.get(hash) || []
        const tracker = trackers.find((item) => item.url === url)
        if (!tracker) throw new Error("Mock tracker was not found")
        tracker.url = newUrl
    }

    async removeTorrentTracker(hash: string, url: string): Promise<void> {
        this.assertConnected()
        const trackers = this.trackers.get(hash) || []
        const changed = trackers.filter((tracker) => tracker.url !== url)
        if (changed.length === trackers.length) throw new Error("Mock tracker was not found")
        this.trackers.set(hash, changed)
    }

    async setTorrentFileSelection(hash: string, files: BittorrentFileSelection[]): Promise<void> {
        this.assertConnected()
        const existing = this.files.get(hash)
        if (!existing) {
            return
        }

        files.forEach((selection) => {
            const file = existing.find((item) => item.index === selection.index)
            if (file) {
                file.priority = selection.wanted ? PRIORITY_NORMAL : PRIORITY_SKIP
            }
        })
    }

    async setTorrentFilePriority(hash: string, fileIndexes: number[], priorityId: string): Promise<void> {
        this.assertConnected()
        const priority = MOCK_FILE_PRIORITIES.find((item) => item.id === priorityId)
        if (!priority) throw new Error(`Unsupported mock file priority: ${priorityId}`)
        const files = this.files.get(hash) || []
        files.filter((file) => fileIndexes.includes(file.index)).forEach((file) => { file.priority = priority.value })
    }

    async setRatioLimit(hashes: string[], options: Record<string, any>): Promise<void> {
        this.assertConnected()
        hashes.forEach((hash) => {
            const torrent = this.torrents.get(hash)
            if (torrent) {
                torrent.ratio_limit = Number(options.ratioLimit)
            }
        })
    }

    async getTorrentDetails(hash: string): Promise<BittorrentTorrentDetailsData> {
        this.assertConnected()
        const torrent = this.torrents.get(hash)
        if (!torrent) {
            throw new Error(`Mock torrent not found: ${hash}`)
        }

        return {
            info: {
                hash,
                savePath: torrent.save_path,
                creationDate: torrent.added_on - 3600,
                pieceSize: 4 * 1024 * 1024,
                comment: "Generated by the Electorrent mock bittorrent runtime",
                totalWasted: 0,
                totalUploaded: torrent.total_uploaded,
                totalDownloaded: torrent.total_downloaded,
                uploadLimit: -1,
                downloadLimit: -1,
                timeElapsed: 120,
                seedingTime: torrent.progress === 1 ? 600 : 0,
                connections: torrent.num_leechs + torrent.num_seeds,
                connectionsLimit: 100,
                shareRatio: torrent.ratio,
                ratioLimit: torrent.ratio_limit ?? null,
                additionDate: torrent.added_on,
                completionDate: torrent.completion_on ?? null,
                createdBy: "Electorrent Mock",
                downloadSpeed: torrent.dl_speed,
                eta: torrent.eta,
                peers: torrent.num_leechs,
                peersTotal: torrent.num_incomplete,
                piecesHave: Math.round(torrent.progress * 100),
                piecesTotal: 100,
                reannounce: 1800,
                seeds: torrent.num_seeds,
                seedsTotal: torrent.num_complete,
                sequentialDownload: torrent.seq_dl,
                totalSize: torrent.total_size,
                uploadSpeed: torrent.up_speed,
                isPrivate: false,
            },
        }
    }

    private createHash(index: number) {
        return index.toString(16).padStart(40, "0")
    }

    private createGeneratedMockTorrent(index: number): MockTorrentInput {
        const random = this.createDeterministicRandom(index)
        const states = ["downloading", "uploading", "stalledDL", "stalledUP", "pausedDL", "pausedUP"]
        const adjectives = ["Complete", "Extended", "Open", "Classic", "Remastered", "Essential", "Community", "Ultimate"]
        const subjects = ["Linux Distribution", "Nature Documentary", "Developer Archive", "Live Concert", "Photo Collection", "Open Dataset", "Indie Film", "Audio Library"]
        const formats = ["4K HEVC", "1080p BluRay", "FLAC", "ISO", "WEB-DL", "Lossless", "Source Files", "Archive"]
        const categories = ["Movies", "TV", "Music", "Software", "Books", "Games", "Photos", "Uncategorized"]
        const savePaths = ["/mock/downloads", "/mock/media/movies", "/mock/media/tv", "/mock/media/music", "/mock/archive"]
        const state = states[(index - 1) % states.length]
        const completed = state.endsWith("UP") || state === "uploading"
        const progress = completed ? 1 : Number((0.03 + random() * 0.94).toFixed(3))
        const size = Math.floor((350 + random() * 125_000) * 1024 * 1024)
        const totalDownloaded = completed ? size : Math.floor(size * progress)
        const ratioTarget = completed ? 0.1 + random() * 4.9 : random() * 0.35
        const totalUploaded = Math.floor(totalDownloaded * ratioTarget)
        const ratio = totalDownloaded === 0 ? 0 : Number((totalUploaded / totalDownloaded).toFixed(2))
        const activeDownload = state === "downloading"
        const activeUpload = state === "uploading"
        const dlSpeed = activeDownload ? Math.floor((0.5 + random() * 79.5) * 1024 * 1024) : 0
        const upSpeed = activeUpload
            ? Math.floor((0.1 + random() * 11.9) * 1024 * 1024)
            : (activeDownload ? Math.floor((0.02 + random() * 2.98) * 1024 * 1024) : 0)
        const addedOn = 1_750_000_000 - Math.floor(random() * 540 * 24 * 60 * 60)
        const completionOn = completed ? addedOn + Math.floor((15 * 60) + random() * 14 * 24 * 60 * 60) : undefined
        const totalSeeds = 5 + Math.floor(random() * 2_000)
        const totalLeechers = 1 + Math.floor(random() * 600)
        const connectedSeeds = activeDownload
            ? 1 + Math.floor(random() * Math.min(totalSeeds, 80))
            : (activeUpload ? Math.floor(random() * Math.min(totalSeeds, 80)) : 0)
        const connectedLeechers = activeUpload
            ? 1 + Math.floor(random() * Math.min(totalLeechers, 45))
            : (activeDownload ? Math.floor(random() * Math.min(totalLeechers, 45)) : 0)

        return {
            added_on: addedOn,
            category: categories[Math.floor(random() * categories.length)],
            completion_on: completionOn,
            dl_speed: dlSpeed,
            eta: activeDownload ? Math.ceil((size - totalDownloaded) / dlSpeed) : 0,
            name: `${adjectives[Math.floor(random() * adjectives.length)]} ${subjects[Math.floor(random() * subjects.length)]} (${formats[Math.floor(random() * formats.length)]})`,
            num_complete: totalSeeds,
            num_incomplete: totalLeechers,
            num_leechs: connectedLeechers,
            num_seeds: connectedSeeds,
            priority: 1 + Math.floor(random() * 100),
            progress,
            ratio,
            save_path: savePaths[Math.floor(random() * savePaths.length)],
            seq_dl: random() > 0.75,
            size,
            state,
            total_downloaded: totalDownloaded,
            total_size: size,
            total_uploaded: totalUploaded,
            up_speed: upSpeed,
        }
    }

    private createDeterministicRandom(seed: number): () => number {
        let state = seed
        return () => {
            state = ((state * 1_664_525) + 1_013_904_223) % 4_294_967_296
            return state / 4_294_967_296
        }
    }

    private createFiles(name: string, size: number, progress: number): MockTorrentFile[] {
        return [
            {
                index: 0,
                name: `${name}/video.mkv`,
                size: Math.floor(size * 0.9),
                progress,
                availability: 1,
                priority: PRIORITY_NORMAL,
                is_seed: progress === 1,
            },
            {
                index: 1,
                name: `${name}/notes.txt`,
                size: Math.floor(size * 0.1),
                progress,
                availability: 1,
                priority: PRIORITY_NORMAL,
                is_seed: progress === 1,
            },
        ]
    }

    private createFilesFromUploadSelection(files: unknown): MockTorrentFile[] | undefined {
        if (!Array.isArray(files) || files.length === 0) {
            return undefined
        }

        return files.map((file: BittorrentFileSelection, index: number) => ({
            index: file.index ?? index,
            name: file.path || file.name || `file-${index + 1}`,
            size: file.size || 0,
            progress: 0,
            availability: 1,
            priority: file.wanted ? PRIORITY_NORMAL : PRIORITY_SKIP,
            is_seed: false,
        }))
    }

    private createFilesFromTorrentMetadata(files: any[] | undefined): MockTorrentFile[] | undefined {
        if (!Array.isArray(files) || files.length === 0) {
            return undefined
        }

        return files.map((file, index) => ({
            index,
            name: file.path || file.name || `file-${index + 1}`,
            size: typeof file.length === "number" ? file.length : 0,
            progress: 0,
            availability: 1,
            priority: PRIORITY_NORMAL,
            is_seed: false,
        }))
    }

    private createTrackersFromTorrentMetadata(metadata: unknown): BittorrentTorrentDetailsTracker[] {
        const announce = (metadata as { announce?: unknown })?.announce
        const urls = Array.isArray(announce) ? announce : (typeof announce === "string" ? [announce] : [])
        return urls.filter((url): url is string => typeof url === "string").map((url, tier) => ({
            url,
            tier,
            status: "Working",
        }))
    }

    private getCategories() {
        return Object.fromEntries(
            Array.from(new Set(Array.from(this.torrents.values()).map((torrent) => torrent.category)))
                .sort()
                .map((name) => [name, { name }]),
        )
    }

    private async addTorrent(name: string, input: MockTorrentInput = {}) {
        await this.addMockedTorrent([], {
            ...input,
            added_on: Math.floor(Date.now() / 1000),
            category: "mock-label-new",
            dl_speed: 512 * 1024,
            eta: 3600,
            name,
            num_complete: 10,
            num_incomplete: 5,
            num_leechs: 1,
            num_seeds: 2,
            progress: 0,
            ratio: 0,
            save_path: "/mock/downloads",
            seq_dl: false,
            size: 1024 * 1024 * 1024,
            state: "downloading",
            total_downloaded: 0,
            total_uploaded: 0,
            up_speed: 0,
        })
    }

    private updateState(hashes: string[], state: string) {
        this.assertConnected()
        hashes.forEach((hash) => {
            const torrent = this.torrents.get(hash)
            if (torrent) {
                torrent.state = state
            }
        })
    }

    private adjustPriority(hashes: string[], delta: number) {
        this.assertConnected()
        hashes.forEach((hash) => {
            const torrent = this.torrents.get(hash)
            if (torrent) {
                torrent.priority += delta
            }
        })
    }

    private setPriority(hashes: string[], priority: number) {
        this.assertConnected()
        hashes.forEach((hash) => {
            const torrent = this.torrents.get(hash)
            if (torrent) {
                torrent.priority = priority
            }
        })
    }

    private assertConnected() {
        if (!this.connected || !this.store) {
            throw new Error("Mock bittorrent session is not connected")
        }
    }

    private get torrents() {
        this.assertConnected()
        return this.store!.torrents
    }

    private get files() {
        this.assertConnected()
        return this.store!.files
    }

    private get trackers() {
        this.assertConnected()
        return this.store!.trackers
    }

    private get removedHashes() {
        this.assertConnected()
        return this.store!.removedHashes
    }

    private getServerKey(server: BittorrentServerConfig) {
        return server.id || `${server.client}:${server.proto}://${server.ip}:${server.port}${server.path || ""}`
    }
}
