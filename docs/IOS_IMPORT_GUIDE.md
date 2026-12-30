# iPhone / iPad media import (Beta) / 原片导入

Vectrail includes a local, copy-only import plugin for iPhone and iPad. It does not delete, move, or modify media on the phone. Actual hardware compatibility still needs device testing; the independent USB protocol fixture and localhost wireless transport tests are not a substitute for an iPhone test.

## USB original media

1. On Windows, install Apple Devices (Microsoft Store) or iTunes if the Apple USB service is unavailable.
2. Connect an unlocked iPhone/iPad with a data cable. If iOS asks whether to trust this computer, approve it only if it is your computer.
3. In Vectrail, open Plugin Marketplace → iPhone / iPad Original Import (Beta). Explicitly scan connected devices and choose an iPhone, then list and select media.
4. Copy selected originals to the durable Videos/Vectrail Imports/iPhone folder. Interrupted or invalid transfers are not exposed as completed files. Original bytes and file sizes are preserved, not re-encoded.
5. Select verified copied files and import them into the current project. Original phone files remain untouched.

The USB path uses Apple Mobile Device's local usbmux service, an existing trusted host pairing, and read-only AFC DCIM operations. USB cable/device capability determines real speed. This version does not claim upstream benchmark speeds or iCloud-only photo access. HEIC, HEIF, and DNG originals can be retained (as supported by each transport), but direct editor import is not offered in this Beta; conversion may be needed.

Reference and license: [ios_transfer](https://github.com/AlexBeesley/ios_transfer), MIT, pinned revision fa74920d84be79faee6c56decabcb1a869fa13f4. The adapted read-only transport retains the upstream license under src/main/plugins/ios-import/usb.

## Wireless with LocalSend

1. Install [LocalSend](https://localsend.org/) on iPhone/iPad and connect it to the same trusted local Wi-Fi as the Windows computer.
2. Open the Vectrail iPhone import panel, choose the private LAN interface, and explicitly start the receiver.
3. On iPhone, select videos/photos in LocalSend and choose Vectrail. Vectrail displays a receiving request; approve the specific request only if the sender and listed files look right.
4. Received files are staged, checked for size and supported media signature (also SHA-256 if supplied), then published without overwriting existing files. Select completed files to add to the project.
5. Stop receiving or close the panel when done. The receiver does not start at launch and does not auto-approve or edit Windows firewall settings. If discovery fails, confirm the devices are on the same LAN and that organizational or OS network controls allow LocalSend.

Current limits: 4 GiB per file, 8 GiB per receiving session, up to 100 files. For larger videos use USB. On-disk originals remain separate from the project and should be backed up with it.

Reference: [LocalSend protocol](https://github.com/localsend/protocol), independently implemented v2.2 HTTPS receiver, with per-session ephemeral TLS identity and sender approval. This is not a full LocalSend replacement, nor is it a new iOS app. True iOS-to-Windows interoperability remains to be tested on physical devices.

## 安全与升级

- USB 只读；不会自动建立信任、读取未选中的文件内容或删除手机原片。
- 无线必须手动开启与批准，不公开监听公网，不自动更改防火墙。
- 拷贝完成后再明确选择入库，避免误改其他项目。
- 安装版直接升级、便携版替换 EXE，详见 [Windows 升级指南](UPGRADE_GUIDE.md)。
