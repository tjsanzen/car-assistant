"""Uploaded vehicle photos and the cost of ownership."""
import io

from aiohttp import FormData
from datetime import date

from PIL import Image
from homeassistant import config_entries
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.setup import async_setup_component

from custom_components.car_assistant.const import DOMAIN
from custom_components.car_assistant.photos import photo_path
from custom_components.car_assistant.store import cost_summary

from .conftest import vehicle_entry


async def _upload(hass: HomeAssistant, hass_client, size=(4000, 3000), fmt="PNG", data=None) -> str:
    """Upload through /api/file_upload, the way the file selector does."""
    if data is None:
        buf = io.BytesIO()
        Image.new("RGBA", size, (200, 30, 30, 255)).save(buf, fmt)
        data = buf.getvalue()
    client = await hass_client()
    form = FormData()
    form.add_field("file", data, filename="car.png", content_type="image/png")
    resp = await client.post("/api/file_upload", data=form)
    assert resp.status == 200, await resp.text()
    return (await resp.json())["file_id"]


async def _base(hass: HomeAssistant):
    for comp in ("http", "frontend", "file_upload"):
        assert await async_setup_component(hass, comp, {})


def _photo_state(hass: HomeAssistant):
    return next(s for s in hass.states.async_all("image") if s.attributes.get("vehicle_id"))


def test_cost_of_ownership():
    v = {
        "odometer": 61250, "startOdometer": 50000, "purchasePrice": 18500,
        "history": [{"date": "2026-06-01", "odometer": 57000, "cost": 90}],
        "repairs": [{"date": "2026-07-01", "odometer": 58000, "cost": 410}],
        "tires": [{"date": "2026-01-01", "odometer": 56000, "cost": 800, "kind": "new"}],
        "fillUps": [{"date": "2026-12-01", "odometer": 61000, "gallons": 12, "cost": 40.5}],
    }
    c = cost_summary(v, date(2026, 12, 18))
    assert c["total"] == 1300            # upkeep, as before
    assert c["purchase_price"] == 18500
    assert c["fuel_total"] == 40.5
    assert c["ownership_total"] == 19840.5
    assert cost_summary({"odometer": 0}, date(2026, 12, 18))["purchase_price"] is None


async def test_setup_with_photo_and_price(hass: HomeAssistant, hass_client):
    await _base(hass)
    file_id = await _upload(hass, hass_client)

    result = await hass.config_entries.flow.async_init(DOMAIN, context={"source": config_entries.SOURCE_USER})
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {"next_step_id": "manual"})
    assert result["step_id"] == "details"
    schema = result["data_schema"].schema
    assert "purchase_price" in schema and "photo" in schema
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {
        "make": "Acme", "model": "Roadster", "year": "2020",
        "in_service_month": "1", "in_service_year": "2020", "odometer": 1000,
        "plate": "", "vin": "", "registration_known": False, "inspection_known": False,
        "purchase_price": 18500, "photo": file_id,
    })
    assert result["step_id"] == "services"
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {"oil": True})
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {})
    assert result["type"] is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    vid = result["result"].data["vehicle_id"]
    assert result["result"].data["purchase_price"] == 18500
    assert "photo" not in result["result"].data
    with Image.open(photo_path(hass, vid)) as img:     # saved as an upright, smaller JPEG
        assert img.format == "JPEG" and max(img.size) == 1920

    photo = _photo_state(hass)
    assert photo.state not in ("unknown", "unavailable")
    assert photo.attributes["entity_picture"].startswith(f"/api/image_proxy/{photo.entity_id}?token=")
    client = await hass_client()
    resp = await client.get(photo.attributes["entity_picture"])
    assert resp.status == 200 and resp.content_type == "image/jpeg"

    own = next(s for s in hass.states.async_all("sensor") if s.entity_id.endswith("cost_of_ownership"))
    assert float(own.state) == 18500
    assert own.attributes["purchase_price"] == 18500


async def test_bad_upload_shows_error(hass: HomeAssistant, hass_client):
    await _base(hass)
    file_id = await _upload(hass, hass_client, data=b"not an image")
    result = await hass.config_entries.flow.async_init(DOMAIN, context={"source": config_entries.SOURCE_USER})
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {"next_step_id": "manual"})
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {
        "make": "Acme", "model": "Roadster", "year": "2020",
        "in_service_month": "1", "in_service_year": "2020", "odometer": 1000,
        "registration_known": False, "inspection_known": False, "photo": file_id,
    })
    assert result["step_id"] == "details"
    assert result["errors"] == {"photo": "photo_invalid"}


async def test_replace_and_remove_photo(hass: HomeAssistant, hass_client):
    await _base(hass)
    entry = vehicle_entry()
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    assert _photo_state(hass).state == "unknown"

    form = {
        "make": "Subaru", "model": "Outback", "year": "2014",
        "in_service_month": "1", "in_service_year": "2014", "odometer": 61250,
        "purchase_price": 9000,
    }

    async def run_options(extra):
        result = await hass.config_entries.options.async_init(entry.entry_id)
        result = await hass.config_entries.options.async_configure(result["flow_id"], {**form, **extra})
        assert result["step_id"] == "services", result.get("errors")
        result = await hass.config_entries.options.async_configure(result["flow_id"], {"oil": True, "tire_rotation": True})
        result = await hass.config_entries.options.async_configure(result["flow_id"], {})
        await hass.async_block_till_done()
        return result

    await run_options({"photo": await _upload(hass, hass_client, size=(800, 600))})
    assert photo_path(hass, "v1").is_file()
    assert _photo_state(hass).state not in ("unknown", "unavailable")
    assert entry.data["purchase_price"] == 9000

    result = await hass.config_entries.options.async_init(entry.entry_id)
    assert "remove_photo" in result["data_schema"].schema
    hass.config_entries.options.async_abort(result["flow_id"])

    await run_options({"remove_photo": True})
    assert not photo_path(hass, "v1").exists()
    assert _photo_state(hass).state == "unknown"

    # Deleting the vehicle deletes its photo
    await run_options({"photo": await _upload(hass, hass_client, size=(800, 600))})
    assert photo_path(hass, "v1").is_file()
    await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    assert not photo_path(hass, "v1").exists()
