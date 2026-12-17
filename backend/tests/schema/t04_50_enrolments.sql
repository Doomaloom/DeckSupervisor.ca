-- t04_50 enrolments, custom roster groups and level edits (M5-4, migrations 0202, 0220): opaque ids
-- scoped to a class and a session; no name and no name hash anywhere; ids of one session or class can
-- never be read or written through another; level edits for the covered class only inside the window;
-- an identical class code in a new session has no link to earlier marks. Fixture: content_world.sql.
\set ON_ERROR_STOP on
\o /dev/null
begin;
\ir fixtures/schedule_world.sql
\ir fixtures/content_world.sql
select t_content.world();
select t_sched.at('2040-01-06 12:00');

-- ---- registering ---------------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
create temp table t_reg as select * from t_content.reg(t_support.id('cA'), array[t_content.key(1), t_content.key(2), t_content.key(3)]);
grant all on t_reg to public;
select t_support.eq((select count(*) from t_reg where enrolment_id is not null), 3::bigint, 't04_register three keys create three opaque enrolment ids');
create temp table t_reg2 as select * from t_content.reg(t_support.id('cA'), array[t_content.key(3), t_content.key(1), t_content.key(2)]);
select t_support.eq((select count(*) from t_reg r join t_reg2 r2 using (match_key, enrolment_id)), 3::bigint, 't04_register the same keys in another order give the same ids');
select t_support.eq((select count(*) from public.enrolments where class_id = t_support.id('cA')), 3::bigint, 't04_register and create nothing new');
select t_support.eq((select count(*) from t_content.reg(t_support.id('cA'), array[t_content.key(4), t_content.key(4)]) where enrolment_id is null), 2::bigint, 't04_register a key sent twice is returned for review (both null), never merged');
select t_support.eq((select count(*) from public.enrolments where class_id = t_support.id('cA')), 3::bigint, 't04_register and nothing was created for it');
select t_support.check((select enrolment_id from t_content.reg(t_support.id('cB'), array[t_content.key(1)])) is not null
  and (select enrolment_id from t_content.reg(t_support.id('cB'), array[t_content.key(1)])) <> (select enrolment_id from t_reg where match_key = t_content.key(1)),
  't04_register the same key in another class of the session is an independent enrolment (ids are scoped to the class)');
select t_support.eq((select count(*) from public.enrolments where class_id = t_support.id('cB')), 1::bigint, 't04_register and it is repeatable without a second row in that class');
select t_support.eq((select count(*) from public.enrolments where class_id = t_support.id('cA')), 3::bigint, 't04_register and class A still holds its three');
select t_support.denies($$select * from t_content.reg(t_support.id('cA'), array['not a key'])$$, '22023', 't04_register a malformed key is refused', 'invalid key');
select t_support.denies($$select * from t_content.reg(t_support.id('cA'), array[null]::text[])$$, '22023', 't04_register a null key is refused', 'invalid key');
select t_support.denies($$select * from t_content.reg(t_support.id('cA'), null)$$, '22023', 't04_register a null list is refused', 'at most');
select t_support.denies($$select * from t_content.reg(t_support.id('cA'), (select array_agg(t_content.key(g)) from generate_series(1, 201) g))$$, '22023', 't04_register more than 200 keys per call are refused', 'at most');
select t_support.denies($$select * from t_content.reg(t_support.id('cL1'), array[t_content.key(1)])$$, '42501', 't04_register a class of another supervisor''s session is refused', 'not allowed');
select t_support.as_owner();
-- the same key in another session gets its own enrolment
select t_support.as_user(t_support.uid(7));
select t_support.check((select enrolment_id from t_content.reg(t_support.id('cAM'), array[t_content.key(1)])) is not null
  and (select enrolment_id from t_content.reg(t_support.id('cAM'), array[t_content.key(1)])) <> (select enrolment_id from t_reg where match_key = t_content.key(1)),
  't04_register the same key in the morning session is a different enrolment (nothing links the sessions)');
select t_support.as_user(t_support.uid(5));
select t_support.denies($$select * from t_content.reg(t_support.id('cA'), array[t_content.key(9)])$$, '42501', 't04_register an instructor cannot register enrolments', 'not allowed');
select t_support.as_user(t_support.uid(3));
select t_support.denies($$select * from t_content.reg(t_support.id('cA'), array[t_content.key(9)])$$, '42501', 't04_register the Maple programmer cannot', 'not allowed');
select t_support.denies($$select * from t_content.reg(gen_random_uuid(), array[t_content.key(9)])$$, '42501', 't04_register an unknown class reads the same', 'not allowed');
select t_support.as_user(t_support.uid(2));
select t_support.check((select enrolment_id from t_content.reg(t_support.id('cC'), array[t_content.key(20)])) is not null, 't04_register an overseeing programmer can register');
select t_support.as_anon();
select t_support.denies($$select * from t_content.reg(t_support.id('cA'), array[t_content.key(9)])$$, '42501', 't04_register anon cannot execute');
select t_support.as_owner();
-- per-class bound
insert into public.enrolments (session_id, class_id, created_by_account_id)
  select t_support.id('S3'), t_support.id('cX'), t_support.uid(15) from generate_series(1, 299);
select t_support.as_user(t_support.uid(12));
select t_support.check((select enrolment_id from t_content.reg(t_support.id('cX'), array[t_content.key(30)])) is not null, 't04_bound the 300th enrolment of a class is accepted');
select t_support.denies($$select * from t_content.reg(t_support.id('cX'), array[t_content.key(31)])$$, '55000', 't04_bound the 301st is refused', 'too many');
select t_support.as_owner();

-- ---- reading and the column shape ----------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(5));
select t_support.eq((select count(*) from public.enrolments where class_id = t_support.id('cA')), 3::bigint, 't04_read Jo reads the enrolment ids of her class A');
select t_support.eq((select count(*) from public.enrolments where class_id <> all (array[t_support.id('cA'), t_support.id('cB'), t_support.id('cAM'), t_support.id('cPM')])), 0::bigint, 't04_read and of no class that is not hers');
select t_support.as_user(t_support.uid(10));
select t_support.eq((select count(*) from public.enrolments where class_id = t_support.id('cA')), 0::bigint, 't04_read Dana cannot read class A''s enrolments (another instructor)');
select t_support.eq((select count(*) from public.enrolments where class_id = t_support.id('cC')), 1::bigint, 't04_read but her own class C');
select t_support.as_user(t_support.uid(15));
select t_support.eq((select count(*) from public.enrolments where session_id <> t_support.id('S3')), 0::bigint, 't04_read Kim reads nothing of another session');
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.enrolments where session_id = t_support.id('S1')), 5::bigint, 't04_read the responsible supervisor reads all of S1');
select t_support.as_user(t_support.uid(3));
select t_support.eq((select count(*) from public.enrolments), 0::bigint, 't04_read the Maple programmer reads none');
select t_support.as_user(t_support.uid(4));
select t_support.eq((select count(*) from public.enrolments), 0::bigint, 't04_read a supervisor with no duty reads none');
select t_support.denies($$select * from public.enrolment_aliases$$, '42501', 't04_read the match keys are not readable by authenticated');
select t_support.denies($$insert into public.enrolment_aliases values (t_support.id('S1'), t_support.id('cA'), gen_random_uuid(), repeat('a', 64))$$, '42501', 't04_read nor writable');
select t_support.as_service();
select t_support.denies($$select * from public.enrolment_aliases$$, '42501', 't04_read nor by service_role');
select t_support.denies($$select * from public.enrolments$$, '42501', 't04_read service_role has no grant on enrolments either');
select t_support.as_anon();
select t_support.denies($$select * from public.enrolments$$, '42501', 't04_read anon reads none');
select t_support.as_owner();
select t_support.eq((select count(*) from information_schema.columns where table_schema = 'public'
  and table_name in ('enrolments','custom_roster_groups','custom_roster_group_classes','custom_roster_members','roster_class_level_edits','roster_enrolment_level_edits')
  and column_name ~* '(name|hash|email|phone|birth|medical|contact|student)'), 0::bigint, 't04_privacy no name, hash, contact or medical column on the participant tables');
select t_support.eq((select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns where table_schema = 'public' and table_name = 'enrolment_aliases'), 'session_id,class_id,enrolment_id,match_key', 't04_privacy the only key material is the keyed, class-scoped match key');
select t_support.denies($$update public.enrolments set class_id = t_support.id('cB') where class_id = t_support.id('cA')$$, '42501', 't04_privacy an enrolment never moves to another class', 'never moves');
select t_support.denies($$delete from public.enrolments where class_id = t_support.id('cA')$$, '42501', 't04_privacy an enrolment is never deleted', 'never moves');
select t_support.denies($$insert into public.enrolments (session_id, class_id, created_by_account_id) values (t_support.id('S3'), t_support.id('cA'), t_support.uid(7))$$, '23503', 't04_privacy the keys refuse a class of another session');
select t_support.denies($$update public.enrolment_aliases set match_key = repeat('b', 64)$$, '42501', 't04_privacy a match key is never changed', 'never changed');

-- ---- level edits: the supervisor only, the covered class only ---------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
select public.set_class_level(t_support.id('cA'), 'Swimmer 2');
select t_support.eq((select level from public.roster_class_level_edits where class_id = t_support.id('cA')), 'Swimmer 2', 't04_level the responsible supervisor edits a class level');
select t_support.as_user(t_support.uid(5));
select t_support.eq((select level from public.roster_class_level_edits where class_id = t_support.id('cA')), 'Swimmer 2', 't04_level the class instructor reads the override');
select t_support.denies($$select public.set_class_level(t_support.id('cA'), 'Swimmer 3')$$, '42501', 't04_level but cannot make it (no staff-wide roster edits)', 'not allowed');
select t_support.denies($$select public.set_enrolment_level(t_support.id('cA'), (select enrolment_id from t_reg limit 1), 'Swimmer 3')$$, '42501', 't04_level nor an enrolment level', 'not allowed');
select t_support.denies($$insert into public.roster_class_level_edits (class_id, session_id, level, updated_by_account_id) values (t_support.id('cB'), t_support.id('S1'), 'x', t_support.uid(5))$$, '42501', 't04_level nor insert directly');
select t_support.as_user(t_support.uid(10));
select t_support.eq((select count(*) from public.roster_class_level_edits), 0::bigint, 't04_level another instructor reads no edit of class A');
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select public.set_class_level(t_support.id('cA'), '  ')$$, '22023', 't04_level a blank level is refused', 'invalid level');
select t_support.denies($$select public.set_class_level(t_support.id('cA'), 'call 416-555-0100')$$, '22023', 't04_level phone-like text is refused', 'invalid level');
select t_support.denies($$select public.set_class_level(t_support.id('cA'), repeat('x', 41))$$, '22023', 't04_level a level beyond 40 characters is refused', 'invalid level');
select t_support.denies($$select public.set_class_level(t_support.id('cL1'), 'x')$$, '42501', 't04_level a class of another supervisor''s session is refused', 'not allowed');
select public.set_enrolment_level(t_support.id('cA'), (select enrolment_id from t_reg where match_key = t_content.key(1)), 'Swimmer 3');
select t_support.eq((select level from public.roster_enrolment_level_edits where enrolment_id = (select enrolment_id from t_reg where match_key = t_content.key(1))), 'Swimmer 3', 't04_level an enrolment level is saved for its class');
select t_support.denies($$select public.set_enrolment_level(t_support.id('cB'), (select enrolment_id from t_reg where match_key = t_content.key(1)), 'Swimmer 3')$$, '42501', 't04_level an enrolment of class A cannot be edited through class B', 'not allowed');
select t_support.denies($$select public.set_enrolment_level(t_support.id('cA'), (select id from public.enrolments where class_id = t_support.id('cAM') limit 1), 'Swimmer 3')$$, '42501', 't04_level nor an enrolment of another session through class A', 'not allowed');
select t_support.denies($$select public.set_enrolment_level(t_support.id('cA'), gen_random_uuid(), 'Swimmer 3')$$, '42501', 't04_level an unknown enrolment reads the same', 'not allowed');
select public.set_enrolment_level(t_support.id('cA'), (select enrolment_id from t_reg where match_key = t_content.key(1)), null);
select t_support.eq((select count(*) from public.roster_enrolment_level_edits), 0::bigint, 't04_level a null level clears the enrolment edit');
-- A failure after both writes must roll back the class and all overrides.
select public.set_enrolment_level(t_support.id('cA'), enrolment_id, 'Swimmer 4')
  from t_reg where match_key in (t_content.key(1), t_content.key(2));
select t_support.as_owner();
create function pg_temp.reject_bulk_delete() returns trigger language plpgsql as $$
begin
  raise exception 'injected delete failure' using errcode = '55000';
end
$$;
create trigger reject_bulk_delete after delete on public.roster_enrolment_level_edits
  for each statement execute function pg_temp.reject_bulk_delete();
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select public.set_class_level(t_support.id('cA'), 'Swimmer 5')$$, '55000', 't04_level bulk assignment fails together', 'injected delete failure');
select t_support.denies($$select public.set_class_level(t_support.id('cA'), null)$$, '55000', 't04_level reset fails together', 'injected delete failure');
select t_support.eq((select level from public.roster_class_level_edits where class_id = t_support.id('cA')), 'Swimmer 2', 't04_level failure preserves the class edit');
select t_support.eq((select count(*) from public.roster_enrolment_level_edits where class_id = t_support.id('cA') and level = 'Swimmer 4'), 2::bigint, 't04_level failure preserves both overrides');
select t_support.as_owner();
drop trigger reject_bulk_delete on public.roster_enrolment_level_edits;
select t_support.as_user(t_support.uid(7));
select public.set_class_level(t_support.id('cA'), 'Swimmer 5');
select t_support.as_user(t_support.uid(5));
select t_support.eq((select level from public.roster_class_level_edits where class_id = t_support.id('cA')), 'Swimmer 5', 't04_level reload sees the new class level');
select t_support.eq((select count(*) from public.roster_enrolment_level_edits where class_id = t_support.id('cA')), 0::bigint, 't04_level reload sees no stale overrides');
select t_support.as_user(t_support.uid(7));
select public.set_enrolment_level(t_support.id('cA'), enrolment_id, 'Swimmer 6')
  from t_reg where match_key in (t_content.key(1), t_content.key(2));
select t_support.eq((select count(*) from public.roster_enrolment_level_edits where class_id = t_support.id('cA') and level = 'Swimmer 6'), 2::bigint, 't04_level later individual edits persist');
select public.set_class_level(t_support.id('cA'), null);
select t_support.eq((select count(*) from public.roster_enrolment_level_edits where class_id = t_support.id('cA')), 0::bigint, 't04_level reset removes both overrides');
select t_support.eq((select count(*) from public.roster_class_level_edits), 0::bigint, 't04_level and the class edit');
select public.set_class_level(t_support.id('cA'), 'Swimmer 2');
select public.set_enrolment_level(t_support.id('cA'), (select enrolment_id from t_reg where match_key = t_content.key(2)), 'Swimmer 4');
select t_support.as_owner();
select t_support.denies($$insert into public.roster_enrolment_level_edits (class_id, enrolment_id, session_id, level, updated_by_account_id) values (t_support.id('cB'), (select enrolment_id from t_reg limit 1), t_support.id('S1'), 'x', t_support.uid(7))$$, '23503', 't04_level the keys refuse an enrolment of another class even for the owner');
select t_support.as_anon();
select t_support.denies($$select public.set_class_level(t_support.id('cA'), 'x')$$, '42501', 't04_level anon cannot execute');
select t_support.as_owner();

-- ---- substitutes: covered class only, inside the window --------------------------------------------------------------------------------------
select t_sched.at('2040-01-06 20:00');
select t_support.as_user(t_support.uid(7));
insert into t_support.ids values ('GO', gen_random_uuid());
select public.save_custom_roster_group(t_support.id('GO'), t_support.id('S1'), 'Casey group', 6::smallint, array[t_support.id('cA')], array[]::uuid[], 0);
select t_content.reg(t_support.id('cB'), array[t_content.key(77)]);
insert into t_support.ids select 'rsA', id from public.offer_coverage(t_support.id('d_casey'), t_support.uid(4), array[t_support.id('mA')]);
select t_support.as_user(t_support.uid(5));
insert into t_support.ids select 'rsS', id from public.offer_coverage(t_support.id('d_jo'), t_support.uid(9));
select t_sched.at('2040-01-07 08:00');
select t_support.as_user(t_support.uid(4));
select t_support.denies($$select public.set_class_level(t_support.id('cA'), 'Swimmer 5')$$, '42501', 't04_substitute before the window opens Alex cannot edit', 'not allowed');
select t_sched.at('2040-01-07 09:30');
select public.accept_coverage(t_support.id('rsA'), 1);
select t_support.as_user(t_support.uid(9));
select public.accept_coverage(t_support.id('rsS'), 1);
select t_sched.at('2040-01-07 10:00');
select t_support.as_user(t_support.uid(4));
select public.set_class_level(t_support.id('cA'), 'Swimmer 5');
select t_support.eq((select level from public.roster_class_level_edits where class_id = t_support.id('cA')), 'Swimmer 5', 't04_substitute a supervisor substitute edits the class level of the covered class A');
select public.set_enrolment_level(t_support.id('cA'), (select enrolment_id from t_reg where match_key = t_content.key(3)), 'Swimmer 6');
select t_support.eq((select count(*) from public.roster_enrolment_level_edits where level = 'Swimmer 6'), 1::bigint, 't04_substitute and an enrolment level of class A');
select t_support.check((select count(*) from t_content.reg(t_support.id('cA'), array[t_content.key(3)]) where enrolment_id is not null) = 1, 't04_substitute and resolves enrolments of class A');
select t_support.denies($$select public.set_class_level(t_support.id('cB'), 'Swimmer 5')$$, '42501', 't04_substitute but not the neighbouring class B of the same instructor', 'not allowed');
select t_support.denies($$select public.set_class_level(t_support.id('cC'), 'Swimmer 5')$$, '42501', 't04_substitute nor class C', 'not allowed');
select t_support.denies($$select public.set_class_level(t_support.id('cX'), 'Swimmer 5')$$, '42501', 't04_substitute nor class X of the other session on the shared shift', 'not allowed');
select t_support.denies($$select * from t_content.reg(t_support.id('cB'), array[t_content.key(3)])$$, '42501', 't04_substitute nor register in class B', 'not allowed');
-- a substitute covering class A registers its own key there: nothing reveals that class B holds the same key
select t_support.check((select enrolment_id from t_content.reg(t_support.id('cA'), array[t_content.key(77)])) is not null, 't04_substitute the same key already registered in class B gives Alex an enrolment of his own class (no oracle on class B)');
select t_support.eq((select count(*) from public.enrolments where class_id = t_support.id('cB')), 0::bigint, 't04_substitute and he still reads nothing of class B');
-- groups: every listed class needs supervisor authority
select t_support.denies($$select public.save_custom_roster_group(gen_random_uuid(), t_support.id('S1'), 'x', 1::smallint, array[t_support.id('cA'), t_support.id('cB')], array[]::uuid[], 0)$$, '42501', 't04_substitute a substitute who covers only class A cannot group class B with it', 'not allowed');
select t_support.check(public.save_custom_roster_group(gen_random_uuid(), t_support.id('S1'), 'Alex group', 1::smallint, array[t_support.id('cA')], array[]::uuid[], 0) is not null, 't04_substitute but groups class A alone');
-- a bad payload says the same thing for an existing foreign group id and a random id; a good payload on a foreign id is refused
select t_support.denies($$select public.save_custom_roster_group(t_support.id('GO'), t_support.id('S1'), null, 1::smallint, array[t_support.id('cA')], array[]::uuid[], 1)$$, '22023', 't04_oracle a bad payload on another owner''s group id answers 22023', 'invalid group');
select t_support.denies($$select public.save_custom_roster_group(gen_random_uuid(), t_support.id('S1'), null, 1::smallint, array[t_support.id('cA')], array[]::uuid[], 0)$$, '22023', 't04_oracle and the same on a random id (no existence signal)', 'invalid group');
select t_support.denies($$select public.save_custom_roster_group(t_support.id('GO'), t_support.id('S1'), 'Taken over', 1::smallint, array[t_support.id('cA')], array[]::uuid[], 1)$$, '42501', 't04_oracle a valid payload on another owner''s group is the uniform denial', 'not allowed');
select t_support.denies($$select public.delete_custom_roster_group(t_support.id('GO'), 1)$$, '42501', 't04_oracle nor may he delete it', 'not allowed');
select t_support.denies($$select public.delete_custom_roster_group(gen_random_uuid(), 1)$$, '42501', 't04_oracle an unknown id reads the same', 'not allowed');
select t_support.as_user(t_support.uid(9));
select t_support.denies($$select public.set_class_level(t_support.id('cA'), 'Swimmer 7')$$, '42501', 't04_substitute but an instructor-capacity substitute edits no level', 'not allowed');
select t_support.denies($$select * from t_content.reg(t_support.id('cA'), array[t_content.key(3)])$$, '42501', 't04_substitute nor register enrolments', 'not allowed');
select t_support.eq((select count(*) from public.enrolments where class_id = t_support.id('cA')), 4::bigint, 't04_substitute but she reads the enrolment ids of the covered class (instructor rights)');
select t_sched.at('2040-01-07 12:29:59');
select t_support.as_user(t_support.uid(4));
select public.set_class_level(t_support.id('cA'), 'Swimmer 8');
select t_support.check(true, 't04_substitute one second before the end Alex still edits');
select t_sched.at('2040-01-07 12:30:00');
select t_support.denies($$select public.set_class_level(t_support.id('cA'), 'Swimmer 9')$$, '42501', 't04_substitute at the end instant (exclusive) the access is gone', 'not allowed');
select t_support.denies($$select public.set_enrolment_level(t_support.id('cA'), (select enrolment_id from t_reg where match_key = t_content.key(3)), null)$$, '42501', 't04_substitute nor an enrolment level', 'not allowed');
select t_support.eq((select count(*) from public.roster_class_level_edits), 0::bigint, 't04_substitute and no longer reads the edit');
select t_support.as_owner();
select t_sched.at('2040-01-06 12:00');

-- ---- custom roster groups ------------------------------------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
insert into t_support.ids values ('G', gen_random_uuid());
select t_support.eq(public.save_custom_roster_group(t_support.id('G'), t_support.id('S1'), 'Mixed A group', 6::smallint,
  array[t_support.id('cA')], (select array_agg(enrolment_id) from t_reg), 0), t_support.id('G'), 't04_group the supervisor saves a group of enrolments of its source class');
select t_support.eq((select count(*) from public.custom_roster_members where group_id = t_support.id('G')), 3::bigint, 't04_group with three members');
select t_support.denies($$select public.save_custom_roster_group(t_support.id('G'), t_support.id('S1'), 'Mixed A group', 6::smallint, array[t_support.id('cA')], (select array_agg(enrolment_id) from t_reg), 0)$$, '40001', 't04_group saving an existing group at revision 0 is stale', 'reload');
select t_support.eq(public.save_custom_roster_group(t_support.id('G'), t_support.id('S1'), 'Renamed', 6::smallint,
  array[t_support.id('cA'), t_support.id('cB')], (select array_agg(enrolment_id) from t_reg limit 2), 1), t_support.id('G'), 't04_group an update at the current revision replaces the members atomically');
select t_support.eq((select count(*) from public.custom_roster_members where group_id = t_support.id('G')) || ':' || (select count(*) from public.custom_roster_group_classes where group_id = t_support.id('G')) || ':' || (select revision from public.custom_roster_groups where id = t_support.id('G')), '3:2:2', 't04_group three members (arrays aggregate all), two source classes, revision 2');
select t_support.denies($$select public.save_custom_roster_group(t_support.id('G'), t_support.id('S1'), 'x', 6::smallint, array[t_support.id('cA')], array[]::uuid[], 1)$$, '40001', 't04_group a stale revision is refused', 'stale');
select t_support.denies($$select public.save_custom_roster_group(gen_random_uuid(), t_support.id('S1'), 'x', 6::smallint, array[t_support.id('cA')], (select array_agg(id) from public.enrolments where class_id = t_support.id('cC')), 0)$$, '42501', 't04_group an enrolment of class C cannot join a group whose source is class A', 'not allowed');
select t_support.denies($$select public.save_custom_roster_group(gen_random_uuid(), t_support.id('S1'), 'x', 6::smallint, array[t_support.id('cA')], (select array_agg(id) from public.enrolments where class_id = t_support.id('cAM')), 0)$$, '42501', 't04_group nor an enrolment of another session', 'not allowed');
select t_support.denies($$select public.save_custom_roster_group(gen_random_uuid(), t_support.id('S1'), 'x', 6::smallint, array[t_support.id('cAM')], array[]::uuid[], 0)$$, '42501', 't04_group nor a source class of another session', 'not allowed');
select t_support.denies($$select public.save_custom_roster_group(gen_random_uuid(), t_support.id('S1'), 'call a@example.test', 6::smallint, array[t_support.id('cA')], array[]::uuid[], 0)$$, '22023', 't04_group an email-like label is refused', 'invalid group');
select t_support.denies($$select public.save_custom_roster_group(gen_random_uuid(), t_support.id('S1'), 'x', 9::smallint, array[t_support.id('cA')], array[]::uuid[], 0)$$, '22023', 't04_group a weekday outside 1 to 7 is refused', 'invalid group');
select t_support.denies($$select public.save_custom_roster_group(null, t_support.id('S1'), 'x', 6::smallint, array[t_support.id('cA')], array[]::uuid[], 0)$$, '42501', 't04_group a group needs its client id', 'not allowed');
select t_support.as_owner();
select t_support.denies($$insert into public.custom_roster_members (group_id, session_id, enrolment_id) values (t_support.id('G'), t_support.id('S1'), (select id from public.enrolments where class_id = t_support.id('cC') limit 1))$$, '23514', 't04_group the table guard refuses a member outside the source classes even for the owner', 'source class');
select t_support.denies($$insert into public.custom_roster_members (group_id, session_id, enrolment_id) values (t_support.id('G'), t_support.id('S3'), (select id from public.enrolments where class_id = t_support.id('cX') limit 1))$$, '23514', 't04_group nor an enrolment of another session (the guard runs before the composite key)');
select t_support.as_user(t_support.uid(7));
-- who reads and who writes a group
select t_support.eq((select count(*) from public.custom_roster_groups) + (select count(*) from public.custom_roster_members), 6::bigint, 't04_group the owner reads the group and its members');
select t_support.as_user(t_support.uid(5));
select t_support.eq((select count(*) from public.custom_roster_groups) + (select count(*) from public.custom_roster_members) + (select count(*) from public.custom_roster_group_classes), 0::bigint, 't04_group an instructor reads no group');
select t_support.denies($$select public.save_custom_roster_group(gen_random_uuid(), t_support.id('S1'), 'x', 6::smallint, array[t_support.id('cA')], array[]::uuid[], 0)$$, '42501', 't04_group nor saves one', 'not allowed');
select t_support.as_user(t_support.uid(2));
select t_support.denies($$select public.save_custom_roster_group(gen_random_uuid(), t_support.id('S1'), 'x', 6::smallint, array[t_support.id('cA')], array[]::uuid[], 0)$$, '42501', 't04_group an overseeing programmer has no supervisor tools: refused', 'not allowed');
select t_support.eq((select count(*) from public.custom_roster_groups), 0::bigint, 't04_group and reads none');
select t_support.as_owner();
-- the supervisor changes: the owner loses the group, the new responsible supervisor reads it but cannot overwrite it
select t_support.as_user(t_support.uid(12));
select public.assign_session_supervisor(t_support.id('S1'), t_support.id('des4'), t_sched.rev(t_support.id('S1')));
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.custom_roster_groups) + (select count(*) from public.custom_roster_members), 0::bigint, 't04_group the former owner reads nothing once his tools end');
select t_support.denies($$select public.save_custom_roster_group(t_support.id('G'), t_support.id('S1'), 'x', 6::smallint, array[t_support.id('cA')], array[]::uuid[], 2)$$, '42501', 't04_group nor overwrites his group', 'not allowed');
select t_support.denies($$select public.delete_custom_roster_group(t_support.id('G'), 2)$$, '42501', 't04_group nor deletes it', 'not allowed');
select t_support.as_user(t_support.uid(4));
select t_support.eq((select count(*) from public.custom_roster_groups), 3::bigint, 't04_group the new responsible supervisor reads the group');
select t_support.denies($$select public.save_custom_roster_group(t_support.id('G'), t_support.id('S1'), 'x', 6::smallint, array[t_support.id('cA')], array[]::uuid[], 2)$$, '42501', 't04_group but cannot overwrite another owner''s group', 'not allowed');
select t_support.denies($$select public.delete_custom_roster_group(t_support.id('G'), 2)$$, '42501', 't04_group nor delete it', 'not allowed');
select t_support.as_owner();
select t_support.as_user(t_support.uid(12));
select public.assign_session_supervisor(t_support.id('S1'), t_support.id('des7'), t_sched.rev(t_support.id('S1')));
select t_support.as_user(t_support.uid(7));
select t_support.denies($$select public.delete_custom_roster_group(t_support.id('G'), 1)$$, '40001', 't04_group delete with a stale revision is refused', 'reload');
select public.delete_custom_roster_group(t_support.id('G'), 2);
select t_support.eq((select count(*) from public.custom_roster_groups where id = t_support.id('G')) + (select count(*) from public.custom_roster_members where group_id = t_support.id('G')) + (select count(*) from public.custom_roster_group_classes where group_id = t_support.id('G')), 0::bigint, 't04_group the owner deletes the group with its members');
select t_support.as_owner();
select t_support.eq((select count(*) from public.enrolments where class_id = t_support.id('cA')), 4::bigint, 't04_group deleting a group never deletes an enrolment');

-- ---- an identical class code in a new session has no link to earlier marks ----------------------------------------------------------------------------------
select t_support.as_owner();
insert into t_support.ids values ('SN', t_sched.other_session(7, 'cedar', 'A'));
select t_support.eq((select code from public.classes where id = t_support.id('A_class')), 'A', 't04_newsession the new session has a class with the identical code A');
select t_support.check(t_support.id('A_class') <> t_support.id('cA') and t_support.id('A_class') <> t_support.id('cAM'), 't04_newsession and its own class id');
select t_support.as_user(t_support.uid(7));
select t_support.eq((select count(*) from public.enrolments where class_id = t_support.id('A_class')), 0::bigint, 't04_newsession the new class has no enrolments');
select t_support.eq((select count(*) from public.roster_class_level_edits where class_id = t_support.id('A_class')) + (select count(*) from public.roster_enrolment_level_edits where class_id = t_support.id('A_class')), 0::bigint, 't04_newsession no level edit follows the class code');
select t_support.check((select enrolment_id from t_content.reg(t_support.id('A_class'), array[t_content.key(1)])) is not null
  and (select enrolment_id from t_content.reg(t_support.id('A_class'), array[t_content.key(1)])) <> (select enrolment_id from t_reg where match_key = t_content.key(1)), 't04_newsession registering the same key there gives a different enrolment id');
select t_support.as_owner();
select t_support.eq((select count(*) from public.roster_class_level_edits where class_id = t_support.id('A_class')), 0::bigint, 't04_newsession and still no level edit');
select t_support.eq((select count(*) from public.enrolment_aliases where session_id = t_support.id('SN')), 1::bigint, 't04_newsession the alias is scoped to the new session');

-- ---- archived session refuses new writes ---------------------------------------------------------------------------------------------------------------------------
select t_support.as_user(t_support.uid(7));
select public.archive_session(t_support.id('S1'));
select t_support.denies($$select public.set_class_level(t_support.id('cA'), 'x')$$, '55000', 't04_archive an archived session refuses a level edit', 'archived');
select t_support.denies($$select public.set_enrolment_level(t_support.id('cA'), (select enrolment_id from t_reg limit 1), 'x')$$, '55000', 't04_archive nor an enrolment level', 'archived');
select t_support.denies($$select * from t_content.reg(t_support.id('cA'), array[t_content.key(77)])$$, '55000', 't04_archive nor new enrolments', 'archived');
select t_support.denies($$select public.save_custom_roster_group(gen_random_uuid(), t_support.id('S1'), 'x', 6::smallint, array[t_support.id('cA')], array[]::uuid[], 0)$$, '55000', 't04_archive nor a group', 'archived');
select t_support.as_owner();

rollback;
