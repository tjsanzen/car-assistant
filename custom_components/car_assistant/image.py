"""Image platform: the vehicle's photo."""
from __future__ import annotations

from typing import Any

from homeassistant.components.image import ImageEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.util import dt as dt_util

from .const import DOMAIN
from .entity import VehicleEntity
from .photos import photo_path
from .store import CarAssistantStore, get_store


async def async_setup_entry(
    hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback,
) -> None:
    store = get_store(hass)
    await store.async_load()
    vehicle_id: str = hass.data[DOMAIN][entry.entry_id]["vehicle_id"]
    async_add_entities([VehiclePhoto(hass, store, vehicle_id)], update_before_add=True)


class VehiclePhoto(VehicleEntity, ImageEntity):
    """Photo uploaded in setup or under Configure. Unknown when there's none."""

    _attr_name = "Photo"
    _attr_content_type = "image/jpeg"
    _attr_icon = "mdi:car-side"

    def __init__(self, hass: HomeAssistant, store: CarAssistantStore, vehicle_id: str) -> None:
        VehicleEntity.__init__(self, store, vehicle_id)
        ImageEntity.__init__(self, hass)
        self._attr_unique_id = f"{vehicle_id}_photo"
        self._path = photo_path(hass, vehicle_id)

    def _mtime(self) -> float | None:
        try:
            return self._path.stat().st_mtime
        except OSError:
            return None

    async def async_update(self) -> None:
        mtime = await self.hass.async_add_executor_job(self._mtime)
        updated = dt_util.utc_from_timestamp(mtime) if mtime else None
        if updated != self._attr_image_last_updated:
            self._attr_image_last_updated = updated
        self._attr_extra_state_attributes = {"vehicle_id": self._vehicle_id}

    def _refresh(self, vehicle: dict[str, Any]) -> None:   # async_update covers it
        pass

    def image(self) -> bytes | None:
        try:
            return self._path.read_bytes()
        except OSError:
            return None
