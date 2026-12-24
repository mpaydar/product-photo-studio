import { notUploaded, usePhotos } from "./photos";
import { Notice } from "./ui";

const count = (n: number) => `${n} ${n === 1 ? "photo" : "photos"}`;
const action = "ml-2 underline underline-offset-4 font-semibold min-h-11";

/** Photos that didn't reach the server: now, and before the page was left. */
export function UploadNotes() {
  const { photos, unfinished, retryUploads, addUnfinished, forgetUnfinished } = usePhotos();
  const failed = notUploaded(photos).length;
  const kept = unfinished.filter((p) => p.file);
  const lost = unfinished.filter((p) => !p.file);
  return (
    <>
      {failed > 0 && (
        <Notice>
          Couldn't upload {count(failed)} ·
          <button type="button" className={action} onClick={retryUploads}>Try again</button>
        </Notice>
      )}
      {kept.length > 0 && (
        <Notice onClose={() => forgetUnfinished(kept.map((p) => p.key))}>
          <span className="flex flex-wrap items-center gap-x-3">
            {count(kept.length)} didn't finish
            <button type="button" className="underline underline-offset-4 font-semibold min-h-11" onClick={addUnfinished}>{kept.length === 1 ? "Add it again" : "Add them again"}</button>
          </span>
        </Notice>
      )}
      {lost.length > 0 && (
        <Notice onClose={() => forgetUnfinished(lost.map((p) => p.key))}>
          {count(lost.length)} didn't finish uploading, and this browser didn't keep {lost.length === 1 ? "it" : "them"}. Choose {lost.length === 1 ? "it" : "them"} again:{" "}
          {lost.slice(0, 3).map((p) => p.name).join(", ")}{lost.length > 3 ? ` and ${lost.length - 3} more` : ""}.
        </Notice>
      )}
    </>
  );
}
