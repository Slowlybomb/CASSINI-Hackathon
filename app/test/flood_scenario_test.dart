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
    final configured = {
      ...data,
      'satelliteStyleUrl': style,
      'satelliteAttribution': 'Example imagery',
    };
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

  test('exposes the hazard data credit from the bundled scenario', () {
    final scenario = FloodScenario.parse(manifest, features);

    expect(scenario.dataAttribution, contains('UNOSAT'));
  });

  test('rejects an empty hazard data credit', () {
    final invalid = {...data, 'dataAttribution': ' '};

    expect(
      () => FloodScenario.parse(jsonEncode(invalid), features),
      throwsFormatException,
    );
  });

  test('bundled scenario has credits for both basemaps', () {
    final scenario = FloodScenario.parse(manifest, features);

    expect(scenario.satelliteStyleUrl, isNotNull);
    expect(scenario.basemapAttribution, contains('OpenStreetMap'));
    expect(scenario.satelliteAttribution, contains('Copernicus Sentinel'));
  });

  test('rejects a road basemap without its credit', () {
    final invalid = {...data}..remove('basemapAttribution');

    expect(
      () => FloodScenario.parse(jsonEncode(invalid), features),
      throwsFormatException,
    );
  });

  test('rejects a satellite basemap without its credit', () {
    final invalid = {...data}..remove('satelliteAttribution');

    expect(
      () => FloodScenario.parse(jsonEncode(invalid), features),
      throwsFormatException,
    );
  });

  test('bundled satellite style is a valid raster style', () {
    final style =
        jsonDecode(File('assets/map_styles/satellite.json').readAsStringSync())
            as Map<String, dynamic>;
    final sources = (style['sources'] as Map<String, dynamic>).values;

    expect(style['version'], 8);
    expect(sources.single['type'], 'raster');
    expect(sources.single['tiles'].single, startsWith('https://'));
  });

  test('all scenario geometry lies inside the map bounds', () {
    final bounds = (data['bounds'] as List).cast<num>();
    final collection = jsonDecode(features) as Map<String, dynamic>;
    void check(Object? coordinates) {
      final list = coordinates as List;
      if (list.first is num) {
        expect(list[0], inInclusiveRange(bounds[0], bounds[2]));
        expect(list[1], inInclusiveRange(bounds[1], bounds[3]));
      } else {
        list.forEach(check);
      }
    }

    for (final feature in collection['features'] as List) {
      check(feature['geometry']['coordinates']);
    }
  });

  test('routes expose their distance and the detour is longer', () {
    final scenario = FloodScenario.parse(manifest, features);

    expect(scenario.initial.route.distanceM, greaterThan(0));
    expect(
      scenario.closure.route.distanceM,
      greaterThan(scenario.initial.route.distanceM!),
    );
  });

  test('replay keeps the previous route visible but inactive', () {
    final scenario = FloodScenario.parse(manifest, features);

    expect(scenario.closure.features, contains(scenario.initial.route));
    expect(scenario.closure.route, isNot(scenario.initial.route));
  });

  test('rejects a non-positive route distance', () {
    final invalid = jsonDecode(features) as Map<String, dynamic>;
    final route = (invalid['features'] as List<dynamic>).firstWhere(
      (feature) => feature['properties']['kind'] == 'route',
    );
    route['properties']['distanceM'] = 0;

    expect(
      () => FloodScenario.parse(manifest, jsonEncode(invalid)),
      throwsFormatException,
    );
  });

  test('reads observed and simulated flags from the data', () {
    final scenario = FloodScenario.parse(manifest, features);
    final flood = scenario.initial.features.firstWhere(
      (f) => f.kind == 'flood',
    );

    expect(flood.simulated, isFalse);
    expect(scenario.initial.route.simulated, isTrue);
    expect(flood.estimated, isFalse);
  });

  test('accepts an estimated hazard flag', () {
    final data = jsonDecode(features) as Map<String, dynamic>;
    final flood = (data['features'] as List<dynamic>).firstWhere(
      (feature) => feature['properties']['kind'] == 'flood',
    );
    flood['properties']['estimated'] = true;
    final scenario = FloodScenario.parse(manifest, jsonEncode(data));

    expect(
      scenario.initial.features.firstWhere((f) => f.kind == 'flood').estimated,
      isTrue,
    );
  });

  test('rejects a simulated flag that is not true or false', () {
    final invalid = jsonDecode(features) as Map<String, dynamic>;
    (invalid['features'] as List<dynamic>).first['properties']['simulated'] =
        'yes';

    expect(
      () => FloodScenario.parse(manifest, jsonEncode(invalid)),
      throwsFormatException,
    );
  });
}
