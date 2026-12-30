import { expect, it } from 'vitest';
import { parseIntegrityReference } from '../../prisma/integrity-reference.js';

const reference = {
  identity: { database: 'fixture', schema: 'public' },
  migrations: ['init', 'add_abandoned_combat_status', 'add_adventure_rewards'].map((name) => ({
    name,
    applied: true,
    checksum: 'a'.repeat(64),
  })),
  historical: {
    tables: {
      users: {
        columns: ['id', 'username'],
        count: 1,
        rows: [{ id: '00000000-0000-4000-8000-000000000001', sha256: 'b'.repeat(64) }],
        sha256: 'c'.repeat(64),
      },
    },
    sha256: 'd'.repeat(64),
  },
};
const json = JSON.stringify(reference);
const bom = '\uFEFF';

it('BOM-01 preserves the manifest and its hashes without a BOM', () => {
  expect(parseIntegrityReference(json)).toStrictEqual(reference);
});

it('BOM-02 reads the same manifest with a single leading UTF-8 BOM', () => {
  expect(parseIntegrityReference(bom + json)).toStrictEqual(reference);
});

it('BOM-03 rejects malformed JSON after a single BOM', () => {
  expect(() => parseIntegrityReference(bom + json.slice(0, -1))).toThrow(SyntaxError);
});

it('BOM-04 rejects two consecutive leading BOMs', () => {
  expect(() => parseIntegrityReference(bom + bom + json)).toThrow(SyntaxError);
});
