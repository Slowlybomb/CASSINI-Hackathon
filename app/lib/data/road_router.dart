import 'dart:collection';
import 'dart:convert';
import 'dart:math' as math;
import 'dart:typed_data';

import 'geo.dart';
import 'json_fields.dart';
import 'map_feature.dart';

/// The walking road network, from `assets/config/roads.json` (built by
/// `tool/build_road_graph.py` from OpenStreetMap).
class RoadGraph {
  RoadGraph._(this.lon, this.lat, this.neighbours);

  static const assetPath = 'assets/config/roads.json';

  final Float64List lon;
  final Float64List lat;

  /// For each node, the nodes a road connects it to.
  final List<Int32List> neighbours;

  int get length => lon.length;

  static RoadGraph parse(String source) {
    final json = jsonObject(jsonDecode(source));
    if (json['schemaVersion'] != 1) {
      throw const FormatException('Unsupported road graph version');
    }
    final origin = jsonList(json['origin']).map(jsonNumber).toList();
    final scale = jsonNumber(json['scale']);
    final packed = jsonList(json['nodes']);
    final count = packed.length ~/ 2;
    final lon = Float64List(count);
    final lat = Float64List(count);
    for (var i = 0; i < count; i++) {
      lon[i] = origin[0] + (packed[2 * i] as num) / scale;
      lat[i] = origin[1] + (packed[2 * i + 1] as num) / scale;
    }
    final links = List.generate(count, (_) => <int>[]);
    for (final way in jsonList(json['ways'])) {
      final nodes = (way as List).cast<int>();
      for (var i = 1; i < nodes.length; i++) {
        final a = nodes[i - 1], b = nodes[i];
        if (a < 0 || b < 0 || a >= count || b >= count) {
          throw const FormatException('Road graph refers to a missing node');
        }
        links[a].add(b);
        links[b].add(a);
      }
    }
    return RoadGraph._(lon, lat, [
      for (final l in links) Int32List.fromList(l),
    ]);
  }

  LonLat at(int node) => (lon[node], lat[node]);
}

/// A calculated route: positions from start to finish and its length.
class RoadRoute {
  const RoadRoute(this.positions, this.metres, {this.hazardMetres = 0});
  final List<LonLat> positions;
  final double metres;

  /// How much of the route runs through flood or incident areas. 0 for a
  /// fully safe route.
  final double hazardMetres;
}

/// Hazards that make a road unusable, in a form that is fast to test.
class _Blocks {
  _Blocks(List<MapFeature> hazards, LonLat origin) {
    _metresPerLat = 6371008.8 * math.pi / 180;
    _metresPerLon = _metresPerLat * math.cos(origin.$2 * math.pi / 180);
    _origin = origin;
    for (final feature in hazards) {
      final geometry = feature.geoJson['geometry'] as Map<String, dynamic>;
      final coordinates = geometry['coordinates'];
      switch (geometry['type']) {
        case 'Point':
          final c = coordinates as List;
          _points.add(
            _flat(((c[0] as num).toDouble(), (c[1] as num).toDouble())),
          );
        case 'LineString':
          _lines.add([
            for (final c in coordinates as List)
              _flat((
                ((c as List)[0] as num).toDouble(),
                (c[1] as num).toDouble(),
              )),
          ]);
        case 'Polygon' || 'MultiPolygon':
          for (final polygon in polygonsOf(geometry)) {
            var west = double.infinity, south = double.infinity;
            var east = -double.infinity, north = -double.infinity;
            for (final (x, y) in polygon.first) {
              west = math.min(west, x);
              east = math.max(east, x);
              south = math.min(south, y);
              north = math.max(north, y);
            }
            _polygons.add((polygon, west, south, east, north));
          }
      }
    }
  }

  /// Roads this close to a closure or incident point are blocked, in metres.
  static const pointRadius = 40.0;

  /// Roads this close to an incident drawn as a line are blocked, in metres.
  static const lineRadius = 20.0;

  late final double _metresPerLat;
  late final double _metresPerLon;
  late final LonLat _origin;
  final _points = <(double, double)>[];
  final _lines = <List<(double, double)>>[];
  final _polygons = <(List<List<LonLat>>, double, double, double, double)>[];

  (double, double) _flat(LonLat p) => (
    (p.$1 - _origin.$1) * _metresPerLon,
    (p.$2 - _origin.$2) * _metresPerLat,
  );

  bool _inPolygons(LonLat p) {
    for (final (polygon, w, s, e, n) in _polygons) {
      if (p.$1 < w || p.$1 > e || p.$2 < s || p.$2 > n) continue;
      if (containsPoint([polygon], p)) return true;
    }
    return false;
  }

  static double _segmentDistance(
    (double, double) p,
    (double, double) a,
    (double, double) b,
  ) {
    final dx = b.$1 - a.$1, dy = b.$2 - a.$2;
    final length = dx * dx + dy * dy;
    final t = length == 0
        ? 0.0
        : (((p.$1 - a.$1) * dx + (p.$2 - a.$2) * dy) / length).clamp(0.0, 1.0);
    final x = a.$1 + t * dx - p.$1, y = a.$2 + t * dy - p.$2;
    return math.sqrt(x * x + y * y);
  }

  static bool _crosses(
    (double, double) a,
    (double, double) b,
    (double, double) c,
    (double, double) d,
  ) {
    double cross((double, double) o, (double, double) p, (double, double) q) =>
        (p.$1 - o.$1) * (q.$2 - o.$2) - (p.$2 - o.$2) * (q.$1 - o.$1);
    return cross(a, b, c) * cross(a, b, d) < 0 &&
        cross(c, d, a) * cross(c, d, b) < 0;
  }

  bool node(LonLat p) => _inPolygons(p);

  /// Whether a road segment passes through a flood or incident area.
  bool inArea(LonLat a, LonLat b) =>
      _inPolygons(((a.$1 + b.$1) / 2, (a.$2 + b.$2) / 2));

  /// Whether a road segment is closed: at a closure or along a blocked road.
  bool closed(LonLat a, LonLat b) {
    final fa = _flat(a), fb = _flat(b);
    for (final p in _points) {
      if (_segmentDistance(p, fa, fb) <= pointRadius) return true;
    }
    for (final line in _lines) {
      for (var i = 1; i < line.length; i++) {
        final c = line[i - 1], d = line[i];
        if (_crosses(fa, fb, c, d) ||
            _segmentDistance(c, fa, fb) <= lineRadius ||
            _segmentDistance(d, fa, fb) <= lineRadius ||
            _segmentDistance(fa, c, d) <= lineRadius ||
            _segmentDistance(fb, c, d) <= lineRadius) {
          return true;
        }
      }
    }
    return false;
  }
}

/// Each metre walked through a flood or incident area counts as this many
/// metres when no fully safe route exists, so the route leaves the area by the
/// shortest way.
const areaPenalty = 50.0;

/// The best walking route from [from] to [to]: a route that avoids every
/// hazard if one exists, otherwise the route with the least distance through
/// flood or incident areas. Closures and blocked roads are never used. Returns
/// null when the refuge itself is inside a hazard area or cannot be reached.
/// Runs in well under a second; call it from a background isolate.
RoadRoute? bestRoute(
  RoadGraph graph,
  LonLat from,
  LonLat to,
  List<MapFeature> hazards,
) =>
    safeRoute(graph, from, to, hazards) ??
    safeRoute(graph, from, to, hazards, crossAreas: true);

/// Finds the shortest walking route from [from] to [to] that avoids every
/// hazard: closures, incidents (points, roads and areas), and flood areas.
/// With [crossAreas], flood and incident areas may be crossed at a cost of
/// [areaPenalty]. Returns null when no such route exists.
RoadRoute? safeRoute(
  RoadGraph graph,
  LonLat from,
  LonLat to,
  List<MapFeature> hazards, {
  bool crossAreas = false,
}) {
  final blocks = _Blocks(hazards, from);
  final areaNode = List<bool?>.filled(graph.length, null);
  bool inArea(int n) => areaNode[n] ??= blocks.node(graph.at(n));

  // Start and finish at the nearest usable road within 600 m.
  int? nearest(LonLat p) {
    int? best;
    var bestMetres = 600.0;
    for (var i = 0; i < graph.length; i++) {
      if ((graph.lat[i] - p.$2).abs() > 0.006 ||
          (graph.lon[i] - p.$1).abs() > 0.009) {
        continue;
      }
      final metres = distanceMetres(p, graph.at(i));
      if (metres < bestMetres && (crossAreas || !inArea(i))) {
        best = i;
        bestMetres = metres;
      }
    }
    return best;
  }

  // A refuge inside a flood or incident area is not a safe destination. The
  // start may be inside one: the route then leads out of it.
  if (blocks.node(to)) return null;
  final start = nearest(from);
  final goal = nearest(to);
  if (start == null || goal == null) return null;

  final target = graph.at(goal);
  final n = graph.length;
  final cost = Float64List(n)..fillRange(0, n, double.infinity);
  final walked = Float64List(n);
  final exposed = Float64List(n);
  final previous = Int32List(n)..fillRange(0, n, -1);
  final done = Uint8List(n);
  final queue = SplayTreeSet<(double, int)>(
    (a, b) => a.$1 != b.$1 ? a.$1.compareTo(b.$1) : a.$2.compareTo(b.$2),
  );
  cost[start] = 0;
  queue.add((distanceMetres(graph.at(start), target), start));
  while (queue.isNotEmpty) {
    final (_, node) = queue.first;
    queue.remove(queue.first);
    if (done[node] == 1) continue;
    done[node] = 1;
    if (node == goal) break;
    for (final next in graph.neighbours[node]) {
      if (done[next] == 1) continue;
      final a = graph.at(node), b = graph.at(next);
      if (blocks.closed(a, b)) continue;
      final area = inArea(node) || inArea(next) || blocks.inArea(a, b);
      if (area && !crossAreas) continue;
      final length = distanceMetres(a, b);
      final step = cost[node] + length * (area ? areaPenalty : 1);
      if (step < cost[next]) {
        cost[next] = step;
        walked[next] = walked[node] + length;
        exposed[next] = exposed[node] + (area ? length : 0);
        previous[next] = node;
        queue.add((step + distanceMetres(b, target), next));
      }
    }
  }
  if (cost[goal] == double.infinity) return null;

  final positions = <LonLat>[];
  for (var node = goal; node != -1; node = previous[node]) {
    positions.add(graph.at(node));
  }
  final ordered = positions.reversed.toList();
  return RoadRoute(
    [from, ...ordered, to],
    walked[goal] +
        distanceMetres(from, ordered.first) +
        distanceMetres(ordered.last, to),
    hazardMetres: exposed[goal],
  );
}
