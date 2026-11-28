import 'dart:async';

import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../data/saol_api.dart';

/// A full-screen simulated call from the authorities, sent from the dashboard.
/// It rings until the call is answered or declined, and Answer plays the
/// pre-made attention message. No phone network is involved.
class IncomingCallScreen extends StatefulWidget {
  const IncomingCallScreen({super.key, required this.call, this.player});

  /// Loops while the phone rings.
  static const ringtone = 'sounds/ringtone.wav';

  /// Plays once when the call is answered.
  static const attention = 'sounds/attention.m4a';

  final IncomingCall call;

  /// Replaceable in tests.
  final AudioPlayer? player;

  /// Shows [call] over the current screen. Returns when it is closed.
  static Future<void> show(BuildContext context, IncomingCall call) =>
      Navigator.of(context).push(
        MaterialPageRoute<void>(
          fullscreenDialog: true,
          builder: (_) => IncomingCallScreen(call: call),
        ),
      );

  @override
  State<IncomingCallScreen> createState() => _IncomingCallScreenState();
}

class _IncomingCallScreenState extends State<IncomingCallScreen> {
  late final AudioPlayer _player = widget.player ?? AudioPlayer();
  Timer? _buzz;
  bool _answered = false;

  @override
  void initState() {
    super.initState();
    unawaited(_play(IncomingCallScreen.ringtone, loop: true));
    _buzz = Timer.periodic(const Duration(milliseconds: 1200), (_) {
      unawaited(HapticFeedback.heavyImpact());
    });
  }

  Future<void> _play(String sound, {required bool loop}) async {
    try {
      await _player.setReleaseMode(loop ? ReleaseMode.loop : ReleaseMode.stop);
      await _player.play(AssetSource(sound));
    } catch (error) {
      debugPrint('Could not play $sound: $error');
    }
  }

  void _stopRinging() {
    _buzz?.cancel();
    unawaited(_player.stop().catchError((Object _) {}));
  }

  void _answer() {
    _buzz?.cancel();
    unawaited(_play(IncomingCallScreen.attention, loop: false));
    setState(() => _answered = true);
  }

  void _close() {
    _stopRinging();
    Navigator.of(context).pop();
  }

  @override
  void dispose() {
    _buzz?.cancel();
    unawaited(_player.dispose().catchError((Object _) {}));
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final message = widget.call.message;
    final text = Theme.of(context).textTheme;
    return Scaffold(
      backgroundColor: const Color(0xFF14171C),
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(24, 48, 24, 32),
          child: Column(
            children: [
              const CircleAvatar(
                radius: 44,
                backgroundColor: Color(0xFFB3261E),
                child: Icon(Icons.warning_rounded, size: 48, color: Colors.white),
              ),
              const SizedBox(height: 20),
              Text(
                'SAOL Emergency',
                style: text.headlineMedium?.copyWith(color: Colors.white),
              ),
              const SizedBox(height: 6),
              Text(
                _answered ? 'Call answered' : 'Incoming call…',
                style: text.titleMedium?.copyWith(color: Colors.white70),
              ),
              const SizedBox(height: 12),
              Text(
                'Simulated call · follow official emergency instructions',
                textAlign: TextAlign.center,
                style: text.bodySmall?.copyWith(color: Colors.white54),
              ),
              const SizedBox(height: 32),
              if (_answered && message.isNotEmpty)
                Expanded(
                  child: Center(
                    child: SingleChildScrollView(
                      child: Text(
                        message,
                        textAlign: TextAlign.center,
                        style: text.titleLarge?.copyWith(color: Colors.white),
                      ),
                    ),
                  ),
                )
              else
                const Spacer(),
              const SizedBox(height: 24),
              if (_answered)
                _CallButton(
                  label: 'Close',
                  icon: Icons.call_end,
                  color: const Color(0xFFB3261E),
                  onPressed: _close,
                )
              else
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                  children: [
                    _CallButton(
                      label: 'Decline',
                      icon: Icons.call_end,
                      color: const Color(0xFFB3261E),
                      onPressed: _close,
                    ),
                    _CallButton(
                      label: 'Answer',
                      icon: Icons.call,
                      color: const Color(0xFF1E8E3E),
                      onPressed: _answer,
                    ),
                  ],
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _CallButton extends StatelessWidget {
  const _CallButton({
    required this.label,
    required this.icon,
    required this.color,
    required this.onPressed,
  });

  final String label;
  final IconData icon;
  final Color color;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    label: label,
    onTap: onPressed,
    excludeSemantics: true,
    child: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        SizedBox.square(
          dimension: 72,
          child: FilledButton(
            onPressed: onPressed,
            style: FilledButton.styleFrom(
              backgroundColor: color,
              shape: const CircleBorder(),
              padding: EdgeInsets.zero,
            ),
            child: Icon(icon, size: 32, color: Colors.white),
          ),
        ),
        const SizedBox(height: 8),
        Text(label, style: const TextStyle(color: Colors.white)),
      ],
    ),
  );
}
