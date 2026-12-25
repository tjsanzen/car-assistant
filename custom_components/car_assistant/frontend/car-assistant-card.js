/*
 * Car Assistant Card — bundled with the Car Assistant integration.
 *
 * type: custom:car-assistant-card
 * device: <device id>            # pick the vehicle in the visual editor
 * name: My Outback               # optional, defaults to the device name
 * image: /local/cars/outback.jpg # optional, landscape photo
 * upcoming_miles: 500            # optional
 * upcoming_months: 1             # optional
 * max_items: 3                   # optional
 *
 * type: custom:car-assistant-fill-up-card
 * device: <device id>            # optional; omit to choose the vehicle each time
 * name: Fill up                  # optional
 *
 * Also defines <car-assistant-panel>, the optional "Garage" sidebar page.
 */

const CARD_VERSION = "3.0.0";
const DOMAIN = "car_assistant";

const DEFAULTS = { upcoming_miles: 500, upcoming_months: 1, max_items: 3 };

const STATUS = {
  ok: { label: "OK", color: "var(--success-color, #43a047)" },
  watch: { label: "OK", color: "var(--success-color, #43a047)" },
  soon: { label: "Soon", color: "var(--warning-color, #ffa000)" },
  due: { label: "Due", color: "var(--warning-color, #ffa000)" },
  overdue: { label: "Overdue", color: "var(--error-color, #db4437)" },
};

// Keep in sync with REPAIR_CATEGORIES in const.py
const REPAIR_CATEGORIES = [
  ["suspension", "Suspension / steering"],
  ["brakes_front", "Brake pads – front"],
  ["brakes_rear", "Brake pads – rear"],
  ["rotors_front", "Rotors – front"],
  ["rotors_rear", "Rotors – rear"],
  ["alignment", "Alignment"],
  ["engine", "Engine"],
  ["transmission_drivetrain", "Transmission / drivetrain"],
  ["cooling", "Cooling system"],
  ["hvac", "Heating / A/C"],
  ["timing_belt", "Timing belt"],
  ["battery", "Battery"],
  ["starter_alternator", "Starter / alternator"],
  ["exhaust", "Exhaust"],
  ["electrical", "Electrical"],
  ["body_glass", "Body / glass"],
  ["other", "Other"],
];

const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const fmtNum = (n) => Math.round(Number(n)).toLocaleString();

const fmtDate = (iso, withYear) => {
  if (!iso) return "";
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  const opts = { month: "short", day: "numeric" };
  if (withYear || d.getFullYear() !== new Date().getFullYear()) opts.year = "numeric";
  return d.toLocaleDateString(undefined, opts);
};

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/* ── Data helpers ─────────────────────────────────────────────────────────── */

function vehicleIdFor(hass, config) {
  if (config.vehicle_id) return config.vehicle_id;
  if (!config.device || !hass.entities) return null;
  for (const ent of Object.values(hass.entities)) {
    if (ent.device_id === config.device && ent.platform === DOMAIN) {
      const vid = hass.states[ent.entity_id]?.attributes?.vehicle_id;
      if (vid) return vid;
    }
  }
  return null;
}

function readVehicle(hass, config) {
  const vid = vehicleIdFor(hass, config);
  if (!vid) return null;

  const states = Object.values(hass.states).filter(
    (s) => s.attributes?.vehicle_id === vid && s.entity_id.startsWith("sensor.")
  );
  const odometer = states.find((s) => s.attributes.device_class === "distance");
  const deviceId =
    config.device || (odometer && hass.entities?.[odometer.entity_id]?.device_id);
  const device = deviceId ? hass.devices?.[deviceId] : undefined;
  const deviceName = device?.name_by_user || device?.name || "";

  const services = states
    .filter((s) => s.attributes.service_id)
    .map((s) => {
      const a = s.attributes;
      let label = a.friendly_name || a.service_id;
      if (deviceName && label.startsWith(`${deviceName} `)) label = label.slice(deviceName.length + 1);
      return {
        entityId: s.entity_id,
        id: a.service_id,
        label: label.charAt(0).toUpperCase() + label.slice(1),
        icon: a.icon || "mdi:car-wrench",
        status: s.state,
        action: a.action || "replace",
        pct: Number(a.percentage) || 0,
        milesLeft: a.miles_left,
        monthsLeft: a.months_left,
        nextOdo: a.next_due_odometer,
        nextDate: a.next_due_date,
        lastDate: a.last_service_date,
        lastOdo: a.last_service_odometer,
        note: a.note,
      };
    });

  return {
    vid,
    name: config.name || deviceName || "Vehicle",
    odometer: odometer ? Number(odometer.state) : null,
    unit: odometer?.attributes?.unit_of_measurement || "mi",
    services,
    fuel: fuelFrom(states.find((s) => s.attributes.fill_ups_total !== undefined)),
    tires: tiresFrom(states),
    ...photoFor(hass, vid, odometer?.attributes?.image || ""),
  };
}

/* The uploaded photo (image entity) or, failing that, a photo URL set earlier.
   The image entity's URL carries an access token that rotates every few
   minutes, so `photoKey` (changes only when the photo does) is what decides
   whether to re-render. */
function photoFor(hass, vid, legacyUrl) {
  const st = Object.values(hass.states).find(
    (s) => s.entity_id.startsWith("image.") && s.attributes?.vehicle_id === vid
  );
  if (st && st.state !== "unknown" && st.state !== "unavailable" && st.attributes.entity_picture) {
    return { image: st.attributes.entity_picture, photoKey: st.state };
  }
  return { image: legacyUrl, photoKey: legacyUrl };
}

/* JSON signature that ignores the rotating photo URL */
const sigOf = (value) => JSON.stringify(value, (k, v) => (k === "image" ? undefined : v));

const TIRE_POS = [["lf", "Left front"], ["rf", "Right front"], ["lr", "Left rear"], ["rr", "Right rear"]];
const TIRE_POS_SHORT = { lf: "LF", rf: "RF", lr: "LR", rr: "RR" };
const TIRE_TYPES = [["all_season", "All-season"], ["summer", "Summer"], ["winter", "Winter"], ["all_terrain", "All-terrain"]];
const NEW_TREAD = { all_season: 10, summer: 9, winter: 12, all_terrain: 13 }; // keep in sync with const.py
const TIRE_STATUS = {
  ok: { label: "OK", color: "var(--success-color, #43a047)" },
  warning: { label: "Low", color: "var(--warning-color, #ffa000)" },
  replace: { label: "Replace", color: "var(--error-color, #db4437)" },
};

/* Per-wheel tread from the tire sensors */
function tiresFrom(states) {
  const out = {};
  for (const s of states) {
    const a = s.attributes;
    if (!a.position || !TIRE_POS_SHORT[a.position]) continue;
    const depth = parseFloat(s.state);
    out[a.position] = Number.isNaN(depth) ? null : {
      depth, status: a.status || "ok", estimated: !!a.estimated, ageYears: a.age_years,
      ageWarning: !!a.age_warning, milesToReplace: a.miles_to_replace,
    };
  }
  return out;
}

/* One line for the card when tires need attention, or null */
function tireAlert(vehicle) {
  const wheels = TIRE_POS.map(([p, label]) => [p, label, vehicle.tires?.[p]]).filter(([, , w]) => w);
  if (!wheels.length) return null;
  const worst = wheels.reduce((a, b) => (b[2].depth < a[2].depth ? b : a));
  const [, label, w] = worst;
  if (w.status === "replace" || w.status === "warning") {
    return {
      status: w.status,
      color: TIRE_STATUS[w.status].color,
      text: `${label} ${w.depth.toFixed(1)}/32″${w.status === "replace" ? " · replace" : ""}`,
    };
  }
  const old = wheels.find(([, , x]) => x.ageWarning);
  if (old) return { status: "warning", color: TIRE_STATUS.warning.color, text: `${old[1]} tire is ${old[2].ageYears} years old` };
  return null;
}

function fuelFrom(st) {
  if (!st) return null;
  const a = st.attributes;
  return {
    cost: Number(st.state) || 0,
    currency: a.unit_of_measurement || "USD",
    fillUps: a.fill_ups || 0,
    total: a.fill_ups_total || 0,
    mpg: a.mpg,
    lastDate: a.last_fill_date,
    days: a.days || 30,
  };
}

/* Every vehicle set up in the integration, for the fill-up form */
function allVehicles(hass) {
  const ids = new Set();
  for (const st of Object.values(hass.states)) {
    const a = st.attributes || {};
    if (a.vehicle_id && a.device_class === "distance" && st.entity_id.startsWith("sensor.")) ids.add(a.vehicle_id);
  }
  return [...ids].map((vid) => readVehicle(hass, { vehicle_id: vid })).filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));
}

function money(hass, n, currency) {
  const cur = currency || hass?.config?.currency || "USD";
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency: cur }).format(Number(n) || 0);
  } catch (e) {
    return `$${(Number(n) || 0).toFixed(2)}`;
  }
}

function urgency(svc, cfg) {
  // < 1 means inside the "upcoming" window; negative means overdue
  const parts = [];
  if (svc.milesLeft != null) parts.push(svc.milesLeft / Math.max(cfg.upcoming_miles, 1));
  if (svc.monthsLeft != null) parts.push(svc.monthsLeft / Math.max(cfg.upcoming_months, 0.01));
  return parts.length ? Math.min(...parts) : Infinity;
}

function upcoming(vehicle, cfg) {
  return vehicle.services
    .map((s) => ({ ...s, urgency: s.status === "overdue" ? Math.min(urgency(s, cfg), 0) : urgency(s, cfg) }))
    .filter((s) => s.urgency <= 1)
    .sort((a, b) => a.urgency - b.urgency);
}

function dueText(svc, cfg, unit) {
  const milesU = svc.milesLeft != null ? svc.milesLeft / Math.max(cfg.upcoming_miles, 1) : Infinity;
  const monthsU = svc.monthsLeft != null ? svc.monthsLeft / Math.max(cfg.upcoming_months, 0.01) : Infinity;
  const byMiles = milesU <= monthsU;
  if (byMiles && svc.milesLeft != null) {
    return svc.milesLeft < 0
      ? `Overdue by ${fmtNum(-svc.milesLeft)} ${unit}`
      : `Due in ${fmtNum(svc.milesLeft)} ${unit}`;
  }
  if (svc.nextDate) {
    return svc.monthsLeft < 0 ? `Overdue since ${fmtDate(svc.nextDate)}` : `Due ${fmtDate(svc.nextDate)}`;
  }
  return STATUS[svc.status]?.label || "";
}

/* ── Shared views (dialog and Garage page) ────────────────────────────────── */

function renderSchedule(v, cfg) {
  const order = { overdue: 0, due: 1, soon: 2, watch: 3, ok: 4 };
  const list = [...v.services].sort((a, b) => (order[a.status] - order[b.status]) || (b.pct - a.pct));
  if (!list.length) return `<div class="muted pad">No items are tracked for this vehicle.</div>`;
  return list
    .map((s) => {
      const st = STATUS[s.status] || STATUS.ok;
      const next = [s.nextOdo != null ? `${fmtNum(s.nextOdo)} ${esc(v.unit)}` : "", s.nextDate ? fmtDate(s.nextDate, true) : ""]
        .filter(Boolean).join(" or ");
      const last = s.lastDate ? `Last ${fmtDate(s.lastDate, true)}${s.lastOdo ? ` at ${fmtNum(s.lastOdo)} ${esc(v.unit)}` : ""}` : "Not logged yet";
      return `
        <button class="item" data-service="${esc(s.id)}" title="Log ${esc(s.label)}">
          <span class="item-icon" style="color:${st.color}"><ha-icon icon="${esc(s.icon)}"></ha-icon></span>
          <span class="item-main">
            <span class="item-top">
              <span class="item-label">${esc(s.label)}${s.action === "inspect" ? ' <span class="tag">Inspect</span>' : ""}</span>
              <span class="chip" style="color:${st.color}">${s.status === "ok" || s.status === "watch" ? esc(dueText(s, cfg, v.unit)) : st.label}</span>
            </span>
            <span class="bar"><span style="width:${Math.min(100, s.pct)}%;background:${st.color}"></span></span>
            <span class="item-sub muted">${next ? `Due ${next}` : ""}${next ? " · " : ""}${last}</span>
          </span>
        </button>`;
    })
    .join("");
}

function costSummary(c, hass) {
  const cat = c.by_category || {};
  const m = (n) => money(hass, n);
  const stat = (label, value) => `<div class="stat"><span class="stat-v">${value}</span><span class="stat-l muted">${label}</span></div>`;
  // With a purchase price, lead with the cost of ownership: purchase + upkeep + gas
  const own = c.purchase_price != null
    ? `<div class="total"><span class="total-v">${m(c.ownership_total)}</span><span class="muted">Cost of ownership</span></div>
      <div class="stats">
        ${stat("Purchase", m(c.purchase_price))}
        ${stat("Upkeep", m(c.total))}
        ${stat("Gas", m(c.fuel_total))}
      </div>`
    : `<div class="total"><span class="total-v">${m(c.total)}</span><span class="muted">Total spent to date</span></div>`;
  return `
    <div class="summary">
      ${own}
      <div class="stats">
        ${stat("Maintenance", m(cat.maintenance))}
        ${stat("Repairs", m(cat.repairs))}
        ${stat("Tires", m(cat.tires))}
      </div>
      <div class="stats">
        ${stat("This year", m(c.ytd))}
        ${stat("Last 12 months", m(c.last_12_months))}
        ${stat("Per mile", c.per_mile != null ? m(c.per_mile) : "—")}
      </div>
    </div>`;
}

function renderHistory(v, h, hass, { summary = true } = {}) {
  if (h === null || h === undefined || h === "loading") return `<div class="muted pad">Loading…</div>`;
  if (h.error) return `<div class="error pad">${esc(h.error)}</div>`;
  const m = (n) => money(hass, n);
  const head = summary ? costSummary(h.costs || {}, hass) : "";

  const entries = h.entries || [];
  if (!entries.length) return head + `<div class="muted pad">Nothing logged yet.</div>`;

  const icon = { service: "mdi:wrench", repair: "mdi:tools", tires: "mdi:tire", visit: "mdi:car-wrench" };
  const kindLabel = { service: "Maintenance", repair: "Repair", tires: "Tires", visit: "Maintenance + repair" };
  const years = {};
  for (const e of entries) (years[(e.date || "").slice(0, 4) || "Undated"] ||= []).push(e);

  const groups = Object.entries(years)
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([year, list]) => {
      const sum = list.reduce((t, e) => t + (Number(e.cost) || 0), 0);
      const rows = list.map((e) => {
        const meta = [
          e.date ? fmtDate(e.date, true) : "",
          e.odometer ? `${fmtNum(e.odometer)} ${esc(v.unit)}` : "",
          e.shop ? esc(e.shop) : "",
        ].filter(Boolean).join(" · ");
        const extra = e.kind === "visit"
          ? [
              e.maintenance && e.repair ? `Maintenance ${m(e.maintenance.cost)} · Repair ${m(e.repair.cost)}` : "",
              e.notes || e.repair?.description || "",
            ].filter(Boolean).join("\n")
          : e.kind === "repair" ? (e.title !== e.category ? e.category : "")
          : e.kind === "tires" ? e.size : e.notes;
        return `
          <div class="h-row">
            <span class="h-icon"><ha-icon icon="${icon[e.kind]}"></ha-icon></span>
            <span class="h-main">
              <span class="h-title">${esc(e.title || kindLabel[e.kind])}</span>
              <span class="h-meta muted">${kindLabel[e.kind]}${meta ? " · " + meta : ""}</span>
              ${extra ? `<span class="h-extra muted">${esc(extra)}</span>` : ""}
            </span>
            <span class="h-cost${e.cost ? "" : " muted"}">${e.cost ? m(e.cost) : "—"}</span>
          </div>`;
      }).join("");
      return `<div class="year"><span>${esc(year)}</span><span class="muted">${m(sum)}</span></div>${rows}`;
    })
    .join("");

  return head + groups;
}

const AXLE_LABEL = { all: "", front: "Front", rear: "Rear" };

function tireName(e) {
  return [e.brand, e.model].filter(Boolean).join(" ");
}

function renderTires(v, t, hass) {
  if (t === null || t === undefined || t === "loading") return `<div class="muted pad">Loading…</div>`;
  if (t.error) return `<div class="error pad">${esc(t.error)}</div>`;
  const wheels = t.wheels || {};
  const entries = t.entries || [];
  if (!entries.length) return `<div class="muted pad">No tires logged yet.</div>`;

  const wheel = (pos, label) => {
    const w = wheels[pos];
    if (!w) {
      return `<div class="wheel empty"><span class="wheel-pos muted">${label}</span><span class="wheel-depth muted">—</span></div>`;
    }
    const st = TIRE_STATUS[w.status] || TIRE_STATUS.ok;
    const fill = Math.max(0, Math.min(1, (w.depth - 2) / 9)) * 100;
    const sub = w.status !== "ok" ? st.label : w.estimated ? "Estimated" : "";
    return `
      <div class="wheel" title="${esc(label)}">
        <span class="wheel-pos muted">${TIRE_POS_SHORT[pos]}</span>
        <span class="wheel-depth">${w.depth.toFixed(1)}<span class="wheel-unit muted">/32″</span></span>
        <span class="bar"><span style="width:${fill}%;background:${st.color}"></span></span>
        <span class="wheel-sub" style="color:${w.status !== "ok" ? st.color : "var(--secondary-text-color)"}">${sub || "&nbsp;"}</span>
      </div>`;
  };
  const grid = `<div class="tire-grid">${TIRE_POS.map(([p, l]) => wheel(p, l)).join("")}</div>`;

  const sets = (t.sets || []).map((s) => {
    const left = Math.min(...s.positions.map((p) => wheels[p]?.miles_to_replace ?? Infinity));
    const where = s.positions.length === 4 ? "" : s.positions.length === 2 && s.positions.every((p) => p.endsWith("f")) ? "Front"
      : s.positions.length === 2 && s.positions.every((p) => p.endsWith("r")) ? "Rear" : s.positions.map((p) => TIRE_POS_SHORT[p]).join(", ");
    const type = TIRE_TYPES.find(([k]) => k === s.type)?.[1] || "";
    const stat = (label, value, warn) => `<div class="stat"><span class="stat-v"${warn ? ' style="color:var(--warning-color, #ffa000)"' : ""}>${value}</span><span class="stat-l muted">${label}</span></div>`;
    return `
      <div class="set">
        <div class="set-top">
          <span class="set-name">${esc(tireName(s) || "Tires")}</span>
          ${where ? `<span class="tag">${esc(where)}</span>` : ""}
        </div>
        ${[s.size, type].filter(Boolean).length ? `<div class="set-sub muted">${esc([s.size, type].filter(Boolean).join(" · "))}</div>` : ""}
        <div class="stats stats4">
          ${stat("On this set", `${fmtNum(s.miles)} ${esc(v.unit)}`)}
          ${stat(s.age_from === "dot" ? "Age (DOT)" : "Age", s.age_years != null ? `${s.age_years} yr` : "—", s.age_warning)}
          ${stat("Tread left", Number.isFinite(left) ? `~${fmtNum(Math.round(left / 100) * 100)} ${esc(v.unit)}` : "—")}
          ${stat("Per mile", s.cost_per_mile != null ? money(hass, s.cost_per_mile) : "—")}
        </div>
      </div>`;
  }).join("");

  const log = entries.map((e) => {
    const isNew = e.kind === "new";
    const axle = AXLE_LABEL[e.axle || "all"];
    const title = isNew ? [`New tires${axle ? ` (${axle.toLowerCase()})` : ""}`, tireName(e)].filter(Boolean).join(": ") : "Tread check";
    const depths = TIRE_POS.map(([p]) => [p, Number(e[p]) || 0]).filter(([, d]) => d > 0)
      .map(([p, d]) => `${TIRE_POS_SHORT[p]} ${d}`).join(" · ");
    const extra = isNew ? [e.size, e.dot ? `DOT ${e.dot}` : ""].filter(Boolean).join(" · ") : depths ? `${depths} /32″` : "";
    const meta = [fmtDate(e.date, true), e.odometer ? `${fmtNum(e.odometer)} ${esc(v.unit)}` : "", e.shop ? esc(e.shop) : ""]
      .filter(Boolean).join(" · ");
    return `
      <div class="h-row">
        <span class="h-icon"><ha-icon icon="${isNew ? "mdi:tire" : "mdi:ruler"}"></ha-icon></span>
        <span class="h-main">
          <span class="h-title">${esc(title)}</span>
          <span class="h-meta muted">${meta}</span>
          ${extra ? `<span class="h-extra muted">${esc(extra)}</span>` : ""}
        </span>
        <span class="h-cost${e.cost ? "" : " muted"}">${e.cost ? money(hass, e.cost) : ""}</span>
        <button class="icon-btn del" data-del-tire="${e.index}" aria-label="Delete entry"><ha-icon icon="mdi:delete-outline"></ha-icon></button>
      </div>`;
  }).join("");

  return `${grid}${sets}<div class="year"><span>Log</span></div>${log}`;
}

function bindTireDeletes(root, getHass, vid, onDone) {
  root.querySelectorAll("[data-del-tire]").forEach((b) =>
    b.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      if (!confirm("Delete this tire entry? This can't be undone.")) return;
      b.disabled = true;
      try {
        await getHass().callWS({ type: `${DOMAIN}/delete_tire`, vehicle_id: vid, tire_index: Number(b.dataset.delTire) });
      } catch (e) {
        b.disabled = false;
        alert(e?.message || "Couldn't delete the entry.");
        return;
      }
      onDone();
    })
  );
}

function tireForm(v) {
  const odo = v.odometer != null && !Number.isNaN(v.odometer) ? Math.round(v.odometer) : "";
  const depth = (p, label) => `
    <label class="field" data-pos="${p}"><span>${label}</span>
      <input type="number" name="${p}" min="0" max="32" step="0.5" inputmode="decimal">
    </label>`;
  return `
    <form id="f" novalidate>
      <div class="seg kind" role="radiogroup" aria-label="Entry">
        <button type="button" role="radio" data-kind="new" aria-checked="true">New tires</button>
        <button type="button" role="radio" data-kind="check" aria-checked="false">Tread check</button>
      </div>
      <div class="grid2">
        <label class="field"><span>Date</span><input type="date" name="date" value="${todayIso()}" max="${todayIso()}" required></label>
        <label class="field"><span>Odometer (${esc(v.unit)})</span><input type="number" name="odometer" value="${odo}" min="0" step="1" inputmode="numeric" required></label>
      </div>
      <div class="grid2" data-new>
        <label class="field"><span>Which tires</span>
          <select name="axle"><option value="all">All four</option><option value="front">Front pair</option><option value="rear">Rear pair</option></select>
        </label>
        <label class="field"><span>Type</span>
          <select name="tire_type">${TIRE_TYPES.map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select>
        </label>
      </div>
      <div class="grid2" data-new>
        <label class="field"><span>Brand</span><input type="text" name="brand" autocomplete="off"></label>
        <label class="field"><span>Model</span><input type="text" name="model" autocomplete="off"></label>
      </div>
      <div class="grid2" data-new>
        <label class="field"><span>Size</span><input type="text" name="size" placeholder="225/65R17" autocomplete="off"></label>
        <label class="field"><span>DOT date</span><input type="text" name="dot" placeholder="2324" maxlength="4" inputmode="numeric" autocomplete="off"></label>
      </div>
      <fieldset>
        <legend>Tread (32nds)</legend>
        <div class="grid2">${TIRE_POS.map(([p, l]) => depth(p, l)).join("")}</div>
      </fieldset>
      <div class="grid2" data-new>
        <label class="field"><span>Shop</span><input type="text" name="shop" autocomplete="off"></label>
        <label class="field"><span>Cost ($)</span><input type="number" name="cost" min="0" step="0.01" inputmode="decimal" placeholder="0.00"></label>
      </div>
    </form>`;
}

/* Show the fields that apply to the chosen entry kind and wheels */
function syncTireForm(f) {
  const kind = f.querySelector(".kind [aria-checked='true']").dataset.kind;
  const isNew = kind === "new";
  f.querySelectorAll("[data-new]").forEach((el) => (el.hidden = !isNew));
  const axle = f.elements.axle.value;
  const covered = { all: ["lf", "rf", "lr", "rr"], front: ["lf", "rf"], rear: ["lr", "rr"] }[axle];
  const ph = isNew ? String(NEW_TREAD[f.elements.tire_type.value] || 10) : "";
  for (const [p] of TIRE_POS) {
    const show = !isNew || covered.includes(p);
    f.querySelector(`[data-pos="${p}"]`).hidden = !show;
    f.elements[p].placeholder = ph;
  }
}

function bindTireForm(f, onInput) {
  f.querySelectorAll(".kind button").forEach((b) =>
    b.addEventListener("click", () => {
      f.querySelectorAll(".kind button").forEach((x) => x.setAttribute("aria-checked", String(x === b)));
      syncTireForm(f);
      onInput();
    })
  );
  f.elements.axle.addEventListener("change", () => syncTireForm(f));
  f.elements.tire_type.addEventListener("change", () => syncTireForm(f));
  f.addEventListener("input", onInput);
  syncTireForm(f);
}

/* Payload for add_tire, or { error } */
function readTireForm(f) {
  const kind = f.querySelector(".kind [aria-checked='true']").dataset.kind;
  const odometer = parseInt(f.elements.odometer.value, 10);
  const date = f.elements.date.value;
  if (!date) return { error: "Enter a date." };
  if (Number.isNaN(odometer) || odometer < 0) return { error: "Enter the odometer reading." };
  const payload = { kind, entry_date: date, odometer };
  let any = false;
  for (const [p] of TIRE_POS) {
    const el = f.elements[p];
    const val = el.closest("[data-pos]").hidden ? 0 : parseFloat(el.value);
    if (!Number.isNaN(val) && val > 0) {
      if (val > 32) return { error: "Tread depth is in 32nds of an inch (0–32)." };
      payload[p] = val;
      any = true;
    } else payload[p] = 0;
  }
  if (kind === "check") {
    if (!any) return { error: "Enter at least one tread depth." };
    return payload;
  }
  const dot = f.elements.dot.value.trim();
  if (dot && !/^\d{4}$/.test(dot)) return { error: "DOT date is 4 digits: week and year, e.g. 2324." };
  return {
    ...payload,
    axle: f.elements.axle.value,
    tire_type: f.elements.tire_type.value,
    brand: f.elements.brand.value.trim(),
    model: f.elements.model.value.trim(),
    size: f.elements.size.value.trim(),
    dot,
    shop: f.elements.shop.value.trim(),
    cost: parseFloat(f.elements.cost.value) || 0,
  };
}

/* ── Shared styles ────────────────────────────────────────────────────────── */

const BASE_CSS = `
  :host { --vsc-radius: 10px; --vsc-gap: 14px; }
  * { box-sizing: border-box; }
  .btn {
    font: inherit; font-weight: 500; font-size: 14px; cursor: pointer;
    border-radius: 999px; padding: 8px 14px; min-height: 36px;
    border: 1px solid var(--divider-color, rgba(127,127,127,.3));
    background: transparent; color: var(--primary-text-color);
    display: inline-flex; align-items: center; justify-content: center; gap: 8px;
    transition: background-color .15s ease, transform .1s ease-out;
    -webkit-tap-highlight-color: transparent;
  }
  .btn:hover { background: var(--secondary-background-color, rgba(127,127,127,.08)); }
  .btn:active:not([disabled]) { transform: scale(.97); }
  /* Rows give feedback on press, not only on hover */
  .row, .item, .tile, .icon-btn, .seg button, .check { -webkit-tap-highlight-color: transparent; }
  .row:active, .item:active, .tile:active:not([disabled]) { background: var(--secondary-background-color, rgba(127,127,127,.14)) !important; }
  .icon-btn:active, .seg button:active, .check:active { transform: scale(.96); }
  .icon-btn, .seg button, .check { transition: transform .1s ease-out; }
  @media (prefers-reduced-motion: reduce) { .btn:active, .icon-btn:active, .seg button:active, .check:active { transform: none; } }
  .btn:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
  .btn.primary {
    background: var(--primary-color); border-color: var(--primary-color);
    color: var(--text-primary-color, #fff);
  }
  .btn.primary:hover { filter: brightness(1.08); }
  .btn[disabled] { opacity: .6; cursor: default; }
  .dot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
  .muted { color: var(--secondary-text-color); }
  ha-icon { --mdc-icon-size: 20px; }
`;

/* ── Card ─────────────────────────────────────────────────────────────────── */

class CarAssistantCard extends HTMLElement {
  static getConfigForm() {
    return {
      schema: [
        { name: "device", required: true, selector: { device: { filter: { integration: DOMAIN } } } },
        { name: "name", selector: { text: {} } },
        { name: "image", selector: { text: {} } },
        {
          type: "grid",
          name: "",
          schema: [
            { name: "upcoming_miles", selector: { number: { min: 0, max: 20000, step: 100, mode: "box", unit_of_measurement: "mi" } } },
            { name: "upcoming_months", selector: { number: { min: 0, max: 24, step: 1, mode: "box", unit_of_measurement: "months" } } },
            { name: "max_items", selector: { number: { min: 1, max: 10, step: 1, mode: "box" } } },
          ],
        },
      ],
      computeLabel: (s) =>
        ({
          device: "Vehicle",
          name: "Name (optional)",
          image: "Image URL (optional, e.g. /local/cars/outback.jpg)",
          upcoming_miles: "Show items due within (miles)",
          upcoming_months: "…or within (months)",
          max_items: "Max items shown",
        })[s.name],
    };
  }

  static getStubConfig(hass) {
    const ent = Object.values(hass?.entities || {}).find((e) => e.platform === DOMAIN && e.device_id);
    return { device: ent?.device_id || "", ...DEFAULTS };
  }

  setConfig(config) {
    if (!config.device && !config.vehicle_id) throw new Error("Pick a vehicle (device).");
    this._config = { ...DEFAULTS, ...config };
    this._sig = null;
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    this._render();
  }

  getCardSize() {
    return 7;
  }

  getGridOptions() {
    return { columns: 6, min_columns: 4, rows: "auto" };
  }

  _render() {
    if (!this._config || !this._hass) return;
    const vehicle = readVehicle(this._hass, this._config);
    // Only re-render when something this card shows has changed
    const sig = sigOf([vehicle, this._config]);
    if (sig === this._sig) return;
    this._sig = sig;
    this._vehicle = vehicle;

    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    const cfg = this._config;

    if (!vehicle) {
      this.shadowRoot.innerHTML = `<style>${BASE_CSS}${CARD_CSS}</style>
        <ha-card><div class="body"><div class="empty">Vehicle not found. Edit the card and pick a vehicle.</div></div></ha-card>`;
      return;
    }

    const items = upcoming(vehicle, cfg);
    const shown = items.slice(0, cfg.max_items);
    const more = items.length - shown.length;
    const odo = vehicle.odometer != null && !Number.isNaN(vehicle.odometer) ? fmtNum(vehicle.odometer) : "—";

    const photo = cfg.image || vehicle.image;
    const image = photo
      ? `<img class="photo" src="${esc(photo)}" alt="${esc(vehicle.name)}">`
      : `<div class="photo placeholder"><ha-icon icon="mdi:car-side"></ha-icon></div>`;

    const alert = tireAlert(vehicle);
    const tireRow = alert ? `
          <button class="row" data-tires title="Tires">
            <span class="row-icon"><ha-icon icon="mdi:tire"></ha-icon></span>
            <span class="row-main">
              <span class="row-label">Tires</span>
              <span class="row-sub ${alert.status === "replace" ? "overdue" : "muted"}">${esc(alert.text)}</span>
            </span>
            <span class="dot" style="background:${alert.color}"></span>
          </button>` : "";
    const serviceRows = shown
      .map(
        (s) => `
          <button class="row" data-service="${esc(s.id)}" title="Log ${esc(s.label)}">
            <span class="row-icon"><ha-icon icon="${esc(s.icon)}"></ha-icon></span>
            <span class="row-main">
              <span class="row-label">${esc(s.label)}${s.action === "inspect" ? ' <span class="tag">Inspect</span>' : ""}</span>
              <span class="row-sub ${s.status === "overdue" ? "overdue" : "muted"}">${esc(dueText(s, cfg, vehicle.unit))}</span>
            </span>
            <span class="dot" style="background:${STATUS[s.status]?.color}"></span>
          </button>`
      )
      .join("");

    const rows = shown.length || tireRow
      ? (alert?.status === "replace" ? tireRow + serviceRows : serviceRows + tireRow)
          + (more > 0 ? `<div class="more muted">+${more} more</div>` : "")
      : `<div class="allgood"><ha-icon icon="mdi:check-circle-outline"></ha-icon><span>Nothing due in the next ${fmtNum(cfg.upcoming_miles)} ${esc(vehicle.unit)} or ${cfg.upcoming_months} month${cfg.upcoming_months === 1 ? "" : "s"}</span></div>`;

    this.shadowRoot.innerHTML = `
      <style>${BASE_CSS}${CARD_CSS}</style>
      <ha-card>
        <div class="body">
          <div class="name">${esc(vehicle.name)}</div>
          ${image}
          <div class="odo-row">
            <div>
              <div class="odo">
                <span class="odo-value">${odo}</span><span class="odo-unit">${esc(vehicle.unit)}</span>
              </div>
              <div class="odo-label muted">Current mileage</div>
            </div>
            ${vehicle.fuel && vehicle.fuel.total ? `
            <div class="gas" title="${vehicle.fuel.fillUps} fill-up${vehicle.fuel.fillUps === 1 ? "" : "s"} in the last ${vehicle.fuel.days} days${vehicle.fuel.mpg ? ` · about ${vehicle.fuel.mpg} mpg` : ""}">
              <div class="gas-value">${money(this._hass, vehicle.fuel.cost, vehicle.fuel.currency)}</div>
              <div class="odo-label muted">Gas (${vehicle.fuel.days} days)</div>
            </div>` : ""}
          </div>

          <div class="section-title">Upcoming maintenance</div>
          <div class="list">${rows}</div>

          <div class="actions">
            <button class="btn" id="all">See all maintenance</button>
            <button class="btn primary" id="log"><ha-icon icon="mdi:plus"></ha-icon>Log maintenance</button>
          </div>
        </div>
      </ha-card>`;

    const $ = (id) => this.shadowRoot.getElementById(id);
    $("all").addEventListener("click", (e) => this._open("all", [], e.currentTarget));
    $("log").addEventListener("click", (e) => this._open("log", [], e.currentTarget));
    this.shadowRoot.querySelectorAll(".row").forEach((el) =>
      el.addEventListener("click", () =>
        el.hasAttribute("data-tires") ? this._open("tires", [], el) : this._open("log", [el.dataset.service], el))
    );
    const img = this.shadowRoot.querySelector("img.photo");
    if (img) img.addEventListener("error", () => img.replaceWith(Object.assign(document.createElement("div"), {
      className: "photo placeholder", innerHTML: '<ha-icon icon="mdi:image-broken-variant"></ha-icon>',
    })));
  }

  _open(mode, preselect = [], origin) {
    openDialog(this, mode, preselect, origin);
  }
}

/* Dialog anchored to the element that opened it */
function openDialog(ctx, mode, preselect = [], origin) {
  const dlg = document.createElement("car-assistant-dialog");
  dlg.setup({ mode, card: ctx, preselect, origin: origin?.getBoundingClientRect?.() });
  document.body.appendChild(dlg);
  return dlg;
}

const CARD_CSS = `
  ha-card { overflow: hidden; }
  .body { padding: var(--vsc-gap); display: flex; flex-direction: column; container-type: inline-size; }
  .name { font-size: 18px; font-weight: 600; line-height: 1.3; margin-bottom: 10px; color: var(--primary-text-color); }
  .photo {
    width: 100%; aspect-ratio: 2 / 1; object-fit: cover; display: block;
    border-radius: var(--vsc-radius);
    background: var(--secondary-background-color, rgba(127,127,127,.08));
  }
  .placeholder { display: flex; align-items: center; justify-content: center; color: var(--secondary-text-color); }
  .placeholder ha-icon { --mdc-icon-size: 48px; opacity: .45; }
  .odo-row { margin-top: 12px; display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; }
  .gas { text-align: right; }
  .gas-value { font-size: 17px; font-weight: 600; font-variant-numeric: tabular-nums; color: var(--primary-text-color); line-height: 1.2; }
  .odo { display: flex; align-items: baseline; gap: 6px; color: var(--primary-text-color); }
  .odo-value { font-size: 26px; font-weight: 600; line-height: 1.1; font-variant-numeric: tabular-nums; letter-spacing: -.01em; }
  .odo-unit { font-size: 14px; color: var(--secondary-text-color); }
  .odo-label { font-size: 12px; margin-top: 1px; }
  .section-title {
    margin-top: 14px; margin-bottom: 2px; font-size: 12px; font-weight: 600;
    text-transform: uppercase; letter-spacing: .06em; color: var(--secondary-text-color);
  }
  .list { display: flex; flex-direction: column; }
  .row {
    all: unset; box-sizing: border-box; cursor: pointer; width: 100%;
    display: flex; align-items: center; gap: 12px; padding: 8px 8px; margin: 0 -8px; width: calc(100% + 16px);
    border-radius: 10px; color: var(--primary-text-color);
  }
  .row { position: relative; }
  .row + .row::before { content: ""; position: absolute; top: 0; left: 8px; right: 8px; border-top: 1px solid var(--divider-color, rgba(127,127,127,.15)); }
  .row:hover { background: var(--secondary-background-color, rgba(127,127,127,.08)); }
  .row:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
  .row-icon { display: flex; flex: none; color: var(--secondary-text-color); }
  .row-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .row-label { font-size: 14px; font-weight: 500; }
  .row-sub { font-size: 12px; font-variant-numeric: tabular-nums; }
  .row-sub.overdue { color: var(--error-color, #db4437); font-weight: 500; }
  .tag {
    font-size: 11px; font-weight: 500; padding: 1px 6px; border-radius: 6px; margin-left: 4px; vertical-align: 1px;
    background: var(--secondary-background-color, rgba(127,127,127,.12)); color: var(--secondary-text-color);
  }
  .more { font-size: 12px; padding: 4px 0 0; }
  .allgood { display: flex; align-items: center; gap: 10px; padding: 8px 0; color: var(--secondary-text-color); font-size: 13px; }
  .allgood ha-icon { color: var(--success-color, #43a047); flex: none; }
  .actions { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 12px; }
  .empty { color: var(--secondary-text-color); padding: 8px 0; }
  @container (max-width: 340px) { .actions { grid-template-columns: 1fr; } }
`;

/* ── Dialog (appended to <body> so it can't be clipped by the dashboard) ──── */

class CarAssistantDialog extends HTMLElement {
  setup({ mode, card, preselect, origin }) {
    this._card = card;
    this._preselect = new Set(preselect);
    this._origin = origin;
    this._openedAs = mode;
    this._view = mode === "log" ? "log" : mode === "tirelog" ? "tirelog" : "tabs";
    this._tab = mode === "history" ? "history" : mode === "tires" ? "tires" : "schedule";
    this._history = null;      // fetched when the History tab opens
    this._tires = null;        // fetched when the Tires tab opens
  }

  connectedCallback() {
    this.attachShadow({ mode: "open" });
    this._prevOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    this._render();
    this._anchor();
    // Entrance animation only plays once, not on every tab switch
    setTimeout(() => this.setAttribute("settled", ""), 400);
    this._onKey = (e) => e.key === "Escape" && this._close();
    document.addEventListener("keydown", this._onKey);
  }

  disconnectedCallback() {
    document.removeEventListener("keydown", this._onKey);
    document.documentElement.style.overflow = this._prevOverflow || "";
  }

  _render() {
    this._renderBody();
    this._bindDrag();
  }

  get _isSheet() {
    return window.matchMedia("(max-width: 600px)").matches;
  }

  get _reduceMotion() {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  /* On larger screens the dialog grows out of the control that opened it */
  _anchor() {
    const dlg = this.shadowRoot.querySelector(".dialog");
    if (!dlg || !this._origin || this._isSheet) return;
    const r = dlg.getBoundingClientRect();
    const x = this._origin.left + this._origin.width / 2 - r.left;
    const y = this._origin.top + this._origin.height / 2 - r.top;
    dlg.style.transformOrigin = `${Math.round(x)}px ${Math.round(y)}px`;
  }

  _offsetY(dlg) {
    const t = getComputedStyle(dlg).transform;
    if (!t || t === "none") return 0;
    try { return new DOMMatrixReadOnly(t).m42; } catch (e) { return 0; }
  }

  /* Leave the way we came: down for the sheet, back toward the origin otherwise */
  _close(velocity = 0) {
    if (this._closing) return;
    this._closing = true;
    const dlg = this.shadowRoot.querySelector(".dialog");
    const scrim = this.shadowRoot.querySelector(".scrim");
    if (!dlg) return this.remove();
    const from = this._offsetY(dlg);
    const opacity = scrim ? getComputedStyle(scrim).opacity : 1;
    this.setAttribute("settled", "");
    dlg.style.animation = "none";
    dlg.style.transform = from ? `translateY(${from}px)` : "";
    if (scrim) { scrim.style.animation = "none"; scrim.style.opacity = opacity; }
    void dlg.offsetHeight;

    let ms = 180;
    if (this._reduceMotion) {
      dlg.style.transition = "opacity .15s ease";
      dlg.style.opacity = "0";
    } else if (this._isSheet) {
      const remaining = Math.max(0, dlg.offsetHeight - from);
      ms = velocity > 0 ? Math.min(260, Math.max(120, (remaining / velocity) * 1000)) : 220;
      dlg.style.transition = `transform ${ms}ms cubic-bezier(.3,0,.8,.15)`;
      dlg.style.transform = "translateY(100%)";
    } else {
      dlg.style.transition = "opacity .16s ease, transform .18s cubic-bezier(.3,0,.8,.15)";
      dlg.style.opacity = "0";
      dlg.style.transform = "scale(.94)";
    }
    if (scrim) { scrim.style.transition = `opacity ${ms}ms ease`; scrim.style.opacity = "0"; }
    setTimeout(() => this.remove(), ms + 20);
  }

  /* Phones: drag the sheet down by its handle or header to close it */
  _bindDrag() {
    const dlg = this.shadowRoot.querySelector(".dialog");
    const scrim = this.shadowRoot.querySelector(".scrim");
    const grips = [...this.shadowRoot.querySelectorAll(".handle, header, .tabs")];
    if (!dlg || !grips.length) return;
    let start = null;

    const onDown = (e) => {
      if (!this._isSheet || this._closing || e.button > 0) return;
      if (e.target.closest("button, input, select, textarea, a")) return;
      const base = this._offsetY(dlg);   // grab it mid-animation if it's moving
      dlg.style.transition = "none";
      dlg.style.animation = "none";
      dlg.style.transform = `translateY(${base}px)`;
      start = { y: e.clientY, base, offset: base, dragging: false, samples: [[e.timeStamp, e.clientY]], id: e.pointerId, el: e.currentTarget };
    };
    const onMove = (e) => {
      if (!start || e.pointerId !== start.id) return;
      const dy = e.clientY - start.y;
      if (!start.dragging) {
        if (Math.abs(dy) < 6) return;
        start.dragging = true;
        start.el.setPointerCapture?.(e.pointerId);
      }
      const raw = start.base + dy;
      // Past the top it resists instead of stopping dead
      start.offset = raw >= 0 ? raw : -(Math.abs(raw) * 60) / (60 + Math.abs(raw));
      dlg.style.transform = `translateY(${start.offset}px)`;
      if (scrim) scrim.style.opacity = String(Math.max(0, 1 - Math.max(0, start.offset) / dlg.offsetHeight));
      start.samples.push([e.timeStamp, e.clientY]);
      if (start.samples.length > 5) start.samples.shift();
    };
    const onUp = (e) => {
      if (!start || e.pointerId !== start.id) return;
      const s = start;
      start = null;
      if (!s.dragging) {
        if (s.base) this._snapBack(dlg, scrim);
        return;
      }
      const [[t0, y0]] = s.samples;
      const [t1, y1] = s.samples[s.samples.length - 1];
      const velocity = t1 > t0 ? ((y1 - y0) / (t1 - t0)) * 1000 : 0;      // px/s
      const projected = s.offset + (velocity / 1000) * 0.998 / (1 - 0.998); // where the flick would land
      if (projected > dlg.offsetHeight * 0.5 && velocity > -200) this._close(Math.max(velocity, 0));
      else this._snapBack(dlg, scrim);
    };
    for (const g of grips) {
      g.addEventListener("pointerdown", onDown);
      g.addEventListener("pointermove", onMove);
      g.addEventListener("pointerup", onUp);
      g.addEventListener("pointercancel", onUp);
    }
  }

  _snapBack(dlg, scrim) {
    dlg.style.transition = this._reduceMotion ? "none" : "transform .32s cubic-bezier(.2,.8,.2,1)";
    dlg.style.transform = "translateY(0)";
    if (scrim) { scrim.style.transition = "opacity .25s ease"; scrim.style.opacity = "1"; }
  }

  _back() {
    if (this._openedAs === "log" || this._openedAs === "tirelog") return this._close();
    this._view = "tabs";
    this._render();
  }

  _renderBody() {
    const v = this._card._vehicle;
    const hass = this._card._hass;
    const view = this._view;
    const titles = { log: "Log maintenance", tirelog: "Log tires" };
    const content = view === "log" ? this._logForm(v)
      : view === "tirelog" ? tireForm(v)
      : this._tab === "history" ? renderHistory(v, this._history, hass)
      : this._tab === "tires" ? renderTires(v, this._tires, hass)
      : renderSchedule(v, this._card._config || DEFAULTS);
    const tab = (id, label) =>
      `<button type="button" role="tab" data-tab="${id}" aria-selected="${this._tab === id}">${label}</button>`;
    const footer = view === "tabs"
      ? this._tab === "tires"
        ? `<footer><button class="btn primary" id="totires"><ha-icon icon="mdi:plus"></ha-icon>Log tires</button></footer>`
        : `<footer><button class="btn primary" id="tolog"><ha-icon icon="mdi:plus"></ha-icon>Log maintenance</button></footer>`
      : `<footer>
          <div class="error" id="err" role="alert"></div>
          <button class="btn" id="cancel">Cancel</button>
          <button class="btn primary" id="save">Save</button>
        </footer>`;

    this.shadowRoot.innerHTML = `
      <style>${BASE_CSS}${CONTENT_CSS}${DIALOG_CSS}</style>
      <div class="scrim" part="scrim"></div>
      <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="t">
        <div class="handle" aria-hidden="true"></div>
        <header>
          <div>
            <div class="title" id="t">${view === "tabs" ? esc(v.name) : titles[view]}</div>
            ${view === "tabs" ? "" : `<div class="subtitle muted">${esc(v.name)}</div>`}
          </div>
          <button class="icon-btn" id="x" aria-label="Close"><ha-icon icon="mdi:close"></ha-icon></button>
        </header>
        ${view === "tabs" ? `<div class="tabs seg seg3" role="tablist" aria-label="View">
            ${tab("schedule", "Schedule")}${tab("tires", "Tires")}${tab("history", "History")}
          </div>` : ""}
        <div class="content">${content}</div>
        ${footer}
      </div>`;

    const $ = (id) => this.shadowRoot.getElementById(id);
    $("x").addEventListener("click", () => this._close());
    this.shadowRoot.querySelector(".scrim").addEventListener("click", () => this._close());

    if (view === "log") {
      $("cancel").addEventListener("click", () => this._back());
      $("save").addEventListener("click", () => this._save());
      $("f").addEventListener("input", () => { $("err").textContent = ""; });
      this.shadowRoot.querySelectorAll('input[type="checkbox"]').forEach((c) =>
        c.addEventListener("change", () => this._syncLogForm())
      );
      this._syncLogForm();
      return;
    }
    if (view === "tirelog") {
      $("cancel").addEventListener("click", () => this._back());
      $("save").addEventListener("click", () => this._saveTire());
      bindTireForm($("f"), () => { $("err").textContent = ""; });
      return;
    }

    this.shadowRoot.querySelectorAll(".tabs button").forEach((b) =>
      b.addEventListener("click", () => {
        if (this._tab === b.dataset.tab) return;
        this._tab = b.dataset.tab;
        this._render();
      })
    );
    if (this._tab === "history" && this._history === null) this._load("history");
    if (this._tab === "tires" && this._tires === null) this._load("tires");
    $("tolog")?.addEventListener("click", () => { this._view = "log"; this._preselect = new Set(); this._render(); });
    $("totires")?.addEventListener("click", () => { this._view = "tirelog"; this._render(); });
    this.shadowRoot.querySelectorAll(".item").forEach((el) =>
      el.addEventListener("click", () => { this._view = "log"; this._preselect = new Set([el.dataset.service]); this._render(); })
    );
    bindTireDeletes(this.shadowRoot, () => this._card._hass, v.vid, () => {
      this._tires = null;
      this._history = null;
      this._card._onSaved?.();
      this._render();
    });
  }

  async _load(kind) {
    const key = kind === "tires" ? "_tires" : "_history";
    this[key] = "loading";
    try {
      this[key] = await this._card._hass.callWS({ type: `${DOMAIN}/${kind}`, vehicle_id: this._card._vehicle.vid });
    } catch (e) {
      this[key] = { error: e?.message || "Couldn't load." };
    }
    if (this.isConnected && !this._closing && this._view === "tabs" && this._tab === kind) {
      const content = this.shadowRoot.querySelector(".content");
      const scroll = content?.scrollTop || 0;
      this._render();
      const next = this.shadowRoot.querySelector(".content");
      if (next) next.scrollTop = scroll;
    }
  }

  _notify(message) {
    this._card.dispatchEvent(new CustomEvent("hass-notification", {
      bubbles: true, composed: true, detail: { message },
    }));
  }

  async _saveTire() {
    const f = this.shadowRoot.getElementById("f");
    const err = this.shadowRoot.getElementById("err");
    const save = this.shadowRoot.getElementById("save");
    const data = readTireForm(f);
    if (data.error) return (err.textContent = data.error);
    save.disabled = true;
    save.textContent = "Saving…";
    try {
      await this._card._hass.callWS({ type: `${DOMAIN}/add_tire`, vehicle_id: this._card._vehicle.vid, ...data });
    } catch (e) {
      err.textContent = e?.message || "Couldn't save. Try again.";
      save.disabled = false;
      save.textContent = "Save";
      return;
    }
    this._notify(data.kind === "new" ? "Tires logged" : "Tread check logged");
    this._card._onSaved?.();
    if (this._openedAs === "tirelog") return this._close();
    this._tires = null;
    this._history = null;
    this._view = "tabs";
    this._tab = "tires";
    this._render();
  }

  _logForm(v) {
    const odo = v.odometer != null && !Number.isNaN(v.odometer) ? Math.round(v.odometer) : "";
    const services = [...v.services].sort((a, b) => a.label.localeCompare(b.label));
    const chip = (name, value, icon, label, checked) => `
      <label class="check">
        <input type="checkbox" name="${name}" value="${esc(value)}" ${checked ? "checked" : ""}>
        ${icon ? `<ha-icon icon="${esc(icon)}"></ha-icon>` : ""}<span>${esc(label)}</span>
      </label>`;
    return `
      <form id="f" novalidate>
        <div class="grid2">
          <label class="field"><span>Date</span><input type="date" name="date" value="${todayIso()}" max="${todayIso()}" required></label>
          <label class="field"><span>Odometer (${esc(v.unit)})</span><input type="number" name="odometer" value="${odo}" min="0" step="1" inputmode="numeric" required></label>
        </div>
        <fieldset>
          <legend>Scheduled maintenance <span class="legend-hint">resets reminders</span></legend>
          <div class="checks">
            ${services.map((s) => chip("services", s.id, s.icon, s.label, this._preselect.has(s.id))).join("")}
          </div>
        </fieldset>
        <details class="repairs">
          <summary><ha-icon icon="mdi:tools"></ha-icon><span>Repairs <span class="legend-hint">one-off work</span></span><span class="rep-count"></span><ha-icon class="chev" icon="mdi:chevron-down"></ha-icon></summary>
          <div class="checks">
            ${REPAIR_CATEGORIES.map(([k, l]) => chip("repairs", k, "", l, false)).join("")}
          </div>
        </details>
        <label class="field"><span>Details</span>
          <textarea name="details" rows="2" placeholder="Optional, e.g. Replaced both front lower control arm assemblies"></textarea>
        </label>
        <label class="field"><span>Shop</span><input type="text" name="shop" placeholder="e.g. Valvoline, DIY" autocomplete="off"></label>
        <div class="grid2 costs">
          <label class="field" data-cost="maintenance"><span>Cost ($)</span><input type="number" name="maintenance_cost" min="0" step="0.01" inputmode="decimal" placeholder="0.00"></label>
          <label class="field" data-cost="repair"><span>Repair cost ($)</span><input type="number" name="repair_cost" min="0" step="0.01" inputmode="decimal" placeholder="0.00"></label>
        </div>
      </form>`;
  }

  /* Show one cost field, or a maintenance/repair split when both kinds are ticked */
  _syncLogForm() {
    const f = this.shadowRoot.getElementById("f");
    if (!f) return;
    const hasSvc = f.querySelectorAll('input[name="services"]:checked').length > 0;
    const hasRep = f.querySelectorAll('input[name="repairs"]:checked').length > 0;
    const both = hasSvc && hasRep;
    const m = f.querySelector('[data-cost="maintenance"]');
    const r = f.querySelector('[data-cost="repair"]');
    m.querySelector("span").textContent = both ? "Maintenance cost ($)" : "Cost ($)";
    r.hidden = !both;
    f.querySelector(".costs").classList.toggle("single", !both);
    const n = f.querySelectorAll('input[name="repairs"]:checked').length;
    f.querySelector(".rep-count").textContent = n ? `${n} selected` : "";
  }

  async _save() {
    const f = this.shadowRoot.getElementById("f");
    const err = this.shadowRoot.getElementById("err");
    const save = this.shadowRoot.getElementById("save");
    const data = new FormData(f);
    const services = data.getAll("services");
    const repairs = data.getAll("repairs");
    const odometer = parseInt(data.get("odometer"), 10);
    const date = data.get("date");
    const first = parseFloat(data.get("maintenance_cost")) || 0;
    const second = parseFloat(data.get("repair_cost")) || 0;

    err.textContent = "";
    if (!services.length && !repairs.length) return (err.textContent = "Select at least one item or repair.");
    if (!date) return (err.textContent = "Enter a date.");
    if (Number.isNaN(odometer) || odometer < 0) return (err.textContent = "Enter the odometer reading.");

    // With only repairs ticked, the single cost field is the repair cost
    const repairOnly = repairs.length && !services.length;
    save.disabled = true;
    save.textContent = "Saving…";
    try {
      await this._card._hass.callWS({
        type: `${DOMAIN}/log_visit`,
        vehicle_id: this._card._vehicle.vid,
        entry_date: date,
        odometer,
        services,
        repair_categories: repairs,
        details: (data.get("details") || "").trim(),
        shop: (data.get("shop") || "").trim(),
        maintenance_cost: repairOnly ? 0 : first,
        repair_cost: repairOnly ? first : repairs.length ? second : 0,
      });
      const what = services.length && repairs.length ? "Maintenance and repairs" : repairs.length ? "Repair" : "Maintenance";
      this._notify(`${what} logged`);
      this._card._onSaved?.();
      this._close();
    } catch (e) {
      err.textContent = e?.message || "Couldn't save. Try again.";
      save.disabled = false;
      save.textContent = "Save";
    }
  }
}

/* ── Fill-up card ──────────────────────────────────────────────────────────── */

class CarAssistantFillUpCard extends HTMLElement {
  static getConfigForm() {
    return {
      schema: [
        { name: "device", selector: { device: { filter: { integration: DOMAIN } } } },
        { name: "name", selector: { text: {} } },
      ],
      computeLabel: (s) => ({ device: "Vehicle (optional; leave empty to choose each time)", name: "Label (optional)" })[s.name],
    };
  }

  static getStubConfig() {
    return {};
  }

  setConfig(config) {
    this._config = { ...config };
    this._sig = null;
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    this._render();
  }

  getCardSize() {
    return 1;
  }

  getGridOptions() {
    return { columns: 6, rows: 1, min_columns: 3, min_rows: 1 };
  }

  _vehicles() {
    const all = allVehicles(this._hass);
    if (!this._config.device) return all;
    const vid = vehicleIdFor(this._hass, this._config);
    return all.filter((v) => v.vid === vid);
  }

  _render() {
    if (!this._config || !this._hass) return;
    const vehicles = this._vehicles();
    const one = vehicles.length === 1 ? vehicles[0] : null;
    let sub = vehicles.length ? "Log gas and mileage" : "No vehicles set up";
    if (one) {
      const last = one.fuel?.lastDate ? ` · last ${fmtDate(one.fuel.lastDate)}` : "";
      sub = `${one.name}${last}`;
    }
    const sig = JSON.stringify([this._config, sub, vehicles.length]);
    if (sig === this._sig) return;
    this._sig = sig;
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    this.shadowRoot.innerHTML = `
      <style>${BASE_CSS}${FILL_CSS}</style>
      <ha-card>
        <button class="tile" ${vehicles.length ? "" : "disabled"} aria-label="${esc(this._config.name || "Fill up")}: ${esc(sub)}">
          <span class="icon"><ha-icon icon="mdi:gas-station"></ha-icon></span>
          <span class="text">
            <span class="title">${esc(this._config.name || "Fill up")}</span>
            <span class="sub muted">${esc(sub)}</span>
          </span>
        </button>
      </ha-card>`;
    this.shadowRoot.querySelector(".tile").addEventListener("click", (e) => {
      const dlg = document.createElement("car-assistant-fill-up-dialog");
      dlg.setup({ card: this, vehicles: this._vehicles(), origin: e.currentTarget.getBoundingClientRect() });
      document.body.appendChild(dlg);
    });
  }
}

const FILL_CSS = `
  ha-card { overflow: hidden; height: 100%; }
  .tile { all: unset; box-sizing: border-box; cursor: pointer; width: 100%; height: 100%; min-height: 56px;
          display: flex; align-items: center; gap: 12px; padding: 10px 12px; }
  .tile:hover { background: var(--secondary-background-color, rgba(127,127,127,.06)); }
  .tile:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; border-radius: var(--ha-card-border-radius, 12px); }
  .tile[disabled] { cursor: default; opacity: .6; }
  .icon { width: 36px; height: 36px; border-radius: 50%; flex: none; display: flex; align-items: center; justify-content: center;
          color: var(--primary-color); position: relative; }
  .icon::before { content: ""; position: absolute; inset: 0; border-radius: 50%; background: var(--primary-color); opacity: .15; }
  .text { display: flex; flex-direction: column; min-width: 0; }
  .title { font-size: 14px; font-weight: 600; color: var(--primary-text-color); }
  .sub { font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
`;

class CarAssistantFillUpDialog extends CarAssistantDialog {
  setup({ card, vehicles, origin }) {
    this._card = card;
    this._vehicles = vehicles;
    this._origin = origin;
    const preset = card._config.device ? vehicleIdFor(card._hass, card._config) : null;
    this._vid = (vehicles.find((v) => v.vid === preset) || vehicles[0])?.vid;
  }

  get _vehicle() {
    return this._vehicles.find((v) => v.vid === this._vid);
  }

  _renderBody() {
    const v = this._vehicle;
    const many = this._vehicles.length > 1;
    const odo = v?.odometer != null && !Number.isNaN(v.odometer) ? Math.round(v.odometer) : "";
    this.shadowRoot.innerHTML = `
      <style>${BASE_CSS}${CONTENT_CSS}${DIALOG_CSS}</style>
      <div class="scrim"></div>
      <div class="dialog narrow" role="dialog" aria-modal="true" aria-labelledby="t">
        <div class="handle" aria-hidden="true"></div>
        <header>
          <div>
            <div class="title" id="t">Fill up</div>
            <div class="subtitle muted">${many ? "Log gas and update mileage" : esc(v?.name || "")}</div>
          </div>
          <button class="icon-btn" id="x" aria-label="Close"><ha-icon icon="mdi:close"></ha-icon></button>
        </header>
        <div class="content">
          <form id="f" novalidate>
            ${many ? `<label class="field"><span>Vehicle</span>
              <select name="vehicle">${this._vehicles.map((x) => `<option value="${esc(x.vid)}" ${x.vid === this._vid ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>
            </label>` : ""}
            <label class="field"><span>Odometer (${esc(v?.unit || "mi")})</span>
              <input type="number" name="odometer" value="${odo}" min="0" step="1" inputmode="numeric" required>
              ${odo !== "" ? `<span class="hint">Last reading: ${fmtNum(odo)} ${esc(v.unit)}</span>` : ""}
            </label>
            <div class="grid2">
              <label class="field"><span>Gallons</span><input type="number" name="gallons" min="0" step="0.001" inputmode="decimal" placeholder="0.000" required></label>
              <label class="field"><span>Total cost ($)</span><input type="number" name="cost" min="0" step="0.01" inputmode="decimal" placeholder="0.00" required></label>
            </div>
            <div class="ppg muted" id="ppg"></div>
            <label class="field"><span>Date</span><input type="date" name="date" value="${todayIso()}" max="${todayIso()}"></label>
          </form>
        </div>
        <footer>
          <div class="error" id="err" role="alert"></div>
          <button class="btn" id="cancel">Cancel</button>
          <button class="btn primary" id="save">Save</button>
        </footer>
      </div>`;

    const $ = (id) => this.shadowRoot.getElementById(id);
    const f = $("f");
    $("x").addEventListener("click", () => this._close());
    $("cancel").addEventListener("click", () => this._close());
    this.shadowRoot.querySelector(".scrim").addEventListener("click", () => this._close());
    $("save").addEventListener("click", () => this._save());
    f.addEventListener("submit", (e) => { e.preventDefault(); this._save(); });
    f.addEventListener("input", () => {
      $("err").textContent = "";
      const g = parseFloat(f.elements.gallons.value), c = parseFloat(f.elements.cost.value);
      $("ppg").textContent = g > 0 && c > 0 ? `${money(this._card._hass, c / g)} per gallon` : "";
    });
    f.elements.vehicle?.addEventListener("change", (e) => {
      const keep = { gallons: f.elements.gallons.value, cost: f.elements.cost.value, date: f.elements.date.value };
      this._vid = e.target.value;
      this._render();
      const g = this.shadowRoot.getElementById("f");
      for (const [k, val] of Object.entries(keep)) g.elements[k].value = val;
    });
  }

  async _save() {
    const f = this.shadowRoot.getElementById("f");
    const err = this.shadowRoot.getElementById("err");
    const save = this.shadowRoot.getElementById("save");
    const v = this._vehicle;
    const odometer = parseInt(f.elements.odometer.value, 10);
    const gallons = parseFloat(f.elements.gallons.value);
    const cost = parseFloat(f.elements.cost.value);
    const date = f.elements.date.value || todayIso();

    if (!v) return (err.textContent = "Pick a vehicle.");
    if (Number.isNaN(odometer) || odometer < 0) return (err.textContent = "Enter the odometer reading.");
    if (v.odometer != null && odometer < v.odometer)
      return (err.textContent = `That's lower than the last reading (${fmtNum(v.odometer)} ${v.unit}).`);
    if (!(gallons > 0)) return (err.textContent = "Enter how many gallons.");
    if (Number.isNaN(cost) || cost < 0) return (err.textContent = "Enter the total cost.");

    save.disabled = true;
    save.textContent = "Saving…";
    try {
      await this._card._hass.callWS({
        type: `${DOMAIN}/add_fuel`, vehicle_id: v.vid, entry_date: date, odometer, gallons, cost,
      });
      this._notify(`Fill-up logged for ${v.name}`);
      this._card._onSaved?.();
      this._close();
    } catch (e) {
      err.textContent = e?.message || "Couldn't save. Try again.";
      save.disabled = false;
      save.textContent = "Save";
    }
  }
}

const CONTENT_CSS = `
  .icon-btn { all: unset; cursor: pointer; display: flex; padding: 8px; border-radius: 50%; color: var(--secondary-text-color); }
  .icon-btn:hover { background: var(--secondary-background-color, rgba(127,127,127,.1)); }
  .icon-btn:focus-visible { outline: 2px solid var(--primary-color); }
  .icon-btn[disabled] { opacity: .5; cursor: default; }
  .error { flex: 1; color: var(--error-color, #db4437); font-size: 13px; }
  .pad.error { flex: none; }

  .item { all: unset; box-sizing: border-box; cursor: pointer; display: flex; gap: 12px; width: 100%; padding: 10px 8px; margin: 0 -8px; width: calc(100% + 16px); border-radius: 10px; }
  .item { position: relative; }
  .item + .item::before { content: ""; position: absolute; top: 0; left: 8px; right: 8px; border-top: 1px solid var(--divider-color, rgba(127,127,127,.15)); }
  .item:hover { background: var(--secondary-background-color, rgba(127,127,127,.08)); }
  .item:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
  .item-icon { padding-top: 1px; flex: none; }
  .item-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
  .item-top { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
  .item-label { font-size: 14px; font-weight: 500; }
  .chip { font-size: 13px; font-weight: 500; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .bar { height: 4px; border-radius: 2px; background: var(--divider-color, rgba(127,127,127,.2)); overflow: hidden; }
  .bar span { display: block; height: 100%; border-radius: 2px; }
  .item-sub { font-size: 12px; font-variant-numeric: tabular-nums; }
  .tag { font-size: 11px; font-weight: 500; padding: 1px 6px; border-radius: 6px; margin-left: 4px; vertical-align: 1px;
         background: var(--secondary-background-color, rgba(127,127,127,.12)); color: var(--secondary-text-color); }

  form { display: flex; flex-direction: column; gap: 14px; padding-bottom: 8px; }
  .pad { padding: 12px 0; }
  .summary { padding: 4px 0 8px; border-bottom: 1px solid var(--divider-color, rgba(127,127,127,.15)); margin-bottom: 4px; }
  .total { display: flex; flex-direction: column; gap: 2px; margin-bottom: 12px; font-size: 13px; }
  .total-v { font-size: 24px; font-weight: 600; letter-spacing: -.01em; font-variant-numeric: tabular-nums; color: var(--primary-text-color); }
  .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 10px; }
  .stat { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .stat-v { font-size: 14px; font-weight: 500; font-variant-numeric: tabular-nums; }
  .stat-l { font-size: 12px; }
  .year { display: flex; justify-content: space-between; font-size: 13px; font-weight: 600; letter-spacing: .04em;
          padding: 14px 0 4px; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
  .h-row { display: flex; gap: 12px; padding: 8px 0; align-items: flex-start; }
  .h-row + .h-row { border-top: 1px solid var(--divider-color, rgba(127,127,127,.15)); }
  .h-icon { color: var(--secondary-text-color); padding-top: 1px; flex: none; }
  .h-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .h-title { font-size: 14px; font-weight: 500; }
  .h-meta, .h-extra { font-size: 12px; font-variant-numeric: tabular-nums; }
  .h-extra { white-space: pre-wrap; }
  .h-cost { font-size: 14px; font-weight: 500; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .seg { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; padding: 4px; border-radius: 999px;
         background: var(--secondary-background-color, rgba(127,127,127,.1)); }
  .seg button { all: unset; box-sizing: border-box; text-align: center; cursor: pointer; padding: 8px 12px;
                border-radius: 999px; font-size: 14px; font-weight: 500; color: var(--secondary-text-color); }
  .seg button[aria-selected="true"], .seg button[aria-checked="true"] { background: var(--card-background-color, #fff); color: var(--primary-text-color);
                                      box-shadow: 0 1px 3px rgba(0,0,0,.15); }
  .seg button:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 1px; }
  select { font: inherit; font-size: 15px; color: var(--primary-text-color); background: transparent;
           border: 1px solid var(--divider-color, rgba(127,127,127,.3)); border-radius: 10px; padding: 10px 12px; width: 100%;
           color-scheme: light dark; }
  select:focus { outline: 2px solid var(--primary-color); outline-offset: -1px; border-color: transparent; }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .field { display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: var(--secondary-text-color); }
  input[type=text], input[type=number], input[type=date], textarea {
    font: inherit; font-size: 15px; color: var(--primary-text-color);
    background: transparent;
    border: 1px solid var(--divider-color, rgba(127,127,127,.3)); border-radius: 10px; padding: 10px 12px; width: 100%;
    color-scheme: light dark;
  }
  textarea { resize: vertical; }
  input:focus, textarea:focus { outline: 2px solid var(--primary-color); outline-offset: -1px; border-color: transparent; }
  fieldset { border: 0; padding: 0; margin: 0; }
  legend { font-size: 13px; color: var(--secondary-text-color); margin-bottom: 8px; padding: 0; }
  .legend-hint { opacity: .75; margin-left: 4px; font-size: 12px; }
  details.repairs { border: 1px solid var(--divider-color, rgba(127,127,127,.25)); border-radius: 12px; }
  details.repairs summary { list-style: none; cursor: pointer; display: flex; align-items: center; gap: 8px;
                            padding: 10px 12px; font-size: 14px; color: var(--primary-text-color); }
  details.repairs summary::-webkit-details-marker { display: none; }
  details.repairs summary:focus-visible { outline: 2px solid var(--primary-color); border-radius: 12px; }
  details.repairs summary > span:first-of-type { flex: 1; }
  details.repairs summary ha-icon { --mdc-icon-size: 18px; color: var(--secondary-text-color); }
  .rep-count { font-size: 12px; color: var(--primary-color); font-weight: 500; }
  details.repairs .chev { transition: transform .15s ease; }
  details.repairs[open] .chev { transform: rotate(180deg); }
  details.repairs .checks { padding: 0 12px 12px; }
  .costs.single { grid-template-columns: 1fr; }
  .costs.single [data-cost="maintenance"] { max-width: calc(50% - 6px); }
  @media (max-width: 340px) { .costs.single [data-cost="maintenance"] { max-width: none; } }
  [hidden] { display: none !important; }
  .checks { display: flex; flex-wrap: wrap; gap: 8px; }
  .check { position: relative; display: inline-flex; align-items: center; gap: 6px; cursor: pointer; font-size: 14px;
           padding: 7px 12px 7px 10px; border-radius: 999px; border: 1px solid var(--divider-color, rgba(127,127,127,.3)); }
  .check input { position: absolute; opacity: 0; pointer-events: none; }
  .check ha-icon { --mdc-icon-size: 18px; color: var(--secondary-text-color); }
  .check:has(input:checked) { background: var(--primary-color); border-color: var(--primary-color); color: var(--text-primary-color, #fff); }
  .check:has(input:checked) ha-icon { color: inherit; }
  .check:has(input:focus-visible) { outline: 2px solid var(--primary-color); outline-offset: 2px; }
  @media (max-width: 340px) { .grid2 { grid-template-columns: 1fr; } }
  .seg3 { grid-template-columns: repeat(3, 1fr); }
  .h-row .del { margin: -6px -8px 0 -4px; }
  .h-row .del ha-icon { --mdc-icon-size: 18px; }

  /* Tires */
  .tire-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin: 4px 0 12px; }
  .wheel { display: flex; flex-direction: column; gap: 4px; padding: 10px 12px; border-radius: 12px; min-width: 0;
           background: var(--secondary-background-color, rgba(127,127,127,.08)); }
  .wheel-pos { font-size: 12px; font-weight: 600; letter-spacing: .04em; }
  .wheel-depth { font-size: 22px; font-weight: 600; line-height: 1.1; letter-spacing: -.01em; font-variant-numeric: tabular-nums;
                 color: var(--primary-text-color); }
  .wheel-unit { font-size: 13px; font-weight: 500; margin-left: 2px; letter-spacing: 0; }
  .wheel-sub { font-size: 12px; font-weight: 500; }
  .set { padding: 12px 0 4px; border-top: 1px solid var(--divider-color, rgba(127,127,127,.15)); }
  .set-top { display: flex; align-items: center; gap: 4px; }
  .set-name { font-size: 15px; font-weight: 600; }
  .set-sub { font-size: 12px; margin-top: 2px; }
  .set .stats { margin: 10px 0 8px; }
  .stats4 { grid-template-columns: repeat(4, 1fr); }
  @media (max-width: 420px) { .stats4 { grid-template-columns: repeat(2, 1fr); row-gap: 10px; } }
  .hint { font-size: 12px; color: var(--secondary-text-color); }
  .ppg { font-size: 13px; margin-top: -6px; font-variant-numeric: tabular-nums; }
  .ppg:empty { display: none; }
  @media (max-width: 600px) {
    /* 16px stops iOS from zooming the page when a field is focused */
    input[type=text], input[type=number], input[type=date], textarea, select { font-size: 16px; }
  }
`;

const DIALOG_CSS = `
  :host { position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center; justify-content: center;
          font-family: var(--paper-font-body1_-_font-family, var(--ha-font-family-body, Roboto, system-ui, sans-serif));
          color: var(--primary-text-color); }
  .scrim { position: absolute; inset: 0; background: rgba(0,0,0,.45); }
  .dialog {
    position: relative; width: min(480px, calc(100vw - 32px));
    max-height: calc(100vh - 48px);   /* fallback for browsers without dvh */
    max-height: min(calc(100dvh - 48px), 760px);
    display: flex; flex-direction: column; overflow: hidden;
    background: var(--card-background-color, var(--ha-card-background, #fff));
    border-radius: var(--ha-dialog-border-radius, 24px);
    box-shadow: 0 12px 40px rgba(0,0,0,.3);
  }
  header { flex: none; display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 16px 16px 10px; }
  header .icon-btn { margin: -6px -8px 0 0; }
  .title { font-size: 18px; font-weight: 600; }
  .subtitle { font-size: 13px; margin-top: 1px; }
  .tabs { flex: none; margin: 0 16px 8px; }
  /* min-height: 0 lets the middle shrink and scroll instead of pushing header/footer out */
  .content { flex: 1 1 auto; min-height: 0; padding: 4px 16px 8px; overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; }
  footer { flex: none; display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding: 10px 16px 16px; border-top: 1px solid var(--divider-color, rgba(127,127,127,.15)); }
  .handle { display: none; }
  .dialog.narrow { width: min(400px, calc(100vw - 32px)); }

  /* Entrance plays once; leaving is handled in script so it can start mid-drag */
  :host(:not([settled])) .scrim { animation: fade .2s ease; }
  :host(:not([settled])) .dialog { animation: pop .2s cubic-bezier(.2,.8,.2,1); }

  /* Phones: bottom sheet sized to the visible screen, clear of the notch and home bar */
  @media (max-width: 600px) {
    :host { align-items: flex-end; }
    .dialog, .dialog.narrow {
      width: 100%;
      max-height: calc(100vh - 24px);
      max-height: calc(100dvh - env(safe-area-inset-top, 0px) - 12px);
      border-radius: 20px 20px 0 0;
    }
    :host(:not([settled])) .dialog { animation: sheet .3s cubic-bezier(.2,.9,.25,1); }
    /* Tall, easy to grab; the pill is drawn inside */
    .handle { display: block; flex: none; height: 20px; position: relative; touch-action: none; cursor: grab; }
    .handle::before { content: ""; position: absolute; left: 50%; top: 8px; width: 36px; height: 4px; margin-left: -18px;
                      border-radius: 2px; background: var(--divider-color, rgba(127,127,127,.35)); }
    header { padding-top: 2px; touch-action: none; }
    footer { padding-bottom: calc(12px + env(safe-area-inset-bottom, 0px)); }
    footer .btn { flex: 1; }
    footer .error { flex-basis: 100%; order: -1; }
    footer { flex-wrap: wrap; }
  }
  @keyframes sheet { from { transform: translateY(100%); } }
  @keyframes fade { from { opacity: 0; } }
  @keyframes pop { from { opacity: 0; transform: scale(.92); } }
  /* Reduced motion: a short cross-fade instead of movement */
  @media (prefers-reduced-motion: reduce) {
    :host(:not([settled])) .dialog { animation: fade .15s ease !important; }
  }
`;

/* ── Garage panel (sidebar page, one page per vehicle) ─────────────────────── */

class CarAssistantPanel extends HTMLElement {
  constructor() {
    super();
    this._data = {};
    const self = this;
    // What the dialogs expect from a card
    this._ctx = {
      get _hass() { return self._hass; },
      get _vehicle() { return self._vehicle; },
      _config: { ...DEFAULTS },
      dispatchEvent: (e) => self.dispatchEvent(e),
      _onSaved: () => self._refetch(0),
    };
  }

  set hass(hass) { this._hass = hass; this._update(); }
  set narrow(narrow) { this._narrow = narrow; this._update(); }
  set route(route) { this._route = route; this._update(); }
  set panel(panel) { this._panel = panel; }

  connectedCallback() {
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    this._sig = null;
    this._update();
  }

  get _base() {
    return `/${this._panel?.url_path || "garage"}`;
  }

  _selected(vehicles) {
    const id = (this._route?.path || "").replace(/^\//, "").split("/")[0];
    return vehicles.find((v) => v.vid === id) || vehicles[0] || null;
  }

  _go(vid) {
    history.pushState(null, "", `${this._base}/${vid}`);
    window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
  }

  _update() {
    if (!this.shadowRoot || !this._hass) return;
    const vehicles = allVehicles(this._hass);
    const v = this._selected(vehicles);
    this._vehicle = v;

    if (v) {
      // Any change to this vehicle's entities means history or tires may have changed
      const vsig = JSON.stringify(
        Object.values(this._hass.states)
          .filter((s) => s.attributes?.vehicle_id === v.vid && !s.entity_id.startsWith("image."))
          .map((s) => [s.entity_id, s.state, s.attributes])
      );
      if (v.vid !== this._vid) {
        this._vid = v.vid;
        this._data = {};
        this._vsig = vsig;
        this._refetch(0);
      } else if (vsig !== this._vsig) {
        this._vsig = vsig;
        this._refetch(400);
      }
    }

    const sig = sigOf([vehicles.map((x) => [x.vid, x.name]), v, this._narrow, this._data]);
    if (sig === this._sig) return;
    this._sig = sig;
    this._render(vehicles, v);
  }

  _refetch(delay) {
    clearTimeout(this._fetchTimer);
    this._fetchTimer = setTimeout(() => this._fetch(), delay);
  }

  async _fetch() {
    const vid = this._vid;
    if (!vid || !this._hass) return;
    const call = (type) =>
      this._hass.callWS({ type: `${DOMAIN}/${type}`, vehicle_id: vid })
        .catch((e) => ({ error: e?.message || "Couldn't load." }));
    const [history, tires] = await Promise.all([call("history"), call("tires")]);
    if (vid !== this._vid) return;
    this._data = { history, tires };
    this._sig = null;
    this._update();
  }

  _render(vehicles, v) {
    const page = this.shadowRoot.querySelector(".page");
    const scroll = page ? page.scrollTop : 0;
    const hass = this._hass;

    let main;
    if (!v) {
      main = `<div class="empty-state">
          <ha-icon icon="mdi:garage-open-variant"></ha-icon>
          <div>No vehicles yet</div>
          <a class="btn primary" href="/config/integrations/integration/${DOMAIN}">Add a vehicle</a>
        </div>`;
    } else {
      const odo = v.odometer != null && !Number.isNaN(v.odometer) ? fmtNum(v.odometer) : "—";
      const photo = v.image
        ? `<img class="hero-photo" src="${esc(v.image)}" alt="${esc(v.name)}">`
        : `<div class="hero-photo placeholder"><ha-icon icon="mdi:car-side"></ha-icon></div>`;
      const stat = (label, value) => `<div class="stat"><span class="stat-v">${value}</span><span class="stat-l muted">${label}</span></div>`;
      const costs = this._data.history?.costs;
      const fuel = (costs?.purchase_price != null ? stat("Cost of ownership", money(hass, costs.ownership_total)) : "")
        + (v.fuel && v.fuel.total
          ? stat(`Gas (${v.fuel.days} days)`, money(hass, v.fuel.cost, v.fuel.currency)) + (v.fuel.mpg ? stat("MPG", esc(v.fuel.mpg)) : "")
          : "");
      const tabs = vehicles.length > 1
        ? `<nav class="garage-tabs" role="tablist" aria-label="Vehicles">${vehicles.map((x) =>
            `<button role="tab" data-vid="${esc(x.vid)}" aria-selected="${x.vid === v.vid}">${esc(x.name)}</button>`).join("")}</nav>`
        : "";
      main = `
        ${tabs}
        <section class="hero">
          ${photo}
          <div class="hero-info">
            <h1>${esc(v.name)}</h1>
            <div class="odo"><span class="odo-value">${odo}</span><span class="odo-unit">${esc(v.unit)}</span></div>
            ${fuel ? `<div class="hero-stats">${fuel}</div>` : ""}
            <div class="hero-actions">
              <button class="btn primary" id="log"><ha-icon icon="mdi:plus"></ha-icon>Log maintenance</button>
              <button class="btn" id="tires"><ha-icon icon="mdi:tire"></ha-icon>Log tires</button>
              <button class="btn" id="fill"><ha-icon icon="mdi:gas-station"></ha-icon>Fill up</button>
            </div>
          </div>
        </section>
        <div class="cols">
          <section class="box"><h2>Maintenance</h2>${renderSchedule(v, DEFAULTS)}</section>
          <section class="box"><h2>Tires</h2>${renderTires(v, this._data.tires, hass)}</section>
          <section class="box wide"><h2>History &amp; costs</h2>${renderHistory(v, this._data.history, hass)}</section>
        </div>`;
    }

    this.shadowRoot.innerHTML = `
      <style>${BASE_CSS}${CONTENT_CSS}${PANEL_CSS}</style>
      <div class="page">
        <div class="toolbar"><span class="menu"></span><div class="tb-title">Garage</div></div>
        <main>${main}</main>
      </div>`;

    const menu = document.createElement("ha-menu-button");
    menu.hass = hass;
    menu.narrow = this._narrow;
    this.shadowRoot.querySelector(".menu").appendChild(menu);
    const next = this.shadowRoot.querySelector(".page");
    next.scrollTop = scroll;
    if (!v) return;

    const $ = (id) => this.shadowRoot.getElementById(id);
    this.shadowRoot.querySelectorAll(".garage-tabs button").forEach((b) =>
      b.addEventListener("click", () => b.dataset.vid !== v.vid && this._go(b.dataset.vid))
    );
    $("log").addEventListener("click", (e) => openDialog(this._ctx, "log", [], e.currentTarget));
    $("tires").addEventListener("click", (e) => openDialog(this._ctx, "tirelog", [], e.currentTarget));
    $("fill").addEventListener("click", (e) => {
      const dlg = document.createElement("car-assistant-fill-up-dialog");
      dlg.setup({ card: { ...this._ctx, _hass: hass, _config: {} }, vehicles: [v], origin: e.currentTarget.getBoundingClientRect() });
      document.body.appendChild(dlg);
    });
    this.shadowRoot.querySelectorAll(".item").forEach((el) =>
      el.addEventListener("click", () => openDialog(this._ctx, "log", [el.dataset.service], el))
    );
    bindTireDeletes(this.shadowRoot, () => this._hass, v.vid, () => this._refetch(0));
    const img = this.shadowRoot.querySelector("img.hero-photo");
    if (img) img.addEventListener("error", () => img.replaceWith(Object.assign(document.createElement("div"), {
      className: "hero-photo placeholder", innerHTML: '<ha-icon icon="mdi:image-broken-variant"></ha-icon>',
    })));
  }
}

const PANEL_CSS = `
  :host { display: block; height: 100%;
          font-family: var(--paper-font-body1_-_font-family, var(--ha-font-family-body, Roboto, system-ui, sans-serif));
          color: var(--primary-text-color); background: var(--primary-background-color); }
  .page { height: 100%; overflow-y: auto; -webkit-overflow-scrolling: touch; }
  .toolbar { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; gap: 4px;
             height: var(--header-height, 56px); padding: 0 12px; box-sizing: border-box;
             padding-top: env(safe-area-inset-top, 0px); height: calc(var(--header-height, 56px) + env(safe-area-inset-top, 0px));
             background: var(--app-header-background-color, var(--primary-color));
             color: var(--app-header-text-color, var(--text-primary-color, #fff));
             border-bottom: var(--app-header-border-bottom, none); }
  .menu { display: flex; }
  .tb-title { font-size: 20px; font-weight: 400; margin-left: 12px; }
  main { max-width: 1120px; margin: 0 auto; padding: 16px 16px calc(32px + env(safe-area-inset-bottom, 0px)); }

  .garage-tabs { display: flex; gap: 8px; overflow-x: auto; padding: 0 0 12px; scrollbar-width: none; }
  .garage-tabs::-webkit-scrollbar { display: none; }
  .garage-tabs button { all: unset; cursor: pointer; white-space: nowrap; padding: 8px 14px; border-radius: 999px;
                        font-size: 14px; font-weight: 500; color: var(--secondary-text-color);
                        border: 1px solid var(--divider-color, rgba(127,127,127,.3)); transition: transform .1s ease-out;
                        -webkit-tap-highlight-color: transparent; }
  .garage-tabs button:active { transform: scale(.96); }
  .garage-tabs button[aria-selected="true"] { background: var(--primary-color); border-color: var(--primary-color);
                                              color: var(--text-primary-color, #fff); }
  .garage-tabs button:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }

  .hero { display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); gap: 24px; align-items: center;
          background: var(--card-background-color, var(--ha-card-background, #fff));
          border-radius: var(--ha-card-border-radius, 12px); padding: 16px; margin-bottom: 16px;
          box-shadow: var(--ha-card-box-shadow, none); border: var(--ha-card-border-width, 1px) solid var(--ha-card-border-color, var(--divider-color, rgba(127,127,127,.15))); }
  .hero-photo { width: 100%; aspect-ratio: 2 / 1; object-fit: cover; display: block; border-radius: 10px;
                background: var(--secondary-background-color, rgba(127,127,127,.08)); }
  .placeholder { display: flex; align-items: center; justify-content: center; color: var(--secondary-text-color); }
  .placeholder ha-icon { --mdc-icon-size: 56px; opacity: .45; }
  h1 { margin: 0 0 6px; font-size: 26px; line-height: 1.15; font-weight: 600; letter-spacing: -.015em; }
  .odo { display: flex; align-items: baseline; gap: 6px; }
  .odo-value { font-size: 34px; font-weight: 600; line-height: 1.1; letter-spacing: -.02em; font-variant-numeric: tabular-nums; }
  .odo-unit { font-size: 15px; color: var(--secondary-text-color); }
  .hero-stats { display: flex; flex-wrap: wrap; gap: 10px 24px; margin-top: 12px; }
  .hero-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }

  .cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; align-items: start; }
  .box { background: var(--card-background-color, var(--ha-card-background, #fff));
         border-radius: var(--ha-card-border-radius, 12px); padding: 4px 16px 12px; min-width: 0;
         box-shadow: var(--ha-card-box-shadow, none); border: var(--ha-card-border-width, 1px) solid var(--ha-card-border-color, var(--divider-color, rgba(127,127,127,.15))); }
  .box.wide { grid-column: 1 / -1; }
  h2 { margin: 12px 0 6px; font-size: 13px; font-weight: 600; text-transform: uppercase; letter-spacing: .06em;
       color: var(--secondary-text-color); }

  .empty-state { display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 64px 16px;
                 color: var(--secondary-text-color); font-size: 15px; }
  .empty-state ha-icon { --mdc-icon-size: 56px; opacity: .5; }
  a.btn { text-decoration: none; }

  @media (max-width: 870px) {
    .cols { grid-template-columns: minmax(0, 1fr); }
    .hero { grid-template-columns: minmax(0, 1fr); gap: 14px; }
  }
  @media (max-width: 600px) {
    main { padding: 12px 12px calc(24px + env(safe-area-inset-bottom, 0px)); }
    h1 { font-size: 22px; }
    .odo-value { font-size: 30px; }
    .hero-actions .btn { flex: 1 1 auto; }
  }
`;

/*
 * The integration loads this file early in page start-up. Home Assistant then
 * swaps in its own (scoped) custom-element registry, which doesn't see
 * elements defined before it existed. So define now, and keep re-checking for
 * a while; a fresh subclass is used each time because a registry won't accept
 * the same constructor twice.
 */
const ELEMENTS = {
  "car-assistant-card": CarAssistantCard,
  "car-assistant-dialog": CarAssistantDialog,
  "car-assistant-fill-up-card": CarAssistantFillUpCard,
  "car-assistant-fill-up-dialog": CarAssistantFillUpDialog,
  "car-assistant-panel": CarAssistantPanel,
};

function registerElements() {
  let all = true;
  for (const [name, cls] of Object.entries(ELEMENTS)) {
    if (customElements.get(name)) continue;
    try {
      customElements.define(name, class extends cls {});
    } catch (e) {
      all = false;
    }
    if (!customElements.get(name)) all = false;
  }
  return all;
}

registerElements();
let registerTries = 0;
const registerTimer = setInterval(() => {
  registerElements();
  if (++registerTries >= 120) clearInterval(registerTimer); // ~60 s
}, 500);

window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === "car-assistant-card")) {
  window.customCards.push({
    type: "car-assistant-card",
    name: "Car Assistant",
    description: "Mileage, upcoming maintenance and logging for a vehicle.",
    preview: false,
    documentationURL: "https://github.com/tjsanzen/car-assistant#dashboard-card",
  });
}

if (!window.customCards.some((c) => c.type === "car-assistant-fill-up-card")) {
  window.customCards.push({
    type: "car-assistant-fill-up-card",
    name: "Car Assistant Fill Up",
    description: "Small button to log a gas fill-up: odometer, gallons and cost.",
    preview: true,
    documentationURL: "https://github.com/tjsanzen/car-assistant#fill-up-card",
  });
}

console.info(`%c CAR-ASSISTANT-CARD %c ${CARD_VERSION} `, "background:#1976d2;color:#fff;border-radius:3px 0 0 3px", "background:#555;color:#fff;border-radius:0 3px 3px 0");
