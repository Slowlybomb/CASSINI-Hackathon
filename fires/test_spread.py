"""Checks of the spread model's physics. Run from the repository root:
    python -m unittest fires/test_spread.py
"""

import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from spread import SpreadModel, Weather, fuel_moisture, moisture_damping  # noqa: E402


def weather(hours=24, wind=15.0, wind_from=90.0, humidity=30.0, temperature=25.0):
    full = lambda value: np.full(hours, value, float)  # noqa: E731
    return Weather(full(temperature), full(humidity), full(wind), full(wind_from))


def flat(size=41, rate=1.0):
    return np.full((size, size), rate), np.zeros((size, size))


class SpreadTest(unittest.TestCase):
    def test_runs_downwind_faster(self):
        rate, dem = flat()
        # Wind from the east: the fire should run west.
        arrival = SpreadModel(rate, dem, 30, weather(wind_from=90)).arrival((20, 20))
        self.assertLess(arrival[20, 5], arrival[20, 35])
        self.assertLess(arrival[20, 5], arrival[5, 20])

    def test_no_wind_spreads_evenly(self):
        rate, dem = flat()
        arrival = SpreadModel(rate, dem, 30, weather(wind=0)).arrival((20, 20))
        self.assertAlmostEqual(arrival[20, 5], arrival[20, 35], places=6)
        self.assertAlmostEqual(arrival[20, 5], arrival[5, 20], places=6)

    def test_water_stops_the_fire(self):
        rate, dem = flat()
        rate[:, 25] = 0  # a river two cells wide: knight's moves can't jump it
        rate[:, 26] = 0
        arrival = SpreadModel(rate, dem, 30, weather(wind_from=270)).arrival((20, 20))
        self.assertTrue(np.isinf(arrival[:, 27:]).all())
        self.assertTrue(np.isfinite(arrival[20, 24]))

    def test_runs_uphill_faster(self):
        rate, _ = flat()
        dem = np.tile(np.arange(41, dtype=float)[::-1] * 5, (41, 1)).T  # rises to the north
        arrival = SpreadModel(rate, dem, 30, weather(wind=0)).arrival((20, 20))
        self.assertLess(arrival[5, 20], arrival[35, 20])

    def test_damp_night_slows_the_fire(self):
        rate, dem = flat()
        dry = SpreadModel(rate, dem, 30, weather(humidity=30)).arrival((20, 20))
        damp = SpreadModel(rate, dem, 30, weather(humidity=90, temperature=10)).arrival((20, 20))
        self.assertGreater(damp[20, 5], dry[20, 5] * 3)

    def test_horizon_leaves_far_cells_unburnt(self):
        rate, dem = flat(rate=0.1)
        arrival = SpreadModel(rate, dem, 30, weather(hours=2)).arrival((20, 20))
        self.assertTrue(np.isinf(arrival[0, 0]))
        self.assertTrue((arrival[np.isfinite(arrival)] <= 2).all())

    def test_moisture_damping_limits(self):
        self.assertAlmostEqual(float(moisture_damping(0)), 1.0)
        self.assertAlmostEqual(float(moisture_damping(40)), 0.0)
        self.assertLess(float(fuel_moisture(25, 30)), float(fuel_moisture(10, 90)))


if __name__ == "__main__":
    unittest.main()
