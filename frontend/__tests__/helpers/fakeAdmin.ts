import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * A small in-memory stand-in for the admin client, for code that reads and
 * writes jobs, transcripts and failed events. It follows PostgREST's answers
 * closely enough for those chains: `.select()` after an update returns the
 * changed rows, and `maybeSingle()` one row or null.
 */

export type Row = Record<string, unknown>

type Result = { data: unknown; error: { message: string; code?: string } | null }

export class FakeAdmin {
    tables: Record<string, Row[]> = { jobs: [], transcripts: [], failed_events: [] }
    /** Updates and deletes of these tables fail without committing. */
    failingUpdates = new Set<string>()
    /** Reads of these tables fail. */
    failingReads = new Set<string>()

    from(table: string) {
        this.tables[table] ??= []
        return new FakeQuery(this, table)
    }

    rows(table: string): Row[] {
        return this.tables[table] ?? []
    }

    asClient(): SupabaseClient {
        return this as unknown as SupabaseClient
    }
}

type Filter = (row: Row) => boolean

class FakeQuery implements PromiseLike<Result> {
    private filters: Filter[] = []
    private patch: Row | null = null
    private inserted: Row | null = null
    private deleting = false
    private returning = false
    private cardinality: 'one' | 'maybe' | null = null

    constructor(private db: FakeAdmin, private table: string) {}

    select(_columns = '*') {
        if (this.patch || this.inserted) this.returning = true
        return this
    }
    insert(row: Row) {
        this.inserted = row
        return this
    }
    update(patch: Row) {
        this.patch = patch
        return this
    }
    delete() {
        this.deleting = true
        return this
    }
    eq(column: string, value: unknown) {
        this.filters.push((row) => row[column] === value)
        return this
    }
    neq(column: string, value: unknown) {
        this.filters.push((row) => row[column] !== value)
        return this
    }
    in(column: string, values: unknown[]) {
        this.filters.push((row) => values.includes(row[column]))
        return this
    }
    lt(column: string, value: string) {
        this.filters.push((row) => typeof row[column] === 'string' && (row[column] as string) < value)
        return this
    }
    is(column: string, value: null) {
        this.filters.push((row) => (row[column] ?? null) === value)
        return this
    }
    order() {
        return this
    }
    limit() {
        return this
    }
    maybeSingle() {
        this.cardinality = 'maybe'
        return Promise.resolve(this.run())
    }
    single() {
        this.cardinality = 'one'
        return Promise.resolve(this.run())
    }
    then<A, B>(
        onfulfilled?: ((value: Result) => A | PromiseLike<A>) | null,
        onrejected?: ((reason: unknown) => B | PromiseLike<B>) | null
    ) {
        return Promise.resolve(this.run()).then(onfulfilled, onrejected)
    }

    private matches(): Row[] {
        return this.db.rows(this.table).filter((row) => this.filters.every((matches) => matches(row)))
    }

    private answer(rows: Row[]): Result {
        if (this.cardinality === 'maybe') return { data: rows[0] ?? null, error: null }
        if (this.cardinality === 'one') {
            return rows.length === 1
                ? { data: rows[0], error: null }
                : { data: null, error: { message: 'expected one row', code: 'PGRST116' } }
        }
        return { data: rows, error: null }
    }

    private run(): Result {
        if (this.inserted) {
            const row: Row = { id: crypto.randomUUID(), ...this.inserted }
            this.db.rows(this.table).push(row)
            return this.returning ? this.answer([row]) : { data: null, error: null }
        }
        if (this.patch) {
            if (this.db.failingUpdates.has(this.table)) return { data: null, error: { message: 'write failed' } }
            const rows = this.matches()
            for (const row of rows) Object.assign(row, this.patch)
            return this.returning ? this.answer(rows) : { data: null, error: null }
        }
        if (this.deleting) {
            if (this.db.failingUpdates.has(this.table)) return { data: null, error: { message: 'write failed' } }
            const gone = new Set(this.matches())
            this.db.tables[this.table] = this.db.rows(this.table).filter((row) => !gone.has(row))
            return { data: null, error: null }
        }
        if (this.db.failingReads.has(this.table)) return { data: null, error: { message: 'read failed' } }
        return this.answer(this.matches())
    }
}
