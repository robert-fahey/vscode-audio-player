# Audio Player for VS Code

Play FLAC, WAV, and MP3 files in a VS Code editor tab. The player shows a waveform, the transport controls, and the file details.

![The Audio Player in VS Code with a FLAC file open. The tab shows a waveform with the played part in blue. Below it are the play controls and a table of file details.](docs/screenshot.png)

## Features

- Waveform that you can click or drag to seek, with the time at the pointer position
- Play and pause, skip 5 seconds, loop, speed from 0.5× to 2×, volume, and mute
- Keyboard shortcuts for all controls
- File details from the file header: codec, sample rate, bit depth, bitrate (VBR included), channels, and duration
- Tags: title, artist, album, date, genre, BPM, key, and track number
- One file plays at a time. When you start a file, the player pauses all other files.
- The editor keeps its position, volume, loop, and speed when you move to a different tab.
- The colors come from your VS Code theme.
- No runtime dependencies and no build step

## Install

1. Download `audio-player-0.1.0.vsix` from the [latest release](https://github.com/robert-fahey/vscode-audio-player/releases/latest).
2. Run this command:

   ```sh
   code --install-extension audio-player-0.1.0.vsix
   ```

3. Open a `.flac`, `.wav`, or `.mp3` file.

The extension is not on the Visual Studio Marketplace.

## Use

Open an audio file from the Explorer. The file opens in the player. To start playback, click the play button or push Space.

To open a file in a different editor, right-click the editor tab and select **Reopen Editor With…**. To change the default editor for a file type, use the `workbench.editorAssociations` setting.

### Keyboard shortcuts

| Key | Action |
| --- | --- |
| Space or K | Play or pause |
| ← or → | Move back or forward 5 seconds |
| Shift+← or Shift+→ | Move back or forward 1 second |
| ↑ or ↓ | Increase or decrease the volume |
| Home or End | Go to the start or the end |
| 0 to 9 | Go to 0% to 90% of the file |
| L | Turn loop on or off |
| M | Mute or unmute |
| [ or ] | Decrease or increase the speed |

### Settings

| Setting | Default | Description |
| --- | --- | --- |
| `audioPlayer.volume` | `0.8` | The start volume, from 0 to 1 |

## Supported formats

| Format | Playback | File details | Tags |
| --- | --- | --- | --- |
| FLAC | 16-bit and 24-bit | STREAMINFO block | Vorbis comments |
| WAV | PCM 8, 16, 24, and 32-bit, 32-bit float | `fmt ` chunk | `LIST/INFO` chunk |
| MP3 | MPEG-1, 2, and 2.5 Layer III, CBR and VBR | Frame header and Xing/Info header | ID3v2.3 and ID3v2.4 |

The extension reads the file details and the tags from the first 512 KB of the file. VS Code uses its own audio decoder (Chromium) for playback. If that decoder cannot read a file, the player shows an error message.

## Limits

- Audio does not start until you click in the player. VS Code blocks playback that starts without a user action. Thus, the extension has no auto-play setting.
- For a file larger than 600 MB, the player shows a seek bar and no waveform. This limit keeps memory use low.
- ID3v2.2 tags are not read. These tags are rare.
- The extension works with local files only.

## How it works

The extension is a VS Code custom editor (`CustomReadonlyEditorProvider`).

| File | Job |
| --- | --- |
| `src/extension.js` | Registers the custom editor, reads the metadata, and builds the webview HTML |
| `src/metadata.js` | Parses the FLAC, WAV, and MP3 headers and tags |
| `media/player.js` | Plays the audio, draws the waveform, and handles the controls and the keys |
| `media/player.css` | Styles the player with the VS Code theme variables |

The webview plays the file with an HTML `<audio>` element. For the waveform, the webview decodes the file at 11,025 Hz with `OfflineAudioContext`. The low sample rate uses less memory than a decode at the full rate.

## Development

1. Clone this repository.
2. Open the folder in VS Code.
3. Push F5 to start an Extension Development Host window.

To make a `.vsix` package, run `npm run package`.

### Smoke test

The smoke test downloads a separate copy of VS Code (about 340 MB). Then it opens each test file in the player. For each file, the test makes sure that:

- the metadata loads
- the waveform decodes
- the audio element can seek to 60% of the file

The test does not start playback, because VS Code blocks playback without a click.

You need ffmpeg to make the test files. Close all other VS Code windows before you start the test. Run these commands:

```sh
npm run fixtures
npm install --no-save @vscode/test-electron
npm test
```

## License

MIT. See [LICENSE](LICENSE).
