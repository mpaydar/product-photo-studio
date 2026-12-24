import { folderSafe } from "../studio/saveAllRun";

/** Save folder, before the tap: where the files will go. */
export function whereLine(name: string, { phone, android, folders, picked }: { phone: boolean; android: boolean; folders: boolean; picked?: string }) {
  const safe = folderSafe(name);
  if (phone) return android ? `Saves ${safe}.zip to Downloads.` : `Saves ${safe}.zip to Files › Downloads. Tap it there to open the folder.`;
  if (folders) return picked ? `Saves a folder named ${safe} in ${picked}.` : `Saves a folder named ${safe} in a folder you pick in Downloads.`;
  return `Saves ${safe}.zip to Downloads. Open it to get the folder.`;
}
