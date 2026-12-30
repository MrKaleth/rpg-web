const invisible = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u;
const words = /^\p{L}[\p{L}\p{M}]*(?:[ '’‐‑-]\p{L}[\p{L}\p{M}]*)*$/u;

export function normalizeProtagonistName(value: unknown): string | null {
  if (typeof value !== 'string' || invisible.test(value)) return null;
  // Solo Zs se transforma en espacio. Un trim general ocultaría saltos de línea.
  const name = value
    .normalize('NFC')
    .replace(/\p{Zs}+/gu, ' ')
    .replace(/^ | $/g, '');
  const length = Array.from(name).length;
  return length >= 2 && length <= 24 && words.test(name) ? name : null;
}
