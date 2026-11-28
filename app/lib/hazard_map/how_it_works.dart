import 'package:flutter/material.dart';

/// How far each part of the system is in this prototype.
enum _Status {
  working('Working on this phone'),
  live('Connected · live updates'),
  connected('Connected'),
  notConnected('Not connected'),
  inProgress('In development');

  const _Status(this.label);
  final String label;
}

class _Step {
  const _Step(this.icon, this.title, this.body, this.status);

  final IconData icon;
  final String title;
  final String body;
  final _Status status;
}

// Keep these statuses honest: never call a report satellite-delivered
// before Kinéis delivery has been verified end to end.
List<_Step> _steps(_Status server) => [
  const _Step(
    Icons.sensors,
    'Field sensor',
    'Measures water, light and temperature at critical infrastructure such '
        'as bridges.',
    _Status.inProgress,
  ),
  const _Step(
    Icons.router_outlined,
    'Emergency Communicator',
    'An ESP32 with a Kinéis KIM1 satellite module receives sensor reports '
        'over Bluetooth.',
    _Status.inProgress,
  ),
  const _Step(
    Icons.satellite_alt_outlined,
    'Kinéis satellite network',
    'Will carry compact field reports out of the area when mobile networks '
        'and the internet are down. Not yet tested end to end.',
    _Status.inProgress,
  ),
  const _Step(
    Icons.public,
    'Earth observation and routing',
    'Copernicus Sentinel-2 imagery and radar flood maps, combined with field '
        'reports to find hazards and lower-risk routes. AI-assisted hazard '
        'detection is being built.',
    _Status.inProgress,
  ),
  _Step(
    Icons.dashboard_outlined,
    'Emergency services dashboard',
    'Authorities add refuges and incidents. They reach this phone through '
        'the SAOL server.',
    server == _Status.notConnected ? _Status.notConnected : _Status.connected,
  ),
  _Step(
    Icons.dns_outlined,
    'SAOL server',
    'Stores refuges and incidents. The phone downloads changes whenever it '
        'has a connection and is told about new ones instantly while online.',
    server,
  ),
  const _Step(
    Icons.phone_iphone,
    'This phone',
    'Keeps the last refuges and incidents, and the saved road and satellite '
        'maps, working without any connection.',
    _Status.working,
  ),
];

/// [connected] is whether the last sync with the server worked; [live] is
/// whether its event stream is open.
void showHowItWorks(
  BuildContext context, {
  required bool connected,
  required bool live,
}) {
  final steps = _steps(
    live
        ? _Status.live
        : connected
        ? _Status.connected
        : _Status.notConnected,
  );
  showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    useSafeArea: true,
    backgroundColor: const Color(0xFF111111),
    builder: (context) {
      final theme = Theme.of(context);
      final muted = theme.textTheme.bodySmall?.copyWith(
        color: theme.colorScheme.onSurfaceVariant,
      );
      return SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('How SAOL works', style: theme.textTheme.titleMedium),
              const SizedBox(height: 4),
              Text(
                'From a sensor in the flood zone to refuges and hazards on '
                'a phone, without relying on ground networks.',
                style: muted,
              ),
              const SizedBox(height: 16),
              for (final (index, step) in steps.indexed)
                _StepRow(step: step, last: index == steps.length - 1),
              const SizedBox(height: 8),
              Text(
                'Routes are decision support. Follow official emergency '
                'instructions.',
                style: muted,
              ),
            ],
          ),
        ),
      );
    },
  );
}

class _StepRow extends StatelessWidget {
  const _StepRow({required this.step, required this.last});

  final _Step step;
  final bool last;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final working =
        step.status == _Status.working || step.status == _Status.live;
    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SizedBox(
            width: 36,
            child: Column(
              children: [
                Container(
                  width: 36,
                  height: 36,
                  decoration: BoxDecoration(
                    color: working
                        ? const Color(0xFFF2F2F2)
                        : const Color(0xFF1F1F1F),
                    shape: BoxShape.circle,
                    border: Border.all(color: const Color(0xFF3A3A3A)),
                  ),
                  child: Icon(
                    step.icon,
                    size: 18,
                    color: working ? Colors.black : const Color(0xFFF2F2F2),
                  ),
                ),
                if (!last)
                  Expanded(
                    child: Container(
                      width: 2,
                      margin: const EdgeInsets.symmetric(vertical: 4),
                      color: const Color(0xFF333333),
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Padding(
              padding: EdgeInsets.only(top: 2, bottom: last ? 8 : 18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    step.title,
                    style: theme.textTheme.bodyMedium?.copyWith(
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  const SizedBox(height: 4),
                  _StatusChip(step.status),
                  const SizedBox(height: 6),
                  Text(
                    step.body,
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: theme.colorScheme.onSurfaceVariant,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _StatusChip extends StatelessWidget {
  const _StatusChip(this.status);

  final _Status status;

  @override
  Widget build(BuildContext context) {
    final (icon, fill, border, text) = switch (status) {
      _Status.working => (
        Icons.check_circle,
        const Color(0xFFF2F2F2),
        const Color(0xFFF2F2F2),
        Colors.black,
      ),
      _Status.live => (
        Icons.bolt,
        const Color(0xFFF2F2F2),
        const Color(0xFFF2F2F2),
        Colors.black,
      ),
      _Status.connected => (
        Icons.cloud_done_outlined,
        null,
        const Color(0xFFD0D0D0),
        const Color(0xFFF2F2F2),
      ),
      _Status.notConnected => (
        Icons.cloud_off_outlined,
        null,
        const Color(0xFF5A5A5A),
        const Color(0xFFA8A8A8),
      ),
      _Status.inProgress => (
        Icons.construction,
        null,
        const Color(0xFF5A5A5A),
        const Color(0xFFA8A8A8),
      ),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: BoxDecoration(
        color: fill,
        border: Border.all(color: border),
        borderRadius: BorderRadius.circular(20),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 12, color: text),
          const SizedBox(width: 4),
          Text(
            status.label,
            style: TextStyle(
              fontSize: 11,
              fontWeight: FontWeight.w600,
              color: text,
            ),
          ),
        ],
      ),
    );
  }
}
