import type { AppMeta, ThemeInfo } from "@shared/ipc-contract";
import type { ElectorrentRootScope } from "@renderer/app/types/root-scope";

export class SettingsPageController {
    static $inject = ["$rootScope", "$scope", "$injector", "$bittorrent", "$btclients", "settingsService", "notificationService"];

    constructor(
        $rootScope: ElectorrentRootScope,
        $scope: any,
        $injector: angular.auto.IInjectorService,
        $bittorrent: any,
        $btclients: any,
        settingsService: any,
        $notify: any,
    ) {
        const electorrent = window.electorrent
        let serverCopy: any;

        $scope.settings = {};
        $scope.server = {};
        $scope.themes = [];
        $scope.btclients = $btclients;
        $scope.is = {
            macOS: () => false,
            windows: () => false,
            linux: () => false,
        };
        $scope.general = {
            magnet: false,
        };
        $scope.renameData = {
            server: undefined,
            name: "",
            reset() {
                this.name = this.server.getNameAtAddress();
            },
        };
        $scope.appVersion = "";
        $scope.nodeVersion = "";
        $scope.chromeVersion = "";
        $scope.electronVersion = "";
        $scope.connecting = false;
        $scope.settingsReady = false;
        $scope.saving = false;
        $scope.settingsError = "";
        $scope.page = "general";
        $scope.layoutSortOptions = {
            handle: ".sort.handle",
            "ui-floating": true,
        };

        const loadPromise = Promise.all([
            Promise.resolve(settingsService.whenReady()),
            electorrent.settings.listThemes(),
            electorrent.app.getMeta(),
        ]).then(([_settingsReady, themes, meta]: [unknown, ThemeInfo[], AppMeta]) => {
            $scope.themes = themes;
            $scope.appVersion = meta.appVersion;
            $scope.nodeVersion = meta.versions.node;
            $scope.chromeVersion = meta.versions.chrome;
            $scope.electronVersion = meta.versions.electron;
            $scope.is = {
                macOS: () => meta.isMacOS,
                windows: () => meta.isWindows,
                linux: () => meta.isLinux,
            };
            return loadAllSettings();
        }).catch(() => {
            $scope.settingsError = "Unable to load your settings. Restart Electorrent before making changes.";
            $scope.settingsReady = false;
        }).finally(() => {
            $scope.$applyAsync();
        });

        function loadAllSettings(serverId?: string) {
            $scope.settingsReady = false;
            $scope.settings = settingsService.getAllSettingsCopy();
            loadServerReference(serverId);

            serverCopy = angular.copy($scope.server);

            return electorrent.app.getDefaultProtocolStatus("magnet").then((magnets: boolean) => {
                $scope.general = {
                    magnets: magnets,
                };
                $scope.settingsReady = true;
            });
        }

        function loadServerReference(serverId?: string) {
            const selectedServerId = serverId || $rootScope.$server?.id;
            if (selectedServerId) {
                $scope.server = $scope.settings.servers.find((server: any) => {
                    return server.id === selectedServerId;
                });
            }
        }

        function subscribeToMagnets() {
            if ($scope.general.magnets) {
                return electorrent.app.setDefaultProtocolStatus("magnet", true);
            } else {
                return electorrent.app.setDefaultProtocolStatus("magnet", false);
            }
        }

        $scope.$on("setting:load", (_event: unknown, serverId?: string) => {
            Promise.resolve(loadPromise).then(() => {
                if (!$scope.settingsError) return loadAllSettings(serverId);
            }).catch(() => {
                $scope.settingsReady = false;
                $scope.settingsError = "Unable to load your settings. Restart Electorrent before making changes.";
            }).finally(() => {
                $scope.$applyAsync();
            });
        });

        $scope.$on("setting:theme-picker", () => {
            $scope.page = "general";
        });

        function writeSettings() {
            return settingsService.saveAllSettings($scope.settings)
                .then(() => {
                    return subscribeToMagnets();
                }).catch((err: unknown) => {
                    $notify.alert("Settings could not be saved", err);
                    throw err;
                });
        }

        $scope.chooseWatchDirectory = () => {
            return electorrent.settings.chooseWatchDirectory($scope.settings.watchDirectory).then((watchDirectory: string | null) => {
                if (watchDirectory) {
                    $scope.settings.watchDirectory = watchDirectory;
                }
            }).finally(() => {
                $scope.$applyAsync();
            });
        };

        $scope.clearWatchDirectory = () => {
            $scope.settings.watchDirectory = "";
        };

        $scope.renameServer = () => {
            if (!$scope.renameData.name) {
                return false;
            }
            $scope.renameData.server.name = $scope.renameData.name;
            return true;
        };

        $scope.moveServerUp = (server: any) => {
            const index = $scope.settings.servers.indexOf(server);
            if (index && index > 0) {
                const previous = $scope.settings.servers[index - 1];
                $scope.settings.servers[index - 1] = server;
                $scope.settings.servers[index] = previous;
            }
        };

        $scope.close = () => {
            if ($scope.server.isConnected) {
                $scope.$emit("show:torrents");
                loadAllSettings();
            } else {
                $scope.$emit("show:servers");
            }
        };

        function saveServer() {
            if ($scope.server.equals(serverCopy) && $scope.server.isConnected) {
                return;
            }
            serverCopy = angular.copy($scope.server);
            $scope.connecting = true;
            return $scope.server.connect().then(() => {
                return settingsService.updateServer($scope.server);
            });
        }

        $scope.save = () => {
            if (!$scope.settingsReady || $scope.saving) return;
            $scope.saving = true;
            $scope.$emit("loading", "Applying Settings");

            Promise.resolve().then(() => {
                return saveServer();
            }).then(() => {
                return writeSettings();
            }).then(() => {
                $scope.close();
                $rootScope.$broadcast("new:settings", $scope.settings);
                $notify.ok("Saved Settings", "Your settings have been updated");
            }).catch((err: unknown) => {
                $scope.$emit("hide:loading");
                console.error("Settings Error", err);
            }).finally(() => {
                $scope.saving = false;
                $scope.connecting = false;
                $scope.$applyAsync();
            });
        };

        $scope.activeOn = (page: string) => {
            return $scope.page === page ? "active" : "";
        };

        $scope.toggleDefaultServer = (server: any) => {
            if (server.default === true) {
                $scope.settings.servers.forEach((_server: any) => {
                    if (server !== _server) {
                        _server.default = false;
                    }
                });
            }
        };

        $scope.disableInsecureTls = (server: any) => {
            server.tlsSecurity = "default";
            server.certificate = undefined;
            server.certificateData = undefined;
        };

        $scope.removeServer = (server: any) => {
            if ($rootScope.$server?.id === server.id) {
                $notify.alert("Server in use", "Can't remove a server that is currently being used");
            } else {
                $scope.settings.servers = $scope.settings.servers.filter((item: any) => {
                    return item.id !== server.id;
                });
            }
        };

        $scope.gotoPage = (page: string) => {
            $scope.page = page;
        };

        $scope.$on("settings:page", (event: unknown, page: string, force: boolean) => {
            $scope.force = force || false;
            $scope.gotoPage(page);
        });
    }
}
