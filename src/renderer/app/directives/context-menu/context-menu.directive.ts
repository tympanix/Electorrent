import { IDirective, IDirectiveFactory, IScope } from 'angular'

import type { ContextMenuItemModel, ContextMenuModel, ContextMenuPlacement, ContextMenuSize, Unsubscribe } from '@shared/ipc-contract'
import template from './context-menu.template.html'

interface ContextMenuWindowBridge {
    onModel(callback: (model: ContextMenuModel) => void): Unsubscribe
    resize(size: ContextMenuSize): Promise<ContextMenuPlacement>
    hide(): Promise<void>
    select(actionId: string): Promise<void>
}

declare const window: Window & { contextMenu: ContextMenuWindowBridge }

interface ContextMenuScope extends IScope {
    menu: ContextMenuItemModel[]
    debugItem?: ContextMenuItemModel
    runMenuItem(item: ContextMenuItemModel): void
    toggleSubmenu(event: Event, visible: boolean): void
}

const MENU_WINDOW_MARGIN = 12

export class ContextMenuDirective implements IDirective {
    restrict = 'E'
    scope = {}
    template = template

    static getInstance(): IDirectiveFactory {
        const factory = ($timeout: ng.ITimeoutService) => new ContextMenuDirective($timeout)
        factory.$inject = ['$timeout']
        return factory
    }

    constructor(private $timeout: ng.ITimeoutService) {}

    link(scope: ContextMenuScope, element: ng.IAugmentedJQuery) {
        scope.menu = []
        scope.runMenuItem = (item) => {
            if (item.id) {
                void window.contextMenu.select(item.id).then(() => {
                    setTimeout(() => void window.contextMenu.hide(), 0)
                })
            }
        }
        scope.toggleSubmenu = (event, visible) => {
            angular.element(event.currentTarget).find('.menu').css('display', visible ? 'block' : 'none')
        }

        const closeWhenOutsideMenu = (event: MouseEvent) => {
            if (!(event.target as Element).closest('.ui.menu')) {
                void window.contextMenu.hide()
            }
        }
        document.addEventListener('click', closeWhenOutsideMenu)

        const unsubscribe = window.contextMenu.onModel((model) => {
            const stylesheet = document.createElement('link')
            stylesheet.rel = 'stylesheet'
            stylesheet.href = `css/themes/${model.theme}.css`
            document.head.appendChild(stylesheet)

            stylesheet.addEventListener('load', () => {
                scope.$applyAsync(() => {
                    scope.menu = model.items
                    scope.debugItem = model.debugItem
                    this.$timeout(() => {
                        const root = element[0]
                        const primaryMenu = root.querySelector<HTMLElement>(':scope > .ui.menu')
                        const submenus = Array.from(root.querySelectorAll<HTMLElement>('.context.dropdown > .menu'))
                        const primaryWidth = primaryMenu?.scrollWidth || root.scrollWidth
                        const primaryHeight = primaryMenu?.scrollHeight || root.scrollHeight

                        // Lay out the closed submenus invisibly so that they can be measured
                        submenus.forEach((submenu) => {
                            submenu.style.visibility = 'hidden'
                            submenu.style.display = 'block'
                        })
                        const submenuWidth = Math.max(0, ...submenus.map((submenu) => submenu.scrollWidth))
                        const menuHeight = Math.max(primaryHeight, ...submenus.map((submenu) => submenu.offsetHeight))

                        // Submenus open level with their parent item. Shift them up if they would extend
                        // below the menu, since anything outside of the menu window is cut off.
                        const menuBottom = (primaryMenu || root).getBoundingClientRect().top + menuHeight
                        submenus.forEach((submenu) => {
                            const overflow = submenu.getBoundingClientRect().bottom - menuBottom
                            if (overflow > 0) {
                                const top = parseFloat(getComputedStyle(submenu).top) || 0
                                submenu.style.setProperty('top', `${top - overflow}px`, 'important')
                            }
                        })
                        submenus.forEach((submenu) => {
                            submenu.style.visibility = ''
                            submenu.style.display = ''
                        })

                        void window.contextMenu.resize({
                            width: Math.ceil(primaryWidth + submenuWidth + (MENU_WINDOW_MARGIN * 2) + 2),
                            height: Math.ceil(menuHeight + (MENU_WINDOW_MARGIN * 2) + 2),
                        }).then(({ submenuOnLeft }) => {
                            element.toggleClass('submenu-on-left', submenuOnLeft)
                        })
                    })
                })
            }, { once: true })
        })

        scope.$on('$destroy', () => {
            unsubscribe()
            document.removeEventListener('click', closeWhenOutsideMenu)
        })
    }
}
