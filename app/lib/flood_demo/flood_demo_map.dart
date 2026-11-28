import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:maplibre/maplibre.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'flood_scenario.dart';

enum _MapMode { map, satellite }

class FloodDemoMap extends StatefulWidget {
  const FloodDemoMap({
    super.key,
    required this.scenario,
    required this.stage,
    required this.onFeatureSelected,
    required this.header,
    required this.routePanel,
  });

  final FloodScenario scenario;
  final ScenarioStage stage;
  final ValueChanged<ScenarioFeature> onFeatureSelected;
  final Widget header;
  final Widget routePanel;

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
  final _headerKey = GlobalKey();
  final _routePanelKey = GlobalKey();
  MapController? _controller;
  MapCamera? _previousCamera;
  _MapMode _mode = _MapMode.map;
  late String _style;
  int _styleRevision = 0;
  bool _styleLoaded = false;
  bool _styleReady = false;
  bool _fitInitialCamera = true;
  late final _routeBounds = LngLatBounds.fromPoints([
    for (final route in [_scenario.initial.route, _scenario.closure.route])
      for (final point in _geometry<LineString>(
        route,
      ).geometry!.chain.positions)
        Geographic(lon: point.x, lat: point.y),
  ]);
  late List<Layer> _layers = _scenarioLayers();
  bool _roadStyleFailed = false;
  bool _satelliteStyleFailed = false;
  bool _offlineReady = false;
  bool _downloading = false;
  bool _downloadFailed = false;
  double? _progress;
  Timer? _styleTimeout;
  double _attributionBottom = 0;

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

  bool get _canDownloadRoad => _scenario.basemapDownloadEnabled;
  bool get _openingStyle => _style != _schematicStyle && !_styleReady;

  @override
  void initState() {
    super.initState();
    _style = _scenario.basemapStyleUrl ?? _schematicStyle;
    if (_scenario.basemapStyleUrl != null) unawaited(_checkRegion());
  }

  @override
  void didUpdateWidget(covariant FloodDemoMap oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.stage != widget.stage) _layers = _scenarioLayers();
  }

  @override
  void dispose() {
    _styleTimeout?.cancel();
    super.dispose();
  }

  void _showStyle(String style, {bool reload = false}) {
    if (_style == style && !reload) return;
    _previousCamera = _controller?.getCamera() ?? _previousCamera;
    _controller = null;
    _styleTimeout?.cancel();
    _styleTimeout = null;
    setState(() {
      _style = style;
      _styleRevision++;
      _styleLoaded = false;
      _styleReady = false;
    });
  }

  void _watchStyle() {
    _styleTimeout?.cancel();
    _styleTimeout = _style == _schematicStyle
        ? null
        : Timer(const Duration(seconds: 12), () {
            if (_mode == _MapMode.satellite) {
              setState(() {
                _satelliteStyleFailed = true;
                _mode = _MapMode.map;
              });
              _showStyle(
                _roadStyleFailed
                    ? _schematicStyle
                    : _scenario.basemapStyleUrl ?? _schematicStyle,
              );
            } else {
              setState(() => _roadStyleFailed = true);
              _showStyle(_schematicStyle);
            }
          });
  }

  void _selectMode(Set<_MapMode> selection) {
    if (_controller == null) return;
    final mode = selection.single;
    if (mode == _mode) return;
    final satellite = _scenario.satelliteStyleUrl;
    if (mode == _MapMode.satellite && satellite == null) return;
    setState(() {
      _mode = mode;
      if (mode == _MapMode.satellite) _satelliteStyleFailed = false;
    });
    _showStyle(
      mode == _MapMode.satellite
          ? satellite!
          : _roadStyleFailed
          ? _schematicStyle
          : _scenario.basemapStyleUrl ?? _schematicStyle,
    );
  }

  void _retryRoad() {
    if (_controller == null) return;
    setState(() => _roadStyleFailed = false);
    _showStyle(_scenario.basemapStyleUrl!, reload: true);
  }

  Future<void> _checkRegion() async {
    OfflineManager? manager;
    try {
      final savedId = await _preferences.getInt(_preferenceKey);
      if (savedId == null) return;
      manager = await OfflineManager.createInstance();
      final regions = await manager.listOfflineRegions();
      if (mounted &&
          regions.any(
            (region) =>
                region.id == savedId && region.metadata['saol'] == _regionKey,
          )) {
        setState(() => _offlineReady = true);
      }
    } catch (error) {
      debugPrint('Could not check offline map: $error');
    } finally {
      manager?.dispose();
    }
  }

  Future<void> _download() async {
    final style = _scenario.basemapStyleUrl;
    if (style == null || !_canDownloadRoad || _downloading) return;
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
          if (mounted) {
            setState(() => _offlineReady = true);
            if (_mode == _MapMode.map && _roadStyleFailed) _retryRoad();
          }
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

  void _onMapEvent(int revision, MapEvent event) {
    if (!mounted || revision != _styleRevision) return;
    if (event is MapEventStyleLoaded) {
      _styleLoaded = true;
    } else if (event is MapEventIdle && _styleLoaded && _openingStyle) {
      // Style JSON can load before any of its visible tiles arrive.
      _styleTimeout?.cancel();
      _styleTimeout = null;
      setState(() => _styleReady = true);
    }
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

  Widget _surface(BuildContext context, {required Widget child}) => Material(
    color: Theme.of(context).colorScheme.surface,
    borderRadius: BorderRadius.circular(16),
    elevation: 2,
    shadowColor: const Color(0x33182923),
    child: Padding(padding: const EdgeInsets.all(12), child: child),
  );

  Widget _mapControls(BuildContext context) {
    final textStyle = Theme.of(context).textTheme.bodySmall;
    final status = switch ((_mode, _openingStyle)) {
      (_MapMode.satellite, true) => 'Opening satellite imagery…',
      (_MapMode.satellite, false) => 'Satellite imagery',
      (_, true) => 'Opening road map…',
      (_, false) when _downloading => 'Downloading road map…',
      (_, false) when _roadStyleFailed =>
        'Road map unavailable · schematic shown',
      (_, false) when _offlineReady => 'Offline road map ready',
      (_, false) when _scenario.basemapStyleUrl == null =>
        'Bundled schematic map',
      _ => 'Road map · not saved offline',
    };
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SizedBox(height: 8),
        SegmentedButton<_MapMode>(
          segments: [
            const ButtonSegment(value: _MapMode.map, label: Text('Map')),
            ButtonSegment(
              value: _MapMode.satellite,
              label: const Text('Satellite'),
              enabled: _scenario.satelliteStyleUrl != null,
            ),
          ],
          selected: {_mode},
          onSelectionChanged: _controller == null ? null : _selectMode,
          style: const ButtonStyle(
            minimumSize: WidgetStatePropertyAll(Size(0, 44)),
          ),
        ),
        const SizedBox(height: 6),
        Semantics(liveRegion: true, child: Text(status, style: textStyle)),
        if (_scenario.satelliteStyleUrl == null || _satelliteStyleFailed)
          Text('Satellite imagery unavailable', style: textStyle),
        if (_mode == _MapMode.map) ...[
          if (_downloading)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: LinearProgressIndicator(value: _progress),
            )
          else if (_roadStyleFailed)
            TextButton(
              onPressed: _controller == null ? null : _retryRoad,
              child: const Text('Retry road map'),
            )
          else if (_canDownloadRoad && !_offlineReady && !_openingStyle)
            TextButton(
              onPressed: _download,
              child: Text(
                _downloadFailed ? 'Retry download' : 'Download road map',
              ),
            ),
        ],
      ],
    );
  }

  void _measureOverlays(EdgeInsets safe, Size viewport, double sideWidth) {
    final header = _headerKey.currentContext?.size;
    final panel = _routePanelKey.currentContext?.size;
    if (!mounted || header == null || panel == null) return;
    final sideBySide = sideWidth > 0;
    final bottom = safe.bottom + (sideBySide ? 8 : panel.height + 16);
    if (_attributionBottom != bottom) {
      setState(() => _attributionBottom = bottom);
    }
    final controller = _controller;
    if (!_fitInitialCamera || controller == null || _openingStyle) return;
    final top = safe.top + header.height + 16;
    final padding = sideBySide
        ? EdgeInsets.fromLTRB(
            safe.left + sideWidth + 24,
            safe.top + 16,
            safe.right + sideWidth + 24,
            bottom + 32,
          )
        : EdgeInsets.fromLTRB(20, top, 20, bottom + 32);
    if (viewport.height - padding.vertical < 60 ||
        viewport.width - padding.horizontal < 60) {
      return;
    }
    _fitInitialCamera = false;
    unawaited(
      controller.fitBounds(
        bounds: _routeBounds,
        padding: padding,
        nativeDuration: Duration.zero,
      ),
    );
  }

  List<Layer> _scenarioLayers() {
    final features = widget.stage.features;
    final activeRoute = _geometry<LineString>(widget.stage.route);
    return [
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
              (feature) =>
                  feature.kind == 'route' && feature != widget.stage.route,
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
    ];
  }

  @override
  Widget build(BuildContext context) {
    final features = widget.stage.features;
    final safe = MediaQuery.paddingOf(context);
    final viewport = MediaQuery.sizeOf(context);
    final sideWidth = viewport.width > viewport.height
        ? ((viewport.width - safe.horizontal) * .33).clamp(0.0, 300.0)
        : 0.0;
    final revision = _styleRevision;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _measureOverlays(safe, viewport, sideWidth);
    });
    return Stack(
      fit: StackFit.expand,
      children: [
        MapLibreMap(
          key: ValueKey(revision),
          gestureRecognizers: {
            Factory<EagerGestureRecognizer>(EagerGestureRecognizer.new),
          },
          options: MapOptions(
            initStyle: _style,
            initCenter:
                _previousCamera?.center ??
                Geographic(
                  lon: (_bounds.longitudeWest + _bounds.longitudeEast) / 2,
                  lat: (_bounds.latitudeSouth + _bounds.latitudeNorth) / 2,
                ),
            initZoom: _previousCamera?.zoom ?? _scenario.minZoom,
            initBearing: _previousCamera?.bearing ?? 0,
            minZoom: _scenario.minZoom,
            maxZoom: _scenario.maxZoom,
            maxPitch: 0,
            maxBounds: _bounds,
          ),
          onMapCreated: (controller) {
            if (!mounted || revision != _styleRevision) return;
            _watchStyle();
            setState(() => _controller = controller);
          },
          onEvent: (event) => _onMapEvent(revision, event),
          layers: _layers,
          children: [
            WidgetLayer(
              allowInteraction: true,
              markers: features
                  .where(
                    (f) =>
                        const ['refuge', 'start', 'closure'].contains(f.kind),
                  )
                  .map(_marker)
                  .toList(),
            ),
            if (_style != _schematicStyle)
              Positioned(
                right: safe.right + sideWidth + (sideWidth > 0 ? 24 : 16),
                bottom: _attributionBottom,
                child: MediaQuery.removePadding(
                  context: context,
                  removeBottom: true,
                  removeRight: true,
                  child: const SourceAttribution(
                    keepExpanded: true,
                    showMapLibre: false,
                    padding: EdgeInsets.zero,
                  ),
                ),
              ),
          ],
        ),
        Positioned(
          top: safe.top + 8,
          left: safe.left + 16,
          right: sideWidth == 0 ? safe.right + 16 : null,
          width: sideWidth > 0 ? sideWidth : null,
          child: Align(
            alignment: Alignment.topLeft,
            child: KeyedSubtree(
              key: _headerKey,
              child: _surface(
                context,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [widget.header, _mapControls(context)],
                ),
              ),
            ),
          ),
        ),
        Positioned(
          bottom: safe.bottom + 8,
          left: sideWidth == 0 ? safe.left + 16 : null,
          right: safe.right + 16,
          width: sideWidth > 0 ? sideWidth : null,
          child: KeyedSubtree(
            key: _routePanelKey,
            child: _surface(context, child: widget.routePanel),
          ),
        ),
      ],
    );
  }
}
