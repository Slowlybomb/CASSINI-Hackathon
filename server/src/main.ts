// Starts the SAOL API.
//
//   npm start                     listens on all interfaces, port 8787
//   PORT=9000 npm start           another port
//   DB_PATH=/tmp/x.db npm start   another database file
//   ADVERTISE=0 npm start         don't announce the server to phones on the network
//
// Settings can also go in server/.env (not committed). Set SAOL_WRITE_KEY there
// before putting the server on a public address such as ngrok.

import { mkdirSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { advertise } from './advertise.ts';
import { alertServiceFromEnv } from './alerts.ts';
import { createApi } from './http.ts';
import { Store } from './store.ts';

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? '0.0.0.0';  // reachable from phones on the same Wi-Fi
const dbPath = resolve(process.env.DB_PATH ?? `${here}/../data/saol.db`);

mkdirSync(dirname(dbPath), { recursive: true });
const store = new Store(dbPath);
// Each run starts with every automatic suggestion (e.g. flooded bridges) up for review again.
const resetSuggestions = store.resetSuggestions();
const writeKey = process.env.SAOL_WRITE_KEY?.trim() || undefined;
const alerts = alertServiceFromEnv(process.env);
const server = createApi(store, {
  writeKey,
  alerts,
  khersonDemo: process.env.SAOL_KHERSON_DEMO === '1',
  estimateToken: process.env.SAOL_ESTIMATE_TOKEN?.trim(),
});
let stopAdvertising = () => {};

server.listen(port, host, () => {
  console.log(`SAOL API on port ${port} (database ${dbPath})`);
  if (resetSuggestions > 0) console.log(`  Suggestions put back up for review: ${resetSuggestions}`);
  console.log(`  This Mac:      http://localhost:${port}/api/v1/health`);
  for (const address of lanAddresses()) {
    console.log(`  Phones on Wi-Fi: http://${address}:${port}/api/v1/health`);
  }
  console.log(writeKey
    ? '  Editing needs the authority key (SAOL_WRITE_KEY).'
    : '  WARNING: no SAOL_WRITE_KEY set, so anyone who can reach this server can change data.');
  console.log(alerts.configured
    ? `  SMS alerts via ${alerts.provider} to: ${alerts.contacts.map((c) => c.name).join(', ')}.`
    : '  SMS alerts are off (set VONAGE_API_KEY, VONAGE_API_SECRET and ALERT_CONTACTS in server/.env).');
  if (alerts.configured && !writeKey) console.log('  WARNING: alerts cost money and anyone can send them until SAOL_WRITE_KEY is set.');
  stopAdvertising = advertise(port);
});

function shutdown(): void {
  stopAdvertising();
  server.close(() => {
    store.close();
    process.exit(0);
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

function lanAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal)
    .map((a) => a!.address);
}
