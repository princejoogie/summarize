import { Command } from "commander";
import type { Options } from "./types";

export function parseArgs(argv: string[]): Options {
  const program = new Command();

  program
    .name("summarize")
    .description("Summarize a YouTube video transcript")
    .option("--config", "Configure chatterbox and whisper model paths")
    .option("--listen", "Play the generated summary after summarizing")
    .argument("[youtube_url]", "YouTube URL to summarize")
    .helpOption("--help", "Show this help message")
    .allowExcessArguments(false)
    .configureOutput({
      outputError: (str, write) => write(str),
    });

  program.parse(argv, { from: "user" });
  const opts = program.opts<{ config?: boolean; listen?: boolean }>();

  if (opts.config === true) {
    return {
      config: true,
      listen: false,
      url: null,
    };
  }

  const url = program.args[0];
  if (typeof url !== "string" || url.length === 0) {
    process.stderr.write("Error: No URL provided\n");
    program.outputHelp({ error: true });
    process.exit(1);
  }

  return {
    config: false,
    listen: opts.listen === true,
    url,
  };
}
