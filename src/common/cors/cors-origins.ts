export const CORS_ORIGINS_VARIABLE = 'CORS_ORIGINS';

export interface InvalidCorsOrigin {
  entry: string;
  reason: string;
}

export interface ParsedCorsOrigins {
  origins: string[];
  invalid: InvalidCorsOrigin[];
}

const ALLOWED_PROTOCOLS = ['http:', 'https:'] as const;
const EXACT_ORIGIN_SHAPE = 'an exact origin "scheme://host[:port]"';

/**
 * Parses and validates `CORS_ORIGINS` (AUTH-9, S7).
 *
 * The value is a comma-separated list of exact browser origins. Whitespace
 * around entries is tolerated, empty entries are ignored, and duplicates keep
 * their first occurrence. Everything else is rejected: a wildcard (`*`), a
 * trailing slash, a path, a query or fragment, userinfo, a non-http(s) scheme
 * or a value that is not `scheme://host[:port]`. The function is pure so the
 * rules are testable without booting the application.
 */
export function parseCorsOrigins(raw: string | undefined): ParsedCorsOrigins {
  const origins: string[] = [];
  const invalid: InvalidCorsOrigin[] = [];
  const seen = new Set<string>();

  for (const entry of splitEntries(raw)) {
    const reason = invalidReason(entry);
    if (reason !== null) {
      invalid.push({ entry, reason });
      continue;
    }
    if (!seen.has(entry)) {
      seen.add(entry);
      origins.push(entry);
    }
  }

  return { origins, invalid };
}

function splitEntries(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
}

function invalidReason(entry: string): string | null {
  if (entry.includes('*')) {
    return 'wildcards are not allowed';
  }

  let url: URL;
  try {
    url = new URL(entry);
  } catch {
    return `expected ${EXACT_ORIGIN_SHAPE}`;
  }

  if (
    !ALLOWED_PROTOCOLS.includes(
      url.protocol as (typeof ALLOWED_PROTOCOLS)[number],
    )
  ) {
    return 'the scheme must be http or https';
  }
  if (url.username !== '' || url.password !== '') {
    return 'userinfo is not allowed';
  }
  if (url.search !== '') {
    return 'a query is not allowed';
  }
  if (url.hash !== '') {
    return 'a fragment is not allowed';
  }
  if (url.pathname !== '' && url.pathname !== '/') {
    return 'a path is not allowed';
  }
  if (entry.endsWith('/')) {
    return 'a trailing slash is not allowed';
  }
  if (url.origin !== entry) {
    return `expected ${EXACT_ORIGIN_SHAPE}`;
  }

  return null;
}
