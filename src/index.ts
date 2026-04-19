import { createWriteStream } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import chalk from "chalk";
import { Command } from "commander";
import ora, { spinners } from "ora";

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

type OutputState = {
  partial: string;
  lines: string[];
};

const TASK_SPINNER = spinners.dots;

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

async function runWithLogWindow(message: string, lineCount: number, command: string, args: string[]) {
  const useTTY = process.stderr.isTTY;

  if (!useTTY) {
    logStep(`${message}...`);
  } else {
    process.stderr.write(`${formatTaskLine(message, { kind: "running", frameIndex: 0 })}\n`);
    process.stderr.write("\n".repeat(lineCount));
  }

  const proc = Bun.spawn([command, ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });

  const decoder = new TextDecoder();
  const state = createOutputState();
  let combinedOutput = "";
  let renderTimer: ReturnType<typeof setInterval> | null = null;
  let frameIndex = 0;

  const consume = async (stream: ReadableStream<Uint8Array>) => {
    const reader = stream.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const text = decoder.decode(value, { stream: true });
      combinedOutput += text;
      appendOutput(state, text);
    }
  };

  if (useTTY) {
    renderTimer = setInterval(() => {
      frameIndex = (frameIndex + 1) % TASK_SPINNER.frames.length;
      renderTaskBlock(message, lineCount, state, { kind: "running", frameIndex });
    }, TASK_SPINNER.interval);
  }

  try {
    await Promise.all([consume(proc.stdout), consume(proc.stderr)]);
    const exitCode = await proc.exited;

    if (renderTimer) {
      clearInterval(renderTimer);
      renderTimer = null;
    }

    if (useTTY) {
      renderTaskBlock(message, lineCount, state, { kind: "done", success: exitCode === 0 });
      collapseTaskBlock(lineCount);
    } else {
      finishLogWindow(message, exitCode === 0);
    }

    if (exitCode !== 0) {
      if (!useTTY) {
        process.stderr.write(combinedOutput);
      }
      process.exit(exitCode);
    }
  } finally {
    if (renderTimer) {
      clearInterval(renderTimer);
    }
  }
}

function createOutputState(): OutputState {
  return {
    partial: "",
    lines: [] as string[],
  };
}

function appendOutput(state: OutputState, text: string) {
  const normalized = text.replace(/\r/g, "\n");
  const parts = (state.partial + normalized).split("\n");
  state.partial = parts.pop() ?? "";
  state.lines.push(...parts);
  state.lines = state.lines.slice(-200);
}

function renderTaskBlock(
  message: string,
  lineCount: number,
  state: OutputState,
  status: { kind: "running"; frameIndex: number } | { kind: "done"; success: boolean },
) {
  if (!process.stderr.isTTY) {
    return;
  }

  const totalLines = lineCount + 1;
  process.stderr.write(`\u001B[${totalLines}A`);

  process.stderr.write(`\u001B[2K\r${formatTaskLine(message, status)}\n`);

  const displayLines = state.partial ? [...state.lines, state.partial] : state.lines;
  const windowLines = displayLines.slice(-lineCount);
  const padded = Array.from({ length: lineCount }, (_, index) => windowLines[index] ?? "");

  for (const line of padded) {
    process.stderr.write(`\u001B[2K\r  ${truncateForTerminal(line, 2)}\n`);
  }
}

function collapseTaskBlock(lineCount: number) {
  if (!process.stderr.isTTY || lineCount === 0) {
    return;
  }

  process.stderr.write(`\u001B[${lineCount}A\u001B[${lineCount}M`);
}

function formatTaskLine(
  message: string,
  status: { kind: "running"; frameIndex: number } | { kind: "done"; success: boolean },
) {
  const prefix = formatLogPrefix();
  const indicator = status.kind === "running"
    ? chalk.cyan(TASK_SPINNER.frames[status.frameIndex] ?? TASK_SPINNER.frames[0] ?? "-")
    : formatMarker(status.success);

  return truncateForTerminal(`${prefix} ${indicator} ${chalk.white(message)}`);
}

function finishLogWindow(message: string, success: boolean) {
  const marker = formatMarker(success);

  process.stderr.write(`${formatLogPrefix()} ${message} ${marker}\n`);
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
  return "";
}

function formatLogMessage(message: string) {
  const prefix = formatLogPrefix();
  return prefix ? `${prefix} ${chalk.white(message)}` : chalk.white(message);
}

function formatMarker(success: boolean) {
  return success ? chalk.green("✓") : chalk.red("x");
}

function truncateForTerminal(text: string, indent = 0) {
  const sanitized = text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1A\x1C-\x1F\x7F]/g, "");
  const columns = process.stderr.columns ?? 80;
  const maxWidth = Math.max(20, columns - indent);

  if (stringWidth(sanitized) <= maxWidth) {
    return sanitized;
  }

  return `${sliceVisible(sanitized, Math.max(0, maxWidth - 3))}...`;
}

function stringWidth(text: string) {
  return stripAnsi(text).length;
}

function sliceVisible(text: string, maxWidth: number) {
  let visible = 0;
  let index = 0;

  while (index < text.length && visible < maxWidth) {
    if (text[index] === "\u001B") {
      const end = text.indexOf("m", index);
      if (end === -1) {
        break;
      }
      index = end + 1;
      continue;
    }

    visible += 1;
    index += 1;
  }

  return text.slice(0, index);
}

function stripAnsi(text: string) {
  return text.replace(/\u001B\[[0-9;]*m/g, "");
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
Do not say things like 'the transcript says..', 'here is a summary..', 'reading the transcript..' or anything along those lines.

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
