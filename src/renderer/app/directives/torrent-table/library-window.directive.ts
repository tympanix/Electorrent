import type { animate, IAugmentedJQuery, IDirective, IScope } from "angular";
import type { Torrent } from "@renderer/app/bittorrent/abstracttorrent";

const VIRTUAL_THRESHOLD = 100;
const ESTIMATED_ROW_HEIGHT = 36;
const OVERSCAN = 160;

interface LibraryWindow {
    rows: Torrent[];
    start: number;
    before: number;
    after: number;
    virtual: boolean;
}

interface LibraryScope extends IScope {
    arrayTorrents: Torrent[];
    libraryWindow: LibraryWindow;
}

// Return the row containing the offset, including at the end of the table.
function rowAt(offsets: Float64Array, offset: number) {
    let start = 0;
    let end = offsets.length - 1;
    while (start < end) {
        const middle = (start + end) >>> 1;
        if (offsets[middle + 1] <= offset) start = middle + 1;
        else end = middle;
    }
    return start;
}

export class LibraryWindowDirective implements IDirective {
    restrict = "A";

    constructor(private readonly animate: animate.IAnimateService) {}

    link(scope: LibraryScope, element: IAugmentedJQuery) {
        const viewport = element[0] as HTMLElement;
        const table = viewport.querySelector<HTMLTableElement>("#torrentTable");
        const body = table?.tBodies[0];
        if (!table || !body) return;
        this.animate.enabled(angular.element(body), false);

        let items: Torrent[] = [];
        let keys: string[] = [];
        let offsets = new Float64Array(1);
        const measured = new Map<string, number>();
        let estimate = ESTIMATED_ROW_HEIGHT;
        let width = 0;
        let zoom = 1;
        let layoutChanged = true;
        let origin = 0;
        let frame = 0;
        let end = 0;
        let destroyed = false;
        let reveal: number | undefined;
        const observed = new Set<HTMLElement>();
        scope.libraryWindow = { rows: [], start: 0, before: 0, after: 0, virtual: false };

        const buildOffsets = () => {
            if (offsets.length !== keys.length + 1) offsets = new Float64Array(keys.length + 1);
            for (let index = 0; index < keys.length; index++) {
                offsets[index + 1] = offsets[index] + (measured.get(keys[index]) ?? estimate);
            }
        };

        const render = (force = false) => {
            const virtual = items.length > VIRTUAL_THRESHOLD;
            const top = viewport.scrollTop - origin;
            const start = virtual ? rowAt(offsets, Math.max(0, top - OVERSCAN)) : 0;
            const nextEnd = virtual
                ? Math.min(items.length, rowAt(offsets, Math.max(0, top + viewport.clientHeight + OVERSCAN)) + 1)
                : items.length;
            const before = virtual ? offsets[start] : 0;
            const after = virtual ? offsets[items.length] - offsets[nextEnd] : 0;
            const previous = scope.libraryWindow;
            if (!force && start === previous.start && nextEnd === end &&
                before === previous.before && after === previous.after && virtual === previous.virtual) return;

            end = nextEnd;
            scope.libraryWindow = { rows: virtual ? items.slice(start, end) : items, start, before, after, virtual };
        };

        const readLayout = () => {
            frame = 0;
            const bounds = viewport.getBoundingClientRect();
            if (!viewport.clientHeight || !viewport.offsetWidth) return;
            const nextZoom = bounds.width / viewport.offsetWidth;
            const nextWidth = table.clientWidth;
            const top = viewport.scrollTop;
            origin = (body.getBoundingClientRect().top - bounds.top) / nextZoom + top - viewport.clientTop;
            const virtual = items.length > VIRTUAL_THRESHOLD;
            if (virtual) {
                const anchor = Math.min(items.length, rowAt(offsets, Math.max(0, top - origin)));
                const anchorOffset = offsets[anchor];
                const resized = layoutChanged || nextWidth !== width || Math.abs(nextZoom - zoom) > .001;
                layoutChanged = false;
                if (resized) {
                    measured.clear();
                    estimate = ESTIMATED_ROW_HEIGHT;
                }
                let changed = resized;
                let sampleHeight = 0;
                let samples = 0;
                for (const row of observed) {
                    const id = row.dataset.id;
                    const height = row.getBoundingClientRect().height / nextZoom;
                    if (!id || height <= 0) continue;
                    const rounded = Math.round(height * 4) / 4;
                    sampleHeight += rounded;
                    samples++;
                    if (measured.get(id) !== rounded) {
                        measured.set(id, rounded);
                        changed = true;
                    }
                }
                if (samples && (resized || measured.size === samples)) {
                    estimate = Math.round(sampleHeight / samples);
                }
                if (changed) {
                    buildOffsets();
                    if (top > origin && reveal === undefined) {
                        viewport.scrollTop = top + offsets[anchor] - anchorOffset;
                    }
                }
            }
            width = nextWidth;
            zoom = nextZoom;

            if (reveal !== undefined && reveal < items.length) {
                const index = reveal;
                reveal = undefined;
                const headerHeight = table.classList.contains("is-sticky")
                    ? (table.tHead?.getBoundingClientRect().height || 0) / zoom : 0;
                if (virtual) {
                    const top = origin + offsets[index];
                    const bottom = origin + offsets[index + 1];
                    if (top < viewport.scrollTop + headerHeight) viewport.scrollTop = top - headerHeight;
                    else if (bottom > viewport.scrollTop + viewport.clientHeight) viewport.scrollTop = bottom - viewport.clientHeight;
                } else {
                    table.querySelector<HTMLElement>(`tbody tr[data-id="${CSS.escape(keys[index])}"]`)
                        ?.scrollIntoView({ block: "nearest" });
                }
            }
            reveal = undefined;
            const current = scope.libraryWindow;
            render();
            if (scope.libraryWindow !== current) scope.$evalAsync();
        };
        const schedule = () => {
            if (!destroyed && !frame) frame = requestAnimationFrame(readLayout);
        };

        const observer = new ResizeObserver(schedule);
        observer.observe(viewport);
        if (table.tHead) observer.observe(table.tHead);
        const trackRows = () => {
            const rows = new Set(body.querySelectorAll<HTMLElement>("tr[data-id]"));
            for (const row of observed) {
                if (rows.has(row)) continue;
                observer.unobserve(row);
                observed.delete(row);
            }
            if (scope.libraryWindow.virtual) {
                for (const row of rows) {
                    if (observed.has(row)) continue;
                    observed.add(row);
                    observer.observe(row);
                }
            }
            schedule();
        };
        const mutations = new MutationObserver(trackRows);
        mutations.observe(body, { childList: true });

        scope.$watch(() => scope.arrayTorrents, next => {
            items = next || [];
            keys = items.map(item => String(item.id).toLowerCase());
            if (measured.size) {
                const remaining = new Set(keys);
                for (const key of measured.keys()) {
                    if (!remaining.has(key)) measured.delete(key);
                }
            }
            buildOffsets();
            render(true);
            schedule();
        });
        scope.$watchGroup([
            () => document.documentElement.dataset.theme,
            () => table.classList.contains("compact"),
        ], () => {
            layoutChanged = true;
            schedule();
        });
        scope.$on("library:reset-scroll", () => {
            viewport.scrollTop = 0;
            reveal = undefined;
            schedule();
        });
        scope.$on("library:reveal", (_event, index: number) => {
            reveal = index;
            schedule();
        });
        scope.$on("$destroy", () => {
            destroyed = true;
            viewport.removeEventListener("scroll", schedule);
            observer.disconnect();
            mutations.disconnect();
            cancelAnimationFrame(frame);
        });
        viewport.addEventListener("scroll", schedule, { passive: true });
    }
}
