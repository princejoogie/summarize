# summarize

YouTube-to-summary CLI built with Bun and TypeScript.

## Build

This project uses Bun's executable compilation support to emit a single binary from one TypeScript entrypoint.

```bash
bun run build
```

Output:

```bash
./dist/summarize
```

## Usage

```bash
bun run src/index.ts --help
./dist/summarize --help
```

State files are stored under:

```bash
~/.local/state/summarize/
```

The audio, transcript, and summary files use a stable per-URL filename based on the YouTube URL.
