"""Wildfire spread on a grid: when the fire reaches each cell, from one ignition.

A minimum travel time model (as in FARSITE's "minimum travel time" method, much
simplified). Fire moves from cell to cell across 16 directions, and how fast it
moves depends on:

- **Fuel:** a rate of spread with no wind and dry fuel, in metres per minute,
  for each cell (0 where nothing burns: water, bare sand, roads).
- **Wind:** the head fire runs downwind faster, and the fire grows as an ellipse
  (Anderson 1983 length-to-breadth ratio from the mid-flame wind speed).
- **Fuel moisture:** fine dead fuel moisture follows the air's humidity and
  temperature hour by hour (Simard 1968 equilibrium moisture). Damp night air
  almost stops the fire; dry afternoons drive it (Rothermel moisture damping).
- **Slope:** fire runs faster uphill (McArthur: about double per 10 degrees).

The weather is one hourly series for the whole area. Spotting (embers thrown
ahead of the front), crown fire and firefighting are not modelled.
"""

from __future__ import annotations

import heapq
import math
from dataclasses import dataclass

import numpy as np

#: 8 neighbours and the 8 knight's moves, so the fire can grow in 16 directions.
MOVES = [(dr, dc) for dr in (-2, -1, 0, 1, 2) for dc in (-2, -1, 0, 1, 2)
         if (dr or dc) and math.gcd(abs(dr), abs(dc)) == 1]

#: Dead fuel moisture of extinction, percent: above it the litter doesn't carry fire.
MOISTURE_OF_EXTINCTION = 20.0
#: Mid-flame wind as a share of the 10 m wind, under an open pine canopy.
MIDFLAME_SHARE = 0.4


@dataclass(frozen=True)
class Weather:
    """Hourly weather from the simulation's start (hour 0)."""

    temperature_c: np.ndarray
    humidity: np.ndarray
    wind_kmh: np.ndarray
    #: Where the wind comes from, degrees clockwise from north.
    wind_from_deg: np.ndarray

    def __post_init__(self) -> None:
        lengths = {len(self.temperature_c), len(self.humidity), len(self.wind_kmh), len(self.wind_from_deg)}
        if len(lengths) != 1:
            raise ValueError("Every weather series needs one value per hour")

    @property
    def hours(self) -> int:
        return len(self.wind_kmh)


def fuel_moisture(temperature_c: np.ndarray, humidity: np.ndarray) -> np.ndarray:
    """Equilibrium moisture content of fine dead fuel, percent (Simard 1968)."""
    t = np.asarray(temperature_c, float) * 9 / 5 + 32
    h = np.asarray(humidity, float)
    return np.where(
        h < 10, 0.03229 + 0.281073 * h - 0.000578 * h * t,
        np.where(h < 50, 2.22749 + 0.160107 * h - 0.01478 * t,
                 21.0606 + 0.005565 * h ** 2 - 0.00035 * h * t - 0.483199 * h))


def moisture_damping(moisture: np.ndarray) -> np.ndarray:
    """Rothermel's moisture damping coefficient, 1 for dry fuel down to 0 at extinction."""
    r = np.clip(np.asarray(moisture, float) / MOISTURE_OF_EXTINCTION, 0, 1)
    return np.clip(1 - 2.59 * r + 5.11 * r ** 2 - 3.52 * r ** 3, 0, 1)


def wind_factor(wind_kmh: float) -> float:
    """How many times faster the head fire runs than with no wind."""
    return 1 + 0.12 * max(wind_kmh, 0.0) ** 1.3


def eccentricity(wind_kmh: float) -> float:
    """Eccentricity of the fire ellipse (Anderson 1983, mid-flame wind in mph)."""
    u = max(wind_kmh, 0.0) * 0.621 * MIDFLAME_SHARE
    ratio = max(1.0, 0.936 * math.exp(0.2566 * u) + 0.461 * math.exp(-0.1548 * u) - 0.397)
    return math.sqrt(ratio ** 2 - 1) / ratio


class SpreadModel:
    """Arrival times from an ignition over a grid of fuel rates.

    `rate` is metres per minute with no wind, no slope and dry fuel (0: does not
    burn); `elevation` is metres on the same grid; rows run north to south.
    """

    def __init__(self, rate: np.ndarray, elevation: np.ndarray, cell_m: float, weather: Weather):
        if rate.shape != elevation.shape:
            raise ValueError("rate and elevation need the same grid")
        self.rate = np.asarray(rate, float)
        self.elevation = np.asarray(elevation, float)
        self.cell_m = cell_m
        self.weather = weather
        self.height, self.width = rate.shape
        # Bearing of each move, clockwise from north (rows run south).
        self.bearings = [math.degrees(math.atan2(dc, -dr)) % 360 for dr, dc in MOVES]
        self.lengths = [cell_m * math.hypot(dr, dc) for dr, dc in MOVES]
        self.slope = [self._slope_factor(dr, dc, length) for (dr, dc), length in zip(MOVES, self.lengths)]

    def _slope_factor(self, dr: int, dc: int, length: float) -> np.ndarray:
        """Per cell: how much faster the move from it runs because of the slope (up > 1, down < 1)."""
        rise = np.zeros_like(self.elevation)
        rows = slice(max(0, -dr), self.height - max(0, dr))
        cols = slice(max(0, -dc), self.width - max(0, dc))
        to_rows = slice(max(0, dr), self.height - max(0, -dr))
        to_cols = slice(max(0, dc), self.width - max(0, -dc))
        rise[rows, cols] = self.elevation[to_rows, to_cols] - self.elevation[rows, cols]
        degrees = np.degrees(np.arctan(rise / length))
        return np.clip(np.exp(0.069 * degrees), 0.3, 4.0)

    def directional(self, wind_from_offset: float = 0.0, wind_scale: float = 1.0) -> np.ndarray:
        """Per hour and move: the weather's multiplier on the fuel rate (wind x moisture)."""
        w = self.weather
        damping = moisture_damping(fuel_moisture(w.temperature_c, w.humidity))
        table = np.zeros((w.hours, len(MOVES)))
        for hour in range(w.hours):
            speed = float(w.wind_kmh[hour]) * wind_scale
            downwind = (float(w.wind_from_deg[hour]) + wind_from_offset + 180) % 360
            e = eccentricity(speed)
            head = wind_factor(speed)
            for k, bearing in enumerate(self.bearings):
                theta = math.radians(bearing - downwind)
                table[hour, k] = damping[hour] * head * (1 - e) / (1 - e * math.cos(theta))
        return table

    def arrival(self, start: tuple[int, int], *, wind_from_offset: float = 0.0, wind_scale: float = 1.0,
                rate_scale: float = 1.0, start_hour: float = 0.0, horizon_hours: float | None = None) -> np.ndarray:
        """Hours (from hour 0 of the weather) when the fire reaches each cell; inf where it never does."""
        horizon = self.weather.hours if horizon_hours is None else min(horizon_hours, self.weather.hours)
        table = self.directional(wind_from_offset, wind_scale)
        rate = self.rate * rate_scale
        arrival = np.full(rate.shape, np.inf)
        row, col = start
        if not (0 <= row < self.height and 0 <= col < self.width):
            raise ValueError("The ignition is outside the grid")
        arrival[row, col] = start_hour
        queue = [(start_hour, row, col)]
        moves = list(enumerate(zip(MOVES, self.lengths)))
        while queue:
            t, r, c = heapq.heappop(queue)
            if t > arrival[r, c] or t >= horizon:
                continue
            own = rate[r, c]
            if own <= 0 and (r, c) != start:
                continue
            for k, ((dr, dc), length) in moves:
                nr, nc = r + dr, c + dc
                if not (0 <= nr < self.height and 0 <= nc < self.width):
                    continue
                target = rate[nr, nc]
                if target <= 0:
                    continue
                # Harmonic mean of the two cells' fuel: half the way in each.
                base = target if own <= 0 else 2 / (1 / own + 1 / target)
                reached = self._travel(t, length, base * self.slope[k][r, c], table[:, k], horizon)
                if reached < arrival[nr, nc]:
                    arrival[nr, nc] = reached
                    heapq.heappush(queue, (reached, nr, nc))
        return arrival

    @staticmethod
    def _travel(t: float, metres: float, base: float, hourly: np.ndarray, horizon: float) -> float:
        """When the fire, leaving at hour t, has covered `metres` as the weather changes hour by hour."""
        while metres > 0:
            hour = int(t)
            if hour >= horizon:
                return math.inf
            speed = base * hourly[hour] * 60  # metres per hour
            left = hour + 1 - t
            if speed * left >= metres:
                return t + metres / speed if speed > 0 else math.inf
            metres -= speed * left
            t = hour + 1
        return t
