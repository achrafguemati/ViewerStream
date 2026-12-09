# ViewerStream

A Vencord plugin for watching Discord streams the way you want.

## Features

- **Choose several allowed qualities** - pick any combination of Source, 1440p, 1080p, 720p, 480p, and 360p. The best selected quality is used first.
- **Automatic fallback** - if your connection struggles, the plugin drops to the next allowed quality instead of letting the stream stop. When the connection is stable again, it steps back up.
- **One saved setup** - your allowed qualities are reused for every stream, including after restarting Discord.
- **Right-click a stream → Stream Quality** - change the allowed qualities without opening settings.
- **Stream volume boost** - Discord plays stream audio at 18% by default. Raise it to 100% or boost it up to 500%.
- **No audio ducking** - stops Discord from lowering stream audio when other people speak.

## Install

1. Install [Vencord](https://vencord.dev/) for Discord desktop.
2. Copy the `viewerStream` folder into your Vencord source at:

   ```
   Vencord/src/userplugins/viewerStream
   ```

3. Build Vencord:

   ```bash
   pnpm install
   pnpm build
   ```

4. Restart Discord and enable **ViewerStream** in **Vencord → Plugins**.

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
