/**
 * The base URL of ingest, for the BFF routes.
 *
 * WHAT: INGEST_URL when set, else 127.0.0.1 with INGEST_PORT (default 8078).
 * WHY the IP and not "localhost": ingest listens on 127.0.0.1 only, and
 * "localhost" can resolve to ::1 first and miss it.
 */
export function getIngestBaseUrl(): string {
  const explicitUrl = process.env.INGEST_URL?.trim();
  if (explicitUrl) return explicitUrl;

  const port = process.env.INGEST_PORT?.trim() || '8078';
  return `http://127.0.0.1:${port}`;
}
