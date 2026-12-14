# ViewerStream

A Vencord userplugin that lets you choose which stream qualities you allow and boosts the audio of the stream you are watching, without touching normal voice audio.

> [!WARNING]
> Client mods are against Discord's Terms of Service. Use this plugin at your own risk and respect the rules of every server you are in.

## Download

[![Download install.bat](https://img.shields.io/badge/Download-install.bat-2ea44f?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/achrafguemati/ViewerStream/releases/latest/download/install.bat)

Click the button to download `install.bat` from the latest release. The installer downloads the plugin files automatically, so you do not need to download a ZIP or extract anything. If your browser opens the file instead of saving it, right-click the link and choose **Save link as**.

## How to run (Windows)

1. Click **Download install.bat** above.
2. Double-click the downloaded file. If Windows SmartScreen appears, choose **More info → Run anyway**.
3. The installer looks for your Vencord source folder. If it cannot find it, paste the path to the folder that contains `package.json` and `src\userplugins`.
4. It copies `viewerStream` into `Vencord/src/userplugins` and runs `pnpm build`. If `node_modules` is missing, it runs `pnpm install` first.
5. Fully quit Discord from the tray icon (not just close the window), reopen it, and enable **ViewerStream** in **Settings → Vencord → Plugins**.

Requirements: Windows and a Vencord checkout built from source. Node.js is downloaded automatically if it is missing, and pnpm is installed or enabled automatically.

## What this version changes

- Pick any combination of allowed stream qualities: Source, 1440p, 1080p, 720p, 480p, and 360p.
- Automatic fallback: the best selected quality is used first, and the plugin drops to the next one when the connection struggles instead of stopping the stream. It steps back up when the connection is stable.
- Real stream volume boost from 100% to 500%. Discord's own stream slider caps at 200%; the plugin uses a Web Audio gain node, so 500% really is 5×.
- A **Stream Boost** slider in the stream right-click menu, next to **Stream Quality**.
- Optional no-ducking mode, so Discord does not lower stream audio when other people speak.
- One-click Windows installer.

## How it works, in short

**Quality.** Discord lets the viewer request a resolution with `VIDEO_SIZE_UPDATE`. The plugin builds a quality ladder from your selected qualities, removes anything above the streamer's maximum resolution, and requests the best remaining one. Every 3 seconds it reads Discord's own media statistics (packet loss, received resolution, and frame rate). If the stream is struggling, it drops one step; after a stable period, it steps back up.

**Volume.** Discord plays stream audio through an `<audio>` element and clamps its volume at 100%. The plugin takes the same stream's `MediaStream`, plays it through a `GainNode`, and silences the duplicate element. The gain is applied only to the stream connection, so voice calls and other Discord sounds keep their normal volume. Turning the plugin off restores the element and removes the gain node.

**Ducking.** When enabled, the plugin disables attenuation on the stream connection only. It does not change voice audio or Discord's global volume.

## Settings

| Setting | Default | What it does |
|---|---|---|
| Allowed stream qualities | 1080p + 720p + 480p | Every quality you are happy to watch. The best one is requested first and lower ones are fallbacks. **Auto** hands the choice back to Discord. |
| Stream volume | 100% | Volume for the stream you are watching. 100% is normal full volume; values above 100% use the gain boost, up to 500%. |
| Prevent ducking | on | Stops Discord from lowering stream audio while other people speak. |

You can change the allowed qualities and the stream volume from the plugin settings, or right-click a stream and use **Stream Quality** and **Stream Boost**.

## Install

### Manual install

1. Download the repository ZIP from GitHub and copy the `viewerStream` folder into `Vencord/src/userplugins/viewerStream`
2. Run:

```bash
cd Vencord
pnpm install
pnpm build
```

Fully quit Discord, start it again, then enable **ViewerStream** in **Settings → Vencord → Plugins**.

### Updating

Download `install.bat` again and run it, or replace the `viewerStream` folder with the latest repository contents and run `pnpm build`. The installer overwrites the old plugin folder.

## Troubleshooting

**The stream quality does not change**

1. Select more than one quality, and make sure **Auto** is not selected.
2. Check the streamer's maximum resolution. The plugin never requests a quality above what the streamer is sending.
3. Wait a few seconds. Discord can take a moment to apply a new size, and the plugin retries every 3 seconds.
4. Some streams only encode one quality. In that case there is nothing to switch to.

**The volume boost is not audible**

1. Open the stream's right-click menu and check that **Stream Boost** is above 100%.
2. Make sure Discord's own stream volume is not muted or set to 0.
3. Fully quit Discord from the tray and reopen it after installing or updating the plugin.
4. Very high values can clip or distort loud audio. Try 200–300% first.
5. The boost uses Web Audio. If your Discord build uses the native voice engine for streams, the plugin falls back to Discord's own stream volume, which caps at 200%.

**Normal voice or other sounds changed**

The gain node is attached only to the `stream` media connection. If voice audio changes, disable ViewerStream, restart Discord, and re-enable it. That removes the stream graph and restores the original audio element.

**The installer cannot find Vencord**

Point it at the Vencord **source** folder, not `%APPDATA%\Vencord`. The correct folder contains `package.json` and `src\userplugins`. If you do not have it yet, clone Vencord from source first.

**Something broke after a Discord update**

Rebuild Vencord with `pnpm build`. Discord updates can change internal event names or media-engine code, and a rebuild is the first thing to try.

## Limitations

- Stream quality is a request, not a guarantee. The streamer's encoder, Discord's server, and your connection are the real limits.
- A 500% boost can distort audio that is already loud. Lower the slider if it sounds bad.
- Discord's own stream volume slider still stops at 200%. Use the plugin's **Stream Boost** slider for higher values.
- The plugin is viewer-side only. It does not change what the streamer sends, and it does not affect other viewers.
- No client modification can guarantee it will never be detected. Vencord itself is detectable in general, and Discord can change its client at any time.

## Development

```bash
pnpm test          # type-check, standalone builds, lint, format check
pnpm build --dev   # build the development renderer
```

| File | Purpose |
|---|---|
| `viewerStream/index.tsx` | Plugin definition, quality ladder and fallback, stream volume gain, context menus, settings |
| `install.bat` | Windows installer: downloads the plugin, copies it into Vencord, and builds |

## License

GPL-3.0-or-later, the same license as Vencord. See [LICENSE](LICENSE).
