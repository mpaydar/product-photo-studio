from PIL import Image

from backend.services.image_io import load_image, paste_layer, to_png


def compose_images(
    layers: list[dict],  # each: {"path": Path, "x": int, "y": int, "width": int, "height": int}
    canvas_width: int = 1600,
    canvas_height: int = 1600,
    bgcolor: tuple[int, int, int] = (255, 255, 255),
) -> bytes:
    """
    Compose multiple image layers onto a canvas.
    Each layer has: path, x, y, width, height (position and size on canvas).
    Images with alpha channels (bg-removed PNGs) are composited properly.
    """
    canvas = Image.new("RGBA", (canvas_width, canvas_height), (*bgcolor, 255))

    for layer in layers:
        img = load_image(layer["path"])

        # Resize layer to specified dimensions
        target_w = layer.get("width", img.width)
        target_h = layer.get("height", img.height)
        if (target_w, target_h) != img.size:
            img = img.resize((target_w, target_h), Image.LANCZOS)

        # Paste onto canvas at specified position
        x = layer.get("x", 0)
        y = layer.get("y", 0)
        canvas = paste_layer(canvas, img, x, y)

    return to_png(canvas.convert("RGB"))
