import { createHash } from "node:crypto";
import path from "node:path";
import { STATE_DIR } from "./config";
import type { FilePaths } from "./types";

export function createFilePaths(url: string): FilePaths {
  const fileStem = createFileStem(url);
  const transcriptPrefix = path.join(STATE_DIR, `${fileStem}.mp3`);

  return {
    transcriptPrefix,
    transcriptPath: `${transcriptPrefix}.txt`,
    summaryPath: `${transcriptPrefix}.summary`,
    audioPath: path.join(STATE_DIR, `${fileStem}.wav`),
  };
}

export function createSummaryPrompt(transcriptPath: string) {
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

export function shellEscape(value: string) {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export async function fileExists(filePath: string) {
  const file = Bun.file(filePath);
  return await file.exists();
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
