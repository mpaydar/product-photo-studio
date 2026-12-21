import { lazy, Suspense, useEffect, useSyncExternalStore } from "react";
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
  const { photos, loaded, load } = usePhotos();

  useEffect(() => {
    void load();
  }, [load]);

  if (route === "/classic") {
    return (
      <div className="classic">
        <Suspense fallback={null}>
          <ClassicApp />
        </Suspense>
      </div>
    );
  }
  const key = route.startsWith("/photo/") ? route.slice("/photo/".length) : undefined;
  const photo = photos.find((p) => p.key === key);
  if (photo) return <EditorScreen key={photo.key} photo={photo} />;
  if (key && !loaded) return <p className="p-6 text-muted">Opening your photo…</p>;
  return <StartScreen missing={key !== undefined} />;
}
