# summarize

CLI for turning a YouTube video into a cached text summary, with optional text-to-speech playback.

Built with Bun and TypeScript.

## Features

- Downloads audio from a YouTube URL with `yt-dlp`
- Transcribes audio with `whisper-cli`
- Summarizes the transcript with `opencode run`
- Optionally generates and plays TTS audio with `chatterbox`
- Caches transcript, summary, and generated audio per video URL
- Builds to a single executable with Bun

## Requirements

This project depends on external tools that are not bundled into the binary.

- `bun`
- `yt-dlp`
- `whisper-cli`
- `opencode`
- `ffplay`
- a working `chatterbox` checkout for `--listen`
- a Whisper model file compatible with `whisper-cli`

## Installation

Clone the repository and install dependencies:

```bash
bun install
```

Build the executable:

```bash
bun run build
```

The compiled binary is written to:

```bash
./dist/summarize
```

## Configuration

Run the config flow before first use:

```bash
bun run src/index.ts --config
```

Or with the compiled binary:

```bash
./dist/summarize --config
```

The setup prompts for:

- the `chatterbox` project directory
- the Whisper model path

Config is stored at:

```bash
~/.config/summarize/config.json
```

Example:

```json
{
  "chatterboxPath": "/path/to/chatterbox",
  "whisperModel": "/path/to/ggml-small.bin"
}
```

If config is missing during a normal run, the CLI launches setup and exits. Re-run the command after saving config.

`CHATTERBOX_PATH` can still override the configured `chatterboxPath` at runtime.

## Usage

Summarize a video:

```bash
./dist/summarize "https://www.youtube.com/watch?v=VIDEO_ID"
```

Summarize and play the result:

```bash
./dist/summarize --listen "https://www.youtube.com/watch?v=VIDEO_ID"
```

Show help:

```bash
./dist/summarize --help
```

## Caching

State files are stored under:

```bash
~/.local/state/summarize/
```

For each URL, the CLI generates stable file names derived from the video URL.

Cached artifacts include:

- downloaded audio
- transcript text
- generated summary
- generated TTS audio

Current cache behavior:

- if a summary already exists, it is printed immediately
- if `--listen` is used and cached TTS audio exists, it plays the cached `.wav`
- otherwise the CLI runs the missing steps and writes the results back into the cache

## Development

Run the TypeScript entrypoint directly:

```bash
bun run dev -- "https://www.youtube.com/watch?v=VIDEO_ID"
```

Type-check:

```bash
bun run typecheck
```

Build:

```bash
bun run build
```

Clean build output and local summarize state:

```bash
bun run clean
```

## Project Structure

```text
src/
  cli.ts       Argument parsing
  config.ts    Config loading and setup
  files.ts     Cache paths and prompt construction
  terminal.ts  Terminal UI and process log window
  types.ts     Shared types
  index.ts     Main orchestration flow
```

## Notes

- The binary is self-contained from Bun's side, but it still relies on external tools like `yt-dlp`, `whisper-cli`, `opencode`, and `ffplay` being available on the system.
- Summary generation is intentionally streamed directly from `opencode run` instead of being wrapped in a custom spinner, since `opencode` already manages its own terminal output.
