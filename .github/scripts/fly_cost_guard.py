"""Fly.io cost guard for staging (see deploy/README.md, Cost guard).

Fly has no hard spending cap, and its API exposes no month-to-date usage. This script keeps its own
ledger instead: on every run it reads each machine's event history from the Machines API for the
window since the previous run and adds an upper bound of the cost of that window. Whenever the
history does not cover the whole window (a machine was destroyed, the run was late, or more than 50
events happened), the machine is charged as running for the uncovered part, so the ledger can only
over-estimate.

The ledger is the JSON block in the body of one open GitHub issue labelled `fly-cost-ledger`.

Environment:
  FLY_TOKENS        newline-separated "app=token" pairs (the per-app deploy tokens)
  LIMIT_USD         trip threshold for the month (hard ceiling HARD_MAX_USD)
  SEED_USD          month-to-date cost assumed when a month's ledger starts mid-month
  ACTION            "check" (default) or "reset"
  GITHUB_OUTPUT     set by Actions; receives tripped=, resume=, total=
Prints the ledger; GitHub calls are done by the workflow with gh.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import urllib.request
from datetime import datetime, timezone

MACHINES_API = "https://api.machines.dev/v1"

# Prices: https://fly.io/pricing (2026). shared-cpu-1x 256MB is US$ 2.19/month (730 h), extra RAM
# US$ 6.00/GB/month, stopped rootfs US$ 0.15/GB/month; São Paulo (gru) multiplier 1.615. The
# multiplier is applied to RAM and rootfs too, which can only over-estimate.
HOURS_PER_MONTH = 730
BASE_SHARED_1X_256 = 2.19
EXTRA_RAM_PER_GB = 6.00
ROOTFS_PER_GB = 0.15
REGION_MULTIPLIER = {"gru": 1.615}
DEFAULT_MULTIPLIER = 2.0  # any other region: deliberately above every published multiplier
ROOTFS_GB_ASSUMED = 2.0  # images are below this; a stopped machine is charged for 2 GB
HARD_MAX_USD = 4.50  # the trip threshold can never be set above this
EVENT_LIMIT = 50  # the Machines API maximum

STOPPED_STATES = {"stopped", "destroyed", "suspended", "created", "pending", "failed"}


def per_second_running(memory_mb: int, cpus: int, region: str) -> float:
    mult = REGION_MULTIPLIER.get(region, DEFAULT_MULTIPLIER)
    extra_gb = max(0.0, memory_mb / 1024 - 0.25 * cpus)
    monthly = BASE_SHARED_1X_256 * cpus + EXTRA_RAM_PER_GB * extra_gb
    return monthly * mult / (HOURS_PER_MONTH * 3600)


def per_second_stopped(region: str) -> float:
    mult = REGION_MULTIPLIER.get(region, DEFAULT_MULTIPLIER)
    return ROOTFS_GB_ASSUMED * ROOTFS_PER_GB * mult / (HOURS_PER_MONTH * 3600)


def api(token: str, path: str) -> object:
    auth = token if token.startswith("FlyV1 ") else f"Bearer {token}"
    req = urllib.request.Request(f"{MACHINES_API}{path}", headers={"Authorization": auth})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.load(resp)


def is_running(status: str) -> bool:
    # Anything not known to be stopped counts as running (conservative).
    return status not in STOPPED_STATES


def window_cost(machine: dict, events: list[dict], t0: float, t1: float) -> tuple[float, str]:
    """Upper bound of the cost of one machine between t0 and t1 (epoch seconds)."""
    guest = machine.get("config", {}).get("guest", {})
    region = machine.get("region", "")
    run_rate = per_second_running(int(guest.get("memory_mb", 1024)), int(guest.get("cpus", 1)), region)
    stop_rate = per_second_stopped(region)
    evs = sorted(((e["timestamp"] / 1000, e.get("status", "")) for e in events), key=lambda x: x[0])
    created = datetime.fromisoformat(machine["created_at"].replace("Z", "+00:00")).timestamp()

    before = [s for ts, s in evs if ts <= t0]
    if before:
        running = is_running(before[-1])
        start = t0
    elif created >= t0:
        running, start = False, created  # did not exist before
    else:
        running, start = True, t0  # history does not reach t0: assume running

    cost = 0.0
    cursor = start
    for ts, status in evs:
        if ts <= cursor or ts > t1:
            continue
        cost += (ts - cursor) * (run_rate if running else stop_rate)
        cursor, running = ts, is_running(status)
    cost += (t1 - cursor) * (run_rate if running else stop_rate)
    return cost, ("running" if running else "stopped")


def main() -> int:
    tokens = dict(
        line.split("=", 1) for line in os.environ["FLY_TOKENS"].splitlines() if "=" in line
    )
    limit = min(float(os.environ.get("LIMIT_USD") or 4.0), HARD_MAX_USD)
    seed = float(os.environ.get("SEED_USD") or 0)
    action = os.environ.get("ACTION") or "check"
    ledger = json.loads(os.environ.get("LEDGER") or "{}")

    now = datetime.now(timezone.utc)
    month = now.strftime("%Y-%m")
    t1 = now.timestamp()
    resume = False

    if ledger.get("month") != month:
        # New month (or first run): start over. A guard tripped last month resumes deploys.
        resume = bool(ledger.get("tripped"))
        month_start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0).timestamp()
        first_run = not ledger
        ledger = {
            "month": month,
            "total_usd": seed if first_run else 0.0,
            "last_check": t1 if first_run else month_start,
            "tripped": False,
            "machines": ledger.get("machines", {}),
        }
    if action == "reset":
        resume = ledger.get("tripped", False)
        ledger["tripped"] = False

    t0 = float(ledger["last_check"])
    seen: dict[str, dict] = {}
    for app, token in tokens.items():
        for machine in api(token, f"/apps/{app}/machines"):
            events = api(token, f"/apps/{app}/machines/{machine['id']}/events?limit={EVENT_LIMIT}")
            cost, state = window_cost(machine, events, t0, t1)
            ledger["total_usd"] += cost
            seen[machine["id"]] = {"app": app, "state": state}
            print(f"{app} {machine['id']} +{cost:.5f} USD, now {state}")

    # Machines that vanished since the last run: charge the whole window as running at the
    # largest size in use (1 GB, gru), since their history is gone.
    for mid, info in ledger.get("machines", {}).items():
        if mid not in seen and info.get("state") == "running":
            extra = (t1 - t0) * per_second_running(1024, 1, "gru")
            ledger["total_usd"] += extra
            print(f"{info['app']} {mid} vanished, +{extra:.5f} USD")

    ledger["machines"] = seen
    ledger["last_check"] = t1
    ledger["limit_usd"] = limit
    tripped_now = ledger["total_usd"] >= limit
    if tripped_now:
        ledger["tripped"] = True
        resume = False

    print(json.dumps(ledger, indent=2))
    with open(os.environ.get("GITHUB_OUTPUT", os.devnull), "a", encoding="utf-8") as out:
        out.write(f"tripped={'true' if ledger['tripped'] else 'false'}\n")
        out.write(f"resume={'true' if resume else 'false'}\n")
        out.write(f"total={ledger['total_usd']:.4f}\n")
    with open("ledger.json", "w", encoding="utf-8") as f:
        json.dump(ledger, f, indent=2)
    return 0


if __name__ == "__main__":
    sys.exit(main())
