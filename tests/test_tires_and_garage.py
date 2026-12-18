"""Tire tracking and the Garage panel."""
from datetime import date

from homeassistant.components.frontend import DATA_PANELS
from homeassistant.core import HomeAssistant
from homeassistant.setup import async_setup_component

from custom_components.car_assistant.const import DOMAIN, PANEL_URL_PATH
from custom_components.car_assistant.tires import dot_date, entry_kind, tire_summary

from .conftest import vehicle_entry


async def _setup(hass: HomeAssistant, entry=None):
    assert await async_setup_component(hass, "http", {})
    assert await async_setup_component(hass, "frontend", {})
    entry = entry or vehicle_entry()
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


def _tread(hass: HomeAssistant, pos: str):
    for state in hass.states.async_all("sensor"):
        if state.attributes.get("position") == pos:
            return state
    raise AssertionError(f"no tread sensor for {pos}")


# ── Pure logic ────────────────────────────────────────────────────────────────

def test_new_pair_without_depths_replaces_old_reading():
    v = {"odometer": 61250, "tires": [
        {"date": "2021-05-01", "odometer": 20000, "axle": "all", "brand": "Old", "cost": 600,
         "lf": 10, "rf": 10, "lr": 10, "rr": 10},
        {"date": "2023-01-01", "odometer": 40000, "lf": 4, "rf": 4, "lr": 6.5, "rr": 6.5},
        {"date": "2024-03-01", "odometer": 48000, "kind": "new", "axle": "front", "type": "winter",
         "brand": "Michelin", "dot": "0524", "cost": 420},
    ]}
    s = tire_summary(v, date(2026, 12, 18))
    # Fronts are the new winter pair, assumed 12/32 new, 13,250 mi at 1/32 per 5,000
    assert s["wheels"]["lf"]["estimated"] is True
    assert s["wheels"]["lf"]["depth"] == 9.3
    # Rears keep the old tires and a wear rate learned from two readings
    assert s["wheels"]["lr"]["wear_learned"] is True
    assert s["wheels"]["lr"]["status"] == "warning"
    sets = {x["brand"]: x for x in s["sets"]}
    assert sets["Michelin"]["positions"] == ["lf", "rf"]
    assert sets["Old"]["positions"] == ["lr", "rr"]
    assert sets["Michelin"]["age_from"] == "dot"
    assert sets["Michelin"]["miles"] == 13250


def test_entry_kind_and_dot():
    assert entry_kind({"lf": 5}) == "check"
    assert entry_kind({"brand": "X"}) == "new"
    assert entry_kind({"kind": "check", "brand": "X"}) == "check"
    assert dot_date("DOT ABC 5320", date(2026, 1, 1)) == date(2020, 12, 21)
    assert dot_date("0199", date(2026, 1, 1)) is None   # year in the future
    assert dot_date("12") is None


def test_old_tires_flagged():
    v = {"odometer": 30000, "tires": [
        {"date": "2019-01-01", "odometer": 1000, "kind": "new", "dot": "0118", "lf": 9, "rf": 9, "lr": 9, "rr": 9},
    ]}
    s = tire_summary(v, date(2026, 6, 1))
    assert s["sets"][0]["age_warning"] is True


# ── Integration ──────────────────────────────────────────────────────────────

async def test_tire_ws_and_sensors(hass: HomeAssistant, hass_ws_client):
    await _setup(hass)
    client = await hass_ws_client(hass)

    await client.send_json_auto_id({
        "type": f"{DOMAIN}/add_tire", "vehicle_id": "v1", "kind": "new", "axle": "all",
        "entry_date": "2026-01-10", "odometer": 56250, "tire_type": "all_season",
        "brand": "Michelin", "model": "CrossClimate2", "size": "225/65R17", "dot": "4825", "cost": 980,
    })
    assert (await client.receive_json())["success"]
    await hass.async_block_till_done()

    lf = _tread(hass, "lf")
    assert float(lf.state) == 9.0            # 10/32 assumed, 5,000 miles driven
    assert lf.attributes["estimated"] is True
    assert lf.attributes["brand"] == "Michelin"
    assert lf.attributes["vehicle_id"] == "v1"

    # A tread check keeps the brand (it comes from the set, not the latest entry)
    await client.send_json_auto_id({
        "type": f"{DOMAIN}/add_tire", "vehicle_id": "v1", "kind": "check",
        "entry_date": "2026-12-01", "odometer": 61250, "lf": 8, "rf": 8, "lr": 8.5, "rr": 8.5,
    })
    assert (await client.receive_json())["success"]
    await hass.async_block_till_done()
    lf = _tread(hass, "lf")
    assert float(lf.state) == 8.0
    assert lf.attributes["estimated"] is False
    assert lf.attributes["brand"] == "Michelin"

    await client.send_json_auto_id({"type": f"{DOMAIN}/tires", "vehicle_id": "v1"})
    msg = await client.receive_json()
    assert msg["success"]
    result = msg["result"]
    assert [e["kind"] for e in result["entries"]] == ["check", "new"]
    assert result["sets"][0]["cost"] == 980

    await client.send_json_auto_id({"type": f"{DOMAIN}/history", "vehicle_id": "v1"})
    titles = [e["title"] for e in (await client.receive_json())["result"]["entries"]]
    assert "Tread check" in titles
    assert "New tires: Michelin CrossClimate2" in titles


async def test_add_tire_action_without_kind(hass: HomeAssistant):
    """Calls written for 2.x (no kind, type and position given) still work."""
    await _setup(hass)
    await hass.services.async_call(DOMAIN, "add_tire", {
        "vehicle_id": "v1", "entry_date": "2026-10-27", "odometer": 61250,
        "tire_type": "all_season", "axle": "all", "brand": "Michelin", "cost": 980,
        "lf": 10, "rf": 10, "lr": 10, "rr": 10,
    }, blocking=True)
    await hass.async_block_till_done()
    assert float(_tread(hass, "rr").state) == 10.0


async def test_garage_panel_toggle(hass: HomeAssistant):
    entry = await _setup(hass)
    panels = hass.data[DATA_PANELS]
    assert PANEL_URL_PATH in panels
    panel = panels[PANEL_URL_PATH]
    assert panel.sidebar_title == "Garage"
    assert panel.config["_panel_custom"]["name"] == "car-assistant-panel"
    assert panel.config["_panel_custom"]["module_url"].startswith(f"/{DOMAIN}/car-assistant-card.js?v=")

    # Turn it off from Configure (first step of the options flow)
    result = await hass.config_entries.options.async_init(entry.entry_id)
    assert result["step_id"] == "init"
    assert "show_garage" in result["data_schema"].schema
    result = await hass.config_entries.options.async_configure(result["flow_id"], {
        "make": "Subaru", "model": "Outback", "year": "2014",
        "in_service_month": "1", "in_service_year": "2014", "odometer": 61250,
        "plate": "", "vin": "", "image": "/local/cars/outback.jpg", "show_garage": False,
    })
    assert result["step_id"] == "services"
    assert PANEL_URL_PATH not in hass.data[DATA_PANELS]

    result = await hass.config_entries.options.async_configure(result["flow_id"], {"oil": True, "tire_rotation": True})
    result = await hass.config_entries.options.async_configure(result["flow_id"], {})
    await hass.async_block_till_done()
    assert entry.data["image"] == "/local/cars/outback.jpg"
    odo = next(s for s in hass.states.async_all("sensor") if s.attributes.get("device_class") == "distance")
    assert odo.attributes["image"] == "/local/cars/outback.jpg"
    # Still off after the reload
    assert PANEL_URL_PATH not in hass.data[DATA_PANELS]


async def test_panel_removed_with_last_vehicle(hass: HomeAssistant):
    entry = await _setup(hass)
    assert PANEL_URL_PATH in hass.data[DATA_PANELS]
    await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    assert PANEL_URL_PATH not in hass.data[DATA_PANELS]
