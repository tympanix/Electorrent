import { PendingTorrentUploadLink } from "@renderer/app/directives/add-torrent-modal/add-torrent-modal.directive";

function isTorrentLink(uri: string) {
    if (!uri || /\s/.test(uri)) return false;
    try {
        const link = new URL(uri);
        if (/^https?:\/\//i.test(uri)) return !!link.hostname;
        return link.protocol === "magnet:" && link.searchParams.getAll("xt").some(topic =>
            /^urn:btih:(?:[0-9a-f]{40}|[a-z2-7]{32})$/i.test(topic) || /^urn:btmh:1220[0-9a-f]{64}$/i.test(topic));
    } catch {
        return false;
    }
}

export const bittorrentService = ['$rootScope', '$injector', '$btclients', 'notificationService', function($rootScope, $injector, $btclients, $notify){
    const electorrent = window.electorrent

    this.getClient = function(name) {
        const client = $btclients[name];
        if (client){
            return client.service
        } else {
            throw new Error('Bittorrent client "' + name + '" not available');
        }
    }

    this.changeClient = function(clientName) {
        const service = this.getClient(clientName);
        this.setClient(service);
    }

    this.setClient = function(service) {
        $rootScope.$btclient = service;
        console.info("Changed client to:", service.name || "<unknown>");
    }

    this.setServer = function(server) {
        $rootScope.$btclient = this.getClient(server.client)
        $rootScope.$server = server
        server.updateLastUsed()
    }

    this.getServer = function() {
        return $rootScope.$server
    }

    this.getServerCopy = function() {
        return angular.copy($rootScope.$server)
    }

    this.uploadFromClipboard = async function(askUploadOptions: boolean) {
        const uri = (await electorrent.clipboard.readText()).trim();
        if (!isTorrentLink(uri)) {
            $notify.alert('No torrent link found', 'Copy a magnet link or an HTTP or HTTPS torrent URL, then paste again.');
            return;
        }

        const link: PendingTorrentUploadLink = {
            type: 'link',
            uri
        }

        $rootScope.$broadcast('torrents:add', link, askUploadOptions)
    }
}];
