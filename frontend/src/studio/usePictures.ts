import { useCallback, useRef, type Dispatch, type SetStateAction } from "react";
import type { Size } from "../editor/geometry";
import type { Picture } from "../editor/render";
import { openPicture, PREVIEW_SIDE } from "./pictures";

export const WAITING = "Waiting for connection…";

/** Opens an editor's pictures. While any of them (by name) waits for the connection, the problem line says so. */
export function usePictures(setProblem: Dispatch<SetStateAction<string | undefined>>) {
  const waiting = useRef(new Set<string>());
  return useCallback((name: string, source: string | Blob, full: Size | undefined, opened: (picture: Picture) => void, failed: (err: Error) => void) => {
    const settled = () => {
      if (waiting.current.delete(name) && waiting.current.size === 0) setProblem((now) => (now === WAITING ? undefined : now));
    };
    const stop = openPicture(source, PREVIEW_SIDE, full, {
      opened: (picture) => {
        settled();
        opened(picture);
      },
      failed: (err) => {
        settled();
        failed(err);
      },
      waiting: () => {
        waiting.current.add(name);
        setProblem(WAITING);
      },
    });
    return () => {
      stop();
      settled();
    };
  }, [setProblem]);
}
