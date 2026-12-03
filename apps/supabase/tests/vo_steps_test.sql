-- pgTAP: push tokens (0016) and step approvals of variation orders (0027).
-- Run with:  supabase test db
begin;

create extension if not exists pgtap with schema extensions;

select plan(50);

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

-- Pushes queued so far that mention `needle` in their body.
create function tests.pushes(needle text) returns integer language sql security definer as $$
  select count(*)::int from net.http_request_queue
  where url = 'https://exp.host/--/api/v2/push/send' and convert_from(body, 'utf8') like '%' || needle || '%'
$$;
grant execute on function tests.pushes(text) to authenticated;

-- ---------------------------------------------------------------------
-- Fixtures: alice (owner, QS), bob (member), frank (member), carol (guest), dave (outsider)
-- ---------------------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'alice@test.local', '{"display_name":"Alice"}'),
  ('22222222-2222-2222-2222-222222222222', 'bob@test.local',   '{"display_name":"Bob"}'),
  ('33333333-3333-3333-3333-333333333333', 'carol@test.local', '{"display_name":"Carol"}'),
  ('44444444-4444-4444-4444-444444444444', 'dave@test.local',  '{"display_name":"Dave"}'),
  ('66666666-6666-6666-6666-666666666666', 'frank@test.local', '{"display_name":"Frank"}');

select tests.auth_as('11111111-1111-1111-1111-111111111111');
select set_config('t.p1', create_project('Tower A')::text, true);

reset role;
insert into project_members (project_id, user_id, role) values
  (tests.v('p1'), '22222222-2222-2222-2222-222222222222', 'member'),
  (tests.v('p1'), '66666666-6666-6666-6666-666666666666', 'member'),
  (tests.v('p1'), '33333333-3333-3333-3333-333333333333', 'guest');
select tests.auth_as('11111111-1111-1111-1111-111111111111');
select set_member_job_role(tests.v('p1'), '11111111-1111-1111-1111-111111111111', 'quantity_surveyor');

-- ---------------------------------------------------------------------
-- Push tokens
-- ---------------------------------------------------------------------
select tests.auth_as('11111111-1111-1111-1111-111111111111');
select lives_ok($$ select register_push_token('ExponentPushToken[alice-phone]', 'ios') $$, 'register a token');
select throws_ok($$ select register_push_token('not a token', 'ios') $$, '23514', null, 'malformed token rejected');
select throws_ok($$ select register_push_token('ExponentPushToken[x]', 'web') $$, '23514', null, 'unknown platform rejected');
select throws_ok($$ select * from push_tokens $$, '42501', null, 'clients cannot read tokens');

select tests.auth_as('66666666-6666-6666-6666-666666666666');
select lives_ok($$ select register_push_token('ExponentPushToken[frank-phone]', 'android') $$, 'frank registers');
select tests.auth_as('22222222-2222-2222-2222-222222222222');
select lives_ok($$ select register_push_token('ExponentPushToken[bob-phone]', 'ios') $$, 'bob registers');

-- ---------------------------------------------------------------------
-- Creating a VO with step approvers
-- ---------------------------------------------------------------------
-- Alice (owner, QS) sends: frank quotes, bob values, alice cannot agree her own VO, so bob agrees.
select tests.auth_as('11111111-1111-1111-1111-111111111111');
select lives_ok(format($$ select set_config('t.vo1', create_variation_order(
    %L, 'Move kitchen wall', 'Client', steps => '[
      {"step": "quotation_submitted", "approvers": ["66666666-6666-6666-6666-666666666666"]},
      {"step": "valuation_issued", "approvers": ["22222222-2222-2222-2222-222222222222"]},
      {"step": "agreed", "approvers": ["22222222-2222-2222-2222-222222222222"]}]'::jsonb,
    participants => array['33333333-3333-3333-3333-333333333333']::uuid[])::text, true) $$,
    tests.v('p1')),
  'alice sends a VO: frank quotes, bob values and agrees, carol is included');

select is((select contract_status from variation_orders where id = tests.v('vo1')), 'identified', 'it starts identified');
select bag_eq(
  $$ select step, user_id from variation_order_step_approvers where variation_order_id = tests.v('vo1') $$,
  $$ values ('quotation_submitted', '66666666-6666-6666-6666-666666666666'::uuid),
            ('valuation_issued', '22222222-2222-2222-2222-222222222222'::uuid),
            ('agreed', '22222222-2222-2222-2222-222222222222'::uuid) $$,
  'each step has its approvers');
select ok((select bool_and(approved_at is null and added_by = '11111111-1111-1111-1111-111111111111')
           from variation_order_step_approvers where variation_order_id = tests.v('vo1')),
  'approvers start pending, added by the sender');
select is(tests.pushes('frank-phone'), 1, 'frank, on the current step, is notified');
select ok(tests.pushes('needs your approval of the quotation') = 1, 'and told it is his turn');
select ok(tests.pushes('added you to approve the valuation') = 1, 'bob is told he is on a later step');
select is(tests.pushes('alice-phone'), 0, 'the sender is not notified');

select throws_ok(format($$ select create_variation_order(%L, 'x', 'y', steps =>
    '[{"step": "agreed", "approvers": ["11111111-1111-1111-1111-111111111111"]}]'::jsonb) $$, tests.v('p1')),
  '22023', null, 'the sender cannot agree their own VO');
select lives_ok(format($$ select create_variation_order(%L, 'x', 'y', steps =>
    '[{"step": "quotation_submitted", "approvers": ["11111111-1111-1111-1111-111111111111"]}]'::jsonb) $$, tests.v('p1')),
  'but can be on an earlier step (e.g. the contractor quoting)');
select throws_ok(format($$ select create_variation_order(%L, 'x', 'y', steps =>
    '[{"step": "instructed", "approvers": ["33333333-3333-3333-3333-333333333333"]}]'::jsonb) $$, tests.v('p1')),
  '22023', null, 'guests cannot be approvers');
select throws_ok(format($$ select create_variation_order(%L, 'x', 'y', steps =>
    '[{"step": "instructed", "approvers": ["44444444-4444-4444-4444-444444444444"]}]'::jsonb) $$, tests.v('p1')),
  '22023', null, 'outsiders cannot be approvers');
select throws_ok(format($$ select create_variation_order(%L, 'x', 'y', steps => '[{"step": "approved"}]'::jsonb) $$, tests.v('p1')),
  '22023', null, 'unknown steps are rejected');
select throws_ok(format($$ select create_variation_order(%L, 'x', 'y', steps => '[{"step": "agreed"}, {"step": "agreed"}]'::jsonb) $$, tests.v('p1')),
  '22023', null, 'a step cannot be listed twice');
select throws_ok(format($$ select create_variation_order(%L, 'x', 'y', steps => '{"step": "agreed"}'::jsonb) $$, tests.v('p1')),
  '22023', null, 'steps must be a list');

-- Clients cannot write approvals or status directly.
select throws_ok(format($$ insert into variation_order_step_approvers (variation_order_id, project_id, step, user_id)
    values (%L, %L, 'agreed', '22222222-2222-2222-2222-222222222222') $$, tests.v('vo1'), tests.v('p1')),
  '42501', null, 'no direct insert of approvers');
select throws_ok(format($$ update variation_orders set contract_status = 'agreed' where id = %L $$, tests.v('vo1')),
  '42501', null, 'no direct status change');
select throws_ok(format($$ update variation_orders set steps = '{agreed}' where id = %L $$, tests.v('vo1')),
  '42501', null, 'no direct change of the steps');

-- ---------------------------------------------------------------------
-- Visibility
-- ---------------------------------------------------------------------
select tests.auth_as('33333333-3333-3333-3333-333333333333');
select is((select count(*)::int from variation_order_step_approvers where variation_order_id = tests.v('vo1')), 3,
  'guests see who approves each step');
select is((select display_name from profiles where id = '66666666-6666-6666-6666-666666666666'), 'Frank',
  'guests can read approver names');
select tests.auth_as('44444444-4444-4444-4444-444444444444');
select is((select count(*)::int from variation_order_step_approvers), 0, 'outsiders see no approvers');

-- ---------------------------------------------------------------------
-- Approving, step by step
-- ---------------------------------------------------------------------
select tests.auth_as('22222222-2222-2222-2222-222222222222');
select throws_ok(format($$ select approve_variation_step(%L) $$, tests.v('vo1')),
  '42501', null, 'bob is not on the current step (quotation) yet');

select tests.auth_as('66666666-6666-6666-6666-666666666666');
select throws_ok(format($$ select approve_variation_step(%L) $$, tests.v('vo1')),
  '22023', null, 'the quotation needs its amount before it can be approved');
select log_variation_event(tests.v('vo1'), 'variation_quotation_submitted', now(), now(), 'Q-1', 'contractor', 'qs', null, 4000);
select is((select contract_status from variation_orders where id = tests.v('vo1')), 'quotation_submitted',
  'frank logging the quotation counts as his approval and completes the step');
select is((select count(*)::int from variation_order_comments
           where variation_order_id = tests.v('vo1') and kind = 'approval' and step = 'quotation_submitted'
             and author_id = '66666666-6666-6666-6666-666666666666' and body is null), 1,
  'an approval line naming the step is added to the thread');
select is((select count(*)::int from variation_order_comments
           where variation_order_id = tests.v('vo1') and kind = 'status' and to_status = 'quotation_submitted'), 1,
  'and a status line');
select is(tests.pushes('Your turn: VO-1 valuation'), 1, 'bob is told the valuation is his turn');
select is(tests.pushes('Frank approved the quotation'), 1, 'the sender is told the quotation was approved');
select throws_ok(format($$ select approve_variation_step(%L) $$, tests.v('vo1')),
  '42501', null, 'frank is not on the valuation step');

select tests.auth_as('22222222-2222-2222-2222-222222222222');
select update_variation_contract(tests.v('vo1'), '{"assessed_amount": 3800}');
select is((select approve_variation_step(tests.v('vo1'))), true, 'bob approves the valuation');
select throws_ok(format($$ select approve_variation_step(%L) $$, tests.v('vo1')),
  '22023', null, 'and the agreement needs its amount');
select lives_ok(format($$ select update_variation_contract(%L, '{"agreed_amount": 3800}', null, null, true) $$, tests.v('vo1')),
  'bob, on the agreed step, records the amount and agrees');
select is((select contract_status from variation_orders where id = tests.v('vo1')), 'agreed', 'the VO is agreed');
select throws_ok(format($$ insert into variation_order_comments (variation_order_id, project_id, kind, step)
    values (%L, %L, 'approval', 'agreed') $$, tests.v('vo1'), tests.v('p1')),
  '42501', null, 'clients cannot fake an approval line');

-- ---------------------------------------------------------------------
-- Adding approvers later
-- ---------------------------------------------------------------------
select tests.auth_as('22222222-2222-2222-2222-222222222222');
select set_config('t.vo2', create_variation_order(tests.v('p1'), 'Add skylight', 'Architect',
  steps => '[{"step": "valuation_issued"}]'::jsonb)::text, true);
select is((select count(*)::int from variation_order_step_approvers where variation_order_id = tests.v('vo2')), 0,
  'a VO can be created without approvers');
select is((select add_variation_step_approvers(tests.v('vo2'), 'valuation_issued',
  array['66666666-6666-6666-6666-666666666666', '66666666-6666-6666-6666-666666666666']::uuid[])), 1,
  'sender adds an approver (duplicates collapse)');
select is((select add_variation_step_approvers(tests.v('vo2'), 'valuation_issued', array['66666666-6666-6666-6666-666666666666']::uuid[])), 0,
  'adding an existing approver is a no-op');
select is((select add_variation_step_approvers(tests.v('vo2'), 'quotation_submitted', array['66666666-6666-6666-6666-666666666666']::uuid[])), 1,
  'a skipped step still ahead can be added back');
select is((select steps from variation_orders where id = tests.v('vo2')), array['quotation_submitted','valuation_issued','agreed'],
  'and is in the steps again, in order');
select throws_ok(format($$ select add_variation_step_approvers(%L, 'approved', array['66666666-6666-6666-6666-666666666666']::uuid[]) $$,
  tests.v('vo2')), '22023', null, 'unknown step');

select tests.auth_as('66666666-6666-6666-6666-666666666666');
select throws_ok(format($$ select add_variation_step_approvers(%L, 'valuation_issued', array['22222222-2222-2222-2222-222222222222']::uuid[]) $$,
  tests.v('vo2')), '42501', null, 'a plain member who did not send it cannot add approvers');

select tests.auth_as('11111111-1111-1111-1111-111111111111');
select throws_ok(format($$ select add_variation_step_approvers(%L, 'agreed', array['11111111-1111-1111-1111-111111111111']::uuid[]) $$,
  tests.v('vo2')), 'P0002', null, 'a project owner who was not included cannot see the VO, so cannot add approvers');
select throws_ok(format($$ select add_variation_step_approvers(%L, 'agreed', array['66666666-6666-6666-6666-666666666666']::uuid[]) $$,
  tests.v('vo1')), '22023', null, 'cannot add approvers to an agreed VO');

-- Approvals are permanent.
reset role;
select throws_ok(format($$ delete from variation_order_step_approvers where variation_order_id = %L $$, tests.v('vo1')),
  '42501', null, 'approvals cannot be deleted, even by the service role');

select * from finish();
rollback;
