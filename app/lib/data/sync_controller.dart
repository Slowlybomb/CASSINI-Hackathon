import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'local_store.dart';
import 'map_feature.dart';
import 'saol_api.dart';

enum SyncState {
  /// No server address is known and none can be searched for.
  notConfigured,

  /// Looking for the server on the local network.
  searching,

  /// Talking to the server.
  syncing,

  /// The last sync worked.
  synced,

  /// The last sync failed; [SyncController.error] says why.
  failed,
}

/// New or changed features from one sync.
@immutable
class Arrival {
  const Arrival(this.features);
  final List<MapFeature> features;
}

/// Keeps the phone's copy of refuges, incidents, and flood areas in step with
/// the server, and keeps the last known copy available offline. Finds the
/// server on the local network by itself when given [findServer].
class SyncController extends ChangeNotifier {
  SyncController({
    required LocalStore store,
    SaolApi Function(Uri serverUrl)? apiFor,
    SharedPreferencesAsync? preferences,
    Future<Uri?> Function()? findServer,
    this.pollInterval = const Duration(seconds: 30),
    this.searchInterval = const Duration(seconds: 10),
    DateTime Function()? clock,
  }) : _store = store,
       _findServer = findServer,
       _apiFor = apiFor ?? SaolApi.new,
       _preferences = preferences ?? SharedPreferencesAsync(),
       _clock = clock ?? DateTime.now;

  static const _serverKey = 'saol-server-url';

  /// Set at build time with `--dart-define=SAOL_SERVER_URL=http://…:8787`.
  static const defaultServer = String.fromEnvironment('SAOL_SERVER_URL');

  final LocalStore _store;
  final SaolApi Function(Uri) _apiFor;
  final SharedPreferencesAsync _preferences;
  final DateTime Function() _clock;
  final Future<Uri?> Function()? _findServer;
  final Duration pollInterval;

  /// How long to wait before searching again when no server answered.
  final Duration searchInterval;

  final _arrivals = StreamController<Arrival>.broadcast();

  /// Fires when a sync brings new or changed features, after the first load.
  Stream<Arrival> get arrivals => _arrivals.stream;

  final _calls = StreamController<IncomingCall>.broadcast();

  /// Fires when the dashboard rings the phones (a simulated call).
  Stream<IncomingCall> get calls => _calls.stream;

  LocalSnapshot _snapshot = LocalSnapshot.empty;
  LocalSnapshot get snapshot => _snapshot;

  Uri? _server;
  Uri? get server => _server;

  SaolApi? _api;
  SyncState _state = SyncState.notConfigured;
  SyncState get state => _state;

  String? _error;
  String? get error => _error;

  bool _online = true;
  bool get online => _online;

  /// Whether the live event stream is connected.
  bool _live = false;
  bool get live => _live;

  Timer? _poll;
  StreamSubscription<ServerEvent>? _events;
  Timer? _reconnect;
  Future<void>? _running;
  bool _again = false;
  bool _disposed = false;
  bool _searching = false;
  Timer? _searchAgain;

  /// Failed syncs in a row. After two, the server may have a new address.
  int _failures = 0;

  /// Loads saved data and the server address, then starts syncing.
  Future<void> start() async {
    _snapshot = await _store.load();
    String? saved;
    try {
      saved = await _preferences.getString(_serverKey);
    } catch (error) {
      debugPrint('Could not read the server address: $error');
    }
    _setServer(SaolApi.parseServerUrl(saved ?? defaultServer));
    _notify();
    _resume();
  }

  /// Looks for the server on the local network. A server found at a new
  /// address replaces the old one and keeps the saved data: it is the same
  /// system, reached another way.
  Future<void> _search() async {
    final find = _findServer;
    if (find == null || _searching || !_online || _disposed) return;
    _searchAgain?.cancel();
    _searching = true;
    if (_api == null) {
      _state = SyncState.searching;
      _notify();
    }
    Uri? found;
    try {
      found = await find();
    } catch (error) {
      debugPrint('Server search failed: $error');
    }
    _searching = false;
    if (_disposed) return;
    if (found != null && found != _server) {
      _pause();
      try {
        await _preferences.setString(_serverKey, found.toString());
      } catch (error) {
        debugPrint('Could not save the server address: $error');
      }
      _setServer(found);
      _failures = 0;
      _notify();
      _resume();
      return;
    }
    if (_api == null && _online) {
      _searchAgain = Timer(searchInterval, () => unawaited(_search()));
    }
  }

  /// Changes the server address. Data from a different server is cleared.
  Future<void> setServer(String input) async {
    final url = SaolApi.parseServerUrl(input);
    if (url == _server) {
      unawaited(sync());
      return;
    }
    _pause();
    if (url == null) {
      await _preferences.remove(_serverKey);
    } else {
      await _preferences.setString(_serverKey, url.toString());
    }
    await _store.clear();
    _snapshot = LocalSnapshot.empty;
    _setServer(url);
    _notify();
    _resume();
  }

  void _setServer(Uri? url) {
    _api?.close();
    _server = url;
    _api = url == null ? null : _apiFor(url);
    _error = null;
    _state = url != null
        ? SyncState.synced
        : _findServer != null
        ? SyncState.searching
        : SyncState.notConfigured;
  }

  /// Called when the phone gains or loses a network connection.
  void setOnline(bool online) {
    if (online == _online) return;
    _online = online;
    _notify();
    online ? _resume() : _pause();
  }

  void _resume() {
    if (!_online || _disposed) return;
    if (_api == null) {
      unawaited(_search());
      return;
    }
    _poll?.cancel();
    _poll = Timer.periodic(pollInterval, (_) => unawaited(sync()));
    unawaited(sync());
    _listen();
  }

  void _pause() {
    _poll?.cancel();
    _poll = null;
    _searchAgain?.cancel();
    _searchAgain = null;
    _reconnect?.cancel();
    _reconnect = null;
    // Cancelling can surface the error of the connection being cut.
    unawaited(_events?.cancel().catchError((Object _) {}));
    _events = null;
    if (_live) {
      _live = false;
      _notify();
    }
  }

  void _listen() {
    final api = _api;
    if (api == null || _events != null || _disposed) return;
    _events = api.changes().listen(
      (event) {
        if (!_live) {
          _live = true;
          _notify();
        }
        switch (event) {
          case RevisionEvent(:final revision):
            if (revision != _snapshot.revision) unawaited(sync());
          case IncomingCall():
            _calls.add(event);
        }
      },
      onError: (Object error) => _dropped(),
      onDone: _dropped,
      cancelOnError: true,
    );
  }

  void _dropped() {
    _events = null;
    _live = false;
    _notify();
    if (!_online || _api == null || _disposed) return;
    // Try the live stream again shortly; polling covers the gap.
    _reconnect?.cancel();
    _reconnect = Timer(const Duration(seconds: 5), _listen);
  }

  /// Fetches changes since the saved revision. Overlapping calls are merged.
  Future<void> sync() {
    if (_running != null) {
      _again = true;
      return _running!;
    }
    return _running = _syncLoop().whenComplete(() => _running = null);
  }

  Future<void> _syncLoop() async {
    do {
      _again = false;
      await _syncOnce();
    } while (_again && !_disposed);
  }

  Future<void> _syncOnce() async {
    final api = _api;
    if (api == null || !_online || _disposed) return;
    _state = SyncState.syncing;
    _notify();
    try {
      var changes = await api.changesSince(_snapshot.revision);
      var base = _snapshot;
      if (changes.revision < _snapshot.revision) {
        // The server's database was reset: start again from nothing.
        changes = await api.changesSince(0);
        base = LocalSnapshot.empty;
      }
      if (api != _api || _disposed) return;
      // No banner for the initial download, only for changes after it.
      final firstLoad = _snapshot.syncedAt == null;
      final (next, changed) = base.apply(changes, _clock());
      _snapshot = next;
      await _store.save(next);
      _state = SyncState.synced;
      _error = null;
      _failures = 0;
      if (!firstLoad && changed.isNotEmpty) {
        _arrivals.add(Arrival([for (final id in changed) next.features[id]!]));
      }
    } on SaolApiException catch (error) {
      if (api != _api) return;
      _state = SyncState.failed;
      _error = error.message;
      _failures++;
    } catch (error) {
      if (api != _api) return;
      debugPrint('Sync failed: $error');
      _state = SyncState.failed;
      _error = 'Could not update from the server';
      _failures++;
    }
    _notify();
    // The server may have moved to another address, for example after the
    // laptop running it joined a different network.
    if (_failures >= 2) unawaited(_search());
  }

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    _pause();
    _api?.close();
    unawaited(_arrivals.close());
    unawaited(_calls.close());
    super.dispose();
  }
}
