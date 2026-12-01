import { IScope } from "angular";
import { DECK_THEME_ORDER, DECK_SPORTS_CLUBS, DECK_SPORTS_DESIGNS, DECK_CORE_THEMES, getThemeBase } from "@shared/deck-themes";
import type { ColorTheme, DeckThemeId, ThemePreference } from "@shared/ipc-contract";

export class AppThemeController {
    static $inject = ["$scope", "settingsService"];

    constructor($scope: IScope, settingsService: any) {
        const electorrent = window.electorrent;
        let systemTheme: ColorTheme = electorrent.app.initialTheme;
        let themePreference: ThemePreference = settingsService.getAllSettings().ui.theme;
        const themeOrder = DECK_THEME_ORDER;
        const stylesheets = document.querySelectorAll<HTMLLinkElement>("link[data-deck-base-theme]");
        let appliedTheme: DeckThemeId | undefined;

        const applyTheme = () => {
            const deckTheme = themePreference === "system" ? systemTheme : themePreference;
            if (deckTheme === appliedTheme) return;
            appliedTheme = deckTheme;
            document.documentElement.dataset.theme = deckTheme;
            const club = DECK_SPORTS_CLUBS[deckTheme as keyof typeof DECK_SPORTS_CLUBS];
            const design = DECK_SPORTS_DESIGNS[deckTheme as keyof typeof DECK_SPORTS_DESIGNS];
            Object.assign($scope.$root, {
                deckTheme,
                deckCore: DECK_CORE_THEMES[deckTheme as keyof typeof DECK_CORE_THEMES] || null,
                deckClub: club ? { ...club, id: deckTheme, championshipLabel: ({ Baseball: "WORLD SERIES", Basketball: "NBA", Football: "SUPER BOWL", Hockey: "STANLEY CUP" })[club.sport], lettering: design?.lettering || "serif", motif: design?.motif || "" } : null,
            });
            const baseTheme = getThemeBase(deckTheme);
            for (const stylesheet of stylesheets) {
                const media = stylesheet.dataset.deckBaseTheme === baseTheme ? "all" : "not all";
                if (stylesheet.media !== media) stylesheet.media = media;
            }
        };

        const cycleTheme = (event: KeyboardEvent) => {
            if (!["t", "d"].includes(event.key.toLowerCase()) || event.metaKey || event.ctrlKey || event.altKey || event.repeat || event.isComposing) return;
            const target = event.target instanceof Element ? event.target : null;
            const isTyping = (element: Element | null) => element?.getAttribute("contenteditable") === "true" || !!element?.closest(
                'textarea,[role="textbox"],input:not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([type="file"]):not([type="hidden"])',
            );
            if (isTyping(target) || isTyping(document.activeElement)) return;

            event.preventDefault();
            const current = themePreference === "system" ? document.documentElement.dataset.theme : themePreference;
            const currentIndex = themeOrder.indexOf(current as DeckThemeId);
            const direction = event.shiftKey ? -1 : 1;
            const nextIndex = (currentIndex + direction + themeOrder.length) % themeOrder.length;
            const previousPreference = themePreference;
            const nextPreference = event.key.toLowerCase() === "d" ? "darkhand" : themeOrder[nextIndex];
            if (nextPreference === themePreference) return;
            themePreference = nextPreference;
            applyTheme();
            $scope.$applyAsync();
            void settingsService.saveAllSettings({ ui: { ...settingsService.getAllSettings().ui, theme: themePreference } }).catch((error: unknown) => {
                if (themePreference !== nextPreference) return;
                themePreference = previousPreference;
                applyTheme();
                $scope.$applyAsync();
                console.error("Could not save cycled theme", error);
            });
        };

        const unsubscribeCycleTheme = $scope.$root.$on("theme:cycle", () => cycleTheme(new KeyboardEvent("keydown", { key: "t" })));

        applyTheme();
        window.addEventListener("keydown", cycleTheme, true);

        const unsubscribeSystemTheme = electorrent.settings.onSystemThemeChanged((theme) => {
            systemTheme = theme;
            applyTheme();
            $scope.$applyAsync();
        });

        settingsService.whenReady().then(() => {
            // The preload supplies the saved theme's base for the first paint.
            // Track the OS separately when switching from a fixed theme to System.
            systemTheme = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
            themePreference = settingsService.getAllSettings().ui.theme;
            applyTheme();
        }).catch(() => {
            // Settings load errors are reported by the application bootstrap.
        }).finally(() => {
            $scope.$applyAsync();
        });

        $scope.$on("new:settings", (_event: unknown, nextSettings: any) => {
            themePreference = nextSettings.ui.theme || themePreference;
            applyTheme();
        });

        $scope.$on("$destroy", () => {
            unsubscribeCycleTheme();
            window.removeEventListener("keydown", cycleTheme, true);
            unsubscribeSystemTheme();
        });
    }
}
