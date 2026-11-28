// The authority key the SAOL server needs for adding, changing and deleting.
//
// Kept in sessionStorage: it lasts while the tab is open and is forgotten when
// the tab closes, so a shared presentation laptop doesn't keep it.

const STORAGE_KEY = 'saol.authorityKey';

export function getAuthorityKey(): string | null {
  try {
    return sessionStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setAuthorityKey(key: string): void {
  sessionStorage.setItem(STORAGE_KEY, key.trim());
}

export function clearAuthorityKey(): void {
  sessionStorage.removeItem(STORAGE_KEY);
}
