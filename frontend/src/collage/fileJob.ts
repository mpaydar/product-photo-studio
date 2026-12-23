export interface FileJob {
  serverId: string;
  file: ServerFile;
}

export interface ServerFile {
  id: string;
  status: "waiting" | "working" | "done" | "failed";
  download_url: string;
  safe: boolean;
}

/** A file the computer is making, kept so it carries on after the seller leaves the page. */
export const JOB = (key: string) => `studio.collageFile.${key}`;
