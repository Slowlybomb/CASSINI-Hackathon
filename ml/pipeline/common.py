import os

# Case studies. Pick one with:  $env:LIFELINE_CASE="valencia"   (default: kakhovka)
CASES = {
    # Kakhovka Dam breach, 6 June 2023 (~02:00-03:00 local). Box covers Kherson city
    # (incl. Korabel island), Oleshky and Hola Prystan on the lower Dnipro.
    "kakhovka": {
        "bbox": {"west": 32.45, "south": 46.48, "east": 32.80, "north": 46.72, "crs": "EPSG:4326"},
        "before": ["2023-05-28", "2023-05-29"],  # ascending pass 28 May 15:36 UTC
        "after": ["2023-06-09", "2023-06-10"],   # same orbit, 9 Jun 15:36 UTC (3 days after breach)
    },
    # Valencia DANA floods, 29-30 Oct 2024. Small box around Paiporta / Horta Sud.
    "valencia": {
        "bbox": {"west": -0.46, "south": 39.40, "east": -0.36, "north": 39.47, "crs": "EPSG:4326"},
        "before": ["2024-10-20", "2024-10-28"],
        "after": ["2024-10-31", "2024-11-02"],
    },
}
CASE = os.environ.get("LIFELINE_CASE", "kakhovka")
BBOX = CASES[CASE]["bbox"]
BEFORE, AFTER = CASES[CASE]["before"], CASES[CASE]["after"]

def out(name):
    """Per-case output file name, e.g. kakhovka_after.tif"""
    return f"{CASE}_{name}"

import re, webbrowser
_opened = set()

def show_login(*args, end="\n", **kwargs):
    """Print openEO messages; open the login link in the browser as soon as it appears."""
    text = " ".join(str(a) for a in args)
    print(text, end=end, flush=True)
    m = re.search(r"https://\S+user_code=\S+", text)
    if m and m.group(0) not in _opened:
        _opened.add(m.group(0))
        webbrowser.open(m.group(0).rstrip("."))
