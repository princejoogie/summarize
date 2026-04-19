import { homedir } from "node:os";
import path from "node:path";

export const CHATTERBOX_PATH = process.env.CHATTERBOX_PATH ?? "/home/joogie/documents/codes/github/chatterbox";
export const STATE_DIR = path.join(homedir(), ".local", "state", "summarize");
export const WHISPER_MODEL = "/home/joogie/documents/codes/whisper.cpp/models/ggml-small.bin";
