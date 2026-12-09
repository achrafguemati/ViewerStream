# ViewerStream

A Vencord plugin for watching Discord streams the way you want.

## Features

- **One saved stream quality** — choose Auto, Source, 1440p, 1080p, 720p, 480p, or 360p once and it is reused for every stream.
- **Right-click a stream → Stream Quality** — change it without opening settings.
- **Stream volume boost** — Discord plays stream audio at 18% by default. Raise it to 100% or boost it up to 500%.
- **No audio ducking** — stops Discord from lowering stream audio when other people speak.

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

- Open **Vencord → Plugins → ViewerStream** and pick a quality and stream volume.
- Or right-click any stream and use **Stream Quality**.

Your quality choice is saved and applied automatically the next time you watch a stream.

## Notes

- Viewer quality is a request. The streamer's encode settings and your connection are the real limits.
- The volume boost is applied to the stream audio connection only. Very high values can distort loud audio.

## License

GPL-3.0-or-later. See [LICENSE](LICENSE).
