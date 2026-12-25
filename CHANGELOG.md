# Changelog

## [3.0.0] - 2026-12-18

Renamed to Car Assistant. Not compatible with 2.x installs; remove the old integration and re-add your vehicles.

### Changed
- Name is now **Car Assistant** (manifest, HACS, card picker, docs)
- Domain `vehicle_service` → `car_assistant`: actions (`car_assistant.add_service_entry`, etc.), WebSocket commands, events, storage and entity/device identifiers
- Cards renamed: `custom:car-assistant-card` and `custom:car-assistant-fill-up-card`; bundled file is `car-assistant-card.js`
- User library moved to `/config/car_assistant/vehicles.json`
- Documentation and issue links point to [tjsanzen/car-assistant](https://github.com/tjsanzen/car-assistant)

### Added
- **Garage** sidebar page with a page per vehicle (`/garage/<vehicle_id>`): mileage, gas, schedule, tires, history and costs, and logging. On by default; **Configure → Show Garage in the sidebar** turns it off for all vehicles
- Tires tab in the card and on the Garage page: tread per wheel, the sets on the car, the tire log with delete, and a form for a new set or a tread check (`car_assistant/tires` WebSocket command)
- Tire entries have a `kind` (`new` or `check`). A new set can cover all four wheels or one axle
- Wear rate per wheel learned from two tread checks at least 1,000 miles apart
- Tire age from the DOT date code (or install date), flagged at 6 years; miles and cost per mile for each set
- Card shows a Tires row when a wheel is low or the tires are old
- Vehicle photo: upload it when adding a vehicle or under **Configure** (replace or remove there). Saved as an upright JPEG up to 1920 px in `/config/car_assistant/photos/` and exposed as an image entity used by the card (unless the card sets `image:`), the Garage page and the device page. Deleted with the vehicle
- Purchase price (setup and **Configure**) and a **Cost of ownership** sensor: purchase price + maintenance, repairs, tires and gas. History & costs leads with it when a purchase price is set
- Phone sheets can be dragged down to close; pop-ups animate out the way they came in and open from the control you tapped; buttons and rows respond on press
- Tests (`tests/`)

### Fixed
- Logging new tires without tread depths left the sensors projecting from the old tires; new sets now reset those wheels
- A front or rear pair now only replaces those two wheels
- A tread check no longer blanks the brand, size and DOT on the tread sensors
- `tire_type` and `axle` are optional on `add_tire` (not needed for a tread check)

## [2.0.0] - 2026-10-27

US edition. Not compatible with vehicles created by 1.x; delete and re-add them.

### Changed
- Miles instead of kilometers; English throughout
- New service list: oil change, tire rotation, multi-point inspection, wiper blades, engine/cabin air filter, brake fluid, coolant, transmission fluid, spark plugs, differential fluid, fuel filter, battery, registration, state inspection
- Setup asks for model year, in-service date, registration expiration and last state inspection
- Service items can be added or removed after setup (Configure)
- Tire tread in 32nds of an inch; positions LF/RF/LR/RR
- Items with no logged service are measured from new (odometer 0 / in-service date), so overdue items on a used car show up until you log them
- Odometer sensor ignores lower readings (glitches); km sources are converted

### Added
- Integration icon in `brand/` (shown by Home Assistant 2026.3+), light and dark
- History & costs tab in the card: total spent to date with breakdown, and every service, repair and tire entry grouped by year (`vehicle_service/history` WebSocket command)
- Fill-up card (`custom:vehicle-fill-up-card`): log odometer, gallons and cost; updates mileage; Gas spend (30 days) sensor with mpg; "Gas (30 days)" on the vehicle card; `add_fuel` action. Fill-ups stay out of maintenance history and costs
- Card pop-ups open as a bottom sheet on phones, sized to the visible screen with the header and buttons always visible; more compact card and pop-ups on desktop; repairs collapsed in the log form until needed
- One log form per shop visit: scheduled items and multiple repair areas together, with split maintenance/repair cost; shown as one entry in History (`vehicle_service/log_visit`)
- Repairs take multiple categories (`categories`; `category` still accepted); more repair categories
- Dashboard card (`custom:vehicle-service-card`), bundled and auto-registered: photo, mileage, upcoming maintenance, all-maintenance view and a log form
- Vehicle library (`vehicles.json`): per-vehicle maintenance schedules with generic fallback, first-interval overrides, inspect-only items and severe-conditions variants. Bundled: 2013–2014 Subaru Outback 2.5i CVT, 2017 Toyota RAV4 2.5L (both unverified)
- User library at `/config/vehicle_service/vehicles.json`
- Setup by VIN (NHTSA vPIC decoding), library pick, or manual entry (matched against the library)
- Configure: severe-schedule toggle and "reset intervals to the recommended schedule"
- Cost and shop on service entries, repairs and tires
- Sensors: total cost, cost this year, cost last 12 months, cost per mile
- Service sensor attributes: next due odometer/date, last service cost/shop
- `update_repair` WebSocket command; `update_odometer` action (replaces `update_km`)
- Tests (pytest-homeassistant-custom-component)

### Fixed
- Entities now refresh immediately after any change (repairs and tires didn't; binary sensors waited up to an hour)
- Event listeners and odometer tracking are cleaned up on reload
- Removed broken Lovelace auto-registration (referenced an undefined variable)

## [1.x] - 2026

Original metric, German-language release by [toxictody1337](https://github.com/toxictody1337/vehicle-service-manager), which this fork is based on.
