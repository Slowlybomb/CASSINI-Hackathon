import 'package:flutter/material.dart';

import '../data/saol_api.dart';
import '../data/sync_controller.dart';
import 'feature_details.dart';

/// Lets the user enter the SAOL server address, for example the one the
/// server prints when it starts on a laptop.
void showServerSheet(BuildContext context, SyncController sync) {
  showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    useSafeArea: true,
    backgroundColor: const Color(0xFF111111),
    builder: (context) => _ServerSheet(sync: sync),
  );
}

class _ServerSheet extends StatefulWidget {
  const _ServerSheet({required this.sync});

  final SyncController sync;

  @override
  State<_ServerSheet> createState() => _ServerSheetState();
}

class _ServerSheetState extends State<_ServerSheet> {
  late final _field = TextEditingController(
    text: widget.sync.server?.toString() ?? '',
  );
  String? _invalid;

  @override
  void dispose() {
    _field.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final text = _field.text;
    if (text.trim().isNotEmpty && SaolApi.parseServerUrl(text) == null) {
      setState(() => _invalid = 'Enter an address like 172.20.10.12:8787');
      return;
    }
    await widget.sync.setServer(text);
    if (mounted) Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final muted = theme.textTheme.bodySmall?.copyWith(
      color: theme.colorScheme.onSurfaceVariant,
    );
    return ListenableBuilder(
      listenable: widget.sync,
      builder: (context, _) {
        final sync = widget.sync;
        final synced = sync.snapshot.syncedAt;
        final status = switch (sync.state) {
          SyncState.notConfigured => 'Not connected to a server.',
          SyncState.searching => 'Looking for the server on this network…',
          SyncState.syncing => 'Connecting…',
          SyncState.failed => sync.error ?? 'Cannot reach the server.',
          SyncState.synced =>
            sync.live ? 'Connected · live updates' : 'Connected',
        };
        return Padding(
          padding: EdgeInsets.fromLTRB(
            20,
            0,
            20,
            20 + MediaQuery.viewInsetsOf(context).bottom,
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text('SAOL server', style: theme.textTheme.titleMedium),
              const SizedBox(height: 4),
              Text(
                'The app finds the server on the network by itself. Enter '
                'its address here only if that does not work.',
                style: muted,
              ),
              const SizedBox(height: 16),
              TextField(
                controller: _field,
                autofocus: sync.server == null,
                keyboardType: TextInputType.url,
                autocorrect: false,
                textInputAction: TextInputAction.done,
                onSubmitted: (_) => _save(),
                onChanged: (_) {
                  if (_invalid != null) setState(() => _invalid = null);
                },
                decoration: InputDecoration(
                  labelText: 'Server address',
                  hintText: '172.20.10.12:8787',
                  errorText: _invalid,
                  border: const OutlineInputBorder(),
                ),
              ),
              const SizedBox(height: 10),
              Text(
                [
                  status,
                  if (synced != null)
                    'Last data ${formatUtc(context, synced)}.',
                ].join(' '),
                style: muted,
              ),
              const SizedBox(height: 16),
              Row(
                children: [
                  if (sync.server != null)
                    TextButton(
                      onPressed: () async {
                        _field.clear();
                        await _save();
                      },
                      child: const Text('Disconnect'),
                    ),
                  const Spacer(),
                  FilledButton(
                    style: FilledButton.styleFrom(
                      minimumSize: const Size(96, 44),
                      backgroundColor: const Color(0xFFF2F2F2),
                      foregroundColor: Colors.black,
                    ),
                    onPressed: _save,
                    child: const Text('Connect'),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Text(
                'Changing the server removes data saved from the old one.',
                style: muted?.copyWith(fontSize: 11),
              ),
            ],
          ),
        );
      },
    );
  }
}
