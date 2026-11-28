"""Builds the walking road graph the app routes on, from OpenStreetMap.

Downloads every road and path inside the region bounds from the Overpass API
(or reads a saved Overpass response) and writes assets/config/roads.json.

Usage, from app/:
    python3 tool/build_road_graph.py            # download and build
    python3 tool/build_road_graph.py saved.json # build from a saved response

Map data © OpenStreetMap contributors, ODbL. The app shows this credit.
"""

import datetime
import json
import sys
import urllib.parse
import urllib.request
from pathlib import Path

APP = Path(__file__).resolve().parent.parent
REGION = APP / "assets" / "config" / "region.json"
OUTPUT = APP / "assets" / "config" / "roads.json"

# Ways a person on foot can use. Motorways and roads under construction are left out.
HIGHWAYS = (
    "trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|"
    "tertiary_link|unclassified|residential|living_street|service|pedestrian|"
    "footway|path|track|steps|cycleway|road"
)
SCALE = 100_000  # 1e-5 degrees, about 1 m


def overpass(west, south, east, north):
    query = (
        f'[out:json][timeout:120];way["highway"~"^({HIGHWAYS})$"]'
        f"({south},{west},{north},{east});(._;>;);out skel qt;"
    )
    request = urllib.request.Request(
        "https://overpass-api.de/api/interpreter",
        data=urllib.parse.urlencode({"data": query}).encode(),
        headers={"User-Agent": "SAOL-road-graph/0.1"},
    )
    with urllib.request.urlopen(request, timeout=180) as response:
        return json.load(response)


def main():
    region = json.loads(REGION.read_text(encoding="utf-8"))
    west, south, east, north = region["bounds"]
    data = (
        json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
        if len(sys.argv) > 1
        else overpass(west, south, east, north)
    )
    positions = {e["id"]: (e["lon"], e["lat"]) for e in data["elements"] if e["type"] == "node"}
    ways = [e["nodes"] for e in data["elements"] if e["type"] == "way"]

    index = {}
    coordinates = []
    out_ways = []
    for way in ways:
        indices = []
        for node in way:
            if node not in positions:
                continue
            if node not in index:
                lon, lat = positions[node]
                index[node] = len(index)
                coordinates += [round((lon - west) * SCALE), round((lat - south) * SCALE)]
            if not indices or indices[-1] != index[node]:
                indices.append(index[node])
        if len(indices) >= 2:
            out_ways.append(indices)

    graph = {
        "schemaVersion": 1,
        "source": "OpenStreetMap roads and paths via the Overpass API",
        "attribution": "© OpenStreetMap contributors, ODbL",
        "retrieved": datetime.date.today().isoformat(),
        "origin": [west, south],
        "scale": SCALE,
        "nodes": coordinates,
        "ways": out_ways,
    }
    OUTPUT.write_text(json.dumps(graph, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {OUTPUT.relative_to(APP)}: {len(index)} nodes, {len(out_ways)} ways, "
          f"{OUTPUT.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
