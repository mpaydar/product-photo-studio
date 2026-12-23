import * as Dialog from "@radix-ui/react-dialog";
import qrcode from "qrcode-generator";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../studio/ui";
import { getItem } from "./api";
import { categoryLabel } from "./CategoryPicker";
import { isWear, listFor, photoFor, type Item } from "./shots";

/** The QR code drawn here, in the page: the item's link never goes to a QR service. */
function Qr({ text }: { text: string }) {
  const cells = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    const dark: [number, number][] = [];
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) dark.push([c, r]);
    return { n, dark };
  }, [text]);
  const q = 4;
  return (
    <svg role="img" aria-label="QR code of the link" viewBox={`0 0 ${cells.n + 2 * q} ${cells.n + 2 * q}`} className="size-56 mx-auto bg-white" shapeRendering="crispEdges">
      <path fill="#000" d={cells.dark.map(([x, y]) => `M${x + q} ${y + q}h1v1h-1z`).join("")} />
    </svg>
  );
}

/**
 * "Take the missing shots on your phone" (UX guided angles §7, build B8): a QR code and the link of the item's
 * walk at its first missing required shot. Photos from the phone are counted while this is open.
 */
export function PhoneDialog({ item, onItem, onClose }: { item: Item; onItem: (item: Item) => void; onClose: () => void }) {
  // Fixed while the dialog is open, so the code never changes under the phone's camera
  const [{ missing, link }] = useState(() => {
    const shot = listFor(item.category).find((s) => s.required && !isWear(s) && !photoFor(item, s.id));
    return { missing: shot, link: `${window.location.origin}/#/item/${item.id}/walk${shot ? `?shot=${encodeURIComponent(shot.id)}` : ""}` };
  });
  // A link to this computer itself can't open on the phone
  const local = /^(localhost|127\.|\[::1\])/.test(window.location.hostname);
  const start = useRef(item.photo_ids.length);
  const [added, setAdded] = useState(0);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const timer = setInterval(() => {
      void getItem(item.id).then((now) => {
        setAdded(Math.max(0, now.photo_ids.length - start.current));
        onItem(now);
      }, () => undefined);
    }, 5000);
    return () => clearInterval(timer);
  }, [item.id, onItem]);
  const copy = () =>
    void navigator.clipboard?.writeText(link).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }, () => undefined);
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content aria-describedby={undefined}
          className="fixed z-50 inset-x-3 bottom-3 sm:inset-auto sm:left-1/2 sm:top-1/2 sm:-translate-1/2 sm:w-md rounded-sheet bg-panel p-5 space-y-3 outline-none">
          <Dialog.Title className="text-[19px] font-bold">Take the missing shots on your phone</Dialog.Title>
          <Qr text={link} />
          <p className="text-[15px]">
            Scan with your phone's camera. It opens {categoryLabel(item.category)}
            {missing ? <>, ready for the next shot: {missing.title}.</> : "."}
          </p>
          {local && <p role="alert" className="text-sm text-warn">This link only opens on this computer. Open the app by its network address here, then scan.</p>}
          <p className="text-sm break-all font-mono bg-paper rounded-control px-3 py-2 select-all">{link}</p>
          <Button className="w-full min-h-11" onClick={copy}>{copied ? "Copied" : "Copy link"}</Button>
          <p role="status" className="text-sm text-muted">Waiting for photos from your phone…{added ? ` ${added} added` : ""}</p>
          <Dialog.Close asChild>
            <Button kind="primary" className="w-full min-h-11">Done</Button>
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
