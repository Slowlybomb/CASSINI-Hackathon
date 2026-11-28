import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:saol/data/map_feature.dart';
import 'package:saol/data/road_router.dart';

// A 3 × 3 street grid about 100 m apart, west to east and south to north:
//
//   6 — 7 — 8
//   |   |   |
//   3 — 4 — 5
//   |   |   |
//   0 — 1 — 2
const step = 100; // 1e-5 degree units, about 77 m east and 111 m north
final graph = RoadGraph.parse(
  jsonEncode({
    'schemaVersion': 1,
    'origin': [32.6, 46.6],
    'scale': 100000,
    'nodes': [
      for (var row = 0; row < 3; row++)
        for (var col = 0; col < 3; col++) ...[col * step, row * step],
    ],
    'ways': [
      [0, 1, 2],
      [3, 4, 5],
      [6, 7, 8],
      [0, 3, 6],
      [1, 4, 7],
      [2, 5, 8],
    ],
  }),
);

(double, double) node(int i) => graph.at(i);

MapFeature hazard(String kind, Map<String, dynamic> geometry) =>
    MapFeature.fromJson({
      'type': 'Feature',
      'id': '$kind-${geometry.hashCode}',
      'geometry': geometry,
      'properties': {'kind': kind, 'label': kind, 'source': 'test'},
    });

List<int> nodesOf(RoadRoute route) => [
  for (final p in route.positions.skip(1).take(route.positions.length - 2))
    List.generate(9, (i) => i).firstWhere((i) => node(i) == p),
];

void main() {
  test('takes the shortest way when nothing is in the way', () {
    final route = safeRoute(graph, node(0), node(2), const [])!;
    expect(nodesOf(route), [0, 1, 2]);
    expect(route.metres, closeTo(153, 3));
  });

  test('goes around a closure', () {
    final closure = hazard('closure', {
      'type': 'Point',
      'coordinates': [node(1).$1, node(1).$2],
    });
    final route = safeRoute(graph, node(0), node(2), [closure])!;
    expect(nodesOf(route), isNot(contains(1)));
    expect(nodesOf(route).first, 0);
    expect(nodesOf(route).last, 2);
  });

  test('avoids a road drawn as flooded', () {
    final flooded = hazard('incident', {
      'type': 'LineString',
      'coordinates': [
        [node(3).$1, node(3).$2],
        [node(5).$1, node(5).$2],
      ],
    });
    final route = safeRoute(graph, node(0), node(6), [flooded]);
    expect(route, isNull, reason: 'every way north crosses the flooded road');
  });

  test('stays out of a flood area', () {
    // Covers the centre crossing (node 4) only.
    final (x, y) = node(4);
    const d = 0.0003;
    final flood = hazard('flood', {
      'type': 'Polygon',
      'coordinates': [
        [
          [x - d, y - d],
          [x + d, y - d],
          [x + d, y + d],
          [x - d, y + d],
          [x - d, y - d],
        ],
      ],
    });
    final route = safeRoute(graph, node(1), node(7), [flood])!;
    expect(nodesOf(route), isNot(contains(4)));
  });

  test('gives no route to a refuge inside a flood area', () {
    final (x, y) = node(8);
    const d = 0.0003;
    final flood = hazard('flood', {
      'type': 'Polygon',
      'coordinates': [
        [
          [x - d, y - d],
          [x + d, y - d],
          [x + d, y + d],
          [x - d, y + d],
          [x - d, y - d],
        ],
      ],
    });
    expect(safeRoute(graph, node(0), node(8), [flood]), isNull);
  });

  MapFeature box(int around, double d) {
    final (x, y) = node(around);
    return hazard('flood', {
      'type': 'Polygon',
      'coordinates': [
        [
          [x - d, y - d],
          [x + d, y - d],
          [x + d, y + d],
          [x - d, y + d],
          [x - d, y - d],
        ],
      ],
    });
  }

  test('prefers a fully safe route when one exists', () {
    final route = bestRoute(graph, node(1), node(7), [box(4, 0.0003)])!;
    expect(route.hazardMetres, 0);
    expect(nodesOf(route), isNot(contains(4)));
  });

  test('when cut off, crosses the least flood water to get out', () {
    // Water around the whole bottom row: every way north from node 0 is wet.
    final river = hazard('flood', {
      'type': 'Polygon',
      'coordinates': [
        [
          [32.5995, 46.6005],
          [32.6025, 46.6005],
          [32.6025, 46.6006],
          [32.5995, 46.6006],
          [32.5995, 46.6005],
        ],
      ],
    });
    expect(safeRoute(graph, node(0), node(6), [river]), isNull);

    final route = bestRoute(graph, node(0), node(6), [river])!;
    expect(route.hazardMetres, greaterThan(0));
    // Straight north: one wet crossing, not a detour through more water.
    expect(nodesOf(route), [0, 3, 6]);
  });

  test('never passes a closure, even when cut off', () {
    final closures = [
      for (final i in [3, 4, 5])
        hazard('closure', {
          'type': 'Point',
          'coordinates': [node(i).$1, node(i).$2],
        }),
    ];
    expect(bestRoute(graph, node(0), node(6), closures), isNull);
  });
}
