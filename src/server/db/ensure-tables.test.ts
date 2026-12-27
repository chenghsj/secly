import Database from 'better-sqlite3'
import { getTableConfig } from 'drizzle-orm/sqlite-core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ensureTables } from './ensure-tables'
import * as schema from './schema'

let sqlite: Database.Database

function listTables() {
  return sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .pluck()
    .all()
}

beforeEach(() => {
  sqlite = new Database(':memory:')
})

afterEach(() => {
  sqlite.close()
})

describe('ensureTables', () => {
  it('creates every schema table with matching columns', () => {
    ensureTables(sqlite)

    const tables = Object.values(schema).map((table) => getTableConfig(table))

    expect(listTables().sort()).toEqual(tables.map(({ name }) => name).sort())

    for (const { columns, name } of tables) {
      expect(sqlite.pragma(`table_info(${name})`)).toEqual(
        columns.map((column, cid) => ({
          cid,
          dflt_value:
            column.default === undefined ? null : `'${String(column.default)}'`,
          name: column.name,
          notnull: column.notNull ? 1 : 0,
          pk: column.primary ? 1 : 0,
          type: column.getSQLType().toUpperCase(),
        })),
      )
    }
  })

  it('adds missing tables without touching an existing table or its rows', () => {
    // The layout older installs have, where two columns were added later.
    const existingTableSql =
      "CREATE TABLE repository_variable_locks (id text PRIMARY KEY NOT NULL, repository text NOT NULL, variable_name text NOT NULL, created_at text NOT NULL, scope text NOT NULL, environment_name text DEFAULT '' NOT NULL)"
    const readLocks = () =>
      sqlite.prepare('SELECT * FROM repository_variable_locks').all()

    sqlite.exec(existingTableSql)
    sqlite.exec(
      "INSERT INTO repository_variable_locks VALUES ('1', 'cheng/foo', 'API_URL', '2026-01-01', 'repository-variables', '')",
    )
    const locksBefore = readLocks()

    ensureTables(sqlite)

    expect(locksBefore).toHaveLength(1)
    expect(readLocks()).toEqual(locksBefore)
    expect(
      sqlite
        .prepare('SELECT sql FROM sqlite_master WHERE name = ?')
        .pluck()
        .get('repository_variable_locks'),
    ).toBe(existingTableSql)
    expect(listTables()).toHaveLength(Object.keys(schema).length)
  })

  it('writes nothing when every table already exists', () => {
    ensureTables(sqlite)
    const schemaVersion = sqlite.pragma('schema_version', { simple: true })

    ensureTables(sqlite)

    expect(sqlite.pragma('schema_version', { simple: true })).toBe(
      schemaVersion,
    )
  })
})
