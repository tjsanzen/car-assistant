"""Optional "Garage" sidebar panel: a page per vehicle.

The panel element lives in the same JavaScript file as the dashboard cards.
It's shown when the show_garage setting is on (default) and at least one
vehicle is set up.
"""
from __future__ import annotations

import logging

from homeassistant.components import frontend
from homeassistant.core import HomeAssistant, callback

from .const import (
    DOMAIN, PANEL_ELEMENT, PANEL_ICON, PANEL_TITLE, PANEL_URL_PATH, SETTING_SHOW_GARAGE,
)
from .store import get_store

_LOGGER = logging.getLogger(__name__)


@callback
def async_sync_panel(hass: HomeAssistant, exclude_entry_id: str | None = None) -> None:
    """Add or remove the sidebar panel to match the setting."""
    data = hass.data.setdefault(DOMAIN, {})
    module_url = data.get("_card_url")
    has_vehicles = any(
        e.entry_id != exclude_entry_id for e in hass.config_entries.async_entries(DOMAIN)
    )
    want = bool(get_store(hass).get_setting(SETTING_SHOW_GARAGE, True)) and has_vehicles
    registered = data.get("_panel_registered", False)

    if want and not registered and module_url:
        try:
            frontend.async_register_built_in_panel(
                hass,
                component_name="custom",
                sidebar_title=PANEL_TITLE,
                sidebar_icon=PANEL_ICON,
                frontend_url_path=PANEL_URL_PATH,
                config={
                    "_panel_custom": {
                        "name": PANEL_ELEMENT,
                        "module_url": module_url,
                        "embed_iframe": False,
                        "trust_external": False,
                    }
                },
                require_admin=False,
            )
        except ValueError:
            _LOGGER.warning(
                "Another integration already uses /%s; the Garage panel wasn't added",
                PANEL_URL_PATH,
            )
            return
        data["_panel_registered"] = True
    elif not want and registered:
        frontend.async_remove_panel(hass, PANEL_URL_PATH)
        data["_panel_registered"] = False
