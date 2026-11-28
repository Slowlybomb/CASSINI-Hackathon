"""Calculate a Copernicus bounding box from a GPS point and square size."""

import argparse
import json
import math


def calculate_bbox(latitude, longitude, size_km):
    """Return approximate [west, south, east, north] bounds in degrees."""
    if not -90 < latitude < 90 or not -180 <= longitude <= 180:
        raise ValueError("Enter a latitude between -90 and 90 and a longitude from -180 to 180.")
    if not math.isfinite(size_km) or size_km <= 0:
        raise ValueError("Square size must be a positive number of kilometres.")

    # Convert half the side length using the local WGS 84 scale at the centre.
    semi_major_axis = 6_378_137
    eccentricity_squared = 0.00669437999014
    latitude_radians = math.radians(latitude)
    scale = math.sqrt(1 - eccentricity_squared * math.sin(latitude_radians) ** 2)
    north_radius = semi_major_axis * (1 - eccentricity_squared) / scale ** 3
    east_radius = semi_major_axis * math.cos(latitude_radians) / scale
    half_side_metres = size_km * 500
    lat_offset = math.degrees(half_side_metres / north_radius)
    lon_offset = math.degrees(half_side_metres / east_radius)

    west, south = longitude - lon_offset, latitude - lat_offset
    east, north = longitude + lon_offset, latitude + lat_offset
    if west < -180 or east > 180 or south <= -90 or north >= 90:
        raise ValueError("The square crosses a pole or the antimeridian. Use a smaller square or a different centre.")
    return [west, south, east, north]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("latitude", type=float)
    parser.add_argument("longitude", type=float)
    parser.add_argument("size_km", type=float, help="Full side length of the square in kilometres")
    args = parser.parse_args()
    try:
        bbox = calculate_bbox(args.latitude, args.longitude, args.size_km)
    except ValueError as error:
        parser.error(str(error))
    print(json.dumps({"bbox": [round(coordinate, 9) for coordinate in bbox]}))


if __name__ == "__main__":
    main()
