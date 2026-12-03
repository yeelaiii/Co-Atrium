-- pgTAP: RFIs and RFAs as records (0030).
-- Run with:  supabase test db
begin;

create extension if not exists pgtap with schema extensions;

select plan(46);

create schema tests;
grant usage on schema tests to authenticated;

create function tests.v(k text) returns uuid language sql stable as $$ select current_setting('t.' || k)::uuid $$;
grant execute on function tests.v(text) to authenticated;

create function tests.auth_as(uid uuid) returns void language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', uid::text, true);
  set local role authenticated;
end $$;

create function tests.pushes(needle text) returns integer language sql security definer as $$
  select count(*)::int from net.http_request_queue
  where url = 'https://exp.host/--/api/v2/push/send' and convert_from(body, 'utf8') like '%' || needle || '%'
$$;
grant execute on function tests.pushes(text) to authenticated;

-- ---------------------------------------------------------------------
-- Fixtures: alice (owner), bob (member), frank (member), carol (guest), dave (outsider)
-- ---------------------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'alice@test.local', '{"display_name":"Alice"}'),
  ('22222222-2222-2222-2222-222222222222', 'bob@test.local',   '{"display_name":"Bob"}'),
  ('33333333-3333-3333-3333-333333333333', 'carol@test.local', '{"display_name":"Carol"}'),
  ('44444444-4444-4444-4444-444444444444', 'dave@test.local',  '{"display_name":"Dave"}'),
  ('66666666-6666-6666-6666-666666666666', 'frank@test.local', '{"display_name":"Frank"}');

select tests.auth_as('11111111-1111-1111-1111-111111111111');
select set_config('t.p1', create_project('Tower A')::text, true);
select register_push_token('ExponentPushToken[alice-phone]', 'ios');

reset role;
insert into project_members (project_id, user_id, role) values
  (tests.v('p1'), '22222222-2222-2222-2222-222222222222', 'member'),
  (tests.v('p1'), '66666666-6666-6666-6666-666666666666', 'member'),
  (tests.v('p1'), '33333333-3333-3333-3333-333333333333', 'guest');

select tests.auth_as('22222222-2222-2222-2222-222222222222');
select register_push_token('ExponentPushToken[bob-phone]', 'ios');
select tests.auth_as('33333333-3333-3333-3333-333333333333');
select register_push_token('ExponentPushToken[carol-phone]', 'android');

-- ---------------------------------------------------------------------
-- Creating
-- ---------------------------------------------------------------------
select tests.auth_as('11111111-1111-1111-1111-111111111111');
select lives_ok(format($$ select set_config('t.rfi1', (create_project_request(%L, 'rfi', 'Beam depth at C4', 'Contractor',
    req_description => 'Drawings S-101 and A-201 disagree.',
    responders => array['22222222-2222-2222-2222-222222222222']::uuid[],
    participants => array['33333333-3333-3333-3333-333333333333']::uuid[])->>'request_id'), true) $$, tests.v('p1')),
  'alice raises an RFI: bob answers, carol is included');

select is((select upper(kind) || '-' || number from project_requests where id = tests.v('rfi1')), 'RFI-1', 'numbered RFI-1');
select is((select status from project_requests where id = tests.v('rfi1')), 'open', 'it starts open');
select is((select array[e.event_type, e.reference, e.notes] from project_requests r join project_events e on e.id = r.submitted_event_id
           where r.id = tests.v('rfi1')),
  array['rfi_submitted', 'RFI-1', 'Beam depth at C4'], 'the submitted event is logged, so its deadline starts');
select bag_eq(
  $$ select user_id, responder from project_request_people where request_id = tests.v('rfi1') $$,
  $$ values ('11111111-1111-1111-1111-111111111111'::uuid, false),
            ('22222222-2222-2222-2222-222222222222'::uuid, true),
            ('33333333-3333-3333-3333-333333333333'::uuid, false) $$,
  'sender, responder and included guest');
select is(tests.pushes('RFI-1 needs your answer'), 1, 'bob is asked to answer');
select is(tests.pushes('RFI-1 shared with you'), 1, 'carol is told she is included');

select set_config('t.rfi2', (create_project_request(tests.v('p1'), 'rfi', 'Door hardware', 'Contractor'))->>'request_id', true);
select set_config('t.rfa1', (create_project_request(tests.v('p1'), 'rfa', 'Alternative tile', 'Contractor',
  responders => array['22222222-2222-2222-2222-222222222222']::uuid[]))->>'request_id', true);
select is((select number from project_requests where id = tests.v('rfi2')), 2, 'the next RFI is RFI-2');
select is((select number from project_requests where id = tests.v('rfa1')), 1, 'RFAs are numbered separately');

select throws_ok(format($$ select create_project_request(%L, 'rfi', 'x', 'y',
    responders => array['33333333-3333-3333-3333-333333333333']::uuid[]) $$, tests.v('p1')),
  '22023', null, 'guests cannot be asked to answer');
select throws_ok(format($$ select create_project_request(%L, 'rfi', 'x', 'y',
    responders => array['11111111-1111-1111-1111-111111111111']::uuid[]) $$, tests.v('p1')),
  '22023', null, 'the sender cannot answer their own RFI');
select throws_ok(format($$ select create_project_request(%L, 'rfi', 'x', 'y',
    participants => array['44444444-4444-4444-4444-444444444444']::uuid[]) $$, tests.v('p1')),
  '22023', null, 'outsiders cannot be included');
select throws_ok(format($$ select create_project_request(%L, 'vo', 'x', 'y') $$, tests.v('p1')),
  '22023', null, 'only rfi or rfa');
select throws_ok(format($$ select create_project_request(%L, 'rfi', '<b>x</b>', 'y') $$, tests.v('p1')),
  '23514', null, 'names are checked');

select tests.auth_as('33333333-3333-3333-3333-333333333333');
select throws_ok(format($$ select create_project_request(%L, 'rfi', 'x', 'y') $$, tests.v('p1')),
  '42501', null, 'guests cannot raise one');

-- ---------------------------------------------------------------------
-- Visibility
-- ---------------------------------------------------------------------
select tests.auth_as('66666666-6666-6666-6666-666666666666');
select is((select count(*)::int from project_requests), 3, 'members see every RFI and RFA in the project');
select tests.auth_as('33333333-3333-3333-3333-333333333333');
select results_eq($$ select id from project_requests $$, format($$ values (%L::uuid) $$, tests.v('rfi1')),
  'a guest sees only the ones they are included in');
select is((select display_name from profiles where id = '22222222-2222-2222-2222-222222222222'), 'Bob',
  'and can read the names of the people on it');
select tests.auth_as('44444444-4444-4444-4444-444444444444');
select is((select count(*)::int from project_requests), 0, 'outsiders see none');
select is((select count(*)::int from project_request_people), 0, 'nor who is on them');

-- ---------------------------------------------------------------------
-- Thread
-- ---------------------------------------------------------------------
select tests.auth_as('66666666-6666-6666-6666-666666666666');
select lives_ok(format($$ select post_project_request_comment(%L, 'Same clash at C5.') $$, tests.v('rfi1')),
  'any member can post');
select tests.auth_as('33333333-3333-3333-3333-333333333333');
select throws_ok(format($$ select post_project_request_comment(%L, 'Hi') $$, tests.v('rfi1')),
  '42501', null, 'guests read but do not post');
select tests.auth_as('11111111-1111-1111-1111-111111111111');
select throws_ok(format($$ select post_project_request_comment(%L, '  ') $$, tests.v('rfi1')),
  '22023', null, 'an empty comment is refused');
select ok(tests.v('rfi1') in (select unread_project_requests(tests.v('p1'))), 'alice has an unread message');
select lives_ok(format($$ select mark_project_request_read(%L) $$, tests.v('rfi1')), 'she opens it');
select ok(not exists (select 1 from unread_project_requests(tests.v('p1'))), 'nothing unread');

-- ---------------------------------------------------------------------
-- Answering an RFI
-- ---------------------------------------------------------------------
select tests.auth_as('66666666-6666-6666-6666-666666666666');
select throws_ok(format($$ select respond_to_project_request(%L, 'answered', 'Use 600') $$, tests.v('rfi1')),
  '42501', null, 'a member not asked cannot answer');
select tests.auth_as('22222222-2222-2222-2222-222222222222');
select throws_ok(format($$ select respond_to_project_request(%L, 'approved', 'Use 600') $$, tests.v('rfi1')),
  '22023', null, 'an RFI is answered, not approved');
select throws_ok(format($$ select respond_to_project_request(%L, 'answered') $$, tests.v('rfi1')),
  '22023', null, 'an answer needs text or a photo');
select lives_ok(format($$ select respond_to_project_request(%L, 'answered', 'Use the 600 deep beam <per S-101 rev C>.') $$, tests.v('rfi1')),
  'bob answers');
select is((select array[status, response] from project_requests where id = tests.v('rfi1')),
  array['answered', 'Use the 600 deep beam <per S-101 rev C>.'], 'answered, with the answer kept');
select is((select array[e.event_type, (e.related_event_id = r.submitted_event_id)::text]
           from project_requests r join project_events e on e.id = r.response_event_id where r.id = tests.v('rfi1')),
  array['rfi_responded', 'true'], 'the response event answers the submitted one (closing its deadline)');
select is((select count(*)::int from project_request_comments where request_id = tests.v('rfi1') and kind = 'response'), 1,
  'the answer is in the thread');
select is(tests.pushes('RFI-1 answered'), 1, 'alice is told');
select throws_ok(format($$ select respond_to_project_request(%L, 'answered', 'Again') $$, tests.v('rfi1')),
  '22023', null, 'a closed RFI cannot be answered again');

-- A VO can be raised from the answer (0029).
select tests.auth_as('11111111-1111-1111-1111-111111111111');
select set_config('t.vo', create_variation_order(tests.v('p1'), 'Deeper beam', 'Architect')::text, true);
select lives_ok(format($$ select link_variation_origin(%L, (select response_event_id from project_requests where id = %L)) $$,
    tests.v('vo'), tests.v('rfi1')),
  'a VO comes from the RFI answer');

-- ---------------------------------------------------------------------
-- Reviewing an RFA
-- ---------------------------------------------------------------------
select tests.auth_as('22222222-2222-2222-2222-222222222222');
select throws_ok(format($$ select respond_to_project_request(%L, 'rejected') $$, tests.v('rfa1')),
  '22023', null, 'a rejection needs a note');
select throws_ok(format($$ select respond_to_project_request(%L, 'answered', 'ok') $$, tests.v('rfa1')),
  '22023', null, 'an RFA is not answered');
select tests.auth_as('11111111-1111-1111-1111-111111111111');
select lives_ok(format($$ select respond_to_project_request(%L, 'approved_as_noted', 'Use the matt finish.') $$, tests.v('rfa1')),
  'a project owner can review too');
select is((select status from project_requests where id = tests.v('rfa1')), 'approved_as_noted', 'approved as noted');

-- ---------------------------------------------------------------------
-- Withdrawing
-- ---------------------------------------------------------------------
select tests.auth_as('66666666-6666-6666-6666-666666666666');
select throws_ok(format($$ select withdraw_project_request(%L) $$, tests.v('rfi2')),
  '42501', null, 'only the sender or an owner withdraws');
select tests.auth_as('11111111-1111-1111-1111-111111111111');
select lives_ok(format($$ select withdraw_project_request(%L) $$, tests.v('rfi2')), 'alice withdraws RFI-2');
select is((select status from project_requests where id = tests.v('rfi2')), 'withdrawn', 'withdrawn');
select throws_ok(format($$ select withdraw_project_request(%L) $$, tests.v('rfi1')),
  '22023', null, 'an answered RFI cannot be withdrawn');

-- ---------------------------------------------------------------------
-- No direct writes
-- ---------------------------------------------------------------------
select throws_ok(format($$ update project_requests set status = 'open' where id = %L $$, tests.v('rfi2')),
  '42501', null, 'no direct status change');
select throws_ok(format($$ insert into project_request_people (request_id, project_id, user_id)
    values (%L, %L, '66666666-6666-6666-6666-666666666666') $$, tests.v('rfi1'), tests.v('p1')),
  '42501', null, 'no direct insert of people');

select * from finish();
rollback;
