-- Synthetic OLD database, step 3 (after the legacy SQL files): auth accounts and legacy profiles.
-- Everything is invented; emails use example.test. Account ids are fixed so the links file in
-- backend/rehearsal/fixtures/links.csv can name them. Cases (see backend/rehearsal/README.md):
--   ...0001 Casey Marlow   former programmer, owns a Team with members (full_time)
--   ...0002 / ...0003      two employees with the SAME display name "Alex Chen"
--   ...0004 Priya Nair     email changed in auth since the legacy profile was written
--   ...0005 Dana Okafor    disabled (banned)
--   ...0006 Lee Whitford   unconfirmed
--   ...0007 Robin Tessier  three session-instructor links
--   ...0008 Morgan Ellis   present in auth, absent from the links file (a name/email-only candidate)
--   ...0009 Sam Idowu, ...0010 Kit Navarro, ...0011 Pat Rowe: conflict cases
--   ...0012 Ada Kerr       candidate admin for the "new work" step in the new system (unlisted)
\set ON_ERROR_STOP on
insert into auth.users (id, email, email_confirmed_at, banned_until, created_at) values
 ('00000000-0000-4000-8000-000000000001', 'casey.marlow@example.test', '2024-01-10 12:00+00', null, '2024-01-10 11:00+00'),
 ('00000000-0000-4000-8000-000000000002', 'alex.chen@example.test', '2024-02-01 12:00+00', null, '2024-02-01 11:00+00'),
 ('00000000-0000-4000-8000-000000000003', 'alex.chen.b@example.test', '2024-02-02 12:00+00', null, '2024-02-02 11:00+00'),
 ('00000000-0000-4000-8000-000000000004', 'priya.nair.new@example.test', '2024-03-01 12:00+00', null, '2024-03-01 11:00+00'),
 ('00000000-0000-4000-8000-000000000005', 'dana.okafor@example.test', '2024-03-05 12:00+00', '2099-01-01 00:00+00', '2024-03-05 11:00+00'),
 ('00000000-0000-4000-8000-000000000006', 'lee.whitford@example.test', null, null, '2024-03-06 11:00+00'),
 ('00000000-0000-4000-8000-000000000007', 'robin.tessier@example.test', '2024-03-07 12:00+00', null, '2024-03-07 11:00+00'),
 ('00000000-0000-4000-8000-000000000008', 'morgan.ellis@example.test', '2024-03-08 12:00+00', null, '2024-03-08 11:00+00'),
 ('00000000-0000-4000-8000-000000000009', 'sam.idowu@example.test', '2024-03-09 12:00+00', null, '2024-03-09 11:00+00'),
 ('00000000-0000-4000-8000-000000000010', 'kit.navarro@example.test', '2024-03-10 12:00+00', null, '2024-03-10 11:00+00'),
 ('00000000-0000-4000-8000-000000000011', 'pat.rowe@example.test', '2024-03-11 12:00+00', null, '2024-03-11 11:00+00'),
 ('00000000-0000-4000-8000-000000000012', 'ada.kerr@example.test', '2024-01-05 12:00+00', null, '2024-01-05 11:00+00');

-- Legacy profiles (the old model: account_type full_time = "programmer-capable"). Priya's legacy
-- profile still carries her OLD email.
insert into public.profiles (id, email, first_name, last_name, account_type, location) values
 ('00000000-0000-4000-8000-000000000001', 'casey.marlow@example.test', 'Casey', 'Marlow', 'full_time', 'Cedar'),
 ('00000000-0000-4000-8000-000000000002', 'alex.chen@example.test', 'Alex', 'Chen', 'part_time', 'Cedar'),
 ('00000000-0000-4000-8000-000000000003', 'alex.chen.b@example.test', 'Alex', 'Chen', 'part_time', 'Maple'),
 ('00000000-0000-4000-8000-000000000004', 'priya.nair@example.test', 'Priya', 'Nair', 'part_time', 'Cedar'),
 ('00000000-0000-4000-8000-000000000005', 'dana.okafor@example.test', 'Dana', 'Okafor', 'part_time', 'Cedar'),
 ('00000000-0000-4000-8000-000000000006', 'lee.whitford@example.test', 'Lee', 'Whitford', 'part_time', 'Maple'),
 ('00000000-0000-4000-8000-000000000007', 'robin.tessier@example.test', 'Robin', 'Tessier', 'part_time', 'Cedar'),
 ('00000000-0000-4000-8000-000000000008', 'morgan.ellis@example.test', 'Morgan', 'Ellis', 'part_time', 'Maple'),
 ('00000000-0000-4000-8000-000000000009', 'sam.idowu@example.test', 'Sam', 'Idowu', 'part_time', 'Cedar'),
 ('00000000-0000-4000-8000-000000000010', 'kit.navarro@example.test', 'Kit', 'Navarro', 'part_time', 'Maple'),
 ('00000000-0000-4000-8000-000000000011', 'pat.rowe@example.test', 'Pat', 'Rowe', 'part_time', 'Cedar'),
 ('00000000-0000-4000-8000-000000000012', 'ada.kerr@example.test', 'Ada', 'Kerr', 'full_time', 'Cedar');
