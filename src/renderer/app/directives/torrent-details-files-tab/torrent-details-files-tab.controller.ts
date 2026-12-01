import { IFilterService, IScope, IWindowService } from "angular";
import {
  TorrentDetailsFileColumn,
  TorrentDetailsFileItem,
  TorrentDetailsPanelData,
} from "@renderer/app/bittorrent/torrentclient";
import { loadSortingState, SortChange, SortingOptions } from "@renderer/app/directives/sorting/sorting.controller";
import { DEFAULT_TABLE_RESIZE_OPTIONS, TableResizeOptions } from "@renderer/app/lib/table-resize-options";
import type { SettingsService } from "@renderer/app/services/settings";
import type { ElectorrentRootScope } from "@renderer/app/types/root-scope";
import type { BittorrentFilePriority } from "@shared/ipc-contract";

type TorrentDetailsFiles = TorrentDetailsPanelData["files"];
const FILE_PAGE_SIZE = 100;

interface TorrentDetailsFileRow {
  key: string;
  depth: number;
  isDirectory: boolean;
  file?: TorrentDetailsFileItem;
  filesInSubtree: TorrentDetailsFileItem[];
  data: TorrentDetailsFileItem;
}

interface TorrentDetailsFileNode {
  name: string;
  path: string;
  children: Map<string, TorrentDetailsFileNode>;
  file?: TorrentDetailsFileItem;
  filesInSubtree: TorrentDetailsFileItem[];
  data: TorrentDetailsFileItem;
}

export interface TorrentDetailsFilesTabScope extends IScope {
  torrent: any;
  refresh: number;
  files: TorrentDetailsFiles;
  resizeMode: string;
  resizeProfile: string;
  tableResizeOptions: Readonly<TableResizeOptions>;
  sortedFiles: TorrentDetailsFileRow[];
  loading: boolean;
  loaded: boolean;
  error: string | null;
  selectionUpdating: boolean;
  selectionError: string | null;
}

export class TorrentDetailsFilesTabController {
  static $inject = ["$scope", "$rootScope", "$filter", "$window", "settingsService"];

  private readonly sortingOptions: SortingOptions = {
    defaultSortKey: "name",
    defaultSortOrder: false,
    sortKeyPrefix: "torrent-details-files.sort-key",
    sortOrderPrefix: "torrent-details-files.sort-desc",
  };
  private fileSortKey = "name";
  private fileSortDescending = false;
  private readonly collapsedFolders = new Set<string>();
  private requestId = 0;
  private destroyed = false;
  private torrentId?: string;
  private matchingFiles: TorrentDetailsFileItem[] = [];
  fileSearch = "";
  fileFilter = "all";
  resultPriority = "";
  page = 1;
  pageCount = 1;
  matchCount = 0;
  renameTarget?: TorrentDetailsFileRow;
  renameName = "";

  constructor(
    public scope: TorrentDetailsFilesTabScope,
    private rootScope: ElectorrentRootScope,
    private $filter: IFilterService,
    private $window: IWindowService,
    private settingsService: SettingsService,
  ) {
    this.scope.files = { columns: [], items: [] };
    this.scope.sortedFiles = [];
    this.scope.loading = false;
    this.scope.loaded = false;
    this.scope.error = null;
    this.scope.selectionUpdating = false;
    this.scope.selectionError = null;
    this.scope.tableResizeOptions = DEFAULT_TABLE_RESIZE_OPTIONS;
    this.configureResize();
    this.scope.$watch(
      () => this.scope.files,
      (files) => {
        files?.items.forEach((file) => {
          file.wanted = file.wanted !== false;
          file.priorityId = this.priorityForFile(file)?.id;
        });
        this.loadSortingSettings();
        this.sortFiles();
      },
    );
    this.scope.$watchGroup(
      [() => this.scope.torrent, () => this.scope.refresh],
      () => {
        if (!this.scope.loading && !this.scope.selectionUpdating) void this.load();
      },
    );
    this.scope.$watchGroup(
      [
        () => this.settingsService.getAllSettings().ui.resizeMode,
        () => this.rootScope.$server?.id || this.rootScope.$btclient?.id,
      ],
      () => this.configureResize(),
    );
    this.scope.$on("$destroy", () => {
      this.destroyed = true;
      this.requestId += 1;
    });
  }

  canSelectFiles() {
    return !!this.rootScope.$btclient?.features.fileSelection;
  }

  canChangeFilePriority() {
    return this.filePriorities().length > 0;
  }

  canRenameFiles() {
    return !!this.rootScope.$btclient?.features.renameTorrentEntries;
  }

  openRename(row: TorrentDetailsFileRow, event: MouseEvent) {
    event.stopPropagation();
    this.renameTarget = row;
    this.renameName = row.data.name;
    this.scope.selectionError = null;
  }

  async renameEntry() {
    const target = this.renameTarget;
    const client = this.rootScope.$btclient;
    const torrent = this.scope.torrent;
    if (!target || !client || !torrent || this.scope.selectionUpdating || !this.renameName.trim()) return;

    this.requestId += 1;
    this.scope.loading = false;
    this.scope.selectionUpdating = true;
    this.scope.selectionError = null;
    try {
      await client.renameTorrentEntry(torrent, { path: target.data.path, name: this.renameName, index: target.file?.index });
      this.renameTarget = undefined;
      await this.load();
    } catch (error) {
      if (!this.destroyed) this.scope.selectionError = error instanceof Error ? error.message : String(error);
    } finally {
      if (!this.destroyed) {
        this.scope.selectionUpdating = false;
        this.scope.$evalAsync();
      }
    }
  }

  filePriorities(): readonly BittorrentFilePriority[] {
    return this.rootScope.$btclient?.features.filePriorities || [];
  }

  priorityLabel(file: TorrentDetailsFileItem) {
    return this.priorityForFile(file)?.label || (file.priority == null ? "" : String(file.priority));
  }

  changeSorting = ({ sortKey, descending }: SortChange) => {
    this.fileSortKey = sortKey;
    this.fileSortDescending = descending;
    this.page = 1;
    this.sortFiles();
  };

  applyFileFilters() {
    this.page = 1;
    this.sortFiles();
  }

  changePage(delta: number, event: MouseEvent) {
    this.page = Math.max(1, Math.min(this.pageCount, this.page + delta));
    this.sortFiles();
    const viewport = (event.currentTarget as HTMLElement).closest(".torrent-details-files")?.querySelector(".torrent-details-files-content");
    if (viewport) viewport.scrollTop = 0;
  }

  applyResultPriority() {
    const priority = this.filePriorities().find(item => item.id === this.resultPriority);
    this.resultPriority = "";
    if (priority) return this.updateFilePriority(this.matchingFiles, priority);
  }

  isFolderExpanded(row: TorrentDetailsFileRow) {
    return row.isDirectory && !this.collapsedFolders.has(row.data.path);
  }

  toggleFolder(row: TorrentDetailsFileRow, event?: Event) {
    event?.stopPropagation();
    if (!row.isDirectory) {
      return;
    }

    if (this.collapsedFolders.has(row.data.path)) {
      this.collapsedFolders.delete(row.data.path);
    } else {
      this.collapsedFolders.add(row.data.path);
    }
    this.sortFiles();
  }

  rowWanted(row: TorrentDetailsFileRow) {
    return row.filesInSubtree.length > 0 && row.filesInSubtree.every((file) => file.wanted !== false);
  }

  rowSelectionIndeterminate(row: TorrentDetailsFileRow) {
    const wanted = row.filesInSubtree.filter((file) => file.wanted !== false).length;
    return wanted > 0 && wanted < row.filesInSubtree.length;
  }

  allFilesWanted() {
    const files = this.matchingFiles;
    return files.length > 0 && files.every((file) => file.wanted !== false);
  }

  allFilesSelectionIndeterminate() {
    const files = this.matchingFiles;
    const wanted = files.filter((file) => file.wanted !== false).length;
    return wanted > 0 && wanted < files.length;
  }

  toggleAllFiles(event: Event) {
    event.stopPropagation();
    return this.updateFileSelection(this.matchingFiles, !this.allFilesWanted());
  }

  toggleRowSelection(row: TorrentDetailsFileRow, event: Event) {
    event.stopPropagation();
    return this.updateFileSelection(row.filesInSubtree, !this.rowWanted(row));
  }

  changeRowPriority(row: TorrentDetailsFileRow) {
    const priority = this.filePriorities().find((item) => item.id === row.data.priorityId);
    if (priority) {
      return this.updateFilePriority(row.filesInSubtree, priority);
    }
  }

  formatFileCell(column: TorrentDetailsFileColumn, file: TorrentDetailsFileItem) {
    const value = file[column.id];

    switch (column.format) {
      case "bytes":
        return this.applyFilter("bytes", value);
      case "percent":
        return this.formatPercent(typeof value === "number" ? value : Number(value));
      case "number":
        return value == null ? "" : String(value);
      case "text":
      default:
        return value == null ? "" : String(value);
    }
  }

  fileProgressPercent(file: TorrentDetailsFileItem) {
    const progress = typeof file.progress === "number" ? file.progress : Number(file.progress);
    if (!Number.isFinite(progress) || progress < 0) {
      return 0;
    }

    return Math.max(0, Math.min(100, progress * 100));
  }

  private sortFiles() {
    const columns = this.scope.files?.columns || [];
    const column = columns.find((entry) => entry.id === this.fileSortKey) || columns[0];
    const sortKey = column?.id || "name";
    const sortType = column?.sortType || (sortKey === "name" || sortKey === "path" ? "alphabetical" : "numeric");
    const files = this.scope.files?.items || [];
    const terms = this.fileSearch.trim().toLowerCase().split(/\s+/).filter(Boolean);
    this.matchingFiles = terms.length || this.fileFilter !== "all" ? files.filter(file => {
      const path = (file.path || file.name || "").toLowerCase();
      const wanted = file.wanted !== false;
      return (this.fileFilter === "all" || wanted === (this.fileFilter === "wanted")) && terms.every(term => path.includes(term));
    }) : files;
    this.matchCount = this.matchingFiles.length;
    const rows: TorrentDetailsFileRow[] = [];

    const compareNodes = (left: TorrentDetailsFileNode, right: TorrentDetailsFileNode) => {
      const leftIsDirectory = left.children.size > 0 && !left.file;
      const rightIsDirectory = right.children.size > 0 && !right.file;
      if (leftIsDirectory !== rightIsDirectory) {
        return leftIsDirectory ? -1 : 1;
      }

      const leftValue = left.data[sortKey];
      const rightValue = right.data[sortKey];
      const compared = sortType === "alphabetical"
        ? String(leftValue ?? "").toLowerCase().localeCompare(String(rightValue ?? "").toLowerCase())
        : Number(leftValue ?? 0) - Number(rightValue ?? 0);
      const ordered = this.fileSortDescending ? -compared : compared;
      return ordered || left.name.localeCompare(right.name);
    };

    const visit = (node: TorrentDetailsFileNode, depth: number) => {
      const isDirectory = node.children.size > 0 && !node.file;
      rows.push({
        key: isDirectory ? `folder:${node.path}` : `file:${node.file?.index}`,
        depth,
        isDirectory,
        file: node.file,
        filesInSubtree: node.filesInSubtree,
        data: node.data,
      });
      if (!this.collapsedFolders.has(node.path)) {
        Array.from(node.children.values()).sort(compareNodes).forEach(child => visit(child, depth + 1));
      }
    };

    if (terms.length) {
      this.matchingFiles.map(file => ({ name: file.name, data: file, file, children: new Map(), path: file.path, filesInSubtree: [file] }))
        .sort(compareNodes).forEach(node => visit(node, 0));
    } else {
      const root = this.buildFileTree(this.matchingFiles);
      Array.from(root.children.values()).sort(compareNodes).forEach(node => visit(node, 0));
    }
    this.pageCount = Math.max(1, Math.ceil(rows.length / FILE_PAGE_SIZE));
    this.page = Math.min(this.page, this.pageCount);
    const start = (this.page - 1) * FILE_PAGE_SIZE;
    this.scope.sortedFiles = rows.slice(start, start + FILE_PAGE_SIZE);
  }

  private buildFileTree(files: TorrentDetailsFileItem[]) {
    const emptyData = (name = "", path = ""): TorrentDetailsFileItem => ({
      index: -1,
      name,
      path,
      size: 0,
      progress: 0,
      wanted: false,
    });
    const root: TorrentDetailsFileNode = {
      name: "",
      path: "",
      children: new Map(),
      filesInSubtree: [],
      data: emptyData(),
    };

    files.forEach((file) => {
      const normalizedPath = (file.path || file.name || "").replace(/\\/g, "/");
      const parts = normalizedPath.split("/").filter(Boolean);
      if (!parts.length) {
        return;
      }

      let node = root;
      let currentPath = "";
      parts.forEach((part, index) => {
        currentPath = currentPath ? `${currentPath}/${part}` : part;
        let child = node.children.get(part);
        if (!child) {
          child = {
            name: part,
            path: currentPath,
            children: new Map(),
            filesInSubtree: [],
            data: emptyData(part, currentPath),
          };
          node.children.set(part, child);
        }
        if (index === parts.length - 1) {
          child.file = file;
          child.data = file;
        }
        node = child;
      });
    });

    const aggregate = (node: TorrentDetailsFileNode): TorrentDetailsFileItem[] => {
      if (node.file) {
        node.filesInSubtree = [node.file];
        return node.filesInSubtree;
      }

      node.filesInSubtree = Array.from(node.children.values()).flatMap(aggregate);
      const totalSize = node.filesInSubtree.reduce((sum, file) => sum + (Number(file.size) || 0), 0);
      const weightedValue = (key: "progress" | "availability") => {
        const values = node.filesInSubtree.filter((file) => Number.isFinite(Number(file[key])));
        if (!values.length) {
          return undefined;
        }
        if (totalSize > 0) {
          return values.reduce((sum, file) => sum + Number(file[key]) * (Number(file.size) || 0), 0) / totalSize;
        }
        return values.reduce((sum, file) => sum + Number(file[key]), 0) / values.length;
      };
      const priorities = new Set(node.filesInSubtree.map((file) => file.priority).filter((value) => value != null));
      const priorityIds = new Set(node.filesInSubtree.map((file) => file.priorityId));
      node.data = {
        ...node.data,
        size: totalSize,
        progress: weightedValue("progress") || 0,
        availability: weightedValue("availability"),
        wanted: node.filesInSubtree.every((file) => file.wanted !== false),
        priority: priorities.size === 1 ? priorities.values().next().value : undefined,
        priorityId: priorityIds.size === 1 ? priorityIds.values().next().value : undefined,
      };
      return node.filesInSubtree;
    };

    aggregate(root);
    return root;
  }

  private async updateFileSelection(files: TorrentDetailsFileItem[], wanted: boolean) {
    const client = this.rootScope.$btclient;
    const torrent = this.scope.torrent;
    if (!this.canSelectFiles() || !client || !torrent || this.scope.selectionUpdating || !files.length) {
      return;
    }

    const previous = files.map((file) => ({ file, wanted: file.wanted }));
    files.forEach((file) => { file.wanted = wanted; });
    this.requestId += 1;
    this.scope.loading = false;
    this.scope.selectionUpdating = true;
    this.scope.selectionError = null;
    this.sortFiles();

    try {
      await client.setTorrentFileSelection(torrent, files.map((file) => ({ ...file, wanted })));
      await this.load();
    } catch (err) {
      if (this.destroyed) return;
      previous.forEach((entry) => { entry.file.wanted = entry.wanted; });
      this.scope.selectionError = err && err.message ? err.message : "Failed to update file selection";
      this.sortFiles();
    } finally {
      this.scope.selectionUpdating = false;
      this.scope.$evalAsync();
    }
  }

  private async updateFilePriority(files: TorrentDetailsFileItem[], priority: BittorrentFilePriority) {
    const client = this.rootScope.$btclient;
    const torrent = this.scope.torrent;
    if (!this.canChangeFilePriority() || !client || !torrent || this.scope.selectionUpdating || !files.length) {
      return;
    }

    const previous = files.map((file) => ({
      file,
      priority: file.priority,
      priorityId: this.priorityForFile(file)?.id,
      wanted: file.wanted,
    }));
    files.forEach((file) => {
      file.priority = priority.value;
      file.priorityId = priority.id;
      file.wanted = priority.wanted;
    });
    this.requestId += 1;
    this.scope.loading = false;
    this.scope.selectionUpdating = true;
    this.scope.selectionError = null;
    this.sortFiles();

    try {
      await client.setTorrentFilePriority(torrent, files, priority);
      await this.load();
    } catch (err) {
      if (this.destroyed) return;
      previous.forEach((entry) => {
        entry.file.priority = entry.priority;
        entry.file.priorityId = entry.priorityId;
        entry.file.wanted = entry.wanted;
      });
      this.scope.selectionError = err && err.message ? err.message : "Failed to update file priority";
      this.sortFiles();
    } finally {
      this.scope.selectionUpdating = false;
      this.scope.$evalAsync();
    }
  }

  private priorityForFile(file: TorrentDetailsFileItem) {
    return this.filePriorities().find((priority) =>
      priority.value === file.priority && priority.wanted === (file.wanted !== false));
  }

  private async load() {
    const torrent = this.scope.torrent;
    if (!torrent || this.destroyed) {
      return;
    }

    if (this.torrentId !== torrent.id) {
      this.torrentId = torrent.id;
      this.scope.files = { columns: [], items: [] };
      this.scope.loaded = false;
      this.collapsedFolders.clear();
      this.fileSearch = "";
      this.fileFilter = "all";
      this.renameTarget = undefined;
      this.page = 1;
    }

    const requestId = ++this.requestId;
    this.scope.loading = true;
    this.scope.error = null;

    try {
      const client = this.rootScope.$btclient;
      if (!client) {
        throw new Error("No torrent client is connected");
      }
      const data = await client.getTorrentDetailsFiles(torrent);
      if (requestId !== this.requestId || this.scope.torrent?.id !== torrent.id) {
        return;
      }
      this.scope.files = data || { columns: [], items: [] };
      this.scope.loaded = true;
    } catch (err) {
      if (requestId === this.requestId && this.scope.torrent?.id === torrent.id && !this.scope.loaded) {
        this.scope.error = err && err.message ? err.message : "Failed to load torrent files";
      }
    } finally {
      if (requestId === this.requestId && this.scope.torrent?.id === torrent.id) {
        this.scope.loading = false;
        this.scope.$evalAsync();
      }
    }
  }

  private configureResize() {
    const serverId = this.rootScope.$server?.id || this.rootScope.$btclient?.id || "default";
    this.scope.resizeMode = this.settingsService.getAllSettings().ui.resizeMode || "OverflowResizer";
    this.scope.resizeProfile = `torrent-details-files.${serverId}`;
  }

  private loadSortingSettings() {
    const columns = this.scope.files?.columns || [];
    const defaultColumn = columns[0]?.id || "name";
    const { sortKey, sortOrder } = loadSortingState(this.$window, this.scope.resizeProfile, this.sortingOptions);

    this.fileSortKey = columns.some((column) => column.id === sortKey)
      ? sortKey
      : defaultColumn;
    this.fileSortDescending = sortOrder;
  }

  private formatPercent(value: unknown) {
    const numeric = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(numeric) || numeric < 0) {
      return "";
    }

    return `${(numeric * 100).toFixed(1)}%`;
  }

  private applyFilter(name: string, ...args: any[]) {
    const filter = this.$filter(name) as (...filterArgs: any[]) => string;
    return typeof filter === "function" ? filter(...args) : "";
  }
}
