import 'package:flutter_test/flutter_test.dart';
import 'package:saol/data/geo.dart';

void main() {
  // A 1 km × 1 km square near Kherson, with a 200 m hole in the middle.
  const lon0 = 32.6, lat0 = 46.6;
  const dLon = 0.013095; // ≈ 1 km east at this latitude
  const dLat = 0.008993; // ≈ 1 km north
  final square = <LonLat>[
    (lon0, lat0),
    (lon0 + dLon, lat0),
    (lon0 + dLon, lat0 + dLat),
    (lon0, lat0 + dLat),
    (lon0, lat0),
  ];
  final hole = <LonLat>[
    (lon0 + dLon * 0.4, lat0 + dLat * 0.4),
    (lon0 + dLon * 0.6, lat0 + dLat * 0.4),
    (lon0 + dLon * 0.6, lat0 + dLat * 0.6),
    (lon0 + dLon * 0.4, lat0 + dLat * 0.6),
    (lon0 + dLon * 0.4, lat0 + dLat * 0.4),
  ];
  final polygons = [
    [square, hole],
  ];

  test('measures distance between two points', () {
    expect(distanceMetres((lon0, lat0), (lon0, lat0 + dLat)), closeTo(1000, 5));
    expect(distanceMetres((lon0, lat0), (lon0 + dLon, lat0)), closeTo(1000, 5));
  });

  test('knows when a point is inside, outside, or in a hole', () {
    expect(
      containsPoint(polygons, (lon0 + dLon * 0.2, lat0 + dLat * 0.2)),
      isTrue,
    );
    expect(
      containsPoint(polygons, (lon0 + dLon * 0.5, lat0 + dLat * 0.5)),
      isFalse,
    );
    expect(
      containsPoint(polygons, (lon0 - dLon * 0.1, lat0 + dLat * 0.5)),
      isFalse,
    );
  });

  test('measures distance to the nearest edge', () {
    // 100 m west of the square.
    expect(
      distanceToPolygons(polygons, (lon0 - dLon * 0.1, lat0 + dLat * 0.5)),
      closeTo(100, 2),
    );
    // In the hole: 100 m from the hole's edge.
    expect(
      distanceToPolygons(polygons, (lon0 + dLon * 0.5, lat0 + dLat * 0.5)),
      closeTo(100, 2),
    );
    expect(
      distanceToPolygons(polygons, (lon0 + dLon * 0.2, lat0 + dLat * 0.2)),
      0,
    );
  });

  test('reads GeoJSON polygons and multipolygons', () {
    final multi = polygonsOf({
      'type': 'MultiPolygon',
      'coordinates': [
        [
          [
            [32.6, 46.6],
            [32.61, 46.6],
            [32.61, 46.61],
            [32.6, 46.6],
          ],
        ],
      ],
    });
    expect(multi, hasLength(1));
    expect(multi.single.single.first, (32.6, 46.6));
    expect(
      polygonsOf({
        'type': 'Point',
        'coordinates': [32.6, 46.6],
      }),
      isEmpty,
    );
  });

  test('formats distances for people', () {
    expect(formatDistance(103), '100 m');
    expect(formatDistance(2440), '2.4 km');
  });
}
