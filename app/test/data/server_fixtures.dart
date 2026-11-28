// Test data shaped like responses from server/ (see server/README.md).
// Used only by tests; never bundled with the app.

Map<String, dynamic> refuge(
  String id, {
  String status = 'open',
  int? capacity = 120,
  List<double> position = const [32.6144, 46.6407],
  String updatedAt = '2026-11-28T14:00:00.000Z',
}) => {
  'type': 'Feature',
  'id': id,
  'geometry': {'type': 'Point', 'coordinates': position},
  'properties': {
    'id': id,
    'kind': 'refuge',
    'label': 'School 12 refuge',
    'source': 'SAOL authority dashboard',
    'observedAt': updatedAt,
    'simulated': false,
    'status': status,
    'capacity': capacity,
    'createdAt': '2026-11-28T13:00:00.000Z',
    'updatedAt': updatedAt,
    'revision': 1,
  },
};

Map<String, dynamic> incident(
  String id, {
  String kind = 'closure',
  Map<String, dynamic> geometry = const {
    'type': 'Point',
    'coordinates': [32.60275, 46.64032],
  },
  String status = 'active',
  String severity = 'high',
  String updatedAt = '2026-11-28T14:09:12.000Z',
}) => {
  'type': 'Feature',
  'id': id,
  'geometry': geometry,
  'properties': {
    'id': id,
    'kind': kind,
    'label': 'Pankrativskyi Bridge closed',
    'source': 'SAOL authority dashboard',
    'observedAt': updatedAt,
    'simulated': false,
    'incidentType': 'bridge_closed',
    'typeLabel': 'Bridge closed',
    'severity': severity,
    'status': status,
    'description': '',
    'createdAt': '2026-11-28T14:09:12.000Z',
    'updatedAt': updatedAt,
    'revision': 2,
  },
};

Map<String, dynamic> flood(String id) => {
  'type': 'Feature',
  'id': id,
  'geometry': {
    'type': 'MultiPolygon',
    'coordinates': [
      [
        [
          [32.60, 46.60],
          [32.61, 46.60],
          [32.61, 46.61],
          [32.60, 46.60],
        ],
      ],
    ],
  },
  'properties': {
    'id': id,
    'kind': 'flood',
    'label': 'Observed flood water',
    'source': 'UNOSAT, ICEYE radar',
    'observedAt': '2023-06-07T13:01:00Z',
    'simulated': false,
    'attribution': 'Flood extent: UNOSAT / ICEYE, CC BY-SA',
    'createdAt': '2026-11-28T14:30:00Z',
    'updatedAt': '2026-11-28T14:30:00Z',
    'revision': 3,
  },
};

Map<String, dynamic> updates(
  int revision, {
  List<Map<String, dynamic>> refuges = const [],
  List<Map<String, dynamic>> incidents = const [],
  List<Map<String, dynamic>>? floods = const [],
  List<String> deletedRefuges = const [],
  List<String> deletedIncidents = const [],
  List<String> deletedFloods = const [],
}) => {
  'revision': revision,
  'refuges': {'type': 'FeatureCollection', 'features': refuges},
  'incidents': {'type': 'FeatureCollection', 'features': incidents},
  // Null stands for an older server that sends no flood areas.
  if (floods != null)
    'floods': {'type': 'FeatureCollection', 'features': floods},
  'deleted': {
    'refuges': deletedRefuges,
    'incidents': deletedIncidents,
    if (floods != null) 'floods': deletedFloods,
  },
};
