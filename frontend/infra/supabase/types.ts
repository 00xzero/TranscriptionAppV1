/**
 * The typed Supabase client and the generated database types.
 *
 * database.types.ts is generated (npm run db:types) and checked by test:db;
 * never edit it by hand. Every client the app creates is a DbClient, so table
 * names, columns and RPC arguments are checked at compile time.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json, Tables } from './database.types'

export type { Database, Json, Tables }
export type DbClient = SupabaseClient<Database>
