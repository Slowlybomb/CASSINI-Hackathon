// Announces the server on the local network with Bonjour (DNS-SD), so phones
// on the same Wi-Fi find it without anyone typing an address.
//
// Service type: _saol._tcp, with TXT record api=/api/v1. Uses the dns-sd tool
// built into macOS, or avahi-publish on Linux. Set ADVERTISE=0 to turn it off.

import { spawn } from 'node:child_process';

export const SERVICE_TYPE = '_saol._tcp';

/** Starts advertising. Returns a function that stops it. */
export function advertise(port: number, name = 'SAOL server'): () => void {
  if (process.env.ADVERTISE === '0') return () => {};
  const [command, args] =
    process.platform === 'darwin'
      ? ['dns-sd', ['-R', name, SERVICE_TYPE, 'local', String(port), 'api=/api/v1']]
      : ['avahi-publish', ['-s', name, SERVICE_TYPE, String(port), 'api=/api/v1']];
  const child = spawn(command, args, { stdio: 'ignore' });
  child.on('spawn', () => console.log(`  Phones find it automatically (${SERVICE_TYPE}).`));
  child.on('error', () => {
    console.log(`  Not announced on the network: ${command} is not available. Phones need the address above.`);
  });
  return () => {
    if (child.exitCode === null) child.kill();
  };
}
