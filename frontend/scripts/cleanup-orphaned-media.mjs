/**
 * List storage objects that no transcript or job row links to. It only reads.
 *
 * Not everything it lists is rubbish: a recording that was stored but never
 * linked, or a failed job's result that a retry will use, is listed too.
 *
 * Examples:
 *   node scripts/cleanup-orphaned-media.mjs
 *   node scripts/cleanup-orphaned-media.mjs --min-age-hours 48 --verbose
 */
import { createClient } from '@supabase/supabase-js'
import cleanupCore from './cleanup-orphaned-media-core.js'

const { parseReportOptions, runReport } = cleanupCore

const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!supabaseUrl || !serviceRoleKey) {
  console.error('Missing SUPABASE_URL/NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
  process.exit(1)
}

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
})

try {
  const options = parseReportOptions(process.argv.slice(2))
  const url = new URL(supabaseUrl)
  await runReport(supabase, options, console, url.origin)
} catch (error) {
  console.error('Report failed:', error)
  process.exit(1)
}
