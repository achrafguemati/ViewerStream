# ViewerStream

A Vencord plugin for watching Discord streams the way you want.

## Features

- **Choose several allowed qualities** - pick any combination of Source, 1440p, 1080p, 720p, 480p, and 360p. The best selected quality is used first.
- **Automatic fallback** - if your connection struggles, the plugin drops to the next allowed quality instead of letting the stream stop. When the connection is stable again, it steps back up.
- **One saved setup** - your allowed qualities are reused for every stream, including after restarting Discord.
- **Right-click a stream → Stream Quality** - change the allowed qualities without opening settings.
- **Stream volume boost** - Discord plays stream audio at 18% by default. Raise it to 100% or boost it up to 500%.
- **No audio ducking** - stops Discord from lowering stream audio when other people speak.

## Install (Windows)

1. Install [Vencord](https://vencord.dev/) from source. The plugin has to be built into Vencord, so you need the source folder (the one containing `package.json` and `src\userplugins`).
2. Download this repository: click **Code → Download ZIP** and extract it.
3. Double-click **`install.bat`**.
4. If the installer does not find your Vencord folder automatically, paste its path when asked.
5. The installer copies `viewerStream` into `Vencord/src/userplugins` and runs `pnpm build`.
6. Fully quit Discord from the tray icon (not just close the window), reopen it, and enable **ViewerStream** in **Vencord → Plugins**.

### Manual install

1. Copy the `viewerStream` folder into `Vencord/src/userplugins/viewerStream`.
2. In the Vencord folder run:

   ```bash
   pnpm install
   pnpm build
   ```

3. Restart Discord and enable **ViewerStream**.

### Updating

Download the new version and run `install.bat` again. It overwrites the plugin folder and rebuilds Vencord.

## Usage

- Open **Vencord → Plugins → ViewerStream** and tick the qualities you allow. Set stream volume there too.
- Or right-click any stream and use **Stream Quality** to tick or untick qualities quickly.
- At least one quality stays selected. If you turn them all off, the plugin falls back to **Auto (let Discord decide)**.

## Notes

- Viewer quality is a request. The streamer's encode settings and your connection are the real limits.
- Automatic fallback uses Discord's own media statistics (packet loss, received resolution, and frame rate).
- The volume boost is applied to the stream audio connection only. Very high values can distort loud audio.

## License

GPL-3.0-or-later. See [LICENSE](LICENSE).
