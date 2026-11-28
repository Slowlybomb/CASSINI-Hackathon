/// Strict readers for JSON fields. Each throws [FormatException] when the
/// value has the wrong type, so bad data is rejected before it reaches the map.
library;

Map<String, dynamic> jsonObject(Object? value) {
  if (value is Map<String, dynamic>) return value;
  throw const FormatException('Expected a JSON object');
}

List<dynamic> jsonList(Object? value) {
  if (value is List<dynamic>) return value;
  throw const FormatException('Expected a JSON array');
}

String jsonString(Object? value) {
  if (value is String && value.trim().isNotEmpty) return value;
  throw const FormatException('Expected a nonempty string');
}

String? jsonOptionalString(Object? value) =>
    value == null ? null : jsonString(value);

double jsonNumber(Object? value) {
  if (value is num && value.isFinite) return value.toDouble();
  throw const FormatException('Expected a finite number');
}

bool? jsonOptionalBool(Object? value) {
  if (value == null || value is bool) return value as bool?;
  throw const FormatException('Expected true or false');
}

/// Reads an ISO 8601 timestamp in UTC, such as `2026-11-28T16:30:00Z`.
DateTime jsonUtc(Object? value) {
  final text = jsonString(value);
  final date = DateTime.tryParse(text);
  if (date == null || !text.contains('T') || !text.endsWith('Z')) {
    throw const FormatException('Expected an ISO 8601 UTC timestamp');
  }
  return date;
}

/// Returns [value] when it is an HTTPS URL with a host, otherwise null.
String? httpsUrl(Object? value) {
  if (value is! String) return null;
  final uri = Uri.tryParse(value);
  return uri != null && uri.scheme == 'https' && uri.host.isNotEmpty
      ? value
      : null;
}

(double, double) jsonPosition(Object? value) {
  final coordinates = jsonList(value);
  if (coordinates.length < 2 || coordinates.length > 3) {
    throw const FormatException('Expected longitude and latitude');
  }
  final longitude = jsonNumber(coordinates[0]);
  final latitude = jsonNumber(coordinates[1]);
  if (coordinates.length == 3) jsonNumber(coordinates[2]);
  if (longitude.abs() > 180 || latitude.abs() > 90) {
    throw const FormatException('Coordinate is out of range');
  }
  return (longitude, latitude);
}

void jsonLine(List<dynamic> coordinates, {bool ring = false}) {
  if (coordinates.length < (ring ? 4 : 2)) {
    throw const FormatException('Too few positions in geometry');
  }
  final positions = coordinates.map(jsonPosition).toList();
  if (ring && positions.first != positions.last) {
    throw const FormatException('Polygon ring must be closed');
  }
}

void jsonPolygon(List<dynamic> rings) {
  if (rings.isEmpty) throw const FormatException('Expected a polygon ring');
  for (final ring in rings) {
    jsonLine(jsonList(ring), ring: true);
  }
}
