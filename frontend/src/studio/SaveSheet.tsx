import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useState } from "react";
import type { EditState } from "../editor/editState";
import { exportFile, exportSideLimit, type FileFormat } from "../editor/render";
import { getImageUrl } from "../lib/api";
import { loadPicture } from "./pictures";
import { Button, buttonClass, Chip, Icon, IconButton } from "./ui";

interface Finished {
  file: File;
  url: string;
  width: number;
  height: number;
  reduced: boolean;
}

async function makeFile(state: EditState, imageId: string, name: string, format: FileFormat): Promise<Finished> {
  const { source, background, brush } = state;
  const cutoutUrl = getImageUrl({ image_id: imageId, version_revisions: { nobg: source.cutoutRevision ?? 0 } }, "nobg");
  const originalUrl = getImageUrl({ image_id: imageId });
  const [photo, original, backdrop] = await Promise.all([
    loadPicture(source.removeBackground ? cutoutUrl : originalUrl),
    source.removeBackground && brush.some((s) => s.mode === "restore") ? loadPicture(originalUrl) : undefined,
    background.kind === "image" ? loadPicture(getImageUrl({ image_id: background.imageId })) : undefined,
  ]);
  const blob = await exportFile(state, { photo, original, background: backdrop }, format);
  const file = new File([blob], `${name.replace(/\.[^.]+$/, "")}-edited.${format}`, { type: blob.type });
  const url = URL.createObjectURL(blob);
  const { width, height } = await loadPicture(url);
  return { file, url, width, height, reduced: exportSideLimit(state, photo) !== Infinity };
}

const fileSize = (bytes: number) => (bytes < 1e6 ? `${Math.round(bytes / 1e3)} KB` : `${(bytes / 1e6).toFixed(1)} MB`);

export function SaveSheet({ photo, state, removing, onClose }: {
  photo: { name: string; imageId: string };
  state: EditState;
  removing: boolean;
  onClose: () => void;
}) {
  const transparent = state.background.kind === "transparent" && state.source.removeBackground;
  const [format, setFormat] = useState<FileFormat>(transparent ? "png" : "jpg");
  const [finished, setFinished] = useState<Finished>();
  const [problem, setProblem] = useState<string>();
  const { imageId, name } = photo;

  // Made as soon as the sheet opens, because phones only allow sharing right after a tap
  useEffect(() => {
    let current = true;
    let url: string | undefined;
    setFinished(undefined);
    setProblem(undefined);
    makeFile(state, imageId, name, format).then(
      (result) => {
        url = result.url;
        if (current) setFinished(result);
        else URL.revokeObjectURL(result.url);
      },
      (err: Error) => current && setProblem(err.message),
    );
    return () => {
      current = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [state, imageId, name, format]);

  // Browsers only offer sharing on secure (https) addresses
  const shareable = finished && navigator.canShare?.({ files: [finished.file] });
  const share = async () => {
    try {
      await navigator.share({ files: [finished!.file] });
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) setProblem("Sharing didn't work. Please download the photo instead.");
    }
  };

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/50" />
        <Dialog.Content aria-describedby={undefined} className="fixed inset-x-0 bottom-0 sm:inset-auto sm:left-1/2 sm:top-1/2 sm:-translate-1/2 sm:w-md max-h-[92dvh] overflow-y-auto rounded-t-sheet sm:rounded-sheet bg-panel outline-none safe-bottom">
          <div className="p-4 space-y-4">
            <div className="flex items-center justify-between">
              <Dialog.Title className="text-lg font-semibold">Save photo</Dialog.Title>
              <IconButton icon="close" label="Close" onClick={onClose} />
            </div>
            <div className="grid place-items-center h-[38dvh] rounded-control checkerboard overflow-hidden">
              {finished ? <img src={finished.url} alt="Your finished photo" className="max-w-full max-h-[38dvh]" /> : <p className="bg-panel rounded-control px-3 py-1.5 text-sm">{problem ? "No preview" : "Preparing your photo…"}</p>}
            </div>
            {problem && <p role="alert" className="text-warn">{problem}</p>}
            {removing && <p className="text-sm text-warn">The background is still being removed. This file shows the original background.</p>}
            <div className="grid grid-cols-2 gap-2">
              <Chip active={format === "jpg"} onClick={() => setFormat("jpg")}>JPG, for listings</Chip>
              <Chip active={format === "png"} onClick={() => setFormat("png")}>PNG, keeps transparency</Chip>
            </div>
            <p className="text-sm text-muted min-h-5">
              {finished && `${finished.width} × ${finished.height}, ${fileSize(finished.file.size)}`}
              {finished?.reduced && ". Made smaller, because the full size is too large for this device."}
              {format === "jpg" && transparent && ". Transparent parts become white."}
            </p>
            <div className="flex flex-col gap-2">
              {shareable && <Button kind="primary" icon="share" className="min-h-13" onClick={() => void share()}>Share or save to Photos</Button>}
              {finished ? (
                <a href={finished.url} download={finished.file.name} className={`${buttonClass(shareable ? "plain" : "primary")} min-h-13`}>
                  <Icon name="download" className="size-5" />
                  Download
                </a>
              ) : (
                <Button kind="primary" icon="download" className="min-h-13" disabled>Download</Button>
              )}
            </div>
            {finished && !shareable && (
              <p className="text-sm text-muted text-center hidden pointer-coarse:block">To add it to your Photos app, touch and hold the picture above, then choose to save it.</p>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
