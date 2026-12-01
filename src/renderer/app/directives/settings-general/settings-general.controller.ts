import { DECK_SPORTS_CLUBS, DECK_THEME_CATEGORIES } from "@shared/deck-themes";

export class SettingsGeneralController {
    settings: any;
    themes: any[];
    platform: any;
    general: any;

    themeSearch = "";

    visibleThemeCategories() {
        return DECK_THEME_CATEGORIES.filter(category => this.categoryThemes(category).length > 0);
    }

    categoryThemes(category: typeof DECK_THEME_CATEGORIES[number]) {
        const terms = this.themeSearch.trim().toLowerCase().split(/\s+/);
        return (this.themes || []).filter(theme => {
            if (!category.themes.includes(theme.basename)) return false;
            const club = DECK_SPORTS_CLUBS[theme.basename as keyof typeof DECK_SPORTS_CLUBS];
            const text = [theme.theme, theme.basename, category.label, club?.city, club?.sport].join(" ").toLowerCase();
            return terms.every(term => text.includes(term));
        });
    }

    themePreview(theme: any) {
        const basename = theme.basename === "system" ? "dark" : theme.basename;
        return `${basename}-optimized.webp`;
    }

    chooseTheme(theme: any) {
        this.settings.ui.theme = theme.basename;
    }

    jumpToCategory(event: MouseEvent, categoryId: string) {
        const button = event.currentTarget as HTMLButtonElement;
        const gallery = button.closest(".deck-theme-gallery");
        const heading = gallery?.querySelector<HTMLElement>(`#deck-theme-${categoryId}`);
        if (!gallery || !heading) return;
        const navHeight = button.parentElement?.offsetHeight || 0;
        gallery.scrollTop += heading.getBoundingClientRect().top - gallery.getBoundingClientRect().top - navHeight - 6;
        heading.focus({ preventScroll: true });
    }

    checkForUpdates() {
        void window.electorrent.updates.check(true);
    }
}
