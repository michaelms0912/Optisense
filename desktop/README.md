# Windows desktop build

Use Windows 10 or 11 x64 with current Microsoft Edge. Double-click `Optisense.exe` to launch the dashboard in an Edge app window. The launcher exits immediately after starting Edge. It runs with the current user's permissions and starts no server, updater, game hook or tray process. Windows may display a reputation warning for unsigned builds.

The executable embeds the complete production dashboard. Each launch replaces `%LOCALAPPDATA%\Optisense\index.html` and opens it as a local file. The dedicated Edge profile in `%LOCALAPPDATA%\Optisense\Profile` retains app settings and history across updates. Normal Edge policies and browser services still apply. Keep the current profile if you want to retain progress. To remove all app data, close all Optisense windows and delete the Optisense folder under Local AppData. This leaves original recordings untouched when stored outside that folder.

## Build from source

Run these commands from the repository root with Node, npm and Python 3 in a virtual environment. The pip package provides Zig's Windows compiler, so a Linux build machine also works.

```sh
npm ci
npm run build
python -m pip install ziglang==0.14.1
python desktop/build.py
```

The script checks the Windows x64 GUI header and verifies the embedded HTML byte-for-byte before writing `dist/Optisense.exe`. It prints a SHA-256 digest for that build. Keep the executable outside `dist` if you need to retain it across frontend rebuilds.

## Windows smoke check

Open the executable from a path containing spaces and verify that the dashboard loads offline in a dedicated window. Import a short supported recording, wait for the results and open a replay. Close the window and relaunch. Confirm that settings and saved sessions persist. A managed browser can block local files or override profile settings.
