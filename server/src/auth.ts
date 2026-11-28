// The authority key: a shared secret that adding, changing and deleting need.
//
// Reading stays open, so phones and viewers need nothing. Set SAOL_WRITE_KEY in
// server/.env (not committed) before putting the server on a public address
// such as ngrok. Clients send it as `Authorization: Bearer <key>`.

import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

const WRITE_METHODS = new Set(['POST', 'PATCH', 'DELETE']);

/** Whether a request changes data and so needs the key. */
export function isWrite(method: string | undefined): boolean {
  return WRITE_METHODS.has(method ?? '');
}

/** Whether the request carries the key. Always true when no key is configured. */
export function hasWriteKey(request: IncomingMessage, key: string | undefined): boolean {
  if (!key) return true;
  const header = request.headers.authorization ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return false;
  // Compare fixed-length hashes so the time taken doesn't reveal the key.
  return timingSafeEqual(digest(match[1].trim()), digest(key));
}

function digest(text: string): Buffer {
  return createHash('sha256').update(text).digest();
}
