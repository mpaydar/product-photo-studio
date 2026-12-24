"""Draws stand-in photos for the browser checks: python frontend/checks/standins.py FOLDER. No real photos.

run.sh uses these on computers without the public photos. They have the same names, and what the checks rely on:
- a watch smaller than its place in a 1600 px collage (notes: that file is made on the server);
- all landscape (colsave), but no two of laptop, headphones and watch the same size (retake compares sizes);
- grey blacks in two-handhelds only (richer).
They say nothing about the quality of real cutouts.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

GREY = (205, 201, 193)


def laptop(d):
    d.rounded_rectangle((430, 250, 1170, 730), 24, fill=(12, 12, 14))
    d.rectangle((460, 280, 1140, 700), fill=(96, 132, 168))
    d.polygon([(400, 740), (1200, 740), (1300, 940), (300, 940)], fill=(150, 154, 160))
    d.polygon([(450, 765), (1150, 765), (1205, 870), (395, 870)], fill=(14, 14, 16))


def headphones(d):
    d.arc((480, 220, 1120, 980), 180, 360, fill=(12, 12, 14), width=60)
    d.rounded_rectangle((430, 560, 590, 900), 60, fill=(170, 40, 40))
    d.rounded_rectangle((1010, 560, 1170, 900), 60, fill=(170, 40, 40))


def watch(d):
    d.rounded_rectangle((690, 160, 910, 1040), 50, fill=(90, 55, 35))
    d.ellipse((560, 360, 1040, 840), fill=(200, 170, 90))
    d.ellipse((600, 400, 1000, 800), fill=(245, 245, 240))
    d.line((800, 600, 800, 450), fill=0, width=14)
    d.line((800, 600, 910, 650), fill=0, width=14)


def console(d):
    d.rounded_rectangle((300, 350, 1300, 850), 40, fill=(235, 235, 235), outline=(180, 180, 180), width=6)
    d.ellipse((420, 500, 560, 640), fill=(60, 60, 60))


def handheld(d):
    d.rounded_rectangle((300, 300, 1300, 850), 120, fill=(30, 60, 140))
    d.rectangle((520, 400, 1080, 750), fill=(150, 190, 150))


def two_handhelds(d):
    for x in (100, 810):  # filling most of the fake cutout's ellipse, or it isn't a dark item
        d.rounded_rectangle((x, 180, x + 690, 1020), 90, fill=(48, 48, 51))
        d.rectangle((x + 140, 330, x + 550, 870), fill=(58, 66, 74))


# name, what to draw, background, size
PHOTOS = [
    ("laptop.jpg", laptop, GREY, (3200, 2400)),
    ("headphones.jpg", headphones, GREY, (3000, 2250)),
    ("watch.jpg", watch, (190, 200, 205), (600, 450)),
    ("console.jpg", console, (240, 240, 238), (1600, 1200)),
    ("handheld.jpg", handheld, (120, 100, 85), (1600, 1200)),
    ("two-handhelds.jpg", two_handhelds, (200, 190, 170), (1600, 1200)),
    # Large files, so an upload can be interrupted
    ("cam-1080.png", handheld, (120, 100, 85), (1440, 1080)),
    ("laptop-gps.png", laptop, GREY, (1440, 1080)),
]


def draw(shape, background, size) -> Image.Image:
    photo = Image.new("RGB", (1600, 1200), background)
    for y in range(1200):  # a little darker towards the bottom; the item itself keeps its colours
        ImageDraw.Draw(photo).line((0, y, 1600, y), fill=tuple(c - 25 * y // 1200 for c in background))
    shape(ImageDraw.Draw(photo))
    photo = photo.filter(ImageFilter.GaussianBlur(1)).resize(size, Image.Resampling.LANCZOS)
    noise = np.random.default_rng(1).normal(0, 1.5, (size[1], size[0], 1))  # the same picture every time
    return Image.fromarray((np.asarray(photo) + noise).clip(0, 255).astype(np.uint8))


if __name__ == "__main__":
    folder = Path(sys.argv[1])
    folder.mkdir(parents=True, exist_ok=True)
    for name, shape, background, size in PHOTOS:
        draw(shape, background, size).save(folder / name, quality=88)
