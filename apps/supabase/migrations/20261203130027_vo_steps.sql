-- =====================================================================
-- Migration 0027: one status line for variation orders, approved step by step
-- Requires: 0016, 0017, 0023, 0026
-- =====================================================================
--
-- Before: two unrelated statuses. `status` (pending | approved, 0016) was an internal sign-off by
-- a flat list of approvers; `contract_status` (0023) was the contractual lifecycle. A VO could be
-- "approved" and "rejected" at once.
--
-- After: `contract_status` is the only status. Its main line is made of steps, each approved by
-- the people chosen for it:
--
--   instructed           e.g. the Architect / SO issues the instruction
--   quotation_submitted  e.g. the contractor's QS
--   valuation_issued     e.g. the client's QS
--   agreed               e.g. the client (always a step: every VO ends agreed, rejected or withdrawn)
--
--   variation_orders.steps            the steps that apply to this VO, in order (skipped steps
--                                     are "not required")
--   variation_order_step_approvers    who approves each step, and when they did
--   variation_order_comments          `kind` gains 'status' (a log line for each status change);
--                                     an 'approval' line now names its step
--
-- The current step is the first applicable step after the current status (for a disputed VO:
-- agreed). It completes, and the VO moves to it, once everyone on it has approved. A step can
-- only be approved once it is recorded: instruction logged, claimed / assessed / agreed amount
-- set. Changing that record after some people approved asks them again. Logging the event of
-- the current step (instruction, quotation, valuation) counts as the logger's approval if they
-- are on the step. Events no longer move the status by themselves, except an objection, which
-- still makes the VO disputed.
--
-- Who can do what:
--   choose people for a step:    the sender (owner/member) or a project owner; for the agreed
--                                step only a project owner or a confirming role (QS, PM, project
--                                director, contract administrator), because agreeing moves the
--                                contract sum. The sender is never on their own VO's agreed step.
--   approve:                     the people on the current step, while owner/member
--   disputed:                    any owner/member who can see the VO
--   rejected:                    people on the current step, or a project owner
--   withdrawn:                   the sender (owner/member) or a project owner
--   set agreed amount / time:    people on the agreed step, or a confirming role
--
-- Existing data is local only: old approvals are dropped, and every VO gets all four steps.


-- =====================================================================
-- 1. DROP THE SEPARATE SIGN-OFF
-- =====================================================================

drop function approve_variation_order(uuid);
drop function add_variation_order_approvers(uuid, uuid[]);
drop function record_site_instruction(uuid, text, text, text, timestamptz, text, text, text, jsonb, uuid[], uuid[]);
drop function create_variation_order(uuid, text, text, text, text, jsonb, uuid[], uuid[]);
drop function private.add_vo_approvers(uuid, uuid, uuid[]);
drop function update_variation_contract(uuid, jsonb, uuid, text);

-- Old approval log lines have no step. Local data only, so they go.
alter table variation_order_comments disable trigger vo_comments_no_delete;
delete from variation_order_comments where kind = 'approval';
alter table variation_order_comments enable trigger vo_comments_no_delete;

drop table variation_order_approvers;

alter table variation_orders
  drop constraint vo_approved_at_matches_status,
  drop constraint vo_status_valid,
  drop column status,
  drop column approved_at;


-- =====================================================================
-- 2. COLUMNS AND TABLES
-- =====================================================================

alter table variation_orders
  add column steps text[] not null default '{instructed,quotation_submitted,valuation_issued,agreed}',
  add constraint vo_steps_valid check (
    steps <@ array['instructed','quotation_submitted','valuation_issued','agreed']
    and 'agreed' = any(steps)
    and cardinality(steps) between 1 and 4);

alter table variation_order_comments
  add column step text,
  add column to_status text,
  drop constraint vo_comment_kind_valid,
  add constraint vo_comment_kind_valid check (kind in ('comment','approval','status')),
  add constraint vo_comment_log_valid check (
       (kind = 'comment' and step is null and to_status is null)
    or (kind = 'approval' and step in ('instructed','quotation_submitted','valuation_issued','agreed')
        and to_status is null)
    or (kind = 'status' and step is null and to_status is not null));

create table variation_order_step_approvers (
  id uuid primary key default gen_random_uuid(),
  variation_order_id uuid not null,
  project_id uuid not null,
  step text not null check (step in ('instructed','quotation_submitted','valuation_issued','agreed')),
  user_id uuid references profiles(id) on delete set null,
  added_by uuid default auth.uid() references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  approved_at timestamptz,

  foreign key (variation_order_id, project_id)
    references variation_orders (id, project_id) on delete cascade,
  constraint vo_step_approver_unique unique (variation_order_id, step, user_id)
);

create index on variation_order_step_approvers (user_id) where approved_at is null;  -- "waiting on you"
create index on variation_order_step_approvers (project_id);                          -- realtime filter
create index on variation_order_step_approvers (added_by);                            -- FK

-- Part of the permanent record, like the rest of the thread.
create trigger vo_step_approvers_no_delete
before delete on variation_order_step_approvers
for each row execute function prevent_vo_record_delete();

alter table variation_order_step_approvers enable row level security;
revoke all on variation_order_step_approvers from anon, authenticated;
grant select on variation_order_step_approvers to authenticated;
create policy "participants read vo step approvers" on variation_order_step_approvers
  for select to authenticated
  using (variation_order_id in (select private.my_variation_orders()));


-- =====================================================================
-- 3. STEP HELPERS (mirrored in _shared/contracts/variations.ts)
-- =====================================================================

-- Position on the main line. unconfirmed / identified come before every step.
create function private.vo_step_rank(s text) returns integer
language sql immutable set search_path = '' as $$
  select case s
    when 'unconfirmed' then 0 when 'identified' then 0
    when 'instructed' then 1 when 'quotation_submitted' then 2
    when 'valuation_issued' then 3 when 'agreed' then 4
  end
$$;

-- The step waiting to be approved; null once agreed, rejected or withdrawn.
create function private.vo_current_step(status text, steps text[]) returns text
language sql immutable set search_path = '' as $$
  select case
    when status in ('agreed','rejected','withdrawn') then null
    when status = 'disputed' then 'agreed'
    else (select s from unnest(steps) s
          where private.vo_step_rank(s) > private.vo_step_rank(status)
          order by private.vo_step_rank(s) limit 1)
  end
$$;

create function private.vo_step_label(step text) returns text
language sql immutable set search_path = '' as $$
  select case step
    when 'instructed' then 'instruction' when 'quotation_submitted' then 'quotation'
    when 'valuation_issued' then 'valuation' when 'agreed' then 'agreement'
  end
$$;

-- Whether the step's record exists, so there is something to approve.
create function private.vo_step_recorded(vo public.variation_orders, step text) returns boolean
language sql immutable set search_path = '' as $$
  select case step
    when 'instructed' then vo.instruction_event_id is not null
    when 'quotation_submitted' then vo.claimed_amount is not null
    when 'valuation_issued' then vo.assessed_amount is not null
    when 'agreed' then vo.agreed_amount is not null
  end
$$;

create function private.vo_is_step_approver(vid uuid, step text, uid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.variation_order_step_approvers a
                 where a.variation_order_id = vid and a.step = vo_is_step_approver.step and a.user_id = uid)
$$;

-- Unique, known steps in line order, always ending with agreed.
create function private.vo_normalise_steps(steps text[]) returns text[]
language plpgsql immutable set search_path = '' as $$
declare
  out text[];
begin
  if exists (select 1 from unnest(steps) s
             where s is null or s not in ('instructed','quotation_submitted','valuation_issued','agreed')) then
    raise exception 'Unknown step' using errcode = '22023';
  end if;
  select array_agg(s order by private.vo_step_rank(s)) into out
  from (select distinct s from unnest(coalesce(steps, '{}') || array['agreed']) s) x;
  return out;
end $$;

-- Adds people to one step and includes them in the VO. Each must be an active owner/member.
-- With `notify`: people on the current step are told it is their turn, the rest that they are on
-- the VO. Returns the number added.
create function private.add_vo_step_approvers(vid uuid, pid uuid, step text, uids uuid[], notify boolean)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  vo public.variation_orders;
  added uuid[];
  adder_name text;
  label text := private.vo_step_label(step);
begin
  if uids is null or cardinality(uids) = 0 then
    return 0;
  end if;
  if cardinality(uids) > 50 then
    raise exception 'Approver limit reached: 50 per step' using errcode = '54000';
  end if;

  select * into vo from public.variation_orders where id = vid;

  if step = 'agreed' then
    if vo.sent_by = any(uids) then
      raise exception 'The sender cannot approve the agreement of their own variation order' using errcode = '22023';
    end if;
    if not (private.is_project_owner(pid) or private.can_confirm_contract(pid)) then
      raise exception 'Only a project owner, QS, PM, project director or contract administrator can choose who agrees a variation'
        using errcode = '42501';
    end if;
  end if;

  if exists (
    select 1 from unnest(uids) as u(id)
    where u.id is null
       or not exists (select 1 from public.project_members m
                      where m.project_id = pid and m.user_id = u.id
                        and m.left_at is null and m.role in ('owner','member'))
  ) then
    raise exception 'Approvers must be owners or members of this project' using errcode = '22023';
  end if;

  -- An approver must be able to see what they approve.
  perform private.add_vo_participants(vid, pid, uids, false);

  with ins as (
    insert into public.variation_order_step_approvers (variation_order_id, project_id, step, user_id, added_by)
    select vid, pid, add_vo_step_approvers.step, u.id, uid from (select distinct id from unnest(uids) as x(id)) u
    on conflict on constraint vo_step_approver_unique do nothing
    returning user_id
  )
  select coalesce(array_agg(user_id), '{}') into added from ins;

  if notify and cardinality(added) > 0 then
    select display_name into adder_name from public.profiles where id = uid;
    if private.vo_current_step(vo.contract_status, vo.steps) = step then
      perform private.push_to_users(
        added,
        'Your turn: VO-' || vo.number || ' ' || label,
        coalesce(adder_name, 'Someone') || ' needs your approval of the ' || label || ' for "' || vo.name || '".',
        jsonb_build_object('type', 'vo_approval_request', 'projectId', pid, 'variationOrderId', vid));
    else
      perform private.push_to_users(
        added,
        'VO-' || vo.number || ' shared with you',
        coalesce(adder_name, 'Someone') || ' added you to approve the ' || label || ' of "' || vo.name || '".',
        jsonb_build_object('type', 'vo_shared', 'projectId', pid, 'variationOrderId', vid));
    end if;
  end if;

  return cardinality(added);
end $$;

-- The caller approves the VO's current step. Logs the approval in the thread and, once everyone
-- on the step has approved, moves the VO to it and tells the sender and the next step's people.
-- `strict`: raise when the caller cannot approve; otherwise (an event that counts as approval)
-- return false quietly. Returns true when this approval completed the step.
create function private.vo_approve(vid uuid, strict boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  vo public.variation_orders;
  cur_step text;
  nxt text;
  label text;
  approver_name text;
  completed boolean;
  waiting uuid[];
begin
  select * into vo from public.variation_orders where id = vid for update;
  cur_step := private.vo_current_step(vo.contract_status, vo.steps);
  label := private.vo_step_label(cur_step);

  if cur_step is null then
    if strict then raise exception 'This variation order is closed' using errcode = '22023'; end if;
    return false;
  end if;
  if not private.vo_is_step_approver(vid, cur_step, uid) then
    if strict then raise exception 'You are not an approver of the %', label using errcode = '42501'; end if;
    return false;
  end if;
  if not private.vo_step_recorded(vo, cur_step) then
    if strict then
      raise exception '%', case cur_step
        when 'instructed' then 'Log the instruction first'
        when 'quotation_submitted' then 'Record the quotation amount first'
        when 'valuation_issued' then 'Record the valuation amount first'
        else 'Enter the agreed amount first (0 for a time-only variation)' end
        using errcode = '22023';
    end if;
    return false;
  end if;

  update public.variation_order_step_approvers a
  set approved_at = now()
  where a.variation_order_id = vid and a.step = cur_step and a.user_id = uid and a.approved_at is null;
  if not found then
    if strict then raise exception 'You have already approved the %', label using errcode = '23505'; end if;
    return false;
  end if;

  insert into public.variation_order_comments (variation_order_id, project_id, author_id, kind, step)
  values (vid, vo.project_id, uid, 'approval', cur_step);

  completed := not exists (select 1 from public.variation_order_step_approvers a
                           where a.variation_order_id = vid and a.step = cur_step and a.approved_at is null);
  select display_name into approver_name from public.profiles where id = uid;

  if not completed then
    if vo.sent_by is not null and vo.sent_by <> uid then
      perform private.push_to_users(
        array[vo.sent_by],
        'VO-' || vo.number || ': new approval',
        coalesce(approver_name, 'Someone') || ' approved the ' || label || ' for "' || vo.name || '".',
        jsonb_build_object('type', 'vo_approved', 'projectId', vo.project_id, 'variationOrderId', vid));
    end if;
    return false;
  end if;

  -- History links the move to the event being logged, if any (private.vo_auto_approve).
  update public.variation_orders set contract_status = cur_step where id = vid;

  if vo.sent_by is not null and vo.sent_by <> uid then
    perform private.push_to_users(
      array[vo.sent_by],
      case when cur_step = 'agreed' then 'VO-' || vo.number || ' agreed' else 'VO-' || vo.number || ': ' || label || ' approved' end,
      coalesce(approver_name, 'Someone') || ' approved the ' || label || ' for "' || vo.name || '"'
        || case when cur_step = 'agreed' then '. The variation is agreed.' else '. Everyone on that step has approved.' end,
      jsonb_build_object('type', 'vo_approved', 'projectId', vo.project_id, 'variationOrderId', vid));
  end if;

  nxt := private.vo_current_step(cur_step, vo.steps);
  if nxt is not null then
    select coalesce(array_agg(a.user_id), '{}') into waiting
    from public.variation_order_step_approvers a
    where a.variation_order_id = vid and a.step = nxt and a.approved_at is null and a.user_id is not null;
    if cardinality(waiting) > 0 then
      perform private.push_to_users(
        waiting,
        'Your turn: VO-' || vo.number || ' ' || private.vo_step_label(nxt),
        'The ' || label || ' for "' || vo.name || '" is approved. The ' || private.vo_step_label(nxt)
          || ' is next.',
        jsonb_build_object('type', 'vo_approval_request', 'projectId', vo.project_id, 'variationOrderId', vid));
    end if;
  end if;

  return true;
end $$;

-- Logging the current step's event counts as the logger's approval, if they are on the step.
create function private.vo_auto_approve(vid uuid, ev_type text, eid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  vo public.variation_orders;
  step text := case ev_type
    when 'instruction_issued' then 'instructed'
    when 'oral_instruction_confirmed' then 'instructed'
    when 'variation_quotation_submitted' then 'quotation_submitted'
    when 'variation_valuation_issued' then 'valuation_issued'
  end;
begin
  if step is null then
    return;
  end if;
  select * into vo from public.variation_orders where id = vid;
  if private.vo_current_step(vo.contract_status, vo.steps) = step then
    perform private.set_vo_change_context(eid, null);
    perform private.vo_approve(vid, false);
    perform private.set_vo_change_context(null, null);
  end if;
end $$;

revoke execute on function
  private.vo_step_rank(text),
  private.vo_current_step(text, text[]),
  private.vo_step_label(text),
  private.vo_step_recorded(public.variation_orders, text),
  private.vo_is_step_approver(uuid, text, uuid),
  private.vo_normalise_steps(text[]),
  private.add_vo_step_approvers(uuid, uuid, text, uuid[], boolean),
  private.vo_approve(uuid, boolean),
  private.vo_auto_approve(uuid, text, uuid)
from public, anon, authenticated;


-- =====================================================================
-- 4. PROFILE VISIBILITY
-- =====================================================================
-- 0017's version, reading step approvers instead of the dropped approvers table.

create or replace function private.shares_project_with(uid uuid) returns boolean
language sql security definer stable set search_path = '' as $$
  select exists (
    select 1
    from public.project_members mine
    join public.projects p on p.id = mine.project_id
    where mine.user_id = (select auth.uid())
      and mine.left_at is null
      and p.deleted_at is null
      and (
        (mine.role in ('owner','member')
         and exists (select 1 from public.project_members theirs
                     where theirs.project_id = mine.project_id
                       and theirs.user_id = uid))
        or
        (mine.role in ('guest','viewer')
         and (exists (select 1 from public.variation_orders vo
                      where vo.project_id = mine.project_id
                        and vo.sent_by = uid)
              or exists (select 1 from public.variation_order_comments c
                         where c.project_id = mine.project_id
                           and c.author_id = uid)
              or exists (select 1 from public.variation_order_attachments a
                         where a.project_id = mine.project_id
                           and a.uploaded_by = uid)
              or exists (select 1 from public.variation_order_step_approvers ap
                         where ap.project_id = mine.project_id
                           and ap.user_id = uid)
              or exists (select 1 from public.variation_order_participants vp
                         where vp.project_id = mine.project_id
                           and vp.user_id = uid)))
      )
  )
$$;


-- =====================================================================
-- 5. TRIGGERS (replacing 0023 versions)
-- =====================================================================

-- 0023's version plus: a log line for every status change, and changing the current step's
-- record after some people approved asks them again (except the person who changed it).
create or replace function vo_contract_after_update() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  f text;
  o jsonb := to_jsonb(old);
  n jsonb := to_jsonb(new);
  src uuid := nullif(current_setting('co_atrium.vo_source_event', true), '')::uuid;
  note text := nullif(current_setting('co_atrium.vo_change_note', true), '');
  cur text;
  record_fields text[];
begin
  -- record_site_instruction() setting the starting status is not a change.
  if current_setting('co_atrium.vo_initialising', true) = new.id::text then
    return new;
  end if;
  foreach f in array array['contract_status','claimed_amount','assessed_amount','agreed_amount','is_omission',
                           'time_impact_days_claimed','time_impact_days_agreed'] loop
    if o->f is distinct from n->f then
      insert into public.variation_amount_history
        (variation_order_id, project_id, field, old_value, new_value, source_event_id, note, changed_by)
      values (new.id, new.project_id, f, o->f, n->f, src, note, (select auth.uid()));
    end if;
  end loop;

  if new.contract_status is distinct from old.contract_status then
    insert into public.variation_order_comments (variation_order_id, project_id, author_id, kind, to_status)
    values (new.id, new.project_id, (select auth.uid()), 'status', new.contract_status);
  else
    cur := private.vo_current_step(old.contract_status, old.steps);
    record_fields := case cur
      when 'instructed' then array['instruction_event_id']
      when 'quotation_submitted' then array['claimed_amount','time_impact_days_claimed']
      when 'valuation_issued' then array['assessed_amount']
      when 'agreed' then array['agreed_amount','time_impact_days_agreed','is_omission']
      else '{}'::text[] end;
    if exists (select 1 from unnest(record_fields) x where o->x is distinct from n->x) then
      update public.variation_order_step_approvers a
      set approved_at = null
      where a.variation_order_id = new.id and a.step = cur and a.approved_at is not null
        and a.user_id is distinct from (select auth.uid());
    end if;
  end if;

  if new.time_impact_days_claimed is distinct from old.time_impact_days_claimed
     or new.time_impact_days_agreed is distinct from old.time_impact_days_agreed
     or new.eot_event_id is distinct from old.eot_event_id
     or ((new.contract_status = 'agreed') is distinct from (old.contract_status = 'agreed')) then
    perform private.enqueue_recalculation(new.project_id);
  end if;

  if new.contract_status = 'withdrawn' and old.contract_status <> 'withdrawn' then
    update public.obligations
    set status = 'waived', closed_by = (select auth.uid()), closed_at = now(),
        close_note = 'VO-' || new.number || ' withdrawn'
    where variation_order_id = new.id and status in ('open','overdue','suggested');
  end if;
  return new;
end $$;

-- 0023's version, except the status: only an objection moves it (to disputed). Logging the
-- current step's event counts as the logger's approval (private.vo_auto_approve).
create or replace function private.apply_vo_event(e public.project_events) returns void
language plpgsql security definer set search_path = '' as $$
declare
  vo public.variation_orders;
  target text;
begin
  if e.variation_order_id is null or e.voided_at is not null then
    return;
  end if;
  select * into vo from public.variation_orders where id = e.variation_order_id for update;
  if vo.id is null then
    return;
  end if;

  target := case when e.event_type = 'variation_objection_served' then 'disputed' end;
  if target is not null and not exists (select 1 from private.vo_status_transitions t
                                        where t.from_status = vo.contract_status and t.to_status = target) then
    target := null;
  end if;

  perform private.set_vo_change_context(e.id, null);
  update public.variation_orders set
    contract_status = coalesce(target, contract_status),
    instruction_event_id = case when e.event_type in ('instruction_issued','oral_instruction_confirmed')
                                then coalesce(instruction_event_id, e.id) else instruction_event_id end,
    instruction_reference = case when e.event_type in ('instruction_issued','oral_instruction_confirmed')
                                 then coalesce(instruction_reference, e.reference) else instruction_reference end,
    instructing_party = case when e.event_type in ('instruction_issued','oral_instruction_received')
                             then coalesce(instructing_party, e.raised_by_party) else instructing_party end,
    source = case
      when source is not null then source
      when e.event_type = 'oral_instruction_confirmed' then 'oral_instruction_confirmed'
      when e.event_type = 'instruction_issued' and vo.contract_status = 'unconfirmed' then 'oral_instruction_confirmed'
      when e.event_type = 'instruction_issued' then 'written_instruction'
      else source end,
    eot_event_id = case when e.event_type = 'eot_decision_issued' then e.id else eot_event_id end
  where id = vo.id;
  perform private.set_vo_change_context(null, null);

  perform private.vo_auto_approve(vo.id, e.event_type, e.id);
end $$;


-- =====================================================================
-- 6. RPCs
-- =====================================================================

-- 0017's version, with `steps` instead of `approvers`: a JSON array of
-- {"step": "instructed" | "quotation_submitted" | "valuation_issued" | "agreed", "approvers": [uuid]}.
-- Steps left out are not required; agreed is always added. Null: every step, nobody chosen yet.
-- `participants`: who else can see the VO (step approvers are included automatically).
create function create_variation_order(
  pid uuid,
  vo_name text,
  vo_requested_by text,
  vo_location text default null,
  vo_description text default null,
  attachments jsonb default null,
  steps jsonb default null,
  participants uuid[] default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  next_number integer;
  vid uuid;
  wanted text[];
  entry jsonb;
  everyone uuid[] := '{}';
  ids uuid[];
begin
  if not private.has_project_role(pid, array['owner','member']) then
    raise exception 'Only project owners and members can create variation orders'
      using errcode = '42501';
  end if;

  if steps is not null then
    if jsonb_typeof(steps) <> 'array'
       or exists (select 1 from jsonb_array_elements(steps) x
                  where jsonb_typeof(x) <> 'object' or jsonb_typeof(x->'step') <> 'string'
                     or (x ? 'approvers' and jsonb_typeof(x->'approvers') not in ('array','null'))) then
      raise exception 'steps must be a list of {"step", "approvers"}' using errcode = '22023';
    end if;
    select array_agg(x->>'step') into wanted from jsonb_array_elements(steps) x;
    if (select count(*) from unnest(wanted)) <> (select count(distinct s) from unnest(wanted) s) then
      raise exception 'Each step can only be listed once' using errcode = '22023';
    end if;
    wanted := private.vo_normalise_steps(wanted);
  else
    wanted := array['instructed','quotation_submitted','valuation_issued','agreed'];
  end if;

  if (select count(*) from public.variation_orders
      where sent_by = uid and sent_at > now() - interval '1 hour') >= 30 then
    raise exception 'Variation order limit reached: 30 per hour' using errcode = '54000';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('vo-number:' || pid::text, 0));
  select coalesce(max(number), 0) + 1 into next_number
  from public.variation_orders where project_id = pid;

  insert into public.variation_orders
    (project_id, number, name, location, requested_by, description, sent_by, steps)
  values (pid,
          next_number,
          btrim(vo_name),
          nullif(btrim(vo_location), ''),
          btrim(vo_requested_by),
          nullif(btrim(vo_description), ''),
          uid,
          wanted)
  returning id into vid;

  insert into public.variation_order_participants (variation_order_id, project_id, user_id, added_by)
  values (vid, pid, uid, uid);

  perform private.attach_vo_media(vid, pid, null, attachments);

  -- Step approvers first (their push names their step); everyone else gets "shared with you".
  for entry in select x from jsonb_array_elements(coalesce(steps, '[]'::jsonb)) x loop
    select coalesce(array_agg(v::uuid), '{}') into ids
    from jsonb_array_elements_text(coalesce(entry->'approvers', '[]'::jsonb)) v;
    perform private.add_vo_step_approvers(vid, pid, entry->>'step', ids, true);
    everyone := everyone || ids;
  end loop;

  perform private.add_vo_participants(
    vid, pid,
    array(select x from unnest(participants) as x
          where x is distinct from uid and not (x = any(everyone))),
    true);
  return vid;
end $$;

-- 0023's version with `steps` instead of `approvers`. The instruction step always applies:
-- an oral instruction must be confirmed in writing.
create function record_site_instruction(
  pid uuid,
  vo_name text,
  vo_requested_by text,
  instructing_party text,
  received_at timestamptz,
  vo_location text default null,
  vo_description text default null,
  ev_reference text default null,
  attachments jsonb default null,
  steps jsonb default null,
  participants uuid[] default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  vid uuid;
  eid uuid;
  my_party text;
  s jsonb := steps;
begin
  if instructing_party is not null
     and instructing_party not in ('employer','contract_admin','contractor','subcontractor','qs','consultant') then
    raise exception 'Invalid party' using errcode = '22023';
  end if;
  if s is not null and jsonb_typeof(s) = 'array'
     and not exists (select 1 from jsonb_array_elements(s) x where x->>'step' = 'instructed') then
    s := s || '[{"step": "instructed"}]'::jsonb;
  end if;

  vid := public.create_variation_order(pid, vo_name, vo_requested_by, vo_location, vo_description,
                                       attachments, s, participants);

  perform set_config('co_atrium.vo_initialising', vid::text, true);
  update public.variation_orders
  set contract_status = 'unconfirmed', instructing_party = record_site_instruction.instructing_party
  where id = vid;
  perform set_config('co_atrium.vo_initialising', '', true);

  select contract_party into my_party from public.project_members
  where project_id = pid and user_id = (select auth.uid()) and left_at is null;

  eid := public.log_project_event(pid, 'oral_instruction_received', received_at, received_at, ev_reference,
                                  instructing_party, my_party, null, vid, null, '{}', null);
  return jsonb_build_object('variation_order_id', vid, 'event_id', eid);
end $$;

-- Adds people to one step of an open VO. A step that was skipped but is still ahead is added
-- back. The sender (owner/member) or a project owner; for the agreed step a project owner or a
-- confirming role (checked in private.add_vo_step_approvers).
create function add_variation_step_approvers(vid uuid, step text, approvers uuid[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  vo public.variation_orders;
  cur text;
begin
  select * into vo from public.variation_orders where id = vid for update;
  if vo.id is null or not private.can_see_vo(vid) then
    raise exception 'Variation order not found' using errcode = 'P0002';
  end if;
  if step is null or step not in ('instructed','quotation_submitted','valuation_issued','agreed') then
    raise exception 'Unknown step' using errcode = '22023';
  end if;
  if not (private.is_project_owner(vo.project_id)
          or (step = 'agreed' and private.can_confirm_contract(vo.project_id))
          or (vo.sent_by = uid and private.has_project_role(vo.project_id, array['owner','member']))) then
    raise exception 'Only the sender or a project owner can choose approvers' using errcode = '42501';
  end if;

  cur := private.vo_current_step(vo.contract_status, vo.steps);
  if cur is null then
    raise exception 'This variation order is closed' using errcode = '22023';
  end if;
  -- Done = at or behind the status (a disputed VO can only still be agreed).
  if private.vo_step_rank(step) <= private.vo_step_rank(vo.contract_status)
     or (vo.contract_status = 'disputed' and step <> 'agreed') then
    raise exception 'That step is already done' using errcode = '22023';
  end if;
  if not (step = any(vo.steps)) then
    update public.variation_orders set steps = private.vo_normalise_steps(vo.steps || step) where id = vid;
  end if;

  return private.add_vo_step_approvers(vid, vo.project_id, step, approvers, true);
end $$;

-- The caller approves the VO's current step. Returns true when that completed the step.
create function approve_variation_step(vid uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  pid uuid;
begin
  select project_id into pid from public.variation_orders where id = vid;
  if pid is null or not private.can_see_vo(vid) then
    raise exception 'Variation order not found' using errcode = 'P0002';
  end if;
  if not private.has_project_role(pid, array['owner','member']) then
    raise exception 'Only project owners and members can approve variation orders' using errcode = '42501';
  end if;
  return private.vo_approve(vid, true);
end $$;

-- 0023's version. Status: only disputed, rejected or withdrawn (the main line moves by approval).
-- Agreed amount / time: people on the agreed step or a confirming role. With `approve`, the
-- caller also approves the current step in the same transaction (e.g. entering the agreed
-- amount and agreeing).
create function update_variation_contract(
  vid uuid, patch jsonb, source_event uuid default null, note text default null, approve boolean default false
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  vo public.variation_orders;
  k text;
  allowed text[] := array['contract_status','source','instructing_party','instruction_reference','claimed_amount',
                          'assessed_amount','agreed_amount','is_omission','time_impact_days_claimed','time_impact_days_agreed'];
  num text;
  to_status text := patch->>'contract_status';
  cur text;
begin
  select * into vo from public.variation_orders where id = vid for update;
  if vo.id is null or not private.can_see_vo(vid) then
    raise exception 'Variation order not found' using errcode = 'P0002';
  end if;
  if not private.has_project_role(vo.project_id, array['owner','member']) then
    raise exception 'Only project owners and members can update variation orders' using errcode = '42501';
  end if;
  if patch is null or jsonb_typeof(patch) <> 'object' then
    raise exception 'patch must be a JSON object' using errcode = '22023';
  end if;
  for k in select jsonb_object_keys(patch) loop
    if not k = any(allowed) then
      raise exception 'Cannot change %', k using errcode = '22023';
    end if;
  end loop;
  cur := private.vo_current_step(vo.contract_status, vo.steps);

  if patch ? 'contract_status' then
    if to_status is null or to_status not in ('disputed','rejected','withdrawn') then
      raise exception 'A variation order moves along the steps as each one is approved' using errcode = '22023';
    end if;
    if to_status = 'rejected'
       and not (private.is_project_owner(vo.project_id) or (cur is not null and private.vo_is_step_approver(vid, cur, uid))) then
      raise exception 'Only the people on the current step or a project owner can reject this variation order'
        using errcode = '42501';
    end if;
    if to_status = 'withdrawn' and not (private.is_project_owner(vo.project_id) or vo.sent_by = uid) then
      raise exception 'Only the sender or a project owner can withdraw this variation order' using errcode = '42501';
    end if;
  end if;

  if (patch ? 'agreed_amount' or patch ? 'time_impact_days_agreed'
      or (vo.contract_status = 'agreed' and patch ? 'is_omission'))
     and not (private.can_confirm_contract(vo.project_id) or private.vo_is_step_approver(vid, 'agreed', uid)) then
    raise exception 'Only the people agreeing this variation, or a QS, PM or contract administrator, can record what was agreed'
      using errcode = '42501';
  end if;

  foreach num in array array['claimed_amount','assessed_amount','agreed_amount','time_impact_days_claimed','time_impact_days_agreed'] loop
    if patch ? num and jsonb_typeof(patch->num) not in ('number','null') then
      raise exception '% must be a number', replace(num, '_', ' ') using errcode = '22023';
    end if;
  end loop;
  if patch ? 'is_omission' and jsonb_typeof(patch->'is_omission') <> 'boolean' then
    raise exception 'is_omission must be true or false' using errcode = '22023';
  end if;
  if source_event is not null and not exists (
       select 1 from public.project_events e
       where e.id = source_event and e.project_id = vo.project_id
         and (e.variation_order_id is null or e.variation_order_id = vid)) then
    raise exception 'Source event not found' using errcode = 'P0002';
  end if;

  perform private.set_vo_change_context(source_event, nullif(btrim(note), ''));
  begin
    update public.variation_orders set
      contract_status = case when patch ? 'contract_status' then to_status else contract_status end,
      source = case when patch ? 'source' then patch->>'source' else source end,
      instructing_party = case when patch ? 'instructing_party' then patch->>'instructing_party' else instructing_party end,
      instruction_reference = case when patch ? 'instruction_reference'
                                   then nullif(btrim(patch->>'instruction_reference'), '') else instruction_reference end,
      claimed_amount = case when patch ? 'claimed_amount' then (patch->>'claimed_amount')::numeric else claimed_amount end,
      assessed_amount = case when patch ? 'assessed_amount' then (patch->>'assessed_amount')::numeric else assessed_amount end,
      agreed_amount = case when patch ? 'agreed_amount' then (patch->>'agreed_amount')::numeric else agreed_amount end,
      is_omission = case when patch ? 'is_omission' then (patch->>'is_omission')::boolean else is_omission end,
      time_impact_days_claimed = case when patch ? 'time_impact_days_claimed'
                                      then (patch->>'time_impact_days_claimed')::integer else time_impact_days_claimed end,
      time_impact_days_agreed = case when patch ? 'time_impact_days_agreed'
                                     then (patch->>'time_impact_days_agreed')::integer else time_impact_days_agreed end
    where id = vid;
  exception
    when check_violation then
      raise exception 'Amounts must be 0 or more, days between 0 and 3650, and parties and sources valid'
        using errcode = '22023';
    when numeric_value_out_of_range or invalid_text_representation then
      raise exception 'Amounts must be under 1 trillion with at most 2 decimals, days whole numbers'
        using errcode = '22023';
  end;
  perform private.set_vo_change_context(null, null);

  if approve then
    perform private.vo_approve(vid, true);
  end if;
end $$;

-- 0023's version; logging the current step's event now also counts as the caller's approval
-- once its amount is recorded.
create or replace function log_variation_event(
  vid uuid,
  ev_type text,
  ev_sent_at timestamptz,
  ev_served_at timestamptz default null,
  ev_reference text default null,
  ev_raised_by text default null,
  ev_addressed_to text default null,
  ev_related_event uuid default null,
  amount numeric default null,
  time_days integer default null,
  ev_attachments text[] default '{}',
  ev_notes text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  vo public.variation_orders;
  eid uuid;
  patch jsonb := '{}'::jsonb;
begin
  select * into vo from public.variation_orders where id = vid;
  if vo.id is null or not private.can_see_vo(vid) then
    raise exception 'Variation order not found' using errcode = 'P0002';
  end if;
  if (amount is not null or time_days is not null)
     and ev_type not in ('variation_quotation_submitted','variation_valuation_issued') then
    raise exception 'Only quotations and valuations carry an amount' using errcode = '22023';
  end if;

  eid := public.log_project_event(vo.project_id, ev_type, ev_sent_at, ev_served_at, ev_reference, ev_raised_by,
                                  ev_addressed_to, ev_related_event, vid, null, ev_attachments, ev_notes);

  if ev_type = 'variation_quotation_submitted' then
    if amount is not null then patch := patch || jsonb_build_object('claimed_amount', amount); end if;
    if time_days is not null then patch := patch || jsonb_build_object('time_impact_days_claimed', time_days); end if;
  elsif ev_type = 'variation_valuation_issued' then
    if amount is not null then patch := patch || jsonb_build_object('assessed_amount', amount); end if;
  end if;
  if patch <> '{}'::jsonb then
    perform public.update_variation_contract(vid, patch, eid, null);
  end if;
  -- The trigger tried before the amount was there; try again now it is.
  perform private.vo_auto_approve(vid, ev_type, eid);
  return eid;
end $$;

grant execute on function
  create_variation_order(uuid, text, text, text, text, jsonb, jsonb, uuid[]),
  record_site_instruction(uuid, text, text, text, timestamptz, text, text, text, jsonb, jsonb, uuid[]),
  add_variation_step_approvers(uuid, text, uuid[]),
  approve_variation_step(uuid),
  update_variation_contract(uuid, jsonb, uuid, text, boolean)
to authenticated;

revoke execute on function
  create_variation_order(uuid, text, text, text, text, jsonb, jsonb, uuid[]),
  record_site_instruction(uuid, text, text, text, timestamptz, text, text, text, jsonb, jsonb, uuid[]),
  add_variation_step_approvers(uuid, text, uuid[]),
  approve_variation_step(uuid),
  update_variation_contract(uuid, jsonb, uuid, text, boolean)
from public, anon;


-- =====================================================================
-- 7. REALTIME
-- =====================================================================
-- Step approvals change as people approve, so lists, the thread and the triage view update live.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'variation_order_step_approvers'
  ) then
    alter publication supabase_realtime add table public.variation_order_step_approvers;
  end if;
end $$;
