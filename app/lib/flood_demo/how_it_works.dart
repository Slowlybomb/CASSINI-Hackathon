import 'package:flutter/material.dart';

/// How far each part of the system is in this prototype.
enum _Status {
  working('Working on this phone'),
  observed('Observed data'),
  simulated('Simulated in this replay'),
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

// Keep these statuses honest: say "Simulated" until a link has been tested
// end to end, and never call a report satellite-delivered before Kinéis
// delivery has been verified.
const _steps = [
  _Step(
    Icons.sensors,
    'Field sensor',
    'Measures water, light and temperature at critical infrastructure such '
        'as bridges.',
    _Status.inProgress,
  ),
  _Step(
    Icons.router_outlined,
    'Emergency Communicator',
    'An ESP32 with a Kinéis KIM1 satellite module receives sensor reports '
        'over Bluetooth.',
    _Status.inProgress,
  ),
  _Step(
    Icons.satellite_alt_outlined,
    'Kinéis satellite network',
    'Carries compact reports out of the area when mobile networks and the '
        'internet are down. The bridge closure in this replay stands in for '
        'such a report.',
    _Status.simulated,
  ),
  _Step(
    Icons.public,
    'Earth observation',
    'ICEYE radar flood extent from 7 June 2023 (via UNOSAT) and Copernicus '
        'Sentinel-2 imagery (EOxCloudless 2023).',
    _Status.observed,
  ),
  _Step(
    Icons.alt_route,
    'Hazard mapping and routing',
    'Combines field reports with satellite data to choose lower-risk routes '
        'to refuges. The routes here are prepared in advance; AI-assisted '
        'hazard detection is being built.',
    _Status.simulated,
  ),
  _Step(
    Icons.dashboard_outlined,
    'Emergency services dashboard',
    'Shows the same hazards and routes to the authorities coordinating the '
        'response.',
    _Status.inProgress,
  ),
  _Step(
    Icons.phone_iphone,
    'This phone',
    'Saved road and satellite maps, the route, and hazard details keep '
        'working without any connection.',
    _Status.working,
  ),
];

void showHowItWorks(BuildContext context) {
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
                'From a sensor in the flood zone to a route on a phone, '
                'without relying on ground networks.',
                style: muted,
              ),
              const SizedBox(height: 16),
              for (final (index, step) in _steps.indexed)
                _StepRow(step: step, last: index == _steps.length - 1),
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
    final working = step.status == _Status.working;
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
      _Status.observed => (
        Icons.radar,
        null,
        const Color(0xFF4D8FD1),
        const Color(0xFFB9D4F0),
      ),
      _Status.simulated => (
        Icons.science_outlined,
        null,
        const Color(0xFF5A5A5A),
        const Color(0xFFD0D0D0),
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
