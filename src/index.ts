import { createWriteStream } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import chalk from "chalk";
import { Command } from "commander";
import ora from "ora";

const CHATTERBOX_PATH = process.env.CHATTERBOX_PATH ?? "/home/joogie/documents/codes/github/chatterbox";
const STATE_DIR = path.join(homedir(), ".local", "state", "summarize");
const WHISPER_MODEL = "/home/joogie/documents/codes/whisper.cpp/models/ggml-small.bin";

type Options = {
  listen: boolean;
  url: string;
};

type FilePaths = {
  transcriptPrefix: string;
  transcriptPath: string;
  summaryPath: string;
  audioPath: string;
};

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

  logStep("Summarizing transcript...");
  await runSummary(files);

  if (options.listen) {
    await playSummary(files);
  }
}

function parseArgs(argv: string[]): Options {
  const program = new Command();

  program
    .name("summarize")
    .description("Summarize a YouTube video transcript")
    .option("--listen", "Play the generated summary after summarizing")
    .argument("[youtube_url]", "YouTube URL to summarize")
    .helpOption("--help", "Show this help message")
    .allowExcessArguments(false)
    .configureOutput({
      outputError: (str, write) => write(str),
    });

  program.parse(argv, { from: "user" });

  const url = program.args[0];
  if (typeof url !== "string" || url.length === 0) {
    process.stderr.write("Error: No URL provided\n");
    program.outputHelp({ error: true });
    process.exit(1);
  }

  return {
    listen: program.opts<{ listen?: boolean }>().listen === true,
    url,
  };
}

async function runSummary(files: FilePaths) {
  const summaryFile = createWriteStream(files.summaryPath, { flags: "w" });
  const spinner = process.stderr.isTTY
    ? ora({
        text: formatLogMessage("Summarizing transcript..."),
        stream: process.stderr,
      }).start()
    : null;
  const proc = Bun.spawn(["opencode", "run", createSummaryPrompt(files.transcriptPath)], {
    stdout: "pipe",
    stderr: "inherit",
  });

  try {
    const reader = proc.stdout.getReader();
    let sawOutput = false;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!sawOutput) {
        sawOutput = true;
        spinner?.stop();
      }
      process.stdout.write(value);
      summaryFile.write(value);
    }

    const exitCode = await proc.exited;
    if (!sawOutput) {
      finishSpinner(spinner, "Summarizing transcript", exitCode === 0);
    }
    if (exitCode !== 0) {
      process.exit(exitCode);
    }
  } finally {
    spinner?.stop();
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

async function runWithLogWindow(message: string, lineCount: number, command: string, args: string[]) {
  const spinner = process.stderr.isTTY && lineCount === 0
    ? ora({
        text: formatLogMessage(`${message}...`),
        stream: process.stderr,
      }).start()
    : null;

  logStep(`${message}...`);

  const proc = Bun.spawn([command, ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });

  const decoder = new TextDecoder();
  const state = createOutputState();
  let combinedOutput = "";
  let renderTimer: ReturnType<typeof setInterval> | null = null;

  const consume = async (stream: ReadableStream<Uint8Array>) => {
    const reader = stream.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (spinner) {
        spinner.stop();
      }
      const text = decoder.decode(value, { stream: true });
      combinedOutput += text;
      appendOutput(state, text);
    }
  };

  if (process.stderr.isTTY && lineCount > 0) {
    process.stderr.write("\n".repeat(lineCount));
    renderTimer = setInterval(() => {
      renderLogWindow(lineCount, state.lines, state.partial);
    }, 200);
  }

  try {
    await Promise.all([consume(proc.stdout), consume(proc.stderr)]);
    const exitCode = await proc.exited;

    if (renderTimer) {
      clearInterval(renderTimer);
      renderLogWindow(lineCount, state.lines, state.partial);
    }

    if (spinner) {
      finishSpinner(spinner, message, exitCode === 0);
    } else {
      finishLogWindow(message, lineCount, exitCode === 0);
    }

    if (exitCode !== 0) {
      if (!process.stderr.isTTY || lineCount === 0) {
        process.stderr.write(combinedOutput);
      }
      process.exit(exitCode);
    }
  } finally {
    spinner?.stop();
    if (renderTimer) {
      clearInterval(renderTimer);
    }
  }
}

function createOutputState() {
  return {
    partial: "",
    lines: [] as string[],
  };
}

function appendOutput(state: { partial: string; lines: string[] }, text: string) {
  const normalized = text.replace(/\r/g, "\n");
  const parts = (state.partial + normalized).split("\n");
  state.partial = parts.pop() ?? "";
  state.lines.push(...parts);
  state.lines = state.lines.slice(-200);
}

function renderLogWindow(lineCount: number, lines: string[], partial: string) {
  if (!process.stderr.isTTY || lineCount <= 0) {
    return;
  }

  const displayLines = partial ? [...lines, partial] : lines;
  const windowLines = displayLines.slice(-lineCount);
  const padded = Array.from({ length: lineCount }, (_, index) => windowLines[index] ?? "");

  process.stderr.write(`\u001B[${lineCount}A`);
  for (const line of padded) {
    process.stderr.write(`\u001B[2K\r  ${line}\n`);
  }
}

function finishLogWindow(message: string, lineCount: number, success: boolean) {
  const marker = formatMarker(success);

  if (!process.stderr.isTTY) {
    process.stderr.write(`${formatLogPrefix()} ${message} ${marker}\n`);
    return;
  }

  if (lineCount === 0) {
    process.stderr.write(`\u001B[1A\u001B[2K\r${formatLogPrefix()} ${message} ${marker}\n`);
    return;
  }

  process.stderr.write(`\u001B[${lineCount + 1}A\u001B[2K\r${formatLogPrefix()} ${message} ${marker}\n`);
  process.stderr.write(`\u001B[${lineCount}M`);
}

function logStep(message: string) {
  if (process.stderr.isTTY) {
    return;
  }

  process.stderr.write(`${formatLogMessage(message)}\n`);
}

function finishSpinner(spinner: ReturnType<typeof ora> | null, message: string, success: boolean) {
  if (!spinner) {
    return;
  }

  if (success) {
    spinner.succeed(formatLogMessage(`${message} ${formatMarker(true)}`));
  } else {
    spinner.fail(formatLogMessage(`${message} ${formatMarker(false)}`));
  }
}

function formatLogPrefix() {
  return chalk.cyan("[LOG]");
}

function formatLogMessage(message: string) {
  return `${formatLogPrefix()} ${chalk.white(message)}`;
}

function formatMarker(success: boolean) {
  return success ? chalk.green("✓") : chalk.red("x");
}

function createFilePaths(url: string): FilePaths {
  const fileStem = createFileStem(url);
  const transcriptPrefix = path.join(STATE_DIR, `${fileStem}.mp3`);

  return {
    transcriptPrefix,
    transcriptPath: `${transcriptPrefix}.txt`,
    summaryPath: `${transcriptPrefix}.summary`,
    audioPath: path.join(STATE_DIR, `${fileStem}.wav`),
  };
}

function createFileStem(url: string) {
  const hash = createHash("sha256").update(url).digest("hex").slice(0, 10);
  const videoId = extractYouTubeVideoId(url);

  if (videoId) {
    return `${videoId}-${hash}`;
  }

  return `summary-${hash}`;
}

function extractYouTubeVideoId(url: string) {
  try {
    const parsedUrl = new URL(url);
    const host = parsedUrl.hostname.replace(/^www\./, "");

    if (host === "youtu.be") {
      return sanitizePathPart(parsedUrl.pathname.slice(1));
    }

    if (host === "youtube.com" || host.endsWith(".youtube.com")) {
      const videoId = parsedUrl.searchParams.get("v");
      if (videoId) {
        return sanitizePathPart(videoId);
      }
    }
  } catch {
    return null;
  }

  return null;
}

function sanitizePathPart(value: string) {
  const sanitized = value.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 64);
  return sanitized.length > 0 ? sanitized : null;
}

function createSummaryPrompt(transcriptPath: string) {
  return `You are a summarizer.

Read the transcript at \`${transcriptPath}\` and write a concise summary.

Reply with only the summary.
Do not ask follow-up questions.
Do not add prefaces, explanations, or meta commentary.
Do not say things like 'the transcript says' or 'here is a summary' or anything along those lines.

You may insert occasional reaction markers when they fit naturally.
Allowed markers: [clear throat], [sigh], [shush], [cough], [groan], [sniff], [gasp], [chuckle], [laugh].

Example: Hi everyone, [clear throat] I'm so excited to be here with all of you!`;
}

function shellEscape(value: string) {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

async function fileExists(filePath: string) {
  const file = Bun.file(filePath);
  return await file.exists();
}
