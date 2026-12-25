"""Sensor platform for Car Assistant."""
from __future__ import annotations

from datetime import timedelta
from typing import Any

from homeassistant.components.sensor import (
    SensorDeviceClass,
    SensorEntity,
    SensorStateClass,
)
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import UnitOfLength
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import (
    DOMAIN, SERVICE_ICONS, SERVICE_LABELS,
    TIRE_POSITIONS,
)
from .entity import VehicleEntity
from .helpers import service_progress
from .store import CarAssistantStore, cost_summary, fuel_summary, get_store
from .tires import tire_summary

SCAN_INTERVAL = timedelta(hours=1)

STATUS_OPTIONS = ["ok", "watch", "soon", "due", "overdue"]


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    store = get_store(hass)
    await store.async_load()
    vehicle_id: str = hass.data[DOMAIN][entry.entry_id]["vehicle_id"]
    vehicle = store.get_vehicle(vehicle_id)
    if vehicle is None:
        return

    currency = hass.config.currency or "USD"
    entities: list[SensorEntity] = [
        ServiceStatusSensor(store, vehicle_id, svc_id)
        for svc_id in vehicle.get("services", [])
    ]
    entities.append(OdometerSensor(store, vehicle_id))
    entities += [
        CostSensor(store, vehicle_id, "total", "Total cost", currency),
        CostSensor(store, vehicle_id, "ytd", "Cost this year", currency),
        CostSensor(store, vehicle_id, "last_12_months", "Cost last 12 months", currency),
        CostSensor(store, vehicle_id, "ownership_total", "Cost of ownership", currency),
        CostPerMileSensor(store, vehicle_id, currency),
        FuelSpendSensor(store, vehicle_id, currency),
    ]
    entities += [TireTreadSensor(store, vehicle_id, pos) for pos in TIRE_POSITIONS]

    async_add_entities(entities, update_before_add=True)


# ── Service status ────────────────────────────────────────────────────────────

class ServiceStatusSensor(VehicleEntity, SensorEntity):
    """ok / watch / soon / due / overdue for one service item."""

    _attr_device_class = SensorDeviceClass.ENUM
    _attr_options = STATUS_OPTIONS

    def __init__(self, store: CarAssistantStore, vehicle_id: str, svc_id: str) -> None:
        super().__init__(store, vehicle_id)
        self._svc_id = svc_id
        self._attr_unique_id = f"{vehicle_id}_{svc_id}_status"
        self._attr_name = SERVICE_LABELS.get(svc_id, svc_id)
        self._attr_icon = SERVICE_ICONS.get(svc_id, "mdi:car-wrench")

    def _refresh(self, vehicle: dict[str, Any]) -> None:
        progress = service_progress(vehicle, self._svc_id)
        self._attr_native_value = progress["status"]
        self._attr_extra_state_attributes = {
            "vehicle_id": self._vehicle_id,
            "service_id": self._svc_id,
            **progress,
        }


# ── Odometer ──────────────────────────────────────────────────────────────────

class OdometerSensor(VehicleEntity, SensorEntity):
    _attr_device_class = SensorDeviceClass.DISTANCE
    _attr_state_class = SensorStateClass.TOTAL_INCREASING
    _attr_native_unit_of_measurement = UnitOfLength.MILES
    _attr_suggested_display_precision = 0
    _attr_icon = "mdi:counter"
    _attr_name = "Odometer"

    def __init__(self, store: CarAssistantStore, vehicle_id: str) -> None:
        super().__init__(store, vehicle_id)
        self._attr_unique_id = f"{vehicle_id}_odometer"

    def _refresh(self, vehicle: dict[str, Any]) -> None:
        self._attr_native_value = vehicle.get("odometer", 0)
        attrs: dict[str, Any] = {"vehicle_id": self._vehicle_id}
        if vehicle.get("image"):
            attrs["image"] = vehicle["image"]
        self._attr_extra_state_attributes = attrs


# ── Costs ─────────────────────────────────────────────────────────────────────

class CostSensor(VehicleEntity, SensorEntity):
    """Spend across maintenance, repairs and tires."""

    _attr_device_class = SensorDeviceClass.MONETARY
    _attr_suggested_display_precision = 2
    _attr_icon = "mdi:cash"

    def __init__(
        self, store: CarAssistantStore, vehicle_id: str, key: str, name: str, currency: str
    ) -> None:
        super().__init__(store, vehicle_id)
        self._key = key
        self._attr_name = name
        self._attr_unique_id = f"{vehicle_id}_cost_{key}"
        self._attr_native_unit_of_measurement = currency
        if key in ("total", "ownership_total"):
            self._attr_state_class = SensorStateClass.TOTAL

    def _refresh(self, vehicle: dict[str, Any]) -> None:
        summary = cost_summary(vehicle)
        self._attr_native_value = summary[self._key]
        attrs: dict[str, Any] = {
            "vehicle_id": self._vehicle_id,
            "maintenance": summary["by_category"]["maintenance"],
            "repairs": summary["by_category"]["repairs"],
            "tires": summary["by_category"]["tires"],
        }
        if self._key == "total":
            attrs["by_year"] = summary["by_year"]
        if self._key == "ownership_total":
            attrs["purchase_price"] = summary["purchase_price"]
            attrs["gas"] = summary["fuel_total"]
        self._attr_extra_state_attributes = attrs


class CostPerMileSensor(VehicleEntity, SensorEntity):
    """Total spend divided by miles driven since the vehicle was added."""

    _attr_suggested_display_precision = 2
    _attr_icon = "mdi:cash-marker"
    _attr_name = "Cost per mile"

    def __init__(self, store: CarAssistantStore, vehicle_id: str, currency: str) -> None:
        super().__init__(store, vehicle_id)
        self._attr_unique_id = f"{vehicle_id}_cost_per_mile"
        self._attr_native_unit_of_measurement = f"{currency}/{UnitOfLength.MILES}"

    def _refresh(self, vehicle: dict[str, Any]) -> None:
        summary = cost_summary(vehicle)
        self._attr_native_value = summary["per_mile"]
        self._attr_extra_state_attributes = {
            "vehicle_id": self._vehicle_id,
            "miles_tracked": summary["miles_tracked"],
            "start_odometer": vehicle.get("startOdometer"),
        }


class FuelSpendSensor(VehicleEntity, SensorEntity):
    """Gas spend over the last 30 days (separate from maintenance costs)."""

    _attr_device_class = SensorDeviceClass.MONETARY
    _attr_suggested_display_precision = 2
    _attr_icon = "mdi:gas-station"
    _attr_name = "Gas spend (30 days)"

    def __init__(self, store: CarAssistantStore, vehicle_id: str, currency: str) -> None:
        super().__init__(store, vehicle_id)
        self._attr_unique_id = f"{vehicle_id}_fuel_30d"
        self._attr_native_unit_of_measurement = currency

    def _refresh(self, vehicle: dict[str, Any]) -> None:
        summary = fuel_summary(vehicle)
        self._attr_native_value = summary["cost"]
        self._attr_extra_state_attributes = {"vehicle_id": self._vehicle_id, **summary}


# ── Tires ─────────────────────────────────────────────────────────────────────

class TireTreadSensor(VehicleEntity, SensorEntity):
    """Projected tread depth (32nds of an inch) for one wheel."""

    _attr_native_unit_of_measurement = "/32 in"
    _attr_suggested_display_precision = 1
    _attr_icon = "mdi:tire"

    def __init__(self, store: CarAssistantStore, vehicle_id: str, position: str) -> None:
        super().__init__(store, vehicle_id)
        self._position = position
        self._attr_unique_id = f"{vehicle_id}_tire_{position}"
        self._attr_name = f"Tire tread {TIRE_POSITIONS[position].lower()}"

    def _refresh(self, vehicle: dict[str, Any]) -> None:
        summary = tire_summary(vehicle)
        wheel = summary["wheels"].get(self._position)
        base = {"vehicle_id": self._vehicle_id, "position": self._position}
        if wheel is None:
            self._attr_native_value = None
            self._attr_extra_state_attributes = base
            return

        tire_set = next((s for s in summary["sets"] if s["index"] == wheel["set"]), None) or {}
        self._attr_native_value = wheel["depth"]
        self._attr_extra_state_attributes = {
            **base,
            "status": wheel["status"],
            "estimated": wheel["estimated"],
            "measured_32nds": wheel["measured"],
            "measured_date": wheel["measured_date"],
            "measured_odometer": wheel["measured_odometer"],
            "miles_since_measured": wheel["miles_since_measured"],
            "wear_miles_per_32nd": wheel["wear_miles_per_32nd"],
            "wear_learned": wheel["wear_learned"],
            "miles_to_replace": wheel["miles_to_replace"],
            "replace_at_odometer": wheel["replace_at_odometer"],
            "tire_type": tire_set.get("type"),
            "brand": tire_set.get("brand"),
            "model": tire_set.get("model"),
            "size": tire_set.get("size"),
            "dot": tire_set.get("dot"),
            "installed_date": tire_set.get("installed_date"),
            "installed_odometer": tire_set.get("installed_odometer"),
            "miles_on_set": tire_set.get("miles"),
            "age_years": tire_set.get("age_years"),
            "age_warning": tire_set.get("age_warning", False),
        }
