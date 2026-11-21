const SYNTHETIC_MODEL = '<synthetic>';

function stripProviderPrefix(model: string): string {
  const trimmed = model.trim();
  if (!trimmed) return '';

  const segments = trimmed.split('/').filter(Boolean);
  return segments.length > 0 ? segments[segments.length - 1] : trimmed;
}

export function normalizeModelName(model: string | null | undefined): string {
  const stripped = stripProviderPrefix(model ?? '');
  if (!stripped) return '';

  const normalized = stripped
    .toLowerCase()
    .replace(/_/g, '-');

  if (!normalized || normalized === SYNTHETIC_MODEL) return '';
  return normalized;
}

export function getCanonicalModelKey(model: string | null | undefined): string | null {
  const normalized = normalizeModelName(model);
  return normalized || null;
}

export function getDisplayModelName(model: string | null | undefined): string | null {
  return getCanonicalModelKey(model);
}
