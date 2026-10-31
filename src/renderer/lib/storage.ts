// localStorage access that never throws (private windows, blocked site data), the same guard the
// original wraps every read and write in (web-beautified entry module 929).
export function getItem(key: string): string | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function setItem(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  } catch {
    // Storage unavailable: the preference lives for this session only.
  }
}

export function removeItem(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(key);
  } catch {
    // ignored, as above
  }
}
