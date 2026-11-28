import 'dart:math' as math;

/// A position as (longitude, latitude) in degrees.
typedef LonLat = (double, double);

const _earthRadius = 6371008.8;

double _radians(double degrees) => degrees * math.pi / 180;

/// Great-circle distance between two positions, in metres.
double distanceMetres(LonLat a, LonLat b) {
  final dLat = _radians(b.$2 - a.$2);
  final dLon = _radians(b.$1 - a.$1);
  final h =
      math.pow(math.sin(dLat / 2), 2) +
      math.cos(_radians(a.$2)) *
          math.cos(_radians(b.$2)) *
          math.pow(math.sin(dLon / 2), 2);
  return 2 * _earthRadius * math.asin(math.min(1, math.sqrt(h)));
}

/// Reads GeoJSON coordinates of a Polygon or MultiPolygon as polygons, each a
/// list of rings (outer ring first, then holes).
List<List<List<LonLat>>> polygonsOf(Map<String, dynamic> geometry) {
  List<LonLat> ring(Object? value) => [
    for (final p in value as List<dynamic>)
      (((p as List)[0] as num).toDouble(), (p[1] as num).toDouble()),
  ];
  List<List<LonLat>> polygon(Object? value) => [
    for (final r in value as List<dynamic>) ring(r),
  ];
  final coordinates = geometry['coordinates'];
  return switch (geometry['type']) {
    'Polygon' => [polygon(coordinates)],
    'MultiPolygon' => [
      for (final p in coordinates as List<dynamic>) polygon(p),
    ],
    _ => const [],
  };
}

bool _inRing(LonLat point, List<LonLat> ring) {
  var inside = false;
  final (x, y) = point;
  for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    final (xi, yi) = ring[i];
    final (xj, yj) = ring[j];
    if ((yi > y) != (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/// Whether [point] lies inside any of [polygons], respecting holes.
bool containsPoint(List<List<List<LonLat>>> polygons, LonLat point) {
  for (final polygon in polygons) {
    if (polygon.isEmpty || !_inRing(point, polygon.first)) continue;
    if (!polygon.skip(1).any((hole) => _inRing(point, hole))) return true;
  }
  return false;
}

/// Shortest distance from [point] to the edge of [polygons], in metres, or 0
/// when the point is inside. Accurate for the few kilometres around a city.
double distanceToPolygons(List<List<List<LonLat>>> polygons, LonLat point) {
  if (containsPoint(polygons, point)) return 0;
  // Project to a flat plane around the point: metres east and north.
  final metresPerDegreeLat = _earthRadius * math.pi / 180;
  final metresPerDegreeLon = metresPerDegreeLat * math.cos(_radians(point.$2));
  (double, double) flat(LonLat p) => (
    (p.$1 - point.$1) * metresPerDegreeLon,
    (p.$2 - point.$2) * metresPerDegreeLat,
  );
  var best = double.infinity;
  for (final polygon in polygons) {
    for (final ring in polygon) {
      for (var i = 1; i < ring.length; i++) {
        final (ax, ay) = flat(ring[i - 1]);
        final (bx, by) = flat(ring[i]);
        final dx = bx - ax;
        final dy = by - ay;
        final length = dx * dx + dy * dy;
        // Closest point on the segment to the origin (the point itself).
        final t = length == 0
            ? 0.0
            : (-(ax * dx + ay * dy) / length).clamp(0.0, 1.0);
        final cx = ax + t * dx;
        final cy = ay + t * dy;
        best = math.min(best, math.sqrt(cx * cx + cy * cy));
      }
    }
  }
  return best;
}

/// "850 m" below a kilometre, otherwise "2.4 km".
String formatDistance(double metres) => metres < 1000
    ? '${(metres / 10).round() * 10} m'
    : '${(metres / 1000).toStringAsFixed(1)} km';
