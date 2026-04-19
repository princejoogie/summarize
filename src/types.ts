export type Options = {
  config: boolean;
  listen: boolean;
  url: string | null;
};

export type AppConfig = {
  chatterboxPath: string;
  whisperModel: string;
};

export type FilePaths = {
  transcriptPrefix: string;
  transcriptPath: string;
  summaryPath: string;
  audioPath: string;
};

export type OutputState = {
  partial: string;
  lines: string[];
};

export type TaskStatus = { kind: "running"; frameIndex: number } | { kind: "done"; success: boolean };
