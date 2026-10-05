"""Photos of handwritten work: any common format in (including iPhone HEIC), JPEG out.

Photos are turned upright (phones store rotation as metadata), shrunk to at most 2000 px and
saved as JPEG. That's sharp enough to read handwriting, small on disk, and a format the Claude
API accepts (it doesn't take HEIC), at a sensible token cost for the tutor later.
"""

import io
from typing import BinaryIO

import pillow_heif
from PIL import Image, ImageOps, UnidentifiedImageError

pillow_heif.register_heif_opener()  # lets Pillow open .heic/.heif

MAX_SIDE = 2000
MAX_UPLOAD_BYTES = 30 * 1024 * 1024


class NotAnImage(ValueError):
    pass


def normalize_photo(src: BinaryIO) -> tuple[bytes, int, int]:
    """Returns (jpeg bytes, width, height)."""
    data = src.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise NotAnImage("That image is larger than 30 MB.")
    try:
        img = Image.open(io.BytesIO(data))
        img = ImageOps.exif_transpose(img)
    except (UnidentifiedImageError, OSError) as e:
        raise NotAnImage("That file isn't an image I can read.") from e
    img.thumbnail((MAX_SIDE, MAX_SIDE))
    if img.mode in ("RGBA", "LA", "P"):
        # Screenshots with transparency: put them on white instead of black
        rgba = img.convert("RGBA")
        img = Image.new("RGB", rgba.size, "white")
        img.paste(rgba, mask=rgba.getchannel("A"))
    elif img.mode != "RGB":
        img = img.convert("RGB")
    out = io.BytesIO()
    img.save(out, "JPEG", quality=88, optimize=True)
    return out.getvalue(), img.width, img.height
