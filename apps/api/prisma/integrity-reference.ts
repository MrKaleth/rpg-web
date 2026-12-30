// Set-Content -Encoding utf8 de Windows PowerShell 5.1 antepone un único BOM.
export function parseIntegrityReference(text: string): unknown {
  return JSON.parse(text.replace(/^\uFEFF/, ''));
}
