import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

const classic = [
  'users',
  'parties',
  'characters',
  'adventure_runs',
  'combats',
  'adventure_rewards',
] as const;
export const c1Tables = [...classic, 'campaign_runs'] as const;
export const c2Tables = [...c1Tables, 'campaign_decisions'] as const;
type Table = (typeof c2Tables)[number];
export type Mode = 'pre' | 'post' | 'full';
export type Row = Record<string, unknown>;
export type Migration = { name: string; checksum: string; applied: boolean };
export interface Snapshot {
  migrations: Migration[];
  columns: Map<string, string[]>;
  data: Partial<Record<Table, Row[]>>;
  activity: Row[];
  emptyNarrative?: boolean;
}

export class CheckError extends Error {}

export function primaryKey(table: Table) {
  return table === 'adventure_rewards' ? 'adventure_run_id' : 'id';
}

function hash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

// El protocolo de 7C ordena recursivamente cada fila, nunca el objeto global de tablas.
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value !== 'object' || value === null) return value;
  const record = value as Row;
  return Object.fromEntries(
    Object.keys(record)
      .sort()
      .map((key) => [key, canonical(record[key])]),
  );
}

function fingerprint(
  snapshot: Snapshot,
  order: readonly Table[],
  omitted: Partial<Record<Table, string[]>> = {},
) {
  const data: Partial<Record<Table, Row[]>> = {};
  const tables = order.map((name) => {
    const source = snapshot.data[name];
    const fields = snapshot.columns.get(name);
    if (!source || !fields) throw new CheckError('Falta la tabla ' + name);
    const columns = fields.filter((field) => !omitted[name]?.includes(field));
    const rows = source.map(
      (row) => canonical(Object.fromEntries(columns.map((key) => [key, row[key]]))) as Row,
    );
    data[name] = rows;
    return [
      name,
      {
        columns,
        count: rows.length,
        rows: rows.map((row) => ({ id: row[primaryKey(name)], sha256: hash(row) })),
        sha256: hash(rows),
      },
    ] as const;
  });
  return { tables: Object.fromEntries(tables), sha256: hash(data) };
}

// Las huellas de C1 incluyen todos los campos originales, incluso las claves privadas.
// El inventario explicita los vínculos sin publicar las claves ni los datos de las fichas.
function campaignInventory({ data }: Snapshot) {
  if (!data.parties || !data.campaign_runs || !data.characters)
    throw new CheckError('Faltan datos para verificar las partidas históricas.');
  const groups = new Map(data.parties.map((row) => [row['campaign_run_id'], row]));
  const members = new Map<unknown, unknown[]>();
  for (const row of data.characters) {
    const partyId = row['party_id'];
    const ids = members.get(partyId) ?? [];
    ids.push(row['id']);
    members.set(partyId, ids);
  }
  return data.campaign_runs.map((run) => {
    const party = groups.get(run['id']);
    if (!party || party['user_id'] !== run['user_id'])
      throw new CheckError('Partida histórica sin grupo del propietario.');
    return {
      id: run['id'],
      userId: run['user_id'],
      campaignId: run['campaign_id'],
      contentVersion: run['content_version'],
      partyId: party['id'],
      characterIds: members.get(party['id']) ?? [],
    };
  });
}

export function buildManifest(mode: Mode, snapshot: Snapshot, reference?: unknown) {
  const { migrations, columns, data, activity } = snapshot;
  const before = mode === 'pre';
  const expected = before ? c1Tables : c2Tables;
  if (
    columns.size !== expected.length ||
    expected.some((table) => !columns.has(table)) ||
    !columns.get('parties')?.includes('campaign_run_id') ||
    !columns.get('characters')?.includes('protagonist_ordinal') ||
    ['current_node_id', 'narrative_state'].some(
      (field) => columns.get('campaign_runs')?.includes(field) === before,
    )
  )
    throw new CheckError('El esquema no corresponde al modo ' + mode);

  const report = { mode, migrations, activity };
  if (mode === 'full') return { ...report, complete: fingerprint(snapshot, c2Tables) };
  if (
    mode === 'post' &&
    (!snapshot.emptyNarrative ||
      data.campaign_decisions?.length !== 0 ||
      data.campaign_runs?.some(
        (run) => run['current_node_id'] !== null || run['narrative_state'] !== null,
      ))
  )
    throw new CheckError('Ya hay estado narrativo o decisiones tras la migración.');

  const historical = fingerprint(snapshot, classic, {
    parties: ['campaign_run_id'],
    characters: ['protagonist_ordinal'],
  });
  const c1 = fingerprint(snapshot, c1Tables, {
    campaign_runs: ['current_node_id', 'narrative_state'],
  });
  const campaigns = campaignInventory(snapshot);
  if (mode === 'post' || reference !== undefined) {
    if (
      !reference ||
      typeof reference !== 'object' ||
      !('mode' in reference) ||
      reference.mode !== 'pre'
    )
      throw new CheckError('Se requiere una referencia pre de C1.');
    // La igualdad completa de las listas ordenadas por PK detecta tanto altas como bajas.
    // Identidad y fecha pueden diferir al comparar una restauración con el origen.
    const checks = { migrations: migrations.slice(0, 4), activity, campaigns, historical, c1 };
    for (const [field, value] of Object.entries(checks)) {
      if (!isDeepStrictEqual((reference as Row)[field], value))
        throw new CheckError(`Difiere la referencia previa en ${field}.`);
    }
  }
  const previous = { ...report, historical, c1, campaigns };
  if (before) return previous;
  return { ...previous, complete: fingerprint(snapshot, c2Tables) };
}
