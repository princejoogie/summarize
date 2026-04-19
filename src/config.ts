import { mkdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import type { AppConfig } from "./types";

export const CONFIG_DIR = path.join(homedir(), ".config", "summarize");
export const CONFIG_PATH = path.join(CONFIG_DIR, "config.json");
export const STATE_DIR = path.join(homedir(), ".local", "state", "summarize");

export async function loadConfig(): Promise<AppConfig> {
  const file = Bun.file(CONFIG_PATH);

  if (!(await file.exists())) {
    throw new Error(`Missing config file: ${CONFIG_PATH}`);
  }

  const stored = await file.json() as Partial<AppConfig>;

  if (!stored.chatterboxPath || !stored.whisperModel) {
    throw new Error(`Incomplete config file: ${CONFIG_PATH}`);
  }

  return {
    chatterboxPath: process.env.CHATTERBOX_PATH ?? stored.chatterboxPath,
    whisperModel: stored.whisperModel,
  };
}

export async function hasConfig() {
  const file = Bun.file(CONFIG_PATH);
  if (!(await file.exists())) {
    return false;
  }

  try {
    const stored = await file.json() as Partial<AppConfig>;
    return typeof stored.chatterboxPath === "string" && stored.chatterboxPath.length > 0
      && typeof stored.whisperModel === "string" && stored.whisperModel.length > 0;
  } catch {
    return false;
  }
}

export async function runConfigSetup() {
  await mkdir(CONFIG_DIR, { recursive: true });
  const current = await getCurrentConfig();

  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  try {
    const chatterboxPath = await promptForPath(rl, "Chatterbox directory", current?.chatterboxPath ?? null, "directory");
    const whisperModel = await promptForPath(rl, "Whisper model path", current?.whisperModel ?? null, "file");

    const nextConfig: AppConfig = {
      chatterboxPath,
      whisperModel,
    };

    await Bun.write(CONFIG_PATH, `${JSON.stringify(nextConfig, null, 2)}\n`);
    process.stdout.write(`Saved config to ${CONFIG_PATH}\n`);
  } finally {
    rl.close();
  }
}

async function promptForPath(
  rl: ReturnType<typeof createInterface>,
  label: string,
  currentValue: string | null,
  kind: "directory" | "file",
) {
  while (true) {
    const prompt = currentValue ? `${label} [${currentValue}]: ` : `${label}: `;
    const answer = (await rl.question(prompt)).trim();
    const value = answer.length === 0 ? currentValue : answer;

    if (!value) {
      process.stdout.write(`Path is required for ${label.toLowerCase()}\n`);
      continue;
    }

    if (await isExpectedPathType(value, kind)) {
      return value;
    }

    process.stdout.write(`Path is not a valid ${kind}: ${value}\n`);
  }
}

async function getCurrentConfig(): Promise<AppConfig | null> {
  if (!(await hasConfig())) {
    return null;
  }

  return await loadConfig();
}

async function isExpectedPathType(filePath: string, kind: "directory" | "file") {
  try {
    const info = await stat(filePath);
    return kind === "directory" ? info.isDirectory() : info.isFile();
  } catch {
    return false;
  }
}
