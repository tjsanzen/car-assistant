"""Tire sets, tread projection and tire age.

Tire entries are one of two kinds:
- "new": a set was installed on all four wheels, the front pair or the rear pair.
  It replaces whatever was on those wheels. Tread left blank is assumed to be
  the usual new-tire depth for the tire type.
- "check": a tread depth measurement. Wheels left blank keep their last reading.

Wear rate is learned from two measured readings on the same tires at least
1,000 miles apart, otherwise 1/32" per 5,000 miles is assumed.
"""
from __future__ import annotations

from datetime import date
from typing import Any

from .const import (
    NEW_TREAD_32NDS, TIRE_AGE_WARN_YEARS, TIRE_LEGAL_MIN_32NDS, TIRE_POSITIONS,
    TIRE_WARN_32NDS, TIRE_WEAR_32NDS_PER_MILE,
)

AXLE_POSITIONS = {
    "all": list(TIRE_POSITIONS),
    "front": ["lf", "rf"],
    "rear": ["lr", "rr"],
}
MIN_MILES_FOR_WEAR = 1000


def _num(value: Any) -> float:
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0.0


def entry_kind(tire: dict[str, Any]) -> str:
    """'new' or 'check'. Entries saved before 3.0 have no kind."""
    kind = tire.get("kind")
    if kind in ("new", "check"):
        return kind
    if any(tire.get(f) for f in ("brand", "model", "size", "dot")) or _num(tire.get("cost")):
        return "new"
    return "check"


def dot_date(dot: str | None, today: date | None = None) -> date | None:
    """Manufacture date from a DOT date code (last 4 digits: week, year)."""
    digits = "".join(c for c in str(dot or "") if c.isdigit())
    if len(digits) < 4:
        return None
    week, year = int(digits[-4:-2]), 2000 + int(digits[-2:])
    today = today or date.today()
    if not 1 <= week <= 53 or year > today.year:
        return None
    try:
        made = date.fromisocalendar(year, min(week, 52), 1)
    except ValueError:
        return None
    return made if made <= today else None


def _sorted_indexes(tires: list[dict[str, Any]]) -> list[int]:
    return sorted(
        range(len(tires)),
        key=lambda i: (tires[i].get("date") or "", int(_num(tires[i].get("odometer"))), i),
    )


def _set_info(tire: dict[str, Any], index: int, odometer: int, today: date) -> dict[str, Any]:
    installed_odo = int(_num(tire.get("odometer")))
    miles = max(0, odometer - installed_odo)
    cost = round(_num(tire.get("cost")), 2)
    made = dot_date(tire.get("dot"), today)
    age_from = "dot" if made else "installed"
    start = made
    if start is None:
        try:
            start = date.fromisoformat((tire.get("date") or "")[:10])
        except ValueError:
            start = None
    age = round((today - start).days / 365.25, 1) if start else None
    return {
        "index": index,
        "axle": tire.get("axle") or "all",
        "type": tire.get("type") or "",
        "brand": tire.get("brand") or "",
        "model": tire.get("model") or "",
        "size": tire.get("size") or "",
        "dot": tire.get("dot") or "",
        "shop": tire.get("shop") or "",
        "installed_date": tire.get("date"),
        "installed_odometer": installed_odo,
        "miles": miles,
        "cost": cost,
        "cost_per_mile": round(cost / miles, 3) if cost and miles >= 100 else None,
        "age_years": age,
        "age_from": age_from if start else None,
        "age_warning": bool(age is not None and age >= TIRE_AGE_WARN_YEARS),
    }


def tire_summary(vehicle: dict[str, Any], today: date | None = None) -> dict[str, Any]:
    """Current state of each wheel and of the tire sets on the car."""
    today = today or date.today()
    tires: list[dict[str, Any]] = vehicle.get("tires", [])
    odometer = int(_num(vehicle.get("odometer")))

    # Per wheel: index of the set on it and its readings (odo, depth, date, estimated)
    wheels: dict[str, dict[str, Any]] = {p: {"set": None, "readings": []} for p in TIRE_POSITIONS}
    for i in _sorted_indexes(tires):
        t = tires[i]
        odo = int(_num(t.get("odometer")))
        if entry_kind(t) == "new":
            for pos in AXLE_POSITIONS.get(t.get("axle") or "all", AXLE_POSITIONS["all"]):
                depth = _num(t.get(pos))
                estimated = depth <= 0
                if estimated:
                    depth = float(NEW_TREAD_32NDS.get(t.get("type"), NEW_TREAD_32NDS["all_season"]))
                wheels[pos] = {"set": i, "readings": [(odo, depth, t.get("date"), estimated)]}
        else:
            for pos in TIRE_POSITIONS:
                depth = _num(t.get(pos))
                if depth > 0:
                    wheels[pos]["readings"].append((odo, depth, t.get("date"), False))

    sets: dict[int, dict[str, Any]] = {}
    out_wheels: dict[str, dict[str, Any] | None] = {}
    for pos, w in wheels.items():
        readings = w["readings"]
        if not readings:
            out_wheels[pos] = None
            continue
        last_odo, last_depth, last_date, estimated = readings[-1]

        rate, learned = TIRE_WEAR_32NDS_PER_MILE, False
        measured = [r for r in readings if not r[3]]
        if len(measured) >= 2:
            miles = measured[-1][0] - measured[0][0]
            worn = measured[0][1] - measured[-1][1]
            if miles >= MIN_MILES_FOR_WEAR and worn > 0:
                rate, learned = worn / miles, True

        driven = max(0, odometer - last_odo)
        depth = round(max(0.0, last_depth - driven * rate), 1)
        miles_left = max(0, int((depth - TIRE_LEGAL_MIN_32NDS) / rate))
        if depth <= TIRE_LEGAL_MIN_32NDS:
            status = "replace"
        elif depth <= TIRE_WARN_32NDS:
            status = "warning"
        else:
            status = "ok"

        if w["set"] is not None and w["set"] not in sets:
            sets[w["set"]] = {**_set_info(tires[w["set"]], w["set"], odometer, today), "positions": []}
        if w["set"] is not None:
            sets[w["set"]]["positions"].append(pos)

        out_wheels[pos] = {
            "depth": depth,
            "status": status,
            "estimated": estimated,
            "measured": last_depth,
            "measured_date": last_date,
            "measured_odometer": last_odo,
            "miles_since_measured": driven,
            "wear_miles_per_32nd": int(round(1 / rate)),
            "wear_learned": learned,
            "miles_to_replace": miles_left,
            "replace_at_odometer": odometer + miles_left,
            "set": w["set"],
        }

    ordered_sets = sorted(sets.values(), key=lambda s: min(list(TIRE_POSITIONS).index(p) for p in s["positions"]))
    return {"wheels": out_wheels, "sets": ordered_sets}


def tire_entries(vehicle: dict[str, Any]) -> list[dict[str, Any]]:
    """Tire log, newest first, with the index each entry has in storage."""
    tires = vehicle.get("tires", [])
    out = [{**tires[i], "index": i, "kind": entry_kind(tires[i])} for i in _sorted_indexes(tires)]
    return list(reversed(out))
