import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:isolate';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:path_provider/path_provider.dart';

import '../data/geo.dart';
import '../data/local_store.dart';
import '../data/road_router.dart';
import '../data/saol_api.dart';
import '../data/map_feature.dart';
import '../data/region_config.dart';
import '../data/server_discovery.dart';
import '../data/sync_controller.dart';
import 'feature_details.dart';
import 'hazard_map.dart';
import 'how_it_works.dart';
import 'incoming_call_screen.dart';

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
  StreamSubscription<IncomingCall>? _calls;
  bool _callShowing = false;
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
  int _routeFocusRequest = 0;

  /// Roads for routing on the phone; null until loaded or if missing.
  RoadGraph? _roads;

  /// Open refuges, nearest first, shown in the carousel.
  List<MapFeature> _places = const [];
  String? _selectedRefugeId;
  final _carousel = PageController(viewportFraction: 0.9);

  /// Routes found on the phone, by refuge ID. Each is kept until the hazards,
  /// the start, or the refuge change, so polling does not recalculate them.
  final _routes = <String, _RouteState>{};
  String _hazardKey = '';

  /// Routes published by the server (an exercise), by refuge ID.
  Map<String, MapFeature> _serverRoutes = const {};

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
    _calls = sync.calls.listen(_onCall);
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
          'source': 'Position set in the app settings',
        },
      });
    }
    _drawnFeatures = [?_location];
    try {
      final source = await rootBundle.loadString(RoadGraph.assetPath);
      _roads = await _parseRoadsInBackground(source);
    } catch (error) {
      debugPrint('Routing is unavailable: $error');
    }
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
          if (_inRegion(feature) &&
              (feature.kind != 'flood' ||
                  feature.estimated ||
                  _includeFlood(feature, floods)))
            feature,
      ]);
      if (_banner?.features.any((f) => !snapshot.features.containsKey(f.id)) ??
          false) {
        _banner = null;
      }
      final start = _visible.where((f) => f.kind == 'start').firstOrNull;
      final from = start ?? _location;
      _safety = _Safety.of(from, _visible);
      _serverRoutes = {
        for (final f in _visible)
          if (f.kind == 'route' &&
              f.refugeId != null &&
              snapshot.features[f.refugeId!] != null &&
              _isOpenRefuge(snapshot.features[f.refugeId!]!))
            f.refugeId!: f,
      };
      final here = from == null ? null : _pointOf(from);
      _places = [..._visible.where(_isOpenRefuge)]
        ..sort(
          (a, b) => here == null
              ? a.label.compareTo(b.label)
              : distanceMetres(
                  here,
                  _pointOf(a),
                ).compareTo(distanceMetres(here, _pointOf(b))),
        );
      _hazardKey = [
        if (here != null) '${here.$1},${here.$2}',
        for (final f in _visible)
          if (_isHazard(f)) '${f.id}@${f.updatedAt?.toIso8601String()}',
      ].join('|');
      // Keep the chosen refuge if it is still open, otherwise the nearest.
      final previous = _selectedRefugeId;
      if (!_places.any((f) => f.id == previous)) {
        _selectedRefugeId = _places.firstOrNull?.id;
        _routes.clear();
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (_carousel.hasClients) _carousel.jumpToPage(0);
        });
      }
      if (_selectedPlace case final refuge?) {
        unawaited(_ensureRoute(refuge, focus: previous == null));
      }
      _activeRoute = _routeFor(_selectedRefugeId);
      _drawnFeatures = List.unmodifiable([
        ..._visible.where((f) => f.kind != 'route'),
        if (start == null) ?_location,
      ]);
    }
    if (mounted) setState(() {});
  }

  /// What routes avoid: closures, incidents, flood areas, and burnt land or
  /// the fire forecast (a fire can still be spreading there).
  static bool _isHazard(MapFeature f) =>
      const ['closure', 'incident', 'flood', 'fire'].contains(f.kind);

  bool _inRegion(MapFeature feature) =>
      !feature.estimated ||
      feature.regionId == null ||
      feature.regionId == _region?.regionId;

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
    final features = _byImportance(arrival.features.where(_inRegion));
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

  /// Rings for a simulated call from the dashboard; one call at a time.
  Future<void> _onCall(IncomingCall call) async {
    if (!mounted || _callShowing) return;
    _callShowing = true;
    try {
      await IncomingCallScreen.show(context, call);
    } finally {
      _callShowing = false;
    }
  }

  @override
  void dispose() {
    _carousel.dispose();
    _bannerTimer?.cancel();
    _highlightTimer?.cancel();
    unawaited(_arrivals?.cancel());
    unawaited(_calls?.cancel());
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
        onRoute: _canRoute ? (refuge) => _selectPlace(refuge) : null,
      );

  /// The point routes start from: an exercise start point, else the user.
  MapFeature? get _routeStart =>
      _visible.where((f) => f.kind == 'start').firstOrNull ?? _location;

  bool get _canRoute => _roads != null && _routeStart != null;

  static LonLat _pointOf(MapFeature feature) {
    final c =
        (feature.geoJson['geometry'] as Map<String, dynamic>)['coordinates']
            as List<dynamic>;
    return ((c[0] as num).toDouble(), (c[1] as num).toDouble());
  }

  MapFeature? get _selectedPlace =>
      _places.where((f) => f.id == _selectedRefugeId).firstOrNull;

  /// The route to show for a refuge: one found on the phone, else one the
  /// server published.
  MapFeature? _routeFor(String? refugeId) => refugeId == null
      ? null
      : _routes[refugeId]?.route ?? _serverRoutes[refugeId];

  /// Selects a refuge, scrolls the carousel to it, and shows its route.
  void _selectPlace(MapFeature refuge, {bool scroll = true}) {
    final index = _places.indexWhere((f) => f.id == refuge.id);
    if (index < 0) return;
    setState(() {
      _selectedRefugeId = refuge.id;
      _activeRoute = _routeFor(refuge.id);
      if (_activeRoute != null) _routeFocusRequest++;
    });
    if (scroll && _carousel.hasClients && _carousel.page?.round() != index) {
      unawaited(
        _carousel.animateToPage(
          index,
          duration: const Duration(milliseconds: 300),
          curve: Curves.easeOut,
        ),
      );
    }
    unawaited(_ensureRoute(refuge, focus: true));
  }

  /// Finds a route to [refuge] in the background unless an up-to-date one
  /// is already known. The previous route stays visible meanwhile.
  Future<void> _ensureRoute(MapFeature refuge, {bool focus = false}) async {
    final roads = _roads;
    final start = _routeStart;
    if (roads == null || start == null) return;
    final key = '$_hazardKey|${refuge.id}@${refuge.updatedAt}';
    final known = _routes[refuge.id];
    if (known != null && known.key == key) return;
    _routes[refuge.id] = _RouteState(key, known?.route, pending: true);
    final from = _pointOf(start);
    final to = _pointOf(refuge);
    final hazards = [
      for (final f in _visible)
        if (_isHazard(f)) f,
    ];
    if (mounted) setState(() {});
    RoadRoute? found;
    try {
      found = await _routeInBackground(roads, from, to, hazards);
    } catch (error) {
      debugPrint('Route search failed: $error');
    }
    // Ignore a result that newer data has already replaced.
    if (!mounted || _routes[refuge.id]?.key != key) return;
    final route = found == null ? null : _routeFeature(found, refuge);
    setState(() {
      _routes[refuge.id] = _RouteState(key, route);
      if (_selectedRefugeId == refuge.id) {
        _activeRoute = _routeFor(refuge.id);
        if (focus && route != null) _routeFocusRequest++;
      }
    });
  }

  MapFeature _routeFeature(RoadRoute found, MapFeature refuge) =>
      MapFeature.fromJson({
        'type': 'Feature',
        'id': 'saol-route-${refuge.id}',
        'geometry': {
          'type': 'LineString',
          'coordinates': [
            for (final (lon, lat) in found.positions) [lon, lat],
          ],
        },
        'properties': {
          'kind': 'route',
          'label': found.hazardMetres > 0
              ? 'Route to ${refuge.label}'
              : 'Safe route to ${refuge.label}',
          if (found.hazardMetres > 0)
            'description':
                'No fully safe route: this way crosses about '
                '${formatDistance(found.hazardMetres)} of mapped flood water, '
                'the least of any route. Take care and follow official '
                'instructions.',
          'source':
              'Calculated on this phone from OpenStreetMap roads, avoiding '
              'reported closures, incidents and flood areas',
          'estimated': true,
          'observedAt': DateTime.now().toUtc().toIso8601String(),
          'distanceM': found.metres,
          'refugeId': refuge.id,
          // Only shown when the basemap credit does not already say it.
          'attribution': '© OpenStreetMap contributors',
        },
      });

  /// Hazards first, then refuges.
  List<MapFeature> _byImportance(Iterable<MapFeature> features) => [
    for (final kind in const [
      'closure',
      'incident',
      'flood',
      'fire',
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
    final hazard = const [
      'closure',
      'incident',
      'flood',
      'fire',
    ].contains(first.kind);
    final theme = Theme.of(context);
    final kind = switch (first.kind) {
      'refuge' => 'Refuge ${first.status ?? 'open'}',
      _ when first.estimated => 'Model estimate',
      'flood' => 'Flood area',
      'fire' => 'Burned area',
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

  /// Open refuges as swipeable cards, nearest first. The card in view is the
  /// selected refuge; its route is drawn on the map.
  Widget _placesCarousel(SyncController sync) {
    final scale = MediaQuery.textScalerOf(context).scale(1).clamp(1.0, 1.4);
    return SizedBox(
      height: 150 * scale,
      child: PageView.builder(
        controller: _carousel,
        padEnds: false,
        itemCount: _places.length,
        onPageChanged: (index) => _selectPlace(_places[index], scroll: false),
        itemBuilder: (context, index) =>
            _placeCard(_places[index], index, sync),
      ),
    );
  }

  Widget _placeCard(MapFeature refuge, int index, SyncController sync) {
    final theme = Theme.of(context);
    final small = theme.textTheme.bodySmall;
    final muted = small?.copyWith(color: theme.colorScheme.onSurfaceVariant);
    const warning = Color(0xFFF4B4A9);
    final selected = refuge.id == _selectedRefugeId;
    final state = _routes[refuge.id];
    final route = _routeFor(refuge.id);
    final current =
        sync.online &&
        (sync.state == SyncState.synced ||
            (sync.state == SyncState.syncing && sync.live));
    final start = _routeStart;
    final straight = start == null
        ? null
        : distanceMetres(_pointOf(start), _pointOf(refuge));
    final wet = route?.description != null && route?.estimated == true;

    final Widget routeLine = switch (null) {
      _ when route?.distanceM != null => Text(
        routeLength(route!.distanceM!),
        style: small?.copyWith(fontWeight: FontWeight.w600),
      ),
      _ when state?.pending ?? false => Row(
        children: [
          const SizedBox.square(
            dimension: 12,
            child: CircularProgressIndicator(strokeWidth: 1.5),
          ),
          const SizedBox(width: 8),
          Text('Finding a safe route…', style: muted),
        ],
      ),
      _ when state != null && route == null => Text(
        'No route: closures or hazards cut it off',
        style: small?.copyWith(color: warning, fontWeight: FontWeight.w600),
      ),
      _ when straight != null => Text(
        '${formatDistance(straight)} away',
        style: muted,
      ),
      _ => const SizedBox.shrink(),
    };

    return Padding(
      padding: const EdgeInsets.only(right: 8),
      child: Material(
        color: selected ? const Color(0xFF1F1F1F) : const Color(0xFF161616),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(12),
          side: BorderSide(
            color: selected ? const Color(0xFFF2F2F2) : const Color(0xFF2C2C2C),
            width: selected ? 1.5 : 1,
          ),
        ),
        child: InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: () => _selectPlace(refuge),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(12, 10, 8, 6),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    const Icon(Icons.home_rounded, size: 16),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Text(
                        refuge.label,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: theme.textTheme.bodyMedium?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                    Text(
                      index == 0
                          ? 'Nearest · ${index + 1}/${_places.length}'
                          : '${index + 1}/${_places.length}',
                      style: muted?.copyWith(fontSize: 11),
                    ),
                  ],
                ),
                const SizedBox(height: 2),
                Text(
                  [
                    current ? 'Open' : 'Last reported open',
                    if (refuge.capacity case final capacity?)
                      '$capacity places',
                  ].join(' · '),
                  style: muted,
                ),
                const SizedBox(height: 2),
                routeLine,
                if (wet)
                  Text(
                    'Crosses mapped flood water · take care',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: small?.copyWith(
                      color: warning,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                const Spacer(),
                Row(
                  children: [
                    if (route != null)
                      TextButton.icon(
                        style: TextButton.styleFrom(
                          minimumSize: const Size(0, 36),
                          padding: const EdgeInsets.symmetric(horizontal: 6),
                        ),
                        onPressed: () {
                          if (!selected) {
                            _selectPlace(refuge);
                          } else {
                            setState(() => _routeFocusRequest++);
                          }
                        },
                        icon: const Icon(Icons.route, size: 16),
                        label: const Text('Show route'),
                      ),
                    const Spacer(),
                    TextButton(
                      style: TextButton.styleFrom(
                        minimumSize: const Size(0, 36),
                        padding: const EdgeInsets.symmetric(horizontal: 6),
                      ),
                      onPressed: () => _showDetails([refuge, ?route]),
                      child: const Text('Details'),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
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
    final floods = count((f) => f.kind == 'flood' && !f.estimated);
    final fires = count((f) => f.kind == 'fire' && !f.estimated);
    final estimates = count((f) => f.estimated);
    String plural(int n, String word) => '$n $word${n == 1 ? '' : 's'}';

    final (String heading, String line, String? note) = switch (null) {
      _ when _visible.isNotEmpty => (
        'Refuges and hazards',
        [
          // The heading already says when no refuge is open.
          if (open > 0) plural(open, 'open refuge'),
          if (incidents > 0) plural(incidents, 'incident'),
          if (floods > 0) 'Flood',
          if (fires > 0) 'Fire',
          if (estimates > 0) plural(estimates, 'AI forecast'),
        ].join(' · ').ifEmpty('No hazards reported'),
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
        if (_places.isNotEmpty)
          _placesCarousel(sync)
        else if (_visible.isNotEmpty && open == 0)
          Text('No open refuge reported', style: textTheme.titleMedium),
        if (_safety case _Safety(
          :final fire?,
          :final fireMetres?,
        ) when fireMetres <= _Safety.warnFireWithin)
          TextButton.icon(
            style: TextButton.styleFrom(
              minimumSize: const Size(0, 44),
              foregroundColor: const Color(0xFFF4B4A9),
              alignment: Alignment.centerLeft,
            ),
            onPressed: () => _showDetails([fire]),
            icon: const Icon(Icons.local_fire_department, size: 16),
            label: Text(
              fireMetres == 0
                  ? 'Location is inside a mapped fire area'
                  : 'Mapped fire area · ${formatDistance(fireMetres)} away',
            ),
          ),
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
  const _Safety({
    this.refuge,
    this.refugeMetres,
    this.flood,
    this.floodMetres,
    this.fire,
    this.fireMetres,
  });

  /// Show the flood warning when water is this close, in metres.
  static const warnWithin = 500.0;

  /// Show the fire warning when burnt land or the fire forecast is this close,
  /// in metres: a wildfire can cover that in an hour or two.
  static const warnFireWithin = 2000.0;

  /// The nearest burnt land or fire forecast, and how far it is (0 inside).
  final MapFeature? fire;
  final double? fireMetres;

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
    for (final f in features.where((f) => f.kind == 'flood' && !f.estimated)) {
      final metres = distanceToPolygons(
        polygonsOf(f.geoJson['geometry'] as Map<String, dynamic>),
        here,
      );
      if (floodMetres == null || metres < floodMetres) {
        flood = f;
        floodMetres = metres;
      }
    }
    MapFeature? fire;
    double? fireMetres;
    for (final f in features.where((f) => f.kind == 'fire')) {
      final metres = distanceToPolygons(
        polygonsOf(f.geoJson['geometry'] as Map<String, dynamic>),
        here,
      );
      if (fireMetres == null || metres < fireMetres) {
        fire = f;
        fireMetres = metres;
      }
    }
    return _Safety(
      refuge: refuge,
      refugeMetres: refugeMetres,
      flood: flood,
      floodMetres: floodMetres,
      fire: fire,
      fireMetres: fireMetres,
    );
  }
}

// Isolate.run sends its closure to another isolate, so the closure must not
// capture State or async context. These top-level helpers capture only
// their arguments.
Future<RoadGraph> _parseRoadsInBackground(String source) =>
    Isolate.run(() => RoadGraph.parse(source));

Future<RoadRoute?> _routeInBackground(
  RoadGraph roads,
  LonLat from,
  LonLat to,
  List<MapFeature> hazards,
) => Isolate.run(() => bestRoute(roads, from, to, hazards));

/// A route found on the phone for one refuge, and the data it was found for.
class _RouteState {
  const _RouteState(this.key, this.route, {this.pending = false});

  /// Hazards, start, and refuge the route was found for.
  final String key;

  /// The route; null when none exists (or while the first search runs).
  final MapFeature? route;
  final bool pending;
}

extension on String {
  String ifEmpty(String fallback) => isEmpty ? fallback : this;
}
