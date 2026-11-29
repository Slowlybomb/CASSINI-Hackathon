import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:maplibre/maplibre.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../data/map_feature.dart';
import '../data/region_config.dart';

enum _MapMode { map, satellite }

/// The full-screen map with the top and bottom overlays. It draws the
/// features it is given; loading and syncing data happens in the screen.
class HazardMap extends StatefulWidget {
  const HazardMap({
    super.key,
    required this.region,
    required this.features,
    required this.online,
    required this.onWifi,
    required this.onFeatureSelected,
    required this.onHowItWorks,
    required this.header,
    required this.routePanel,
    this.activeRoute,
    this.routeFocusRequest = 0,
    this.highlighted = const {},
    this.banner,
  });

  final RegionConfig region;

  /// Features to draw. Pass the same list instance until the data changes:
  /// a new list redraws every map layer.
  final List<MapFeature> features;

  /// The recommended route, drawn on top. Null when there is none.
  final MapFeature? activeRoute;
  final int routeFocusRequest;

  /// IDs of features that just changed; their markers pulse.
  final Set<String> highlighted;

  /// Whether the phone has a network connection.
  final bool online;
  final bool onWifi;
  final ValueChanged<MapFeature> onFeatureSelected;
  final VoidCallback onHowItWorks;
  final Widget header;
  final Widget routePanel;

  /// Shown under the top panel, for example after a hazard report arrives.
  final Widget? banner;

  @override
  State<HazardMap> createState() => _HazardMapState();
}

class _HazardMapState extends State<HazardMap>
    with SingleTickerProviderStateMixin {
  static const _schematicStyle = '''
    {"version":8,"sources":{},"layers":[
      {"id":"ground","type":"background","paint":{"background-color":"#1a1a1a"}}
    ]}
  ''';
  static const _rust = Color(0xFFAE3327);
  static const _ink = Color(0xFF111111);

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

  /// Camera padding that frames the route in the area the overlays leave clear.
  EdgeInsets? _routePadding;

  /// The area worth showing: the route, else every feature, else the region.
  LngLatBounds get _focusBounds {
    // Frame what people act on: the route, else refuges and incidents (and
    // the user's position). Flood areas can cover the whole region, so they
    // are framed only when nothing else is known.
    final route = widget.activeRoute;
    final places = widget.features
        .where((f) => f.kind != 'flood' && f.kind != 'fire' && !f.estimated)
        .toList();
    final focus = route != null
        ? [route]
        : places.isNotEmpty
        ? places
        : widget.features;
    final points = [
      for (final feature in focus)
        for (final (lon, lat) in _positions(feature.geoJson['geometry']))
          Geographic(lon: lon, lat: lat),
    ];
    if (points.isEmpty) return _bounds;
    final distinct = {for (final p in points) (p.lon, p.lat)};
    if (distinct.length == 1) {
      // One place: show the streets around it rather than a single point.
      final p = points.first;
      const pad = 0.004;
      return LngLatBounds(
        longitudeWest: p.lon - pad,
        latitudeSouth: p.lat - pad,
        longitudeEast: p.lon + pad,
        latitudeNorth: p.lat + pad,
      );
    }
    return LngLatBounds.fromPoints(points);
  }

  static Iterable<(double, double)> _positions(Object? geometry) sync* {
    final coordinates = (geometry as Map<String, dynamic>)['coordinates'];
    Iterable<(double, double)> walk(Object? value) sync* {
      final list = value as List<dynamic>;
      if (list.isNotEmpty && list.first is num) {
        yield ((list[0] as num).toDouble(), (list[1] as num).toDouble());
      } else {
        for (final item in list) {
          yield* walk(item);
        }
      }
    }

    yield* walk(coordinates);
  }

  late List<Layer> _layers = _scenarioLayers();

  // Draws a newly selected route along its length. The animated line lives in
  // its own style source so each frame sends only the route, not the flood.
  static const _drawSource = 'saol-route-draw';
  static const _drawLayers = ['saol-route-draw-casing', 'saol-route-draw-line'];
  late final AnimationController _draw;
  StyleController? _drawStyle;
  List<(double, double)> _drawPoints = const [];
  List<double> _drawLengths = const [];
  bool _drawSending = false;
  bool _hideActiveRoute = false;
  bool _creditsExpanded = false;
  bool _drawingRoute = false;

  /// Basemaps that failed to open in this session.
  final _failed = <_MapMode>{};

  /// Basemaps saved on the device for offline use.
  final _offline = <_MapMode>{};
  bool _regionsChecked = false;
  bool _savingMaps = false;
  _MapMode? _downloading;
  bool _downloadFailed = false;
  double? _progress;
  Timer? _styleTimeout;
  double _attributionBottom = 0;

  bool get _online => widget.online;
  RegionConfig get _region => widget.region;

  String? _url(_MapMode mode) => switch (mode) {
    _MapMode.map => _region.basemapStyleUrl,
    _MapMode.satellite => _region.satelliteStyleUrl,
  };

  String? _attribution(_MapMode mode) => switch (mode) {
    _MapMode.map => _region.basemapAttribution,
    _MapMode.satellite => _region.satelliteAttribution,
  };

  String _name(_MapMode mode) => switch (mode) {
    _MapMode.map => 'road map',
    _MapMode.satellite => 'satellite',
  };

  Iterable<_MapMode> get _downloadable =>
      _MapMode.values.where((mode) => _url(mode) != null);

  String _regionKey(String url) => jsonEncode([
    _region.regionId,
    url,
    _region.bounds,
    _region.minZoom,
    _region.maxZoom,
  ]);
  String _preferenceKey(String url) => 'offline-map:${_regionKey(url)}';

  LngLatBounds get _bounds => LngLatBounds(
    longitudeWest: _region.bounds[0],
    latitudeSouth: _region.bounds[1],
    longitudeEast: _region.bounds[2],
    latitudeNorth: _region.bounds[3],
  );

  bool get _showingSchematic => _style == _schematicStyle;
  bool get _openingStyle => !_showingSchematic && !_styleReady;
  bool get _allOffline => _downloadable.every(_offline.contains);

  @override
  void initState() {
    super.initState();
    _draw = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1600),
    )..addListener(_onDrawTick);
    _style = _styleFor(_MapMode.map);
    unawaited(_checkRegions());
  }

  @override
  void didUpdateWidget(covariant HazardMap oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.online != widget.online) _onOnlineChanged();
    if (!oldWidget.onWifi && widget.onWifi) unawaited(_downloadAll());
    final routeChanged = oldWidget.activeRoute?.id != widget.activeRoute?.id;
    if (oldWidget.routeFocusRequest != widget.routeFocusRequest ||
        (oldWidget.activeRoute == null && widget.activeRoute != null)) {
      _fitInitialCamera = true;
    }
    if (identical(oldWidget.features, widget.features) && !routeChanged) {
      return;
    }
    // Frame the data the first time any arrives.
    if (oldWidget.features.isEmpty && widget.features.isNotEmpty) {
      _fitInitialCamera = true;
    }
    if (routeChanged && _drawingRoute) {
      _draw.stop(canceled: false);
      _hideActiveRoute = false;
      _drawStyle
          ?.updateGeoJsonSource(
            id: _drawSource,
            data: '{"type":"FeatureCollection","features":[]}',
          )
          .ignore();
    }
    if (routeChanged &&
        !_drawingRoute &&
        widget.activeRoute != null &&
        _controller?.style != null &&
        !_openingStyle &&
        !MediaQuery.disableAnimationsOf(context)) {
      unawaited(_startRouteDraw());
    } else {
      _layers = _scenarioLayers();
    }
  }

  Future<void> _startRouteDraw() async {
    final route = widget.activeRoute!;
    final style = _controller!.style!;
    bool isCurrent() =>
        mounted &&
        widget.activeRoute?.id == route.id &&
        _controller?.style == style;
    _drawingRoute = true;
    final points = [
      for (final p in _geometry<LineString>(route).geometry!.chain.positions)
        (p.x, p.y),
    ];
    // Cumulative length in roughly metric units, scaled for longitude.
    final scale = math.cos(points.first.$2 * math.pi / 180);
    final lengths = <double>[0];
    for (var i = 1; i < points.length; i++) {
      final dx = (points[i].$1 - points[i - 1].$1) * scale;
      final dy = points[i].$2 - points[i - 1].$2;
      lengths.add(lengths.last + math.sqrt(dx * dx + dy * dy));
    }
    _drawPoints = points;
    _drawLengths = lengths;
    _drawStyle = style;
    setState(() {
      _hideActiveRoute = true;
      _layers = _scenarioLayers();
    });
    try {
      await style.addSource(
        GeoJsonSource(id: _drawSource, data: _partialRoute(0.001)),
      );
      if (!isCurrent()) return;
      await style.addLayer(
        LineStyleLayer(
          id: _drawLayers[0],
          sourceId: _drawSource,
          paint: const {'line-color': '#ffffff', 'line-width': 9},
          layout: const {'line-cap': 'round', 'line-join': 'round'},
        ),
      );
      if (!isCurrent()) return;
      await style.addLayer(
        LineStyleLayer(
          id: _drawLayers[1],
          sourceId: _drawSource,
          paint: const {'line-color': '#111111', 'line-width': 5},
          layout: const {'line-cap': 'round', 'line-join': 'round'},
        ),
      );
      if (isCurrent()) await _draw.forward(from: 0).orCancel;
    } catch (error) {
      if (mounted) debugPrint('Could not animate the route: $error');
    } finally {
      if (mounted) {
        setState(() {
          _hideActiveRoute = false;
          _layers = _scenarioLayers();
        });
      }
      await _removeDrawLayers();
      _drawingRoute = false;
    }
  }

  String _partialRoute(double t) {
    final total = _drawLengths.last;
    final target = total * t;
    final coordinates = <List<double>>[
      [_drawPoints.first.$1, _drawPoints.first.$2],
    ];
    for (var i = 1; i < _drawPoints.length; i++) {
      final (x0, y0) = _drawPoints[i - 1];
      final (x1, y1) = _drawPoints[i];
      if (_drawLengths[i] <= target) {
        coordinates.add([x1, y1]);
        continue;
      }
      final span = _drawLengths[i] - _drawLengths[i - 1];
      final f = span == 0 ? 0.0 : (target - _drawLengths[i - 1]) / span;
      coordinates.add([x0 + (x1 - x0) * f, y0 + (y1 - y0) * f]);
      break;
    }
    if (coordinates.length == 1) coordinates.add(coordinates.first);
    return jsonEncode({
      'type': 'Feature',
      'properties': {},
      'geometry': {'type': 'LineString', 'coordinates': coordinates},
    });
  }

  void _onDrawTick() {
    final style = _drawStyle;
    if (style == null || _drawSending) return;
    _drawSending = true;
    final t = Curves.easeInOut.transform(_draw.value).clamp(0.001, 1.0);
    style
        .updateGeoJsonSource(id: _drawSource, data: _partialRoute(t))
        .catchError((Object _) {})
        .whenComplete(() => _drawSending = false);
  }

  Future<void> _removeDrawLayers() async {
    final style = _drawStyle;
    _drawStyle = null;
    if (style == null) return;
    for (final id in _drawLayers.reversed) {
      try {
        await style.removeLayer(id);
      } catch (_) {}
    }
    try {
      await style.removeSource(_drawSource);
    } catch (_) {}
  }

  @override
  void dispose() {
    _draw.dispose();
    _styleTimeout?.cancel();
    super.dispose();
  }

  void _onOnlineChanged() {
    final online = _online;
    // Reload a basemap that failed while the phone was offline.
    if (online && _failed.isNotEmpty && _controller != null) _retry();
    // Without a connection, an unsaved basemap will not load; fall back sooner.
    if (!online && _openingStyle && _controller != null) _watchStyle();
  }

  /// The style to show for [mode], falling back to the road map and then to
  /// the plain background when a basemap failed to open.
  String _styleFor(_MapMode mode) {
    final url = _url(mode);
    if (url != null && !_failed.contains(mode)) return url;
    final road = _url(_MapMode.map);
    if (road != null && !_failed.contains(_MapMode.map)) return road;
    return _schematicStyle;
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
      _hideActiveRoute = false;
      _layers = _scenarioLayers();
    });
  }

  void _watchStyle() {
    _styleTimeout?.cancel();
    _styleTimeout = null;
    if (_showingSchematic) return;
    final mode = _style == _url(_MapMode.satellite)
        ? _MapMode.satellite
        : _MapMode.map;
    _styleTimeout = Timer(
      Duration(
        seconds: _offline.contains(mode)
            ? 12
            : _online
            ? 8
            : 2,
      ),
      () {
        if (!mounted) return;
        setState(() {
          _failed.add(mode);
          if (mode == _MapMode.satellite) _mode = _MapMode.map;
        });
        _showStyle(_styleFor(_mode));
      },
    );
  }

  void _selectMode(_MapMode mode) {
    if (_controller == null || mode == _mode || _url(mode) == null) return;
    setState(() {
      _mode = mode;
      _failed.remove(mode);
    });
    _showStyle(_styleFor(mode));
  }

  void _retry() {
    if (_controller == null) return;
    setState(_failed.clear);
    _showStyle(_styleFor(_mode), reload: true);
  }

  Future<void> _checkRegions() async {
    OfflineManager? manager;
    try {
      final saved = <_MapMode, int>{};
      for (final mode in _downloadable) {
        final id = await _preferences.getInt(_preferenceKey(_url(mode)!));
        if (id != null) saved[mode] = id;
      }
      if (saved.isEmpty) return;
      manager = await OfflineManager.createInstance();
      final regions = await manager.listOfflineRegions();
      final ready = {
        for (final MapEntry(key: mode, value: id) in saved.entries)
          if (regions.any(
            (region) =>
                region.id == id &&
                region.metadata['saol'] == _regionKey(_url(mode)!),
          ))
            mode,
      };
      if (mounted) setState(() => _offline.addAll(ready));
    } catch (error) {
      debugPrint('Could not check offline maps: $error');
    } finally {
      manager?.dispose();
      _regionsChecked = true;
      if (mounted) unawaited(_downloadAll());
    }
  }

  /// Saves every configured basemap that is not yet on the device.
  Future<void> _downloadAll() async {
    if (!_regionsChecked ||
        !_region.basemapDownloadEnabled ||
        !widget.onWifi ||
        _savingMaps ||
        _allOffline) {
      return;
    }
    final pixelDensity = MediaQuery.devicePixelRatioOf(context);
    setState(() {
      _savingMaps = true;
      _downloadFailed = false;
    });
    try {
      for (final mode in _downloadable.where((m) => !_offline.contains(m))) {
        if (!mounted || !widget.onWifi) return;
        var saved = await _download(mode, pixelDensity);
        if (!saved && mounted && widget.onWifi) {
          // Tile servers can briefly refuse bursts; try once more after a pause.
          await Future<void>.delayed(const Duration(seconds: 5));
          if (mounted && widget.onWifi) {
            saved = await _download(mode, pixelDensity);
          }
        }
        if (!mounted || !widget.onWifi) return;
        if (!saved) {
          setState(() => _downloadFailed = true);
          return;
        }
      }
      if (mounted && _failed.isNotEmpty) _retry();
    } finally {
      if (mounted) setState(() => _savingMaps = false);
    }
  }

  Future<bool> _download(_MapMode mode, double pixelDensity) async {
    final url = _url(mode)!;
    final key = _regionKey(url);
    setState(() {
      _downloading = mode;
      _progress = null;
    });
    OfflineManager? manager;
    int? startedRegionId;
    try {
      manager = await OfflineManager.createInstance();
      for (final region in await manager.listOfflineRegions()) {
        if (region.metadata['saol'] == key) {
          await manager.deleteRegion(regionId: region.id);
        }
      }
      final updates = manager
          .downloadRegion(
            mapStyleUrl: url,
            bounds: _bounds,
            minZoom: _region.minZoom,
            maxZoom: _region.maxZoom,
            pixelDensity: pixelDensity,
            metadata: {'saol': key},
          )
          // Fails only when no progress arrives for this long.
          .timeout(const Duration(seconds: 45));
      await for (final update in updates) {
        startedRegionId = update.region.id;
        // MapLibre 0.3.5 may signal completion while the total is an estimate.
        if (update.downloadCompleted && !update.totalTilesEstimated) {
          await _preferences.setInt(_preferenceKey(url), update.region.id);
          if (mounted) setState(() => _offline.add(mode));
          return true;
        }
        if (!mounted) return false;
        setState(() => _progress = update.progress?.clamp(0.0, 1.0));
      }
      throw StateError('Map download ended before completion');
    } catch (error) {
      debugPrint('Could not download the ${_name(mode)}: $error');
      if (startedRegionId != null) {
        try {
          await manager?.deleteRegion(regionId: startedRegionId);
        } catch (cleanupError) {
          debugPrint('Could not remove incomplete offline map: $cleanupError');
        }
      }
      return false;
    } finally {
      manager?.dispose();
      if (mounted) setState(() => _downloading = null);
    }
  }

  Feature<T> _geometry<T extends Geometry>(MapFeature feature) =>
      Feature.fromData<T>({
        ...feature.geoJson,
        'properties': {'saolId': feature.id},
      });

  List<Feature<Polygon>> _floodShapes(MapFeature feature) {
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
      for (final feature in [...widget.features, ?widget.activeRoute]) {
        if (hit.properties['saolId'] == feature.id) {
          widget.onFeatureSelected(feature);
          return;
        }
      }
    }
  }

  static const _labelWidth = 150.0;

  // Fire replay colours, matching the dashboard: burnt land dark red, the
  // forecast (an estimate) orange.
  static const _burnt = Color(0xFFE0573F);
  static const _burntFill = Color(0x80B3261E);
  static const _fireForecast = Color(0xFFFF9F1C);
  static const _fireForecastFill = Color(0x40FF9F1C);
  static const _grey = Color(0xFF6B6B6B);

  /// Icon, fill, and an optional label for a point feature.
  (IconData, Color, String?) _markerStyle(MapFeature feature) =>
      switch (feature.kind) {
        'refuge' => switch (feature.status) {
          'full' => (Icons.home_rounded, _grey, 'Full'),
          'closed' => (Icons.home_rounded, _grey, 'Closed'),
          _ => (Icons.home_rounded, _ink, null),
        },
        'closure' => (
          Icons.block_rounded,
          _rust,
          feature.simulated == true
              ? 'Simulated closure'
              : feature.typeLabel ?? 'Closure',
        ),
        'incident' => (
          Icons.warning_amber_rounded,
          _rust,
          feature.typeLabel ?? 'Incident',
        ),
        _ => (Icons.radio_button_checked, const Color(0xFF4A4A4A), null),
      };

  /// The user's position: a blue dot with a soft halo, labelled.
  Marker _locationMarker(MapFeature feature) {
    final coordinates = _geometry<Point>(feature).geometry!.position;
    const width = 44 + _labelWidth;
    return Marker(
      point: Geographic(lon: coordinates.x, lat: coordinates.y),
      size: const Size(width, 44),
      alignment: const Alignment(44 / width - 1, 0),
      child: Row(
        children: [
          SizedBox.square(
            dimension: 44,
            child: Semantics(
              button: true,
              label: feature.label,
              child: GestureDetector(
                onTap: () => widget.onFeatureSelected(feature),
                child: const _LocationDot(),
              ),
            ),
          ),
          Expanded(
            child: ExcludeSemantics(
              child: Align(
                alignment: Alignment.centerLeft,
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    color: const Color(0xE60E0E0E),
                    border: Border.all(color: const Color(0xFF2F7FE0)),
                    borderRadius: BorderRadius.circular(6),
                  ),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 6,
                      vertical: 2,
                    ),
                    child: Text(
                      feature.kind == 'start'
                          ? 'Starting point'
                          : 'You are here',
                      style: const TextStyle(
                        color: Color(0xFFB9D4F0),
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Marker _marker(MapFeature feature) {
    if (feature.kind == 'location' ||
        (feature.kind == 'start' && feature.simulated == true)) {
      return _locationMarker(feature);
    }
    final coordinates = _geometry<Point>(feature).geometry!.position;
    final (icon, color, label) = _markerStyle(feature);
    final hazard = color == _rust;
    Widget button = IconButton(
      tooltip: [feature.label, ?label].join(' · '),
      onPressed: () => widget.onFeatureSelected(feature),
      icon: Container(
        width: 30,
        height: 30,
        decoration: BoxDecoration(
          color: color,
          shape: BoxShape.circle,
          border: Border.all(color: Colors.white, width: 2),
          boxShadow: const [BoxShadow(color: Color(0x66000000), blurRadius: 4)],
        ),
        child: Icon(icon, size: 16, color: Colors.white),
      ),
    );
    if (widget.highlighted.contains(feature.id)) {
      button = _Pulse(
        key: ValueKey('pulse-${feature.id}-${feature.updatedAt}'),
        color: hazard ? _rust : Colors.white,
        child: button,
      );
    }
    final point = Geographic(lon: coordinates.x, lat: coordinates.y);
    if (label == null) {
      return Marker(point: point, size: const Size.square(44), child: button);
    }
    // Keep the symbol centred on the point and the label to its right.
    const width = 44 + _labelWidth;
    return Marker(
      point: point,
      size: const Size(width, 44),
      alignment: const Alignment(44 / width - 1, 0),
      child: Row(
        children: [
          SizedBox.square(dimension: 44, child: button),
          Expanded(
            child: ExcludeSemantics(
              child: Align(
                alignment: Alignment.centerLeft,
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    color: const Color(0xE60E0E0E),
                    border: Border.all(color: hazard ? _rust : _grey),
                    borderRadius: BorderRadius.circular(6),
                  ),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 6,
                      vertical: 2,
                    ),
                    child: Text(
                      label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      textScaler: MediaQuery.textScalerOf(
                        context,
                      ).clamp(maxScaleFactor: 1.3),
                      style: TextStyle(
                        color: hazard
                            ? const Color(0xFFF4B4A9)
                            : const Color(0xFFD0D0D0),
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _panel(BuildContext context, {required Widget child}) => Material(
    color: Theme.of(context).colorScheme.surface,
    borderRadius: BorderRadius.circular(14),
    elevation: 3,
    shadowColor: Colors.black,
    child: Padding(
      padding: const EdgeInsets.fromLTRB(12, 8, 8, 8),
      child: child,
    ),
  );

  Widget _modeToggle(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    Widget option(_MapMode mode, IconData icon, String label) {
      final available = _url(mode) != null;
      final selected = _mode == mode;
      final name = available ? label : '$label unavailable';
      return Semantics(
        button: true,
        selected: selected,
        enabled: available,
        label: name,
        excludeSemantics: true,
        child: Tooltip(
          message: name,
          child: InkWell(
            borderRadius: BorderRadius.circular(10),
            onTap: available && _controller != null
                ? () => _selectMode(mode)
                : null,
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 150),
              width: 44,
              height: 44,
              decoration: BoxDecoration(
                color: selected ? colors.secondaryContainer : null,
                borderRadius: BorderRadius.circular(10),
              ),
              child: Icon(
                icon,
                size: 20,
                color: !available
                    ? colors.outline
                    : selected
                    ? colors.onSecondaryContainer
                    : colors.onSurfaceVariant,
              ),
            ),
          ),
        ),
      );
    }

    return DecoratedBox(
      decoration: BoxDecoration(
        border: Border.all(color: colors.outlineVariant),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Padding(
        padding: const EdgeInsets.all(1),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            option(_MapMode.map, Icons.map_outlined, 'Map'),
            option(
              _MapMode.satellite,
              Icons.satellite_alt_outlined,
              'Satellite',
            ),
          ],
        ),
      ),
    );
  }

  (IconData, String) _status() {
    if (!_online) {
      return _offline.contains(_mode)
          ? (Icons.airplanemode_active, 'Offline · using saved maps')
          : (Icons.airplanemode_active, 'Offline · ${_name(_mode)} not saved');
    }
    final downloading = _downloading;
    if (downloading != null) {
      final percent = _progress == null
          ? ''
          : ' ${(_progress! * 100).round()}%';
      return (Icons.downloading, 'Saving ${_name(downloading)}$percent');
    }
    if (_savingMaps) return (Icons.downloading, 'Preparing offline maps…');
    if (_downloadFailed && widget.onWifi) {
      return (Icons.error_outline, 'Download failed');
    }
    if (_openingStyle) return (Icons.hourglass_top, 'Loading ${_name(_mode)}…');
    if (_failed.isNotEmpty) {
      return (
        Icons.wifi_off,
        _showingSchematic
            ? 'Maps unavailable · connect to Wi-Fi'
            : '${_name(_failed.first)} unavailable · connect to Wi-Fi',
      );
    }
    if (_offline.isNotEmpty && _allOffline) {
      return (Icons.offline_pin_outlined, 'Offline maps ready');
    }
    if (_region.basemapDownloadEnabled && !widget.onWifi && !_allOffline) {
      return (Icons.wifi, 'Connect to Wi-Fi to save maps');
    }
    if (_offline.isNotEmpty) {
      return (Icons.offline_pin_outlined, '${_name(_offline.first)} offline');
    }
    if (_url(_MapMode.map) == null) return (Icons.map_outlined, 'Basic map');
    return (Icons.cloud_outlined, 'Not saved offline');
  }

  Widget _statusRow(BuildContext context) {
    final theme = Theme.of(context);
    final style = theme.textTheme.bodySmall?.copyWith(
      color: theme.colorScheme.onSurfaceVariant,
    );
    final (icon, text) = _status();
    final idle = !_savingMaps && _online;
    final canRetryDownload = idle && _downloadFailed && widget.onWifi;
    final label = Text(
      text[0].toUpperCase() + text.substring(1),
      style: _online
          ? style
          : style?.copyWith(color: Colors.black, fontWeight: FontWeight.w700),
    );
    return Semantics(
      liveRegion: true,
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 32),
        child: Row(
          children: [
            if (_online) ...[
              Icon(icon, size: 14, color: style?.color),
              const SizedBox(width: 6),
              Expanded(child: label),
            ] else
              Flexible(
                child: Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 3,
                  ),
                  decoration: BoxDecoration(
                    color: const Color(0xFFF2F2F2),
                    borderRadius: BorderRadius.circular(20),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(icon, size: 14, color: Colors.black),
                      const SizedBox(width: 5),
                      Flexible(child: label),
                    ],
                  ),
                ),
              ),
            if (_downloading != null)
              Padding(
                padding: const EdgeInsets.all(8),
                child: SizedBox.square(
                  dimension: 16,
                  child: CircularProgressIndicator(
                    strokeWidth: 2,
                    value: _progress,
                  ),
                ),
              )
            else if (canRetryDownload)
              _compactAction(Icons.download_rounded, 'Retry', _downloadAll)
            else if (idle && !_openingStyle && _failed.isNotEmpty)
              _compactAction(Icons.refresh, 'Retry', _retry),
          ],
        ),
      ),
    );
  }

  Widget _compactAction(IconData icon, String label, VoidCallback onPressed) =>
      TextButton.icon(
        onPressed: onPressed,
        icon: Icon(icon, size: 16),
        label: Text(label),
        style: TextButton.styleFrom(
          minimumSize: const Size(44, 36),
          padding: const EdgeInsets.symmetric(horizontal: 8),
          visualDensity: VisualDensity.compact,
        ),
      );

  Widget _howItWorksChip(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 6),
    child: Material(
      color: const Color(0xE60E0E0E),
      borderRadius: BorderRadius.circular(8),
      child: InkWell(
        borderRadius: BorderRadius.circular(8),
        onTap: widget.onHowItWorks,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 44),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(
                  Icons.satellite_alt_outlined,
                  size: 14,
                  color: Color(0xFFF2F2F2),
                ),
                const SizedBox(width: 6),
                Text(
                  'How it works',
                  style: Theme.of(context).textTheme.bodySmall,
                ),
              ],
            ),
          ),
        ),
      ),
    ),
  );

  /// The hazard layers on the map, each with a feature to show its details: flood
  /// water, flood forecast, burnt land, fire forecast. Empty kinds are left out.
  List<_LegendEntry> _legendEntries() {
    MapFeature? first(bool Function(MapFeature) test) =>
        widget.features.where(test).firstOrNull;
    final entries = <_LegendEntry>[];
    void add(MapFeature? feature, String label, Color fill, Color outline) {
      if (feature != null) entries.add((feature, label, fill, outline));
    }

    add(
      first((f) => f.kind == 'flood' && !f.estimated),
      'Flood water',
      const Color(0x992265A4),
      const Color(0xFF4D8FD1),
    );
    add(
      first((f) => f.estimated && f.kind != 'fire'),
      'Flood forecast (AI)',
      const Color(0x44C8A2FF),
      const Color(0xFFC8A2FF),
    );
    add(
      first((f) => f.kind == 'fire' && !f.estimated),
      'Burnt land',
      _burntFill,
      _burnt,
    );
    add(
      first((f) => f.kind == 'fire' && f.estimated),
      'Fire forecast (AI)',
      _fireForecastFill,
      _fireForecast,
    );
    return entries;
  }

  static Widget _swatch(Color fill, Color outline) => Container(
    width: 14,
    height: 10,
    decoration: BoxDecoration(
      color: fill,
      border: Border.all(color: outline),
      borderRadius: BorderRadius.circular(2),
    ),
  );

  /// One chip for all hazard layers: their colours and "Map key". Tapping it
  /// opens the key with each layer's name, date and source.
  Widget _mapKeyChip(BuildContext context) {
    final entries = _legendEntries();
    if (entries.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Semantics(
        button: true,
        label: 'Map key: ${entries.map((e) => e.$2).join(', ')}',
        excludeSemantics: true,
        child: Material(
          color: const Color(0xE60E0E0E),
          borderRadius: BorderRadius.circular(8),
          child: InkWell(
            borderRadius: BorderRadius.circular(8),
            onTap: () => _showMapKey(context, entries),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 44),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    for (final (_, _, fill, outline) in entries) ...[
                      _swatch(fill, outline),
                      const SizedBox(width: 4),
                    ],
                    const SizedBox(width: 2),
                    Text(
                      'Map key',
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  void _showMapKey(BuildContext context, List<_LegendEntry> entries) {
    final localizations = MaterialLocalizations.of(context);
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      useSafeArea: true,
      backgroundColor: const Color(0xFF111111),
      builder: (sheet) {
        final theme = Theme.of(sheet);
        final muted = theme.textTheme.bodySmall?.copyWith(
          color: theme.colorScheme.onSurfaceVariant,
        );
        return SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              mainAxisSize: MainAxisSize.min,
              children: [
                Padding(
                  padding: const EdgeInsets.only(left: 4, bottom: 6),
                  child: Text('Map key', style: theme.textTheme.titleMedium),
                ),
                for (final (feature, label, fill, outline) in entries)
                  InkWell(
                    borderRadius: BorderRadius.circular(8),
                    onTap: () {
                      Navigator.of(sheet).pop();
                      widget.onFeatureSelected(feature);
                    },
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(minHeight: 52),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 4,
                          vertical: 6,
                        ),
                        child: Row(
                          children: [
                            _swatch(fill, outline),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    label,
                                    style: theme.textTheme.bodyMedium,
                                  ),
                                  Text(
                                    [
                                      if (feature.estimated)
                                        'Where it is expected next'
                                      else if (feature.simulated == true)
                                        'Simulated'
                                      else if (feature.simulated == false)
                                        'Observed by satellite',
                                      if (feature.observedAt != null)
                                        localizations.formatShortDate(
                                          feature.observedAt!.toUtc(),
                                        ),
                                    ].join(' · '),
                                    style: muted,
                                  ),
                                ],
                              ),
                            ),
                            const Icon(Icons.chevron_right, size: 18),
                          ],
                        ),
                      ),
                    ),
                  ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(4, 10, 4, 0),
                  child: Text(
                    'Forecasts are decision support. Follow official '
                    'emergency instructions.',
                    style: muted,
                  ),
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  Widget _credits(BuildContext context) {
    final basemap = _showingSchematic ? null : _attribution(_mode);
    // Skip a credit the basemap line already gives, e.g. OpenStreetMap.
    bool alreadyCredited(String credit) =>
        basemap?.contains(credit.replaceAll('©', '').trim().split(',').first) ??
        false;
    final parts = [
      ?basemap,
      ...{
        for (final f in [...widget.features, ?widget.activeRoute])
          ?f.attribution,
      }.where((credit) => !alreadyCredited(credit)),
    ];
    if (parts.isEmpty) return const SizedBox.shrink();
    // One line; tap to read every credit.
    return GestureDetector(
      onTap: () => setState(() => _creditsExpanded = !_creditsExpanded),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
        decoration: BoxDecoration(
          color: const Color(0xA60A0A0A),
          borderRadius: BorderRadius.circular(4),
        ),
        child: Text(
          parts.join(' · '),
          maxLines: _creditsExpanded ? null : 1,
          overflow: _creditsExpanded ? null : TextOverflow.ellipsis,
          textAlign: TextAlign.right,
          textScaler: MediaQuery.textScalerOf(
            context,
          ).clamp(maxScaleFactor: 1.2),
          style: const TextStyle(
            fontSize: 9,
            height: 1.25,
            color: Color(0xE6F2F2F2),
          ),
        ),
      ),
    );
  }

  void _measureOverlays(EdgeInsets safe, Size viewport, double sideWidth) {
    final header = _headerKey.currentContext?.size;
    final panel = _routePanelKey.currentContext?.size;
    if (!mounted || header == null || panel == null) return;
    final sideBySide = sideWidth > 0;
    final bottom = safe.bottom + (sideBySide ? 4 : panel.height + 10);
    if (_attributionBottom != bottom) {
      setState(() => _attributionBottom = bottom);
    }
    // Leave room for the chips under the header, and for the recenter
    // button and credit line above the bottom panel.
    final top = safe.top + header.height + 60;
    final padding = sideBySide
        ? EdgeInsets.fromLTRB(
            safe.left + sideWidth + 24,
            safe.top + 16,
            safe.right + sideWidth + 24,
            bottom + 24,
          )
        : EdgeInsets.fromLTRB(32, top, 32, bottom + 96);
    if (viewport.height - padding.vertical < 60 ||
        viewport.width - padding.horizontal < 60) {
      return;
    }
    _routePadding = padding;
    final controller = _controller;
    if (!_fitInitialCamera || controller == null || _openingStyle) return;
    _fitInitialCamera = false;
    unawaited(
      controller.fitBounds(
        bounds: _focusBounds,
        padding: padding,
        nativeDuration: Duration.zero,
      ),
    );
  }

  void _showEverything() {
    final controller = _controller;
    final padding = _routePadding;
    if (controller == null || padding == null) return;
    unawaited(HapticFeedback.selectionClick());
    unawaited(
      controller.fitBounds(
        bounds: _focusBounds,
        padding: padding,
        nativeDuration: const Duration(milliseconds: 600),
      ),
    );
  }

  List<Layer> _scenarioLayers() {
    final features = widget.features;
    final route = widget.activeRoute;
    final activeRoute = [
      if (route != null && !_hideActiveRoute) _geometry<LineString>(route),
    ];
    final incidents = features.where((f) => f.kind == 'incident');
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
            .where((f) => f.kind == 'flood' && !f.estimated)
            .expand(_floodShapes)
            .toList(),
        color: const Color(0x662265A4),
        outlineColor: const Color(0xFF4D8FD1),
      ),
      PolygonLayer(
        polygons: features
            .where((f) => f.kind == 'fire' && !f.estimated)
            .expand(_floodShapes)
            .toList(),
        color: _burntFill,
        outlineColor: _burnt,
      ),
      PolygonLayer(
        polygons: features
            .where(
              (f) =>
                  f.estimated &&
                  f.kind != 'fire' &&
                  (f.geometryType == 'Polygon' ||
                      f.geometryType == 'MultiPolygon'),
            )
            .expand(_floodShapes)
            .toList(),
        color: const Color(0x33C8A2FF),
        outlineColor: const Color(0xFFC8A2FF),
      ),
      PolygonLayer(
        polygons: features
            .where((f) => f.kind == 'fire' && f.estimated)
            .expand(_floodShapes)
            .toList(),
        color: _fireForecastFill,
        outlineColor: _fireForecast,
      ),
      PolylineLayer(
        polylines: features
            .where(
              (feature) => feature.kind == 'route' && feature.id != route?.id,
            )
            .map(_geometry<LineString>)
            .toList(),
        color: const Color(0xFF8A8A8A),
        width: 2,
        dashArray: const [2, 3],
      ),
      // Incident areas and roads, in the hazard color.
      PolygonLayer(
        polygons: incidents
            .where((f) => f.geometryType == 'Polygon')
            .map(_geometry<Polygon>)
            .toList(),
        color: const Color(0x4DAE3327),
        outlineColor: _rust,
      ),
      PolylineLayer(
        polylines: incidents
            .where((f) => f.geometryType == 'LineString')
            .map(_geometry<LineString>)
            .toList(),
        color: const Color(0xFFFFFFFF),
        width: 8,
      ),
      PolylineLayer(
        polylines: incidents
            .where((f) => f.geometryType == 'LineString')
            .map(_geometry<LineString>)
            .toList(),
        color: _rust,
        width: 5,
        dashArray: const [2, 1],
      ),
      PolylineLayer(
        polylines: activeRoute,
        color: const Color(0xFFFFFFFF),
        width: 9,
      ),
      PolylineLayer(polylines: activeRoute, color: _ink, width: 5),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final features = widget.features;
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
            initZoom: _previousCamera?.zoom ?? _region.minZoom,
            initBearing: _previousCamera?.bearing ?? 0,
            minZoom: _region.minZoom,
            maxZoom: _region.maxZoom,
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
                  .where((f) => f.geometryType == 'Point')
                  .map(_marker)
                  .toList(),
            ),
          ],
        ),
        // Keeps the light status bar text readable over bright map tiles.
        Positioned(
          top: 0,
          left: 0,
          right: 0,
          height: safe.top + 16,
          child: const IgnorePointer(
            child: DecoratedBox(
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  colors: [Color(0xB30A0A0A), Color(0x000A0A0A)],
                ),
              ),
            ),
          ),
        ),
        Positioned(
          right: safe.right + sideWidth + (sideWidth > 0 ? 24 : 12),
          bottom: _attributionBottom + 40,
          child: Material(
            color: const Color(0xEB0E0E0E),
            shape: const CircleBorder(),
            elevation: 3,
            shadowColor: Colors.black,
            child: IconButton(
              tooltip: 'Show everything on the map',
              onPressed: _controller == null ? null : _showEverything,
              icon: const Icon(Icons.center_focus_strong_outlined),
              color: const Color(0xFFF2F2F2),
            ),
          ),
        ),
        Positioned(
          left: sideWidth > 0 ? null : safe.left + 12,
          right: safe.right + sideWidth + (sideWidth > 0 ? 24 : 12),
          bottom: _attributionBottom,
          child: Align(
            alignment: Alignment.bottomRight,
            child: _credits(context),
          ),
        ),
        Positioned(
          top: safe.top + 6,
          left: safe.left + 12,
          right: sideWidth == 0 ? safe.right + 12 : null,
          width: sideWidth > 0 ? sideWidth : null,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              KeyedSubtree(
                key: _headerKey,
                child: _panel(
                  context,
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Row(
                        children: [
                          Expanded(child: widget.header),
                          const SizedBox(width: 8),
                          _modeToggle(context),
                        ],
                      ),
                      _statusRow(context),
                    ],
                  ),
                ),
              ),
              AnimatedSize(
                duration: const Duration(milliseconds: 250),
                curve: Curves.easeOut,
                alignment: Alignment.topCenter,
                child: AnimatedSwitcher(
                  duration: const Duration(milliseconds: 250),
                  child: widget.banner == null
                      ? const SizedBox(width: double.infinity)
                      : Padding(
                          padding: const EdgeInsets.only(top: 6),
                          child: widget.banner,
                        ),
                ),
              ),
              Align(
                alignment: Alignment.centerLeft,
                child: Wrap(
                  spacing: 6,
                  children: [_mapKeyChip(context), _howItWorksChip(context)],
                ),
              ),
            ],
          ),
        ),
        Positioned(
          bottom: safe.bottom + 6,
          left: sideWidth == 0 ? safe.left + 12 : null,
          right: safe.right + 12,
          width: sideWidth > 0 ? sideWidth : null,
          child: KeyedSubtree(
            key: _routePanelKey,
            child: _panel(context, child: widget.routePanel),
          ),
        ),
      ],
    );
  }
}

/// Pulses a ring around [child] a few times after it appears.
class _Pulse extends StatefulWidget {
  const _Pulse({super.key, required this.child, required this.color});

  final Widget child;
  final Color color;

  @override
  State<_Pulse> createState() => _PulseState();
}

class _PulseState extends State<_Pulse> with SingleTickerProviderStateMixin {
  late final _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1100),
  );

  @override
  void initState() {
    super.initState();
    unawaited(_run());
  }

  Future<void> _run() async {
    for (var i = 0; i < 3 && mounted; i++) {
      await _controller.forward(from: 0).orCancel.catchError((_) {});
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Stack(
    clipBehavior: Clip.none,
    alignment: Alignment.center,
    children: [
      IgnorePointer(
        child: AnimatedBuilder(
          animation: _controller,
          builder: (context, _) {
            final t = _controller.value;
            if (t == 0 || _controller.isCompleted && t == 1) {
              return const SizedBox.shrink();
            }
            final size = 30 + 50 * t;
            return Container(
              width: size,
              height: size,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                border: Border.all(
                  color: widget.color.withValues(alpha: 1 - t),
                  width: 3,
                ),
              ),
            );
          },
        ),
      ),
      widget.child,
    ],
  );
}

/// A blue position dot whose halo breathes slowly, like a GPS fix.
class _LocationDot extends StatefulWidget {
  const _LocationDot();

  @override
  State<_LocationDot> createState() => _LocationDotState();
}

class _LocationDotState extends State<_LocationDot>
    with SingleTickerProviderStateMixin {
  late final _halo = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 2000),
  )..repeat();

  @override
  void dispose() {
    _halo.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Stack(
    alignment: Alignment.center,
    clipBehavior: Clip.none,
    children: [
      AnimatedBuilder(
        animation: _halo,
        builder: (context, _) => Container(
          width: 18 + 26 * _halo.value,
          height: 18 + 26 * _halo.value,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            color: const Color(
              0xFF2F7FE0,
            ).withValues(alpha: 0.35 * (1 - _halo.value)),
          ),
        ),
      ),
      Container(
        width: 18,
        height: 18,
        decoration: BoxDecoration(
          color: const Color(0xFF2F7FE0),
          shape: BoxShape.circle,
          border: Border.all(color: Colors.white, width: 3),
          boxShadow: const [BoxShadow(color: Color(0x66000000), blurRadius: 4)],
        ),
      ),
    ],
  );
}

/// A map key row: a feature to show, its name, and its swatch colours.
typedef _LegendEntry = (MapFeature, String, Color, Color);
