import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:maplibre/maplibre.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'flood_scenario.dart';

class FloodDemoMap extends StatefulWidget {
  const FloodDemoMap({
    super.key,
    required this.scenario,
    required this.stage,
    required this.onFeatureSelected,
  });

  final FloodScenario scenario;
  final ScenarioStage stage;
  final ValueChanged<ScenarioFeature> onFeatureSelected;

  @override
  State<FloodDemoMap> createState() => _FloodDemoMapState();
}

class _FloodDemoMapState extends State<FloodDemoMap> {
  static const _schematicStyle = '''
    {"version":8,"sources":{},"layers":[
      {"id":"ground","type":"background","paint":{"background-color":"#e6e9df"}}
    ]}
  ''';
  final _preferences = SharedPreferencesAsync();
  MapController? _controller;
  bool _checking = true;
  bool _downloading = false;
  bool _downloadFailed = false;
  bool _openingBasemap = false;
  bool _ready = false;
  double? _progress;
  Timer? _styleTimeout;

  FloodScenario get _scenario => widget.scenario;
  String get _regionKey => jsonEncode([
    _scenario.id,
    _scenario.basemapStyleUrl,
    _scenario.bounds,
    _scenario.minZoom,
    _scenario.maxZoom,
  ]);
  String get _preferenceKey => 'offline-map:$_regionKey';

  LngLatBounds get _bounds => LngLatBounds(
    longitudeWest: _scenario.bounds[0],
    latitudeSouth: _scenario.bounds[1],
    longitudeEast: _scenario.bounds[2],
    latitudeNorth: _scenario.bounds[3],
  );

  @override
  void initState() {
    super.initState();
    if (_scenario.basemapStyleUrl == null) {
      _checking = false;
    } else {
      unawaited(_checkRegion());
    }
  }

  @override
  void dispose() {
    _styleTimeout?.cancel();
    super.dispose();
  }

  void _openBasemap() {
    if (!mounted) return;
    setState(() => _openingBasemap = true);
    _styleTimeout = Timer(const Duration(seconds: 15), () {
      setState(() {
        _openingBasemap = false;
        _downloadFailed = true;
      });
    });
  }

  void _basemapLoaded(StyleController _) {
    if (!mounted || !_openingBasemap) return;
    _styleTimeout?.cancel();
    setState(() {
      _ready = true;
      _openingBasemap = false;
    });
  }

  Future<void> _checkRegion() async {
    OfflineManager? manager;
    try {
      final savedId = await _preferences.getInt(_preferenceKey);
      if (savedId == null) return;
      manager = await OfflineManager.createInstance();
      final regions = await manager.listOfflineRegions();
      if (regions.any(
        (region) =>
            region.id == savedId && region.metadata['saol'] == _regionKey,
      )) {
        _openBasemap();
      }
    } catch (error) {
      debugPrint('Could not check offline map: $error');
    } finally {
      manager?.dispose();
      if (mounted) setState(() => _checking = false);
    }
  }

  Future<void> _download() async {
    final style = _scenario.basemapStyleUrl;
    if (style == null || _downloading) return;
    final pixelDensity = MediaQuery.devicePixelRatioOf(context);
    setState(() {
      _downloading = true;
      _downloadFailed = false;
      _progress = null;
    });
    OfflineManager? manager;
    int? startedRegionId;
    try {
      manager = await OfflineManager.createInstance();
      for (final region in await manager.listOfflineRegions()) {
        if (region.metadata['saol'] == _regionKey) {
          await manager.deleteRegion(regionId: region.id);
        }
      }
      final updates = manager
          .downloadRegion(
            mapStyleUrl: style,
            bounds: _bounds,
            minZoom: _scenario.minZoom,
            maxZoom: _scenario.maxZoom,
            pixelDensity: pixelDensity,
            metadata: {'saol': _regionKey},
          )
          .timeout(const Duration(seconds: 45));
      await for (final update in updates) {
        startedRegionId = update.region.id;
        // MapLibre 0.3.5 may signal completion while the total is an estimate.
        if (update.downloadCompleted && !update.totalTilesEstimated) {
          await _preferences.setInt(_preferenceKey, update.region.id);
          _openBasemap();
          return;
        }
        if (!mounted) return;
        setState(() => _progress = update.progress?.clamp(0.0, 1.0));
      }
      throw StateError('Map download ended before completion');
    } catch (error) {
      debugPrint('Could not download offline map: $error');
      if (startedRegionId != null) {
        try {
          await manager?.deleteRegion(regionId: startedRegionId);
        } catch (cleanupError) {
          debugPrint('Could not remove incomplete offline map: $cleanupError');
        }
      }
      if (mounted) setState(() => _downloadFailed = true);
    } finally {
      manager?.dispose();
      if (mounted) setState(() => _downloading = false);
    }
  }

  Feature<T> _geometry<T extends Geometry>(ScenarioFeature feature) =>
      Feature.fromData<T>({
        ...feature.geoJson,
        'properties': {'saolId': feature.id},
      });

  List<Feature<Polygon>> _floodShapes(ScenarioFeature feature) {
    final geometry = feature.geoJson['geometry'] as Map<String, dynamic>;
    if (geometry['type'] == 'Polygon') return [_geometry<Polygon>(feature)];
    final polygons = geometry['coordinates'] as List<dynamic>;
    return [
      for (final polygon in polygons)
        Feature.fromData<Polygon>({
          ...feature.geoJson,
          'properties': {'saolId': feature.id},
          'geometry': {'type': 'Polygon', 'coordinates': polygon},
        }),
    ];
  }

  void _onMapEvent(MapEvent event) {
    if (event is! MapEventClick) return;
    final hits = _controller?.featuresAtPoint(event.screenPoint) ?? [];
    for (final hit in hits) {
      for (final feature in widget.stage.features) {
        if (hit.properties['saolId'] == feature.id) {
          widget.onFeatureSelected(feature);
          return;
        }
      }
    }
  }

  Marker _marker(ScenarioFeature feature) {
    final coordinates = _geometry<Point>(feature).geometry!.position;
    final (icon, color) = switch (feature.kind) {
      'refuge' => (Icons.home_rounded, const Color(0xFF086C63)),
      'closure' => (Icons.block_rounded, const Color(0xFFAE3327)),
      _ => (Icons.radio_button_checked, const Color(0xFF182923)),
    };
    return Marker(
      point: Geographic(lon: coordinates.x, lat: coordinates.y),
      size: const Size.square(44),
      child: IconButton(
        tooltip: feature.label,
        onPressed: () => widget.onFeatureSelected(feature),
        icon: CircleAvatar(
          radius: 15,
          backgroundColor: color,
          child: Icon(icon, size: 18, color: Colors.white),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final features = widget.stage.features;
    final activeRoute = _geometry<LineString>(widget.stage.route);
    final useBasemap = _ready || _openingBasemap;
    final style = useBasemap ? _scenario.basemapStyleUrl! : _schematicStyle;
    final mapHeight = (MediaQuery.sizeOf(context).height * 0.46).clamp(
      280.0,
      470.0,
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SizedBox(
          height: mapHeight,
          child: ClipRRect(
            borderRadius: BorderRadius.circular(14),
            child: MapLibreMap(
              key: ValueKey(style),
              gestureRecognizers: {
                Factory<EagerGestureRecognizer>(EagerGestureRecognizer.new),
              },
              options: MapOptions(
                initStyle: style,
                initCenter: Geographic(
                  lon: (_bounds.longitudeWest + _bounds.longitudeEast) / 2,
                  lat: (_bounds.latitudeSouth + _bounds.latitudeNorth) / 2,
                ),
                initZoom: _scenario.minZoom,
                minZoom: _scenario.minZoom,
                maxZoom: _scenario.maxZoom,
                maxPitch: 0,
                maxBounds: _bounds,
              ),
              onMapCreated: (controller) {
                _controller = controller;
                unawaited(
                  controller.fitBounds(
                    bounds: _bounds,
                    padding: const EdgeInsets.all(24),
                    nativeDuration: Duration.zero,
                  ),
                );
              },
              onStyleLoaded: useBasemap ? _basemapLoaded : null,
              onEvent: _onMapEvent,
              layers: [
                PolylineLayer(
                  polylines: features
                      .where((f) => f.kind == 'context')
                      .map(_geometry<LineString>)
                      .toList(),
                  color: const Color(0xFFB3D2DB),
                  width: 11,
                ),
                PolygonLayer(
                  polygons: features
                      .where((f) => f.kind == 'flood')
                      .expand(_floodShapes)
                      .toList(),
                  color: const Color(0x552265A4),
                  outlineColor: const Color(0xFF2265A4),
                ),
                PolylineLayer(
                  polylines: features
                      .where(
                        (f) =>
                            f.kind == 'route' && f.id != widget.stage.route.id,
                      )
                      .map(_geometry<LineString>)
                      .toList(),
                  color: const Color(0xFF637571),
                  width: 2,
                  dashArray: const [2, 3],
                ),
                PolylineLayer(
                  polylines: [activeRoute],
                  color: const Color(0xFFF7F6F0),
                  width: 8,
                ),
                PolylineLayer(
                  polylines: [activeRoute],
                  color: const Color(0xFF086C63),
                  width: 5,
                ),
              ],
              children: [
                WidgetLayer(
                  allowInteraction: true,
                  markers: features
                      .where(
                        (f) => const [
                          'refuge',
                          'start',
                          'closure',
                        ].contains(f.kind),
                      )
                      .map(_marker)
                      .toList(),
                ),
                const SourceAttribution(keepExpanded: true),
              ],
            ),
          ),
        ),
        Wrap(
          spacing: 4,
          children: [
            for (final feature in features.where(
              (feature) => feature.kind == 'start' || feature.kind == 'closure',
            ))
              TextButton.icon(
                onPressed: () => widget.onFeatureSelected(feature),
                icon: Icon(
                  feature.kind == 'closure'
                      ? Icons.block_rounded
                      : Icons.radio_button_checked,
                  size: 17,
                ),
                style: feature.kind == 'closure'
                    ? TextButton.styleFrom(
                        foregroundColor: const Color(0xFFAE3327),
                      )
                    : null,
                label: Text(feature.label),
              ),
          ],
        ),
        const SizedBox(height: 8),
        if (_scenario.basemapStyleUrl == null)
          const Text('Bundled schematic map')
        else if (_ready)
          const Text('Offline map ready')
        else if (_checking)
          const Text('Checking offline map…')
        else if (_downloading) ...[
          const Text('Downloading map…'),
          const SizedBox(height: 8),
          LinearProgressIndicator(value: _progress),
        ] else if (_openingBasemap)
          const Text('Opening offline map…')
        else ...[
          Text(
            _downloadFailed
                ? 'Could not prepare the offline map. Connect to Wi-Fi and try again.'
                : 'Connect to Wi-Fi to download the basemap.',
          ),
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton(
              onPressed: _download,
              child: Text(_downloadFailed ? 'Retry download' : 'Download map'),
            ),
          ),
        ],
      ],
    );
  }
}
