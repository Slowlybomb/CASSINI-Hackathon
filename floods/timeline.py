"""The shared clock of the forecast replay: the times both the flood and the fire
are shown at, so the dashboard and phones step through them together.

floods/frames.py and fires/frames.py each build one frame per time here, in this
order; the server shows frame n of both at step n. Edit here to change the steps.
"""

from datetime import datetime, timezone

STEPS = [
    datetime(2023, 6, 6, 6, 0, tzinfo=timezone.utc),
    datetime(2023, 6, 6, 12, 0, tzinfo=timezone.utc),
    datetime(2023, 6, 6, 18, 0, tzinfo=timezone.utc),
    datetime(2023, 6, 7, 0, 0, tzinfo=timezone.utc),
    datetime(2023, 6, 7, 13, 1, tzinfo=timezone.utc),   # ICEYE flood survey
    datetime(2023, 6, 8, 8, 57, tzinfo=timezone.utc),   # Sentinel-2 over the fire: the end, full extents
]
