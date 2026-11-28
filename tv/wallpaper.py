"""Prepare the webOS launch image and a lightweight first paint from the same UHD file."""
import os
import sys
from PIL import Image, ImageOps


def write_image(image, target, kind, **options):
    temporary = target + ".tmp"
    image.save(temporary, kind, **options)
    os.replace(temporary, target)


source, preview, splash = sys.argv[1:]
with Image.open(source) as original:
    frame = ImageOps.fit(original.convert("RGB"), (1920, 1080), method=Image.Resampling.LANCZOS)
    # Match the Home screen's top and bottom shading while webOS starts the page.
    shade = Image.new("L", (1, 1080))
    shade.putdata([round(255 * max(0.30 * (1 - y / 259), 0.45 * (y - 712) / 367, 0))
                   for y in range(1080)])
    launch_frame = Image.composite(Image.new("RGB", frame.size), frame, shade.resize(frame.size))
    write_image(launch_frame, splash, "PNG", compress_level=1)
    write_image(frame.resize((384, 216), Image.Resampling.LANCZOS), preview, "JPEG", quality=76)
