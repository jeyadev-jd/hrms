export function returnLocation(value: unknown) {
  if (typeof value !== 'string' || !value.startsWith('/')) return '/';
  try {
    const url = new URL(value, window.location.origin);
    if (url.origin === window.location.origin && !['/login', '/reset-password', '/change-password'].includes(url.pathname)) {
      return url.pathname + url.search + url.hash;
    }
  } catch { /* Invalid locations fall back to the dashboard. */ }
  return '/';
}
