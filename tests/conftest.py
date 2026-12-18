"""Shared fixtures."""
import pytest
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.car_assistant.const import CONFIG_VERSION, DOMAIN


@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(enable_custom_integrations):
    yield


def vehicle_entry(vehicle_id: str = "v1", odometer: int = 61250) -> MockConfigEntry:
    return MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_VERSION,
        title="2014 Subaru Outback",
        unique_id=vehicle_id,
        data={
            "vehicle_id": vehicle_id,
            "make": "Subaru",
            "model": "Outback",
            "year": 2014,
            "in_service_date": "2014-01-01",
            "odometer": odometer,
            "services": ["oil", "tire_rotation"],
            "intervals": {"oil": {"miles": 6000, "months": 6}, "tire_rotation": {"miles": 6000, "months": 6}},
        },
    )
