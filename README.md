<p align="center">
  <img src="assets/electron-icon.png" width="256">
</p>
<p align="center">
  <a href="https://github.com/tympanix/Electorrent/actions/workflows/electorrent-workflow.yml"><img src="https://github.com/tympanix/Electorrent/actions/workflows/electorrent-workflow.yml/badge.svg"></a>
  <a href="https://github.com/tympanix/Electorrent/releases/latest"><img src="https://img.shields.io/github/release/tympanix/Electorrent.svg?maxAge=86400"></a>
  <a href="https://github.com/tympanix/Electorrent/releases"><img src="https://img.shields.io/github/downloads/tympanix/Electorrent/total.svg?maxAge=86400"></a>
</p>

# Electorrent
No more! Stop copy/pasting magnet links and uploading torrent files through a tedious webinterface. Electorrent is your new desktop remote torrenting application. Remote control your NAS, VPS, seedbox - you name it.

## Support
Electorrent can connect to the following bittorrent clients:
* [µTorrent](http://www.utorrent.com/)
* [qBittorrent](http://www.qbittorrent.org/) (v3.2.x and above)
* [Transmission](https://transmissionbt.com)
* [rTorrent](https://rakshasa.github.io/rtorrent/)
* [Synology Download Station](https://www.synology.com/en-global/knowledgebase/DSM/help/DownloadStation/DownloadStation_desc)
* [Deluge](https://deluge-torrent.org/)
* [aria2](https://aria2.github.io/)

## Downloads
*Please note: I do not own code signing certificates which may results in anti-virus warnings!*
* [Windows](https://electorrent.vercel.app/download/win32) (64 bit only)
* [MacOS](https://electorrent.vercel.app/download/dmg)
* [Linux](https://electorrent.vercel.app/download/appimage)

## Features
- [x] Connects to your favorite torrent client
- [x] Handles the magnet link protocol when browsing websites
- [x] Upload local torrent files by browsing your filesystem (Ctrl/Cmd+O)
- [x] Drag-and-drop support for torrent files
- [x] Paste magnet links directly from your clipboard (Ctrl/Cmd+I)
- [x] Quickly change between multiple server configurations
- [x] Native desktop notifications
- [x] Search, filter, and navigate a large torrent library with the keyboard
- [x] Review files before adding a torrent and retry individual failed uploads
- [x] Inspect files, peers, and trackers in a resizable Details pane on supported clients
- [x] Follow the system appearance or choose a dashboard theme in Settings. [Theme credits](CREDITS.md)
- [x] Built in certificate trust system (for self-signed certificates)
- [x] Easy one click installer using Squirrel framework
- [x] Automatic updates straight from the GitHub repository!

## Screenshots
<p align="center">
  <a href="https://github.com/tympanix/Electorrent/blob/master/assets/screen0.png?raw=true">
    <img src="assets/screen0.png" width="75%">
  </a>
</p>
<p align="center">
  <a href="https://github.com/tympanix/Electorrent/blob/master/assets/screen1.png?raw=true">
    <img src="assets/screen1.png" width="75%">
  </a>
</p>
<p align="center">
  <a href="https://github.com/tympanix/Electorrent/blob/master/assets/screen2.png?raw=true">
    <img src="assets/screen2.png" width="75%">
  </a>
</p>

## FAQ
 * **Your program sucks. It doesn't support my bittorrent client**

 What an opportunity! Now open an issue telling me which bittorrent client you would like to see next :)

 * **What kind of technologies are used to build this?**

 The application is built around [Electron](https://www.electronjs.org/), [AngularJS](https://angularjs.org/) and [Fomantic UI](https://fomantic-ui.com/).

* **I can't connect to rTorrent what is wrong?**

 When using rTorrent you have to configure your http server correctly. Follow [this guide](https://github.com/rakshasa/rtorrent/wiki/RPC-Setup-XMLRPC) to make sure you have it set up correctly. Alternative you may be able to use `/plugins/httprpc/action.php` as the path if your have the HTTPRPC plugin installed.
