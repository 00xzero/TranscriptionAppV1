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

    /**
     * Files in Storage, by their whole key, and what is in those that are read.
     * `listError` makes listing them fail, `infoError` looking at one and
     * `downloadError` reading one.
     */
    files: string[] = []
    contents: Record<string, string> = {}
    downloadError: { message: string } | null = null
    listError: { message: string } | null = null
    infoError: { message: string } | null = null
    storage = {
        from: () => ({
            info: async (key: string) => {
                if (this.infoError) return { data: null, error: this.infoError }
                return this.files.includes(key)
                    ? { data: { name: key }, error: null }
                    : { data: null, error: { message: 'Object not found', code: 'NoSuchKey', statusCode: '404' } }
            },
            download: async (key: string) => {
                if (this.downloadError) return { data: null, error: this.downloadError }
                return this.files.includes(key)
                    ? { data: new Blob([this.contents[key] ?? '']), error: null }
                    : { data: null, error: { message: 'Object not found', statusCode: '404' } }
            },
            list: async (folder: string) => this.listError
                ? { data: null, error: this.listError }
                : {
                    data: this.files.filter((key) => key.startsWith(`${folder}/`)).map((key) => ({ name: key.slice(folder.length + 1) })),
                    error: null,
                },
        }),
    }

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
    private upserting: string[] | null = null
    private deleting = false
    private sorting: { column: string; ascending: boolean } | null = null
    private most = Infinity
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
    /** Only as `ignoreDuplicates`: a row already there stays as it is. */
    upsert(row: Row, { onConflict }: { onConflict: string; ignoreDuplicates: true }) {
        this.inserted = row
        this.upserting = onConflict.split(',')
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
    lt<T extends string | number>(column: string, value: T) {
        this.filters.push((row) => typeof row[column] === typeof value && (row[column] as T) < value)
        return this
    }
    /** Only `.not(column, 'is', null)`. */
    not(column: string, _operator: 'is', _value: null) {
        this.filters.push((row) => (row[column] ?? null) !== null)
        return this
    }
    is(column: string, value: null) {
        this.filters.push((row) => (row[column] ?? null) === value)
        return this
    }
    order(column: string, { ascending = true }: { ascending?: boolean } = {}) {
        this.sorting = { column, ascending }
        return this
    }
    limit(count: number) {
        this.most = count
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

    private read(): Row[] {
        const rows = this.matches()
        if (this.sorting) {
            const { column, ascending } = this.sorting
            rows.sort((a, b) => (String(a[column]) < String(b[column]) ? -1 : 1) * (ascending ? 1 : -1))
        }
        return rows.slice(0, this.most)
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
            const { inserted, upserting } = this
            if (upserting && this.db.failingUpdates.has(this.table)) return { data: null, error: { message: 'write failed' } }
            if (upserting && this.db.rows(this.table).some((row) => upserting.every((column) => row[column] === inserted[column]))) {
                return { data: null, error: null }
            }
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
        return this.answer(this.read())
    }
}
