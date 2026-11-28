"""Step 3: road graph, hospitals and shelters from OpenStreetMap for the current case's box."""
import osmnx as ox
from common import BBOX, CASE

bbox = (BBOX["west"], BBOX["south"], BBOX["east"], BBOX["north"])
G = ox.graph_from_bbox(bbox, network_type="drive")
print(f"[{CASE}] road graph:", len(G.nodes), "nodes,", len(G.edges), "edges")

tags = {"amenity": ["hospital", "clinic"], "emergency": "assembly_point", "social_facility": "shelter"}
places = ox.features_from_bbox(bbox, tags=tags)
cols = [c for c in ["name", "name:en", "amenity", "emergency", "social_facility"] if c in places.columns]
print(f"[{CASE}] hospitals/clinics/shelters found:", len(places))
print(places[cols].head(20).to_string())
