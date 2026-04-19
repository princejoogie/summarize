import chalk from "chalk";
import { spinners } from "ora";
import type { OutputState, TaskStatus } from "./types";

const TASK_SPINNER = spinners.dots;

export async function runWithLogWindow(message: string, lineCount: number, command: string, args: string[]) {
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

export function formatLogMessage(message: string) {
  return chalk.white(message);
}

export function logStep(message: string) {
  if (process.stderr.isTTY) {
    return;
  }

  process.stderr.write(`${formatLogMessage(message)}\n`);
}

function createOutputState(): OutputState {
  return {
    partial: "",
    lines: [],
  };
}

function appendOutput(state: OutputState, text: string) {
  const normalized = text.replace(/\r/g, "\n");
  const parts = (state.partial + normalized).split("\n");
  state.partial = parts.pop() ?? "";
  state.lines.push(...parts);
  state.lines = state.lines.slice(-200);
}

function renderTaskBlock(message: string, lineCount: number, state: OutputState, status: TaskStatus) {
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

function finishLogWindow(message: string, success: boolean) {
  process.stderr.write(`${message} ${formatMarker(success)}\n`);
}

function formatTaskLine(message: string, status: TaskStatus) {
  const indicator = status.kind === "running"
    ? chalk.cyan(TASK_SPINNER.frames[status.frameIndex] ?? TASK_SPINNER.frames[0] ?? "-")
    : formatMarker(status.success);

  return truncateForTerminal(`${indicator} ${chalk.white(message)}`);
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
