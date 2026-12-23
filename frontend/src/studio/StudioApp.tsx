import { WIDE } from "../lib/screen";
import { lazy, Suspense, useEffect, useSyncExternalStore } from "react";
import { CollageRoute } from "../collage/CollageScreen";
import { GarageScreen } from "../garage/GarageScreen";
import { garagePageOn, setGarageFlagFrom } from "../garage/flag";
import { ItemScreen } from "../items/ItemScreen";
import { EditorScreen } from "./EditorScreen";
import { StartScreen } from "./StartScreen";
import { usePhotos } from "./photos";

const ClassicApp = lazy(() => import("../App"));

const subscribe = (onChange: () => void) => {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
};

export function StudioApp() {
  const route = useSyncExternalStore(subscribe, () => window.location.hash.slice(1));
  const { photos, loaded, finished, load } = usePhotos();

  useEffect(() => {
    void load();
  }, [load]);

  // Someone waiting in another tab sees it in the tab's title
  useEffect(() => {
    if (!finished || !document.hidden) return;
    const title = document.title;
    document.title = "Done: Product Photo Studio";
    const restore = () => {
      document.title = title;
    };
    document.addEventListener("visibilitychange", restore, { once: true });
    return () => {
      restore();
      document.removeEventListener("visibilitychange", restore);
    };
  }, [finished]);

  // Its pages were never made for phones, so an old bookmark opens the new app there
  if (route === "/classic" && window.matchMedia(WIDE).matches) {
    return (
      <div className="classic">
        <Suspense fallback={null}>
          <ClassicApp />
        </Suspense>
      </div>
    );
  }
  // Items (server STUDIO_ITEMS=1): "#/item/<id>", or "#/item/<id>/walk?shot=<id>" straight into the walk
  if (route.startsWith("/item/")) {
    const [itemPath, itemQuery = ""] = route.slice("/item/".length).split("?");
    const [itemId, mode] = itemPath.split("/");
    return <ItemScreen key={itemId} itemId={itemId} walkFrom={mode === "walk" ? (new URLSearchParams(itemQuery).get("shot") ?? "") : undefined} />;
  }
  // Garage sale page, a preview behind a flag (garage/flag.ts): "#/garage", "#/garage?preview=on" turns it on here
  if (route === "/garage" || route.startsWith("/garage?")) {
    setGarageFlagFrom(route.slice("/garage".length));
    if (garagePageOn()) {
      if (!loaded) return <p className="p-6 text-muted">Opening your photos…</p>;
      return <GarageScreen />;
    }
  }
  if (route.startsWith("/collage/")) {
    if (!loaded) return <p className="p-6 text-muted">Opening your collage…</p>;
    return <CollageRoute key={route} collageKey={route.slice("/collage/".length)} />;
  }
  const [path, query = ""] = route.split("?");
  const key = path.startsWith("/photo/") ? path.slice("/photo/".length) : undefined;
  const from = new URLSearchParams(query).get("from") ?? undefined;
  const photo = photos.find((p) => p.key === key);
  // A retaken photo opens afresh: new pixels, history, cutout and check
  if (photo) return <EditorScreen key={`${photo.key}:${photo.stamp ?? 0}`} photo={photo} from={from} />;
  if (key && !loaded) return <p className="p-6 text-muted">Opening your photo…</p>;
  return <StartScreen missing={key !== undefined} />;
}
