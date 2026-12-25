"""Vehicle photos uploaded during setup or under Configure.

Each photo is saved once as a JPEG (rotated upright, at most 1920 px on the
long edge) in /config/car_assistant/photos/<vehicle_id>.jpg and served by the
vehicle's image entity.
"""
from __future__ import annotations

from pathlib import Path

from homeassistant.components.file_upload import process_uploaded_file
from homeassistant.core import HomeAssistant

from .const import PHOTO_DIR

MAX_EDGE = 1920
JPEG_QUALITY = 85


class PhotoError(Exception):
    """The upload couldn't be read as an image."""


def photo_path(hass: HomeAssistant, vehicle_id: str) -> Path:
    return Path(hass.config.path(PHOTO_DIR)) / f"{vehicle_id}.jpg"


def _convert(src: Path, dest: Path) -> None:
    try:
        from PIL import Image, ImageOps
    except ImportError as err:  # Pillow ships with Home Assistant
        raise PhotoError("Pillow isn't available") from err
    try:
        with Image.open(src) as opened:
            img = ImageOps.exif_transpose(opened)
            img.thumbnail((MAX_EDGE, MAX_EDGE))
            if img.mode in ("RGBA", "LA", "P"):
                rgba = img.convert("RGBA")
                img = Image.new("RGB", rgba.size, (255, 255, 255))
                img.paste(rgba, mask=rgba.getchannel("A"))
            elif img.mode != "RGB":
                img = img.convert("RGB")
            dest.parent.mkdir(parents=True, exist_ok=True)
            tmp = dest.with_suffix(".tmp")
            img.save(tmp, "JPEG", quality=JPEG_QUALITY, optimize=True)
            tmp.replace(dest)
    except (OSError, ValueError, Image.DecompressionBombError) as err:
        raise PhotoError(str(err)) from err


async def async_save_photo(hass: HomeAssistant, vehicle_id: str, file_id: str) -> None:
    """Save an uploaded file (from a file selector) as the vehicle's photo."""
    dest = photo_path(hass, vehicle_id)

    def _save() -> None:
        try:
            with process_uploaded_file(hass, file_id) as src:
                _convert(src, dest)
        except ValueError as err:   # upload expired or unknown
            raise PhotoError(str(err)) from err

    await hass.async_add_executor_job(_save)


async def async_remove_photo(hass: HomeAssistant, vehicle_id: str) -> None:
    path = photo_path(hass, vehicle_id)
    await hass.async_add_executor_job(lambda: path.unlink(missing_ok=True))


async def async_has_photo(hass: HomeAssistant, vehicle_id: str) -> bool:
    path = photo_path(hass, vehicle_id)
    return await hass.async_add_executor_job(path.is_file)
