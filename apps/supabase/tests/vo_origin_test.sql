-- pgTAP: where a variation order came from, an RFI or RFA (0029).
-- Run with:  supabase test db
begin;

create extension if not exists pgtap with schema extensions;

select plan(20);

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

-- ---------------------------------------------------------------------
-- Fixtures: alice (owner), bob (member, not on the VO), carol (guest), dave (outsider)
-- ---------------------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'alice@test.local', '{"display_name":"Alice"}'),
  ('22222222-2222-2222-2222-222222222222', 'bob@test.local',   '{"display_name":"Bob"}'),
  ('33333333-3333-3333-3333-333333333333', 'carol@test.local', '{"display_name":"Carol"}'),
  ('44444444-4444-4444-4444-444444444444', 'dave@test.local',  '{"display_name":"Dave"}');

select tests.auth_as('11111111-1111-1111-1111-111111111111');
select set_config('t.p1', create_project('Tower A')::text, true);
select set_config('t.p2', create_project('Tower B')::text, true);

reset role;
insert into project_members (project_id, user_id, role) values
  (tests.v('p1'), '22222222-2222-2222-2222-222222222222', 'member'),
  (tests.v('p1'), '33333333-3333-3333-3333-333333333333', 'guest');

select tests.auth_as('11111111-1111-1111-1111-111111111111');
select set_config('t.rfi', log_project_event(tests.v('p1'), 'rfi_submitted', now() - interval '3 days', now() - interval '3 days',
  'RFI-023', 'contractor', 'contract_admin')::text, true);
select set_config('t.rfi_ans', log_project_event(tests.v('p1'), 'rfi_responded', now() - interval '1 day', now() - interval '1 day',
  'RFI-023', 'contract_admin', 'contractor', tests.v('rfi'))::text, true);
select set_config('t.rfa_ok', log_project_event(tests.v('p1'), 'rfa_responded', now(), now(),
  'RFA-007', 'contract_admin', 'contractor')::text, true);
select set_config('t.ai', log_project_event(tests.v('p1'), 'instruction_issued', now(), now(),
  'AI-014', 'contract_admin', 'contractor')::text, true);
select set_config('t.other_rfi', log_project_event(tests.v('p2'), 'rfi_responded', now(), now(), 'RFI-001')::text, true);

select set_config('t.vo1', create_variation_order(tests.v('p1'), 'Upgrade fire rating', 'Architect',
  participants => array['33333333-3333-3333-3333-333333333333']::uuid[])::text, true);
select set_config('t.vo2', create_variation_order(tests.v('p1'), 'Alternative tiles', 'Contractor')::text, true);

-- ---------------------------------------------------------------------
-- Linking
-- ---------------------------------------------------------------------
select lives_ok(format($$ select link_variation_origin(%L, %L) $$, tests.v('vo1'), tests.v('rfi_ans')),
  'alice links the RFI response as the origin');
select is((select origin_event_id from variation_orders where id = tests.v('vo1')), tests.v('rfi_ans'), 'origin recorded');
select is((select source from variation_orders where id = tests.v('vo1')), 'rfi_response', 'source set from the origin');
select is((select contract_status from variation_orders where id = tests.v('vo1')), 'identified',
  'the VO stays identified: a response is not an instruction');
select is((select variation_order_id from project_events where id = tests.v('rfi_ans')), null::uuid,
  'the RFI stays a project record');

select lives_ok(format($$ select link_variation_origin(%L, %L) $$, tests.v('vo2'), tests.v('rfi_ans')),
  'the same response can start a second VO');
select lives_ok(format($$ select update_variation_contract(%L, '{"source": "client_request"}'::jsonb) $$, tests.v('vo2')),
  'a source set by hand');
select lives_ok(format($$ select link_variation_origin(%L, %L) $$, tests.v('vo2'), tests.v('rfa_ok')),
  'origin changed to an RFA approval');
select is((select source from variation_orders where id = tests.v('vo2')), 'client_request', 'an existing source is kept');
select lives_ok(format($$ select update_variation_contract(%L, '{"source": "rfa_response"}'::jsonb) $$, tests.v('vo2')),
  'the new sources are valid in update_variation_contract');

select throws_ok(format($$ select link_variation_origin(%L, %L) $$, tests.v('vo1'), tests.v('ai')),
  '22023', null, 'an instruction is not an origin (link it as the instruction)');
select throws_ok(format($$ select link_variation_origin(%L, %L) $$, tests.v('vo1'), tests.v('other_rfi')),
  'P0002', null, 'an event from another project is not found');

-- The instruction moves the VO on; the origin and its source stay.
select lives_ok(format($$ select link_variation_instruction(%L, %L) $$, tests.v('vo1'), tests.v('ai')),
  'the instruction is linked later');
select is((select array[origin_event_id::text, instruction_event_id::text, source] from variation_orders where id = tests.v('vo1')),
  array[tests.v('rfi_ans')::text, tests.v('ai')::text, 'rfi_response'],
  'origin, instruction and source all kept');

select lives_ok(format($$ select link_variation_origin(%L, null) $$, tests.v('vo2')), 'origin cleared');
select is((select origin_event_id from variation_orders where id = tests.v('vo2')), null::uuid, 'no origin');

-- ---------------------------------------------------------------------
-- Who can link
-- ---------------------------------------------------------------------
select tests.auth_as('22222222-2222-2222-2222-222222222222');
select throws_ok(format($$ select link_variation_origin(%L, %L) $$, tests.v('vo1'), tests.v('rfi')),
  'P0002', null, 'a member not on the VO cannot see it');
select tests.auth_as('33333333-3333-3333-3333-333333333333');
select throws_ok(format($$ select link_variation_origin(%L, %L) $$, tests.v('vo1'), tests.v('rfi')),
  '42501', null, 'guests cannot link');
select tests.auth_as('44444444-4444-4444-4444-444444444444');
select throws_ok(format($$ select link_variation_origin(%L, %L) $$, tests.v('vo1'), tests.v('rfi')),
  'P0002', null, 'outsiders cannot link');
select throws_ok(format($$ update variation_orders set origin_event_id = null where id = %L $$, tests.v('vo1')),
  '42501', null, 'no direct update of the origin');

select * from finish();
rollback;
