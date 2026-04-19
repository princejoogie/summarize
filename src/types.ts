export type Options = {
  listen: boolean;
  url: string;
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
