set search_path='';
select json_agg(json_build_object(
  'name', n.nspname||'.'||c.relname,
  'rls', c.relrowsecurity, 'forced', c.relforcerowsecurity,
  'columns', (select json_agg(json_build_array(a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull) order by a.attnum)
              from pg_attribute a where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped),
  'keys', (select json_agg(json_build_object(
    'single',case when k.contype='f' then exists (
      select 1 from pg_index i where i.indrelid=k.conrelid and i.indisunique and i.indisvalid
        and i.indpred is null and i.indexprs is null
        and (i.indkey::smallint[])[0:i.indnkeyatts-1] <@ k.conkey
    ) end,
    'kind',k.contype,'sql',pg_get_constraintdef(k.oid),
    'target',case when k.contype='f' then k.confrelid::regclass::text end,
    'cols',array(select a.attname from unnest(k.conkey) with ordinality u(num,i) join pg_attribute a on a.attrelid=c.oid and a.attnum=u.num order by u.i)
    ) order by k.conname) from pg_constraint k where k.conrelid=c.oid and k.contype in ('p','u','f','c','x')),
  'indexes', (select json_agg(indexdef order by indexname) from pg_indexes where schemaname=n.nspname and tablename=c.relname)
) order by n.nspname,c.relname)
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where c.relkind in ('r','p') and n.nspname in ('public','app_private','auth');
