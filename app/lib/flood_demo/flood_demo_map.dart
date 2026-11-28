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
  late final _routeBounds = LngLatBounds.fromPoints([
    for (final route in [_scenario.initial.route, _scenario.closure.route])
      for (final point in _geometry<LineString>(
        route,
      ).geometry!.chain.positions)
        Geographic(lon: point.x, lat: point.y),
  ]);
  late List<Layer> _layers = _scenarioLayers();

  /// Basemaps that failed to open in this session.
  final _failed = <_MapMode>{};

  /// Basemaps saved on the device for offline use.
  final _offline = <_MapMode>{};
  _MapMode? _downloading;
  bool _downloadFailed = false;
  double? _progress;
  Timer? _styleTimeout;
  double _attributionBottom = 0;

  FloodScenario get _scenario => widget.scenario;

  String? _url(_MapMode mode) => switch (mode) {
    _MapMode.map => _scenario.basemapStyleUrl,
    _MapMode.satellite => _scenario.satelliteStyleUrl,
  };

  String? _attribution(_MapMode mode) => switch (mode) {
    _MapMode.map => _scenario.basemapAttribution,
    _MapMode.satellite => _scenario.satelliteAttribution,
  };

  String _name(_MapMode mode) => switch (mode) {
    _MapMode.map => 'road map',
    _MapMode.satellite => 'satellite',
  };

  Iterable<_MapMode> get _downloadable =>
      _MapMode.values.where((mode) => _url(mode) != null);

  String _regionKey(String url) => jsonEncode([
    _scenario.id,
    url,
    _scenario.bounds,
    _scenario.minZoom,
    _scenario.maxZoom,
  ]);
  String _preferenceKey(String url) => 'offline-map:${_regionKey(url)}';

  LngLatBounds get _bounds => LngLatBounds(
    longitudeWest: _scenario.bounds[0],
    latitudeSouth: _scenario.bounds[1],
    longitudeEast: _scenario.bounds[2],
    latitudeNorth: _scenario.bounds[3],
  );

  bool get _showingSchematic => _style == _schematicStyle;
  bool get _openingStyle => !_showingSchematic && !_styleReady;
  bool get _allOffline => _downloadable.every(_offline.contains);

  @override
  void initState() {
    super.initState();
    _style = _styleFor(_MapMode.map);
    unawaited(_checkRegions());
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
      Duration(seconds: _offline.contains(mode) ? 12 : 8),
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
    }
  }

  /// Saves every configured basemap that is not yet on the device.
  Future<void> _downloadAll() async {
    if (!_scenario.basemapDownloadEnabled || _downloading != null) return;
    final pixelDensity = MediaQuery.devicePixelRatioOf(context);
    setState(() => _downloadFailed = false);
    for (final mode in _downloadable.where((m) => !_offline.contains(m))) {
      var saved = await _download(mode, pixelDensity);
      if (!saved && mounted) {
        // Tile servers can briefly refuse bursts; try once more after a pause.
        await Future<void>.delayed(const Duration(seconds: 5));
        if (mounted) saved = await _download(mode, pixelDensity);
      }
      if (!mounted) return;
      if (!saved) {
        setState(() => _downloadFailed = true);
        return;
      }
    }
    if (_failed.isNotEmpty) _retry();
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
            minZoom: _scenario.minZoom,
            maxZoom: _scenario.maxZoom,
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

  static const _closureLabelWidth = 140.0;

  Marker _marker(ScenarioFeature feature) {
    final coordinates = _geometry<Point>(feature).geometry!.position;
    final (icon, color) = switch (feature.kind) {
      'refuge' => (Icons.home_rounded, _ink),
      'closure' => (Icons.block_rounded, _rust),
      _ => (Icons.radio_button_checked, const Color(0xFF4A4A4A)),
    };
    final button = IconButton(
      tooltip: feature.label,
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
    final point = Geographic(lon: coordinates.x, lat: coordinates.y);
    if (feature.kind != 'closure') {
      return Marker(point: point, size: const Size.square(44), child: button);
    }
    // Keep the symbol centred on the bridge and the label to its right.
    const width = 44 + _closureLabelWidth;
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
                    border: Border.all(color: _rust),
                    borderRadius: BorderRadius.circular(6),
                  ),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 6,
                      vertical: 2,
                    ),
                    child: Text(
                      'Simulated closure',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      textScaler: MediaQuery.textScalerOf(
                        context,
                      ).clamp(maxScaleFactor: 1.3),
                      style: const TextStyle(
                        color: Color(0xFFF4B4A9),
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
    final downloading = _downloading;
    if (downloading != null) {
      final percent = _progress == null
          ? ''
          : ' ${(_progress! * 100).round()}%';
      return (Icons.downloading, 'Saving ${_name(downloading)}$percent');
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
    if (_downloadFailed) return (Icons.error_outline, 'Download failed');
    if (_offline.isNotEmpty && _allOffline) {
      return (Icons.offline_pin_outlined, 'Offline maps ready');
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
    final idle = _downloading == null && !_openingStyle;
    final canDownload =
        idle && _scenario.basemapDownloadEnabled && !_allOffline;
    return Semantics(
      liveRegion: true,
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 32),
        child: Row(
          children: [
            Icon(icon, size: 14, color: style?.color),
            const SizedBox(width: 6),
            Expanded(
              child: Text(
                text[0].toUpperCase() + text.substring(1),
                style: style,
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
            else if (canDownload)
              _compactAction(
                Icons.download_rounded,
                _downloadFailed ? 'Retry' : 'Download',
                _downloadAll,
              )
            else if (idle && _failed.isNotEmpty)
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

  Widget _credits(BuildContext context) {
    final parts = [
      if (!_showingSchematic) ?_attribution(_mode),
      if (widget.stage.features.any((f) => f.kind == 'flood'))
        ?_scenario.dataAttribution,
    ];
    if (parts.isEmpty) return const SizedBox.shrink();
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
      decoration: BoxDecoration(
        color: const Color(0xA60A0A0A),
        borderRadius: BorderRadius.circular(4),
      ),
      child: Text(
        parts.join(' · '),
        textAlign: TextAlign.right,
        textScaler: MediaQuery.textScalerOf(context).clamp(maxScaleFactor: 1.2),
        style: const TextStyle(
          fontSize: 9,
          height: 1.25,
          color: Color(0xE6F2F2F2),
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
    final controller = _controller;
    if (!_fitInitialCamera || controller == null || _openingStyle) return;
    final top = safe.top + header.height + 16;
    final padding = sideBySide
        ? EdgeInsets.fromLTRB(
            safe.left + sideWidth + 24,
            safe.top + 16,
            safe.right + sideWidth + 24,
            bottom + 24,
          )
        : EdgeInsets.fromLTRB(24, top, 24, bottom + 28);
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
        color: const Color(0x662265A4),
        outlineColor: const Color(0xFF4D8FD1),
      ),
      PolylineLayer(
        polylines: features
            .where(
              (feature) =>
                  feature.kind == 'route' && feature != widget.stage.route,
            )
            .map(_geometry<LineString>)
            .toList(),
        color: const Color(0xFF8A8A8A),
        width: 2,
        dashArray: const [2, 3],
      ),
      PolylineLayer(
        polylines: [activeRoute],
        color: const Color(0xFFFFFFFF),
        width: 9,
      ),
      PolylineLayer(polylines: [activeRoute], color: _ink, width: 5),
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
          child: KeyedSubtree(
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
