"""Photos for activities: resized, cleaned and stored in the database.

Each upload is turned upright (EXIF orientation), stripped of all metadata (GPS location,
camera details) and saved as two WebP versions: `large` (longest side ≤ 1600 px) for the
viewer and `thumb` (≤ 480 px) for grids and cards. The database is the only permanent storage
on the free hosts this site runs on, so nothing is written to disk.
"""
import warnings
from dataclasses import dataclass
from io import BytesIO

from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy.orm import Session

from .models import StoredImage

LARGE_MAX = 1600
THUMB_MAX = 480
WEBP_QUALITY = 80
ALLOWED_FORMATS = {"JPEG", "PNG", "WEBP"}
# Largest picture decoded at full size. JPEGs (phone photos, even 48–108 MP) are decoded at a
# reduced scale first (Image.draft), so this mainly stops huge PNG/WebP files, which would need
# gigabytes of memory on a small server.
MAX_DECODED_PIXELS = 50_000_000


class ImageError(ValueError):
    """The upload is not a photo we can use; the message is shown to staff."""


@dataclass
class ProcessedImage:
    width: int
    height: int
    large: bytes
    thumb: bytes


def _is_heic(data: bytes) -> bool:
    return data[4:8] == b"ftyp" and data[8:12] in (b"heic", b"heix", b"mif1", b"msf1", b"heim", b"heis")


def _webp(img: Image.Image, max_side: int) -> tuple[bytes, tuple[int, int]]:
    """Shrink img in place to max_side and encode it (no exif= → no metadata)."""
    img.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
    out = BytesIO()
    img.save(out, "WEBP", quality=WEBP_QUALITY, method=4)
    return out.getvalue(), img.size


def process_image(data: bytes) -> ProcessedImage:
    if _is_heic(data):
        raise ImageError("This is an iPhone HEIC photo. Save the photo as JPEG and try again.")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", Image.DecompressionBombWarning)  # we check the size ourselves
            img = Image.open(BytesIO(data))
            if img.format not in ALLOWED_FORMATS:
                raise ImageError("Only JPEG, PNG and WebP photos are allowed.")
            if img.format == "JPEG":
                img.draft("RGB", (LARGE_MAX, LARGE_MAX))  # decode at 1/2, 1/4 or 1/8 scale when possible
            if img.size[0] * img.size[1] > MAX_DECODED_PIXELS:
                raise ImageError("This photo is too large (over 50 megapixels). Make it smaller and try again.")
            img.load()
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as e:
        raise ImageError("This file is not a photo we can read. Use JPEG, PNG or WebP.") from e
    img = ImageOps.exif_transpose(img) or img
    wanted = "RGBA" if img.mode in ("RGBA", "LA", "P", "PA") else "RGB"
    if img.mode != wanted:
        img = img.convert(wanted)
    large, (w, h) = _webp(img, LARGE_MAX)
    thumb, _ = _webp(img, THUMB_MAX)  # made from the already-shrunk large version
    return ProcessedImage(width=w, height=h, large=large, thumb=thumb)


def store_image(db: Session, data: bytes, user_id: int | None) -> StoredImage:
    """Process and add a photo to the session. The caller commits."""
    p = process_image(data)
    image = StoredImage(
        content_type="image/webp",
        width=p.width,
        height=p.height,
        large=p.large,
        thumb=p.thumb,
        size=len(p.large) + len(p.thumb),
        uploaded_by_id=user_id,
    )
    db.add(image)
    db.flush()
    return image
