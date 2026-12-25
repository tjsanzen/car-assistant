# Car Assistant

Track maintenance, repairs, tires and what your cars cost in Home Assistant: miles, US service items, and cost tracking. Forked from [toxictody1337/vehicle-service-manager](https://github.com/toxictody1337/vehicle-service-manager).

## Features

- **15 service items**, each tracked by miles, months or both (whichever comes due first): oil change, tire rotation, multi-point inspection, wiper blades, engine and cabin air filters, brake fluid, coolant, transmission fluid, spark plugs, differential fluid, fuel filter, battery, registration and state inspection
- **Status** per item: `ok` → `watch` (50%) → `soon` (70%) → `due` (90%) → `overdue` (100%), plus next-due mileage and date
- **Costs** on every service, repair and tire entry, with the shop that did the work
- **Cost sensors**: total, this year, last 12 months and cost per mile, split into maintenance, repairs and tires
- **Cost of ownership**: enter the purchase price when you add the car, and it's added to upkeep and gas from day one
- **Photo** uploaded during setup or under Configure, shown on the card, the Garage page and the device page
- **Live odometer** from any HA sensor (car integration, OBD dongle); km readings are converted
- **Tires**: log a new set (all four, front or rear pair) or a tread check. Tread per wheel in 32nds of an inch, wear rate learned from your checks, tire age from the DOT code, and miles and cost per mile for each set
- **Garage** sidebar page with every vehicle, or use the dashboard cards, or both
- **Multiple vehicles**, one device each
- **Actions** for logging entries from automations, scripts or the dashboard

## Vehicle library

When you add a vehicle you can:

- **Look up by VIN.** Decoded with NHTSA's free vPIC service (make, model, year, engine, transmission, fuel).
- **Choose from the library** directly.
- **Enter it manually.** If the make, model and year match a library entry, it's offered to you.

A match pre-fills that vehicle's maintenance schedule. Anything the schedule doesn't list falls back to generic intervals, and everything stays editable. Schedules can include:

- **Miles and months.** Whichever comes due first wins.
- **A different first interval** (e.g. coolant at 100,000 mi, then every 50,000).
- **Inspect-only items.**
- **A severe-conditions variant**, offered as a toggle during setup.

Bundled schedules live in [`vehicles.json`](custom_components/car_assistant/vehicles.json); the `_readme` block at the top documents every field. Currently included:

| Vehicle | Status |
|---|---|
| 2013–2014 Subaru Outback 2.5i CVT | Unverified; check against the 2013 booklet |
| 2017 Toyota RAV4 2.5L gas | Unverified; check against the 2017 guide |

**Add your own:** create `/config/car_assistant/vehicles.json` with the same structure. It's read each time you add or configure a vehicle (no restart). Your schedules are checked first, and `generic` items you list replace the defaults. After editing a schedule, use **Configure → Reset intervals to the recommended schedule** on existing vehicles to pick up the changes.

Example:

```json
{
  "makes": {
    "honda": {
      "name": "Honda",
      "models": {
        "civic": {
          "name": "Civic",
          "schedules": [
            {
              "id": "honda-civic-2016-2021-2.0",
              "years": [2016, 2021],
              "engines": ["2.0"],
              "source": "2019 Civic owner's manual",
              "verified": true,
              "intervals": {
                "oil": { "miles": 7500, "months": 12 },
                "coolant": { "first_miles": 120000, "first_months": 120, "miles": 60000, "months": 60 }
              }
            }
          ]
        }
      }
    }
  }
}
```

## Installation (HACS)

1. HACS → three dots → **Custom repositories** → add this repo's URL as an **Integration**
2. Install **Car Assistant** and restart Home Assistant
3. **Settings → Devices & services → Add integration → Car Assistant**

Setup identifies the vehicle (VIN, library or manual), then asks which items to track and their intervals. Check intervals against your owner's manual. Change any of it later with **Configure**.

> Upgrading from Vehicle Service Manager (US) 2.x: Car Assistant uses a new domain (`car_assistant`), so vehicles, history and dashboard cards don't carry over. Remove the old integration, install Car Assistant, add your vehicles again, and change card types to `custom:car-assistant-card` / `custom:car-assistant-fill-up-card`. Move a custom library from `/config/vehicle_service/vehicles.json` to `/config/car_assistant/vehicles.json`.
>
> Upgrading from the original (metric) integration: vehicles created by it can't be migrated. Delete them before installing this version, then add them again.

## Dashboard card

The card is included with the integration and loads automatically; there's nothing to add under Resources. Edit a dashboard → **Add card** → **Car Assistant**, then pick the vehicle.

It shows:
- The vehicle's name and photo
- Current mileage
- Up to three items due within 500 miles or 1 month, plus anything overdue
- Tires, when a wheel is low or the tires are 6 years old or more
- **See all maintenance:** three tabs. **Schedule** lists every tracked item with its progress, when it's due, and when it was last done. **Tires** shows tread on each wheel, the sets on the car and the tire log, with **Log tires** for a new set or a tread check. **History** shows total spent to date (split into maintenance, repairs and tires, plus this year, last 12 months and per mile), then every service, repair and tire entry, newest first, grouped by year
- **Log maintenance:** one form per shop visit. Tick any scheduled items (resets their reminders) and any repair areas (one-off work like control arms or an alternator), add details and the shop, and enter the cost. If you tick both kinds, the cost splits into maintenance and repair so the breakdown stays accurate. A combined visit shows as one entry in History

Tapping an item opens the log form with that item already selected.

```yaml
type: custom:car-assistant-card
device: 1a2b3c...            # chosen in the visual editor
image: /local/cars/outback.jpg
name: Outback                # optional, defaults to the device name
upcoming_miles: 500          # optional
upcoming_months: 1           # optional
max_items: 3                 # optional
```

The photo comes from the vehicle: upload one when you add it, or later under **Configure → Photo** (replace or remove it there too). It's resized and saved as the vehicle's image entity, `image.<vehicle>_photo`, which the card, the Garage page and the device page all show. To use a different picture on one card, set `image:` on that card to a URL such as `/local/cars/outback.jpg` (from `/config/www/cars/`).

On a phone the pop-ups open as a sheet from the bottom. Drag it down by the handle or the title to close it.

## Garage (sidebar)

**Garage** in the sidebar has a page for each vehicle: photo, mileage, gas spend and MPG, the full maintenance schedule, tires, and history and costs, with buttons to log maintenance, log tires or log a fill-up. With more than one vehicle, switch between them at the top. Each vehicle has its own address (`/garage/<vehicle_id>`), so you can bookmark it.

It's on by default. To turn it off, open any vehicle's **Configure** and untick **Show Garage in the sidebar** (the setting applies to all vehicles). The dashboard cards work either way.

## Tires

Log tires from the card (**See all maintenance → Tires → Log tires**), the Garage page, or the `add_tire` action. Each entry is one of:

- **New tires**: a set installed on all four wheels, the front pair or the rear pair. It replaces what was on those wheels. Leave tread blank and it's assumed to be typical new tread for the type (all-season 10/32", summer 9, winter 12, all-terrain 13).
- **Tread check**: depths you measured. Wheels left blank keep their last reading.

Between checks, tread is projected from the miles driven. Two checks on the same tires at least 1,000 miles apart give that wheel its own wear rate; until then it's 1/32" per 5,000 miles. A wheel shows **Low** at 4/32" and **Replace** at 2/32".

For each set you get miles on the set, age (from the DOT date code if you enter it, otherwise from the install date), roughly how many miles of tread are left, and cost per mile. Tires 6 years old or more are flagged on the card.

## Fill-up card

A small button for logging gas, handy if your car doesn't report its odometer to Home Assistant. Add card → **Car Assistant Fill Up**. Tap it to enter the odometer, gallons and total cost (date defaults to today). With more than one vehicle you pick which one, or set `device:` to tie the button to a single car.

Each fill-up:
- updates the vehicle's odometer, so mileage-based reminders stay current
- feeds the **Gas spend (30 days)** sensor (attributes: gallons, fill-ups, average price per gallon, recent mpg)
- shows as "Gas (30 days)" on the vehicle card

Fill-ups are kept separate from maintenance: they don't appear in History and don't count toward the maintenance cost sensors. MPG assumes you fill the tank each time.

```yaml
type: custom:car-assistant-fill-up-card
device: 1a2b3c...   # optional
```

From an automation: `action: car_assistant.add_fuel` with `vehicle_id`, `odometer`, `gallons`, `cost` (and optional `entry_date`).

## Entities

For a vehicle named "Toyota Camry":

| Entity | State |
|---|---|
| `sensor.toyota_camry_oil_change` (one per item) | `ok` / `watch` / `soon` / `due` / `overdue` |
| `binary_sensor.toyota_camry_oil_change_due` (one per item) | on at ≥ 90% |
| `binary_sensor.toyota_camry_service_due` | on if anything is due |
| `sensor.toyota_camry_odometer` | miles |
| `sensor.toyota_camry_total_cost` | lifetime spend on upkeep (maintenance, repairs, tires) |
| `sensor.toyota_camry_cost_of_ownership` | purchase price + upkeep + gas (attributes: `purchase_price`, `gas`) |
| `sensor.toyota_camry_cost_this_year` | spend this calendar year |
| `sensor.toyota_camry_cost_last_12_months` | rolling 12-month spend |
| `sensor.toyota_camry_cost_per_mile` | spend since the car was added ÷ miles since |
| `image.toyota_camry_photo` | the uploaded photo (unknown if none) |
| `sensor.toyota_camry_gas_spend_30_days` | gas spend over the last 30 days (separate from maintenance) |
| `sensor.toyota_camry_tire_tread_left_front` (×4) | projected tread, 32nds |

Tire tread sensors carry `status` (`ok`/`warning`/`replace`), `estimated`, `measured_32nds`, `measured_date`, `miles_since_measured`, `wear_miles_per_32nd`, `wear_learned`, `miles_to_replace`, `replace_at_odometer`, the set's `brand`, `model`, `size`, `dot`, `installed_date`, `miles_on_set`, `age_years` and `age_warning`.

Service sensors carry `percentage`, `action` (`replace`/`inspect`), `note`, `miles_left`, `months_left`, `next_due_odometer`, `next_due_date`, `last_service_date`, `last_service_odometer`, `last_service_cost`, `last_service_shop`, `interval_miles` and `interval_months`.

Every sensor has a `vehicle_id` attribute, which the actions below need.

## Actions

```yaml
action: car_assistant.add_service_entry
data:
  vehicle_id: "your-vehicle-id"
  entry_date: "2026-10-27"
  odometer: 61250
  services: [oil, tire_rotation]
  shop: "Valvoline – Plano"
  cost: 89.99
  notes: "0W-20 synthetic"
```

```yaml
action: car_assistant.add_repair
data:
  vehicle_id: "your-vehicle-id"
  entry_date: "2026-10-27"
  odometer: 61250
  categories: [brakes_front, rotors_front]   # see services.yaml for all categories
  description: "Pads and rotors"
  shop: "Firestone"
  cost: 412.50
```

```yaml
action: car_assistant.add_tire
data:
  vehicle_id: "your-vehicle-id"
  kind: new                    # new set
  entry_date: "2026-10-27"
  odometer: 61250
  tire_type: all_season
  axle: all                    # all, front or rear
  dot: "4025"
  size: "235/45R18"
  brand: "Michelin"
  model: "CrossClimate2"
  lf: 10
  rf: 10
  lr: 10
  rr: 10
  cost: 980
```

```yaml
action: car_assistant.add_tire
data:
  vehicle_id: "your-vehicle-id"
  kind: check                  # tread check
  entry_date: "2026-12-01"
  odometer: 64800
  lf: 8
  rf: 8
  lr: 8.5
  rr: 8.5
```

```yaml
action: car_assistant.update_odometer
data:
  vehicle_id: "your-vehicle-id"
  odometer: 61500
```

Registration and state-inspection fees are logged with `add_service_entry` using `services: [registration]` or `[state_inspection]`, so they count toward costs and reset the reminder.

## Example automation

```yaml
alias: Car service reminder
triggers:
  - trigger: state
    entity_id: binary_sensor.toyota_camry_service_due
    to: "on"
actions:
  - action: notify.notify
    data:
      title: "Camry needs service"
      message: >
        Due: {{ state_attr('binary_sensor.toyota_camry_service_due', 'due_labels') | join(', ') }}
```

## Development

```bash
pip install pytest-homeassistant-custom-component home-assistant-frontend
pytest tests
```

## Disclaimer

Default intervals are general guidelines, not manufacturer recommendations.
