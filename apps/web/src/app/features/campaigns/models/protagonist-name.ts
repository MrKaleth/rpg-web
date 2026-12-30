// Equivalente al validador de la API. Sus pruebas espejo fijan las mismas expectativas.
const forbidden = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u;
const namePattern = /^\p{L}[\p{L}\p{M}]*(?:[ '’‐‑-]\p{L}[\p{L}\p{M}]*)*$/u;

export function normalizeProtagonistName(value: unknown): string | null {
  if (typeof value !== 'string' || forbidden.test(value)) return null;
  const normalized = value
    .normalize('NFC')
    .replace(/\p{Zs}+/gu, ' ')
    .replace(/^ | $/g, '');
  const size = [...normalized].length;
  return size >= 2 && size <= 24 && namePattern.test(normalized) ? normalized : null;
}
