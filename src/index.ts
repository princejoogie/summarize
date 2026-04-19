import { createWriteStream } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { parseArgs } from "./cli";
import { CHATTERBOX_PATH, STATE_DIR, WHISPER_MODEL } from "./config";
import { createFilePaths, createSummaryPrompt, fileExists, shellEscape } from "./files";
import { formatLogMessage, logStep, runWithLogWindow } from "./terminal";
import type { FilePaths } from "./types";

await main();

async function main() {
  const options = parseArgs(Bun.argv.slice(2));
  const files = createFilePaths(options.url);

  await mkdir(STATE_DIR, { recursive: true });

  if (await fileExists(files.summaryPath)) {
    logStep("Using cached summary...");
    process.stdout.write(await readFile(files.summaryPath, "utf8"));

    if (options.listen) {
      await playSummary(files);
    }

    return;
  }

  await runWithLogWindow("Cleaning up temporary files", 0, "sh", ["-lc", `rm -rf ${shellEscape(files.transcriptPrefix)}*`]);
  await runWithLogWindow("Downloading audio", 3, "yt-dlp", [
    "--extract-audio",
    "--audio-format",
    "mp3",
    "--output",
    files.transcriptPrefix,
    options.url,
  ]);
  await runWithLogWindow("Generating transcript", 3, "whisper-cli", [
    "-otxt",
    "-m",
    WHISPER_MODEL,
    "-l",
    "auto",
    files.transcriptPrefix,
  ]);

  await runSummary(files);

  if (options.listen) {
    await playSummary(files);
  }
}

async function runSummary(files: FilePaths) {
  const summaryFile = createWriteStream(files.summaryPath, { flags: "w" });
  process.stderr.write(`${formatLogMessage("Summarizing transcript...")}\n`);
  const proc = Bun.spawn(["opencode", "run", createSummaryPrompt(files.transcriptPath)], {
    stdout: "pipe",
    stderr: "inherit",
  });

  try {
    const reader = proc.stdout.getReader();

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      process.stdout.write(value);
      summaryFile.write(value);
    }

    const exitCode = await proc.exited;
    if (exitCode !== 0) {
      process.exit(exitCode);
    }
  } finally {
    summaryFile.end();
  }
}

async function playSummary(files: FilePaths) {
  if (await fileExists(files.audioPath)) {
    logStep("Using cached audio...");
    await runWithLogWindow("Playing cached audio", 0, "ffplay", ["-autoexit", "-nodisp", files.audioPath]);
    return;
  }

  await runWithLogWindow(
    "Playing summary",
    0,
    `${CHATTERBOX_PATH}/.venv/bin/python`,
    [`${CHATTERBOX_PATH}/tts_play.py`, "-o", files.audioPath, files.summaryPath],
  );
}
