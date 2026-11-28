import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:saol/flood_demo/flood_scenario.dart';

void main() {
  const path = 'assets/scenarios/flood_demo';
  final manifest = File('$path/scenario.json').readAsStringSync();
  final features = File('$path/features.geojson').readAsStringSync();
  final data = jsonDecode(manifest) as Map<String, dynamic>;
  final stageData = data['stages'] as Map<String, dynamic>;

  test('resolves the initial route from the bundled scenario', () {
    final scenario = FloodScenario.parse(manifest, features);

    expect(
      scenario.stage(FloodStage.initial).route.id,
      stageData['initial']['activeRouteId'],
    );
  });

  test('replay selects a different route and exposes a closure report', () {
    final scenario = FloodScenario.parse(manifest, features);
    final closure = scenario.stage(FloodStage.closure);

    expect(closure.route.id, stageData['closure']['activeRouteId']);
    expect(closure.route.id, isNot(scenario.initial.route.id));
    expect(closure.updatedAt.isAfter(scenario.initial.updatedAt), isTrue);
    final report = closure.features.firstWhere(
      (feature) => feature.kind == 'closure',
    );
    expect(report.source, isNotEmpty);
    expect(scenario.initial.features, isNot(contains(report)));
  });

  test('accepts a satellite style without changing either route', () {
    const style = 'https://example.com/satellite/style.json';
    final configured = {...data, 'satelliteStyleUrl': style};
    final scenario = FloodScenario.parse(jsonEncode(configured), features);

    expect(scenario.satelliteStyleUrl, style);
    expect(scenario.initial.route.id, stageData['initial']['activeRouteId']);
    expect(scenario.closure.route.id, stageData['closure']['activeRouteId']);
  });

  test('keeps the road map and detour when satellite config is unusable', () {
    final configured = {...data, 'satelliteStyleUrl': 'http://invalid/style'};
    final scenario = FloodScenario.parse(jsonEncode(configured), features);

    expect(scenario.satelliteStyleUrl, isNull);
    expect(scenario.basemapStyleUrl, data['basemapStyleUrl']);
    expect(scenario.closure.route.id, stageData['closure']['activeRouteId']);
  });

  test('rejects a stage that references a missing route', () {
    final invalid = jsonDecode(manifest) as Map<String, dynamic>;
    invalid['stages']['closure']['activeRouteId'] = 'missing';

    expect(
      () => FloodScenario.parse(jsonEncode(invalid), features),
      throwsFormatException,
    );
  });

  test('rejects a point supplied as a route', () {
    final invalid = jsonDecode(features) as Map<String, dynamic>;
    final route = (invalid['features'] as List<dynamic>).firstWhere(
      (feature) => feature['id'] == stageData['initial']['activeRouteId'],
    );
    route['geometry'] = {
      'type': 'Point',
      'coordinates': [0, 0],
    };

    expect(
      () => FloodScenario.parse(manifest, jsonEncode(invalid)),
      throwsFormatException,
    );
  });

  test('rejects a refuge point missing its latitude', () {
    final invalid = jsonDecode(features) as Map<String, dynamic>;
    final refuge = (invalid['features'] as List<dynamic>).firstWhere(
      (feature) => feature['properties']['kind'] == 'refuge',
    );
    refuge['geometry']['coordinates'] = [0];

    expect(
      () => FloodScenario.parse(manifest, jsonEncode(invalid)),
      throwsFormatException,
    );
  });

  test('rejects a replay with the original route still active', () {
    final invalid = jsonDecode(manifest) as Map<String, dynamic>;
    final initialId = stageData['initial']['activeRouteId'];
    final closure = invalid['stages']['closure'] as Map<String, dynamic>;
    closure['activeRouteId'] = initialId;
    final visible = closure['visibleFeatureIds'] as List<dynamic>;
    if (!visible.contains(initialId)) visible.add(initialId);

    expect(
      () => FloodScenario.parse(jsonEncode(invalid), features),
      throwsFormatException,
    );
  });
}
