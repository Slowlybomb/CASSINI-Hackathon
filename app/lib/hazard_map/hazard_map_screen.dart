import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:path_provider/path_provider.dart';

import '../data/geo.dart';
import '../data/local_store.dart';
import '../data/map_feature.dart';
import '../data/region_config.dart';
import '../data/server_discovery.dart';
import '../data/sync_controller.dart';
import 'feature_details.dart';
import 'hazard_map.dart';
import 'how_it_works.dart';
import 'recent_changes.dart';

/// The app's main screen: refuges and incidents from the SAOL server on an
/// offline-capable map.
class HazardMapScreen extends StatefulWidget {
  const HazardMapScreen({super.key});

  @override
  State<HazardMapScreen> createState() => _HazardMapScreenState();
}

class _HazardMapScreenState extends State<HazardMapScreen> {
  late final Future<void> _ready = _start();
  RegionConfig? _region;
  SyncController? _sync;
  StreamSubscription<Arrival>? _arrivals;
  StreamSubscription<List<ConnectivityResult>>? _connectivity;
  bool _online = true;
  bool _onWifi = false;

  /// Features to draw, rebuilt only when the data changes so the map does
  /// not redraw every layer on each frame.
  LocalSnapshot? _drawn;
  List<MapFeature> _visible = const [];

  /// Markers and hazards. The active route is drawn separately.
  List<MapFeature> _drawnFeatures = const [];

  /// The user's position. Simulated from the region settings until the app
  /// uses GPS.
  MapFeature? _location;
  _Safety? _safety;
  MapFeature? _activeRoute;
  MapFeature? _suggestedRefuge;
  int _routeFocusRequest = 0;

  Arrival? _banner;
  Set<String> _highlighted = const {};
  Timer? _bannerTimer;
  Timer? _highlightTimer;

  Future<void> _start() async {
    final region = await RegionConfig.load();
    final support = await getApplicationSupportDirectory();
    final sync = SyncController(
      store: LocalStore(Directory('${support.path}/saol')),
      findServer: const ServerDiscovery().find,
    );
    final connectivity = Connectivity();
    try {
      final results = await connectivity.checkConnectivity();
      _online = _isOnline(results);
      _onWifi = results.contains(ConnectivityResult.wifi);
    } catch (error) {
      debugPrint('Could not read connectivity: $error');
    }
    sync.setOnline(_online);
    _connectivity = connectivity.onConnectivityChanged.listen((results) {
      final online = _isOnline(results);
      final onWifi = results.contains(ConnectivityResult.wifi);
      if (!mounted || (online == _online && onWifi == _onWifi)) return;
      setState(() {
        _online = online;
        _onWifi = onWifi;
      });
      sync.setOnline(online);
    });
    sync.addListener(_onSync);
    _arrivals = sync.arrivals.listen(_onArrival);
    _region = region;
    if (region.simulatedLocation case (final lon, final lat)) {
      final place = region.simulatedLocationLabel;
      _location = MapFeature.fromJson({
        'type': 'Feature',
        'id': 'saol-my-location',
        'geometry': {
          'type': 'Point',
          'coordinates': [lon, lat],
        },
        'properties': {
          'kind': 'location',
          'label': place == null ? 'Your location' : 'Your location · $place',
          'source':
              'Simulated position from the app settings, not the phone GPS',
          'simulated': true,
        },
      });
    }
    _drawnFeatures = [?_location];
    _sync = sync;
    await sync.start();
  }

  static bool _isOnline(List<ConnectivityResult> results) =>
      results.isNotEmpty && !results.contains(ConnectivityResult.none);

  void _onSync() {
    final snapshot = _sync!.snapshot;
    if (!identical(snapshot, _drawn)) {
      _drawn = snapshot;
      final floods = <MapFeature>[];
      _visible = List.unmodifiable([
        for (final feature in snapshot.visible)
          if (feature.kind != 'flood' || _includeFlood(feature, floods))
            feature,
      ]);
      if (_banner?.features.any((f) => !snapshot.features.containsKey(f.id)) ??
          false) {
        _banner = null;
      }
      final start = _visible.where((f) => f.kind == 'start').firstOrNull;
      _safety = _Safety.of(start ?? _location, _visible);
      _activeRoute = _visible.where((f) {
        final refuge = snapshot.features[f.refugeId];
        return f.kind == 'route' && refuge != null && _isOpenRefuge(refuge);
      }).firstOrNull;
      _suggestedRefuge =
          snapshot.features[_activeRoute?.refugeId] ?? _safety?.refuge;
      _drawnFeatures = List.unmodifiable([
        ..._visible.where((f) => f.kind != 'route'),
        if (start == null) ?_location,
      ]);
    }
    if (mounted) setState(() {});
  }

  // The historical outline can arrive both as a server import and with the exercise.
  bool _includeFlood(MapFeature flood, List<MapFeature> floods) {
    if (floods.any(
      (other) =>
          other.source == flood.source &&
          other.observedAt == flood.observedAt &&
          jsonEncode(other.geoJson['geometry']) ==
              jsonEncode(flood.geoJson['geometry']),
    )) {
      return false;
    }
    floods.add(flood);
    return true;
  }

  void _onArrival(Arrival arrival) {
    if (!mounted) return;
    final features = _byImportance(arrival.features);
    if (features.isEmpty) return;
    unawaited(HapticFeedback.heavyImpact());
    _bannerTimer?.cancel();
    _highlightTimer?.cancel();
    setState(() {
      _banner = Arrival(features);
      _highlighted = {for (final f in features) f.id};
    });
    _bannerTimer = Timer(const Duration(seconds: 8), () {
      if (mounted) setState(() => _banner = null);
    });
    _highlightTimer = Timer(const Duration(seconds: 30), () {
      if (mounted) setState(() => _highlighted = const {});
    });
  }

  @override
  void dispose() {
    _bannerTimer?.cancel();
    _highlightTimer?.cancel();
    unawaited(_arrivals?.cancel());
    unawaited(_connectivity?.cancel());
    _sync?.removeListener(_onSync);
    _sync?.dispose();
    super.dispose();
  }

  void _showDetails(List<MapFeature> features, {String? title}) =>
      showFeatureDetails(
        context,
        features,
        now: DateTime.now().toUtc(),
        title: title,
      );

  /// Hazards first, then refuges.
  List<MapFeature> _byImportance(Iterable<MapFeature> features) => [
    for (final kind in const [
      'closure',
      'incident',
      'flood',
      'refuge',
      'route',
    ])
      ...(features.where((f) => f.kind == kind).toList()..sort((a, b) {
        final aTime = (a.updatedAt ?? a.observedAt)?.millisecondsSinceEpoch;
        final bTime = (b.updatedAt ?? b.observedAt)?.millisecondsSinceEpoch;
        return (bTime ?? -1).compareTo(aTime ?? -1);
      })),
  ];

  /// The connection state as a dot colour and a few words.
  (Color, String) _status(SyncController sync) {
    final synced = sync.snapshot.syncedAt;
    final last = synced == null ? null : formatUtc(context, synced);
    const live = Color(0xFFF2F2F2);
    const idle = Color(0xFF8A8A8A);
    const problem = Color(0xFFE0705F);
    if (!_online) {
      return (
        live,
        last == null ? 'Offline' : 'Offline · last synced at $last',
      );
    }
    return switch (sync.state) {
      _ when sync.live => (live, 'Live updates'),
      SyncState.searching || SyncState.notConfigured => (
        idle,
        last == null
            ? 'Looking for the server…'
            : 'Reconnecting · data from $last',
      ),
      SyncState.syncing when last == null => (idle, 'Connecting…'),
      SyncState.failed => (
        problem,
        last == null
            ? 'Server not reachable'
            : 'Reconnecting · data from $last',
      ),
      _ => (live, 'Connected · checked $last'),
    };
  }

  Widget _statusLine(SyncController sync) {
    final (color, text) = _status(sync);
    final theme = Theme.of(context);
    return Row(
      children: [
        _StatusDot(color: color, pulsing: sync.live && _online),
        const SizedBox(width: 6),
        Flexible(
          child: Text(
            text,
            maxLines: _online ? 1 : 2,
            overflow: TextOverflow.ellipsis,
            style: theme.textTheme.bodySmall?.copyWith(
              color: _online
                  ? theme.colorScheme.onSurfaceVariant
                  : theme.colorScheme.onSurface,
              fontWeight: _online ? null : FontWeight.w700,
            ),
          ),
        ),
      ],
    );
  }

  Widget _reportBanner(Arrival arrival) {
    final first = arrival.features.first;
    final more = arrival.features.length - 1;
    final hazard = const ['closure', 'incident', 'flood'].contains(first.kind);
    final theme = Theme.of(context);
    final kind = switch (first.kind) {
      'refuge' => 'Refuge ${first.status ?? 'open'}',
      'flood' => 'Flood area',
      'route' => 'Suggested route',
      _ when first.resolved => '${first.typeLabel ?? 'Incident'} resolved',
      _ => first.typeLabel ?? 'Incident',
    };
    return Semantics(
      liveRegion: true,
      child: Material(
        color: const Color(0xF20E0E0E),
        borderRadius: BorderRadius.circular(12),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: () => _showDetails(arrival.features, title: 'New update'),
          child: Container(
            decoration: BoxDecoration(
              border: Border(
                left: BorderSide(
                  color: hazard
                      ? const Color(0xFFAE3327)
                      : const Color(0xFFF2F2F2),
                  width: 4,
                ),
              ),
            ),
            padding: const EdgeInsets.fromLTRB(10, 8, 12, 8),
            child: Row(
              children: [
                Icon(
                  hazard
                      ? Icons.warning_amber_rounded
                      : first.kind == 'route'
                      ? Icons.route
                      : Icons.home_rounded,
                  color: hazard
                      ? const Color(0xFFF4B4A9)
                      : const Color(0xFFF2F2F2),
                  size: 22,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'New update · $kind',
                        style: theme.textTheme.bodyMedium?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      Text(first.label, style: theme.textTheme.bodySmall),
                      Text(
                        [
                          first.simulated == true
                              ? 'Simulated'
                              : 'From the SAOL server',
                          if (more > 0)
                            '$more more change${more == 1 ? '' : 's'}',
                        ].join(' · '),
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: theme.colorScheme.onSurfaceVariant,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _refugeAction(MapFeature refuge, SyncController sync) {
    final theme = Theme.of(context);
    final route = _activeRoute;
    final current =
        sync.online &&
        (sync.state == SyncState.synced ||
            (sync.state == SyncState.syncing && sync.live));
    final distance = route?.distanceM;
    final straightLineDistance = _safety?.refuge?.id == refuge.id
        ? _safety?.refugeMetres
        : null;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(refuge.label, style: theme.textTheme.titleMedium),
        Text(
          [
            if (refuge.simulated == true || route?.simulated == true)
              'Simulated',
            if (current) 'Open',
            if (!current) 'Last reported open',
            if (distance != null)
              routeLength(distance)
            else if (straightLineDistance != null)
              '${formatDistance(straightLineDistance)} straight line',
          ].join(' · '),
          style: theme.textTheme.bodySmall,
        ),
        if (route?.description case final description?)
          Text(description, style: theme.textTheme.bodySmall),
        const SizedBox(height: 4),
        if (route != null)
          FilledButton.icon(
            style: FilledButton.styleFrom(minimumSize: const Size(0, 44)),
            onPressed: () => setState(() => _routeFocusRequest++),
            icon: const Icon(Icons.route, size: 18),
            label: Text(current ? 'Show route' : 'Show saved route'),
          )
        else
          TextButton(
            style: TextButton.styleFrom(minimumSize: const Size(0, 44)),
            onPressed: () => _showDetails([refuge]),
            child: const Text('Refuge details'),
          ),
      ],
    );
  }

  Widget _panel(SyncController sync) {
    final theme = Theme.of(context);
    final textTheme = theme.textTheme;
    final muted = textTheme.bodySmall?.copyWith(
      color: theme.colorScheme.onSurfaceVariant,
    );
    final strong = textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w600);
    int count(bool Function(MapFeature) test) => _visible.where(test).length;
    final open = count(_isOpenRefuge);
    final incidents = count((f) => f.kind == 'closure' || f.kind == 'incident');
    final floods = count((f) => f.kind == 'flood');
    String plural(int n, String word) => '$n $word${n == 1 ? '' : 's'}';

    final (String heading, String line, String? note) = switch (null) {
      _ when _visible.isNotEmpty => (
        'Refuges and hazards',
        [
          plural(open, 'open refuge'),
          plural(incidents, 'incident'),
          if (floods > 0) plural(floods, 'flood area'),
        ].join(' · '),
        null,
      ),
      _ when sync.snapshot.syncedAt != null => (
        'Refuges and hazards',
        'Nothing reported yet',
        'Refuges and hazards appear here as soon as authorities publish them.',
      ),
      _ when !_online => (
        'Waiting for data',
        'No data saved on this phone',
        'Connect to the emergency Wi-Fi to download refuges and hazards.',
      ),
      _ => (
        'Waiting for data',
        'Connecting to emergency services…',
        'Stay on the emergency Wi-Fi. This happens automatically.',
      ),
    };

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (_suggestedRefuge case final refuge?)
          _refugeAction(refuge, sync)
        else if (_visible.isNotEmpty && open == 0)
          Text('No open refuge reported', style: textTheme.titleMedium),
        if (_safety case _Safety(
          :final flood?,
          :final floodMetres?,
        ) when floodMetres <= _Safety.warnWithin)
          TextButton.icon(
            style: TextButton.styleFrom(
              minimumSize: const Size(0, 44),
              foregroundColor: const Color(0xFFF4B4A9),
              alignment: Alignment.centerLeft,
            ),
            onPressed: () => _showDetails([flood]),
            icon: const Icon(Icons.warning_amber_rounded, size: 16),
            label: Text(
              floodMetres == 0
                  ? 'Location is inside the mapped flood area'
                  : 'Mapped flood area · ${formatDistance(floodMetres)} away',
            ),
          ),
        Semantics(
          liveRegion: true,
          child: Row(
            children: [
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 4),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (_visible.isEmpty) Text(heading, style: muted),
                      Text(line, style: strong),
                      if (note != null) Text(note, style: muted),
                    ],
                  ),
                ),
              ),
              if (_visible.isNotEmpty)
                IconButton(
                  tooltip: 'Refuge and hazard details',
                  onPressed: () => _showDetails(
                    _byImportance(_visible),
                    title: 'Refuges and hazards',
                  ),
                  icon: const Icon(Icons.info_outline),
                ),
            ],
          ),
        ),
        if (_visible.isNotEmpty) ...[
          const SizedBox(height: 6),
          Padding(
            padding: const EdgeInsets.only(right: 4),
            child: RecentChanges(
              features: _visible,
              highlighted: _highlighted,
              onSelect: (feature) => _showDetails([feature]),
            ),
          ),
        ],
        const SizedBox(height: 6),
        Text(
          'Follow official emergency instructions.',
          style: muted?.copyWith(fontSize: 11),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    body: FutureBuilder<void>(
      future: _ready,
      builder: (context, snapshot) {
        final region = _region;
        final sync = _sync;
        if (snapshot.connectionState != ConnectionState.done ||
            region == null ||
            sync == null) {
          return Center(
            child: snapshot.hasError
                ? const Text('Could not open the map settings.')
                : const CircularProgressIndicator(
                    semanticsLabel: 'Opening map',
                  ),
          );
        }
        final textTheme = Theme.of(context).textTheme;
        return HazardMap(
          region: region,
          features: _drawnFeatures,
          activeRoute: _activeRoute,
          routeFocusRequest: _routeFocusRequest,
          online: _online,
          onWifi: _onWifi,
          highlighted: _highlighted,
          onFeatureSelected: (feature) => _showDetails([feature]),
          onHowItWorks: () => showHowItWorks(
            context,
            connected: sync.state == SyncState.synced,
            live: sync.live,
          ),
          banner: _banner == null ? null : _reportBanner(_banner!),
          header: Semantics(
            liveRegion: true,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(region.name, style: textTheme.titleMedium),
                const SizedBox(height: 2),
                _statusLine(sync),
              ],
            ),
          ),
          routePanel: _panel(sync),
        );
      },
    ),
  );
}

/// A small dot showing the connection; it glows while updates are live.
class _StatusDot extends StatefulWidget {
  const _StatusDot({required this.color, required this.pulsing});

  final Color color;
  final bool pulsing;

  @override
  State<_StatusDot> createState() => _StatusDotState();
}

class _StatusDotState extends State<_StatusDot>
    with SingleTickerProviderStateMixin {
  late final AnimationController _glow = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1600),
  );

  @override
  void initState() {
    super.initState();
    if (widget.pulsing) _glow.repeat(reverse: true);
  }

  @override
  void didUpdateWidget(covariant _StatusDot oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.pulsing && !_glow.isAnimating) {
      _glow.repeat(reverse: true);
    } else if (!widget.pulsing && _glow.isAnimating) {
      _glow.stop();
      _glow.value = 0;
    }
  }

  @override
  void dispose() {
    _glow.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
    animation: _glow,
    builder: (context, _) => Container(
      width: 8,
      height: 8,
      decoration: BoxDecoration(
        color: widget.color,
        shape: BoxShape.circle,
        boxShadow: [
          BoxShadow(
            color: widget.color.withValues(alpha: 0.6 * _glow.value),
            blurRadius: 6,
            spreadRadius: 1.5 * _glow.value,
          ),
        ],
      ),
    ),
  );
}

bool _isOpenRefuge(MapFeature feature) =>
    feature.kind == 'refuge' &&
    (feature.status == null || feature.status == 'open');

/// What matters most to a person at a known position: how close a mapped flood area is
/// and which open refuge is nearest, in straight-line distance.
class _Safety {
  const _Safety({this.refuge, this.refugeMetres, this.flood, this.floodMetres});

  /// Show the flood warning when water is this close, in metres.
  static const warnWithin = 500.0;

  final MapFeature? refuge;
  final double? refugeMetres;
  final MapFeature? flood;

  /// 0 inside a flood area; null when no flood areas are known.
  final double? floodMetres;

  static _Safety? of(MapFeature? location, List<MapFeature> features) {
    if (location == null) return null;
    final coordinates =
        (location.geoJson['geometry'] as Map<String, dynamic>)['coordinates']
            as List<dynamic>;
    final here = (
      (coordinates[0] as num).toDouble(),
      (coordinates[1] as num).toDouble(),
    );
    LonLat point(MapFeature f) {
      final c =
          (f.geoJson['geometry'] as Map<String, dynamic>)['coordinates']
              as List<dynamic>;
      return ((c[0] as num).toDouble(), (c[1] as num).toDouble());
    }

    MapFeature? refuge;
    double? refugeMetres;
    for (final f in features.where(_isOpenRefuge)) {
      final metres = distanceMetres(here, point(f));
      if (refugeMetres == null || metres < refugeMetres) {
        refuge = f;
        refugeMetres = metres;
      }
    }
    MapFeature? flood;
    double? floodMetres;
    for (final f in features.where((f) => f.kind == 'flood')) {
      final metres = distanceToPolygons(
        polygonsOf(f.geoJson['geometry'] as Map<String, dynamic>),
        here,
      );
      if (floodMetres == null || metres < floodMetres) {
        flood = f;
        floodMetres = metres;
      }
    }
    return _Safety(
      refuge: refuge,
      refugeMetres: refugeMetres,
      flood: flood,
      floodMetres: floodMetres,
    );
  }
}
