\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/results_world.sql
select t_sched.world();
select t_sched.at('2040-01-06 20:00');
select t_res.act('7');
insert into t_support.ids select 'cov1', id from public.offer_coverage(t_support.id('d_jo'),t_support.uid(9));
select t_res.act('9');
select public.accept_coverage(t_support.id('cov1'),1);
select t_res.act('postgres');
select t_sched.at('2040-01-07 09:30');
select t_res.act('2');
select t_res.put(jsonb_build_array(t_res.course(1,1,jsonb_build_array(t_res.sw(1,1,'1'))),
                                  t_res.course(2,2,jsonb_build_array(t_res.sw(2,2,'2')))));
select t_res.ap(t_res.op(1));
select t_res.ap(t_res.op(2,1));
select t_res.ap(t_res.op(3,0,2,2));
select t_res.ap(t_res.op(4,1,2,2,'2026-10-05','{"action":"delete","payload":{}}'));
select t_res.ap(t_res.op(5,1));
select t_res.resolve(5,'current',2);
select t_res.ap(t_res.op(6,1));
select public.read_current_results(t_res.sid(),t_res.ds(),array[t_res.cls(1),t_res.cls(2)]) as page \gset
select t_support.check(:'page'::jsonb->'records'=t_res.snap()->'records'
  and jsonb_array_length(:'page'::jsonb->'records')=2 and :'page'::jsonb#>>'{records,1,deleted}'='true',
  'current rows include corrections and tombstones from both requested classes');
select t_support.check(:'page'::jsonb->'conflicts'=jsonb_build_array(t_res.conflict(6))
  and :'page'::jsonb#>>'{conflicts,0,current,revision}'='2','only open conflicts and their live revisions');
select t_support.check(:'page'::jsonb->'history'='[]' and jsonb_array_length(t_res.snap()->'history')=4
  and :'page'::jsonb->>'next' is null,'history remains available from the detail endpoint only');
select t_res.fails($q$select public.read_current_results(t_res.sid(),t_res.ds(),array[t_res.cls(1),t_res.cls(1)])$q$,
  'duplicate classes rejected','22023');
select t_res.fails($q$select public.read_current_results(t_res.sid(),t_res.ds(),array(select gen_random_uuid() from generate_series(1,33)))$q$,
  'class count bounded','22023');
select t_res.fails($q$select public.read_current_results(t_res.sid(),t_res.ds(),array[t_res.cls(1)],'bad')$q$,
  'bad cursor rejected','22023');
select t_res.refused($q$select public.read_current_results(t_res.sid(),t_res.ds(),array[t_res.cls(3)])$q$,
  'unregistered class denied');
select t_res.refused($q$select public.read_current_results(t_res.sid(),'wrong',array[t_res.cls(1)])$q$,
  'mismatched dataset denied');
select t_res.act('7');
select t_support.check(public.read_current_results(t_res.sid(),t_res.ds(),array[t_res.cls(1)])::jsonb->'records'
  = t_res.snap(1)->'records','assigned instructor receives only requested rows');
select t_res.refused($q$select public.read_current_results(t_res.sid(),t_res.ds(),array[t_res.cls(1),t_res.cls(2)])$q$,
  'one unauthorized class denies the whole page');
select t_res.act('9');
select t_support.check(json_array_length(public.read_current_results(t_res.sid(),t_res.ds(),array[t_res.cls(1)])->'records')=1,
  'current coverage permits a read');
select t_res.act('postgres');
select t_sched.at('2040-01-07 12:30');
select t_res.act('9');
select t_res.refused($q$select public.read_current_results(t_res.sid(),t_res.ds(),array[t_res.cls(1)],'0after')$q$,
  'coverage ending denies even a continuation');
select t_res.act('2');
select public.unlink_session_instructor(t_res.sid(),t_res.ins(1));
select t_res.act('7');
select t_res.refused($q$select public.read_current_results(t_res.sid(),t_res.ds(),array[t_res.cls(1)])$q$,
  'unlink denies the next read');
select t_res.act('anon');
select t_res.denied($q$select public.read_current_results(t_res.sid(),t_res.ds(),array[t_res.cls(1)])$q$,
  'anonymous access denied');
select t_res.act('service');
select t_res.denied($q$select public.read_current_results(t_res.sid(),t_res.ds(),array[t_res.cls(1)])$q$,
  'service and tablet clients cannot use the browser RPC');

-- Synthetic rows exercise both limits and the transition from rows to conflicts.
select t_res.act('postgres');
insert into public.result_records
select t_res.sid(),t_res.rec(n),t_res.cls(1),t_res.enr(1),1,jsonb_build_object('recordId',t_res.rec(n))
from generate_series(1,4095) n;
select t_res.act('2');
do $$
declare p json; q json;
begin
  p := public.read_current_results(t_res.sid(),t_res.ds(),array[t_res.cls(1)]);
  q := public.read_current_results(t_res.sid(),t_res.ds(),array[t_res.cls(1)],p->>'next');
  perform t_support.check(json_array_length(p->'records')=4096 and json_array_length(p->'conflicts')=0
    and json_array_length(q->'records')=0 and json_array_length(q->'conflicts')=1 and q->>'next' is null,
    'continuation crosses from records to open conflicts without dropping a row');
end $$;
select t_res.act('postgres');
update public.result_records set record=record||jsonb_build_object('extra',repeat('x',4096)) where class_id=t_res.cls(1);
select t_res.act('2');
do $$
declare p json; cursor_id text; n int := 0; pages int := 0;
begin
  loop
    p := public.read_current_results(t_res.sid(),t_res.ds(),array[t_res.cls(1)],cursor_id);
    pages := pages+1;
    if pages>4 or octet_length(p::text)>8388608 then raise exception 'unbounded page'; end if;
    n := n+json_array_length(p->'records');
    cursor_id := p->>'next';
    exit when cursor_id is null;
  end loop;
  perform t_support.check(pages=3 and n=4096 and json_array_length(p->'conflicts')=1,
    'large classes paginate by serialized bytes below 8 MiB');
end $$;
rollback;
