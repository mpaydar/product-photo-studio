import { useAppStore } from "../stores/appStore";
import { getImageUrl } from "../lib/api";

export function ImageSidebar() {
  const { images, activeImageId, setActiveImage } = useAppStore();

  if (images.length === 0) return null;

  return (
    <div className="w-56 bg-zinc-900 border-r border-zinc-700 overflow-y-auto p-3 flex flex-col gap-2">
      <h3 className="text-xs font-semibold text-zinc-400 uppercase tracking-wider mb-1">
        Images ({images.length})
      </h3>
      {images.map((img) => {
        const isActive = img.image_id === activeImageId;
        const versions = img.versions ?? [];
        const latestVersion = versions.length > 0 ? versions[versions.length - 1] : undefined;
        return (
          <button
            key={img.image_id}
            onClick={() => setActiveImage(img.image_id)}
            className={`relative rounded-lg overflow-hidden border-2 transition-colors ${
              isActive ? "border-blue-500" : "border-transparent hover:border-zinc-600"
            }`}
          >
            <img
              src={getImageUrl(img.image_id, latestVersion)}
              alt={img.filename}
              className="w-full aspect-square object-cover bg-zinc-800"
            />
            <span className="absolute bottom-0 left-0 right-0 bg-black/60 text-xs text-zinc-300 px-2 py-1 truncate">
              {img.filename}
            </span>
          </button>
        );
      })}
    </div>
  );
}
