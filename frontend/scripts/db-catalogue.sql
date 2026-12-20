-- What the schema is made of, one sorted row per object, so two databases can
-- be compared with diff: public tables, columns, constraints, indexes,
-- triggers, functions (body hash, security, settings, grants) and table
-- grants, plus the policies on public/storage/realtime, the storage buckets,
-- the realtime publication and default privileges, which a plain schema dump
-- misses. Read-only.
--
--   Local:  docker exec -i <db container> psql -U postgres -d postgres -X --csv < frontend/scripts/db-catalogue.sql
--   Hosted: supabase db query --linked -o csv -f frontend/scripts/db-catalogue.sql
SELECT kind, name, detail FROM (
  SELECT 'column' AS kind, c.relname || '.' || a.attname AS name,
         format_type(a.atttypid, a.atttypmod) || CASE WHEN a.attnotnull THEN ' not null' ELSE '' END
         || coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), '') AS detail
  FROM pg_attribute a
  JOIN pg_class c ON c.oid = a.attrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v', 'p') AND a.attnum > 0 AND NOT a.attisdropped

  UNION ALL
  SELECT 'table', c.relname,
         c.relkind::text || CASE WHEN c.relrowsecurity THEN ' rls' ELSE '' END
         || ' grants ' || coalesce(c.relacl::text, '(default)')
         || coalesce(' options ' || c.reloptions::text, '')
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v', 'p', 'S')

  UNION ALL
  SELECT 'column grant', c.relname || '.' || a.attname, a.attacl::text
  FROM pg_attribute a
  JOIN pg_class c ON c.oid = a.attrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND a.attacl IS NOT NULL AND NOT a.attisdropped

  UNION ALL
  SELECT 'constraint', cl.relname || '.' || co.conname, pg_get_constraintdef(co.oid)
  FROM pg_constraint co
  JOIN pg_class cl ON cl.oid = co.conrelid
  JOIN pg_namespace n ON n.oid = cl.relnamespace
  WHERE n.nspname = 'public'

  UNION ALL
  SELECT 'index', i.indexname, i.indexdef
  FROM pg_indexes i WHERE i.schemaname = 'public'

  UNION ALL
  SELECT 'trigger', c.relname || '.' || t.tgname, pg_get_triggerdef(t.oid)
  FROM pg_trigger t
  JOIN pg_class c ON c.oid = t.tgrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND NOT t.tgisinternal

  UNION ALL
  SELECT 'function', p.oid::regprocedure::text,
         'returns ' || pg_get_function_result(p.oid)
         || CASE WHEN p.prosecdef THEN ' definer' ELSE ' invoker' END
         || ' ' || p.provolatile::text
         || coalesce(' config ' || p.proconfig::text, '')
         || ' grants ' || coalesce(p.proacl::text, '(default)')
         || ' body ' || md5(p.prosrc)
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'

  UNION ALL
  SELECT 'policy', schemaname || '.' || tablename || '.' || policyname,
         permissive || ' ' || roles::text || ' ' || cmd
         || ' using ' || coalesce(qual, '-') || ' check ' || coalesce(with_check, '-')
  FROM pg_policies WHERE schemaname IN ('public', 'storage', 'realtime')

  UNION ALL
  SELECT 'bucket', id, public::text || ' ' || coalesce(file_size_limit::text, '-')
         || ' ' || coalesce(allowed_mime_types::text, '-')
  FROM storage.buckets

  UNION ALL
  SELECT 'publication', schemaname || '.' || tablename, pubname
  FROM pg_publication_tables WHERE pubname = 'supabase_realtime'

  UNION ALL
  SELECT 'default privilege',
         pg_get_userbyid(d.defaclrole) || ' ' || coalesce(ns.nspname, '(all schemas)') || ' ' || d.defaclobjtype::text,
         d.defaclacl::text
  FROM pg_default_acl d LEFT JOIN pg_namespace ns ON ns.oid = d.defaclnamespace
  WHERE ns.nspname IS NULL OR ns.nspname = 'public'
) AS catalogue
ORDER BY kind, name, detail;
