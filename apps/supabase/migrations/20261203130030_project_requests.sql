-- =====================================================================
-- Migration 0030: RFIs and RFAs as their own records
-- Requires: 0014, 0016, 0017, 0020, 0027, 0028, 0029
-- =====================================================================
--
-- Until now an RFI / RFA was only a deadline event (project_events). It is now a record like a
-- VO: numbered per project and kind (RFI-1, RFA-1), with photos and voice notes, the people who
-- must answer it, others included, and a thread.
--
--   project_requests              kind rfi | rfa, status, the answer
--   project_request_people        who is on it; `responder` = must answer (RFI) or review (RFA)
--   project_request_comments      the thread: comment | response | status lines
--   project_request_attachments   photos / voice notes (on the request or on a comment)
--   project_request_reads         when each person last opened the thread (unread markers)
--
-- Lifecycle:
--   RFI  open -> answered | withdrawn
--   RFA  open -> approved | approved_as_noted | rejected | withdrawn
--
-- Creating one logs `rfi_submitted` / `rfa_submitted` (reference RFI-n), so the response deadline
-- starts as before; answering logs `rfi_responded` / `rfa_responded` against it, which closes that
-- deadline (0020). Withdrawing waives it. A VO can then be raised from either event (0029).
--
-- Who can see one: like the RFI / RFA events, every owner/member of the project; guests and
-- viewers only when included. (VOs differ: they are private to their participants.)
--
-- Who can do what:
--   create, comment:     owner/member
--   answer / review:     a responder (owner/member), or a project owner
--   withdraw:            the sender (owner/member) or a project owner, while open
--   add people:          the sender or a project owner
--
-- Voice notes have no transcripts yet (transcriptions belong to VO attachments).
-- All writes go through the RPCs below.


-- =====================================================================
-- 1. TABLES
-- =====================================================================

create table project_requests (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects on delete cascade,
  kind text not null check (kind in ('rfi','rfa')),
  number integer not null check (number > 0),   -- RFI-1, RFA-1 ... per project and kind
  name text not null,
  location text,
  requested_by text not null,
  description text,
  status text not null default 'open',
  status_at timestamptz not null default now(),
  response text,
  responded_by uuid references profiles(id) on delete set null,
  responded_at timestamptz,
  submitted_event_id uuid,
  response_event_id uuid,
  sent_by uuid default auth.uid() references profiles(id) on delete set null,
  sent_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  unique (project_id, kind, number),
  unique (id, project_id),
  foreign key (submitted_event_id, project_id) references project_events (id, project_id),
  foreign key (response_event_id, project_id) references project_events (id, project_id),

  constraint request_status_valid check (
       (kind = 'rfi' and status in ('open','answered','withdrawn'))
    or (kind = 'rfa' and status in ('open','approved','approved_as_noted','rejected','withdrawn'))),
  constraint request_name_valid
    check (char_length(btrim(name)) between 1 and 160 and name !~ '[[:cntrl:]<>]'),
  constraint request_location_valid
    check (location is null or (char_length(btrim(location)) between 1 and 160 and location !~ '[[:cntrl:]<>]')),
  constraint request_requested_by_valid
    check (char_length(btrim(requested_by)) between 1 and 120 and requested_by !~ '[[:cntrl:]<>]'),
  constraint request_description_valid
    check (description is null
           or (char_length(description) between 1 and 4000 and description !~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F<>]')),
  constraint request_response_valid
    check (response is null
           or (char_length(btrim(response)) between 1 and 4000 and response !~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]'))
);

create table project_request_people (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null,
  project_id uuid not null,
  user_id uuid not null references profiles(id) on delete cascade,
  responder boolean not null default false,
  added_by uuid default auth.uid() references profiles(id) on delete set null,
  created_at timestamptz not null default now(),

  foreign key (request_id, project_id) references project_requests (id, project_id) on delete cascade,
  unique (request_id, user_id)
);

create table project_request_comments (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null,
  project_id uuid not null,
  author_id uuid default auth.uid() references profiles(id) on delete set null,
  kind text not null default 'comment' check (kind in ('comment','response','status')),
  body text,
  to_status text,
  created_at timestamptz not null default now(),

  foreign key (request_id, project_id) references project_requests (id, project_id) on delete cascade,
  unique (id, request_id),

  constraint request_comment_body_valid
    check (body is null
           or (char_length(btrim(body)) between 1 and 4000 and body !~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]')),
  constraint request_comment_status_valid
    check ((kind = 'comment' and to_status is null) or (kind <> 'comment' and to_status is not null))
);

create table project_request_attachments (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null,
  project_id uuid not null,
  comment_id uuid,
  uploaded_by uuid references profiles(id) on delete set null,
  kind text not null check (kind in ('photo','voice')),
  storage_path text not null,
  mime_type text,
  duration_ms integer,
  created_at timestamptz not null default now(),

  foreign key (request_id, project_id) references project_requests (id, project_id) on delete cascade,
  foreign key (comment_id, request_id) references project_request_comments (id, request_id) on delete cascade,

  constraint request_attachment_path_valid check (private.path_project_id(storage_path) = project_id),
  constraint request_attachment_voice_only check (kind = 'voice' or duration_ms is null),
  constraint request_attachment_duration_valid check (duration_ms is null or duration_ms between 0 and 3600000),
  constraint request_attachment_mime_valid
    check (mime_type is null or (char_length(mime_type) <= 100 and mime_type !~ '[[:cntrl:]<>]'))
);

create table project_request_reads (
  request_id uuid not null,
  project_id uuid not null,
  user_id uuid not null references profiles(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (request_id, user_id),
  foreign key (request_id, project_id) references project_requests (id, project_id) on delete cascade
);

create index on project_requests (project_id, sent_at desc);
create index on project_requests (sent_by, sent_at desc);                   -- FK, rate limit
create index on project_requests (responded_by);                            -- FK
create index on project_requests (submitted_event_id) where submitted_event_id is not null;
create index on project_requests (response_event_id) where response_event_id is not null;
create index on project_request_people (user_id, request_id);               -- RLS helper
create index on project_request_people (project_id);                        -- realtime filter
create index on project_request_people (added_by);                          -- FK
create index on project_request_comments (request_id, created_at);
create index on project_request_comments (project_id);                      -- realtime filter
create index on project_request_comments (author_id, created_at desc);      -- FK, rate limit
create index on project_request_attachments (request_id, created_at);
create index on project_request_attachments (comment_id) where comment_id is not null;
create index on project_request_attachments (uploaded_by);                  -- FK
create index on project_request_attachments (storage_path);                 -- storage policies
create index on project_request_reads (user_id, project_id);


-- =====================================================================
-- 2. TRIGGERS
-- =====================================================================

create trigger project_requests_set_updated_at
before update on project_requests
for each row execute function set_updated_at();

create function limit_request_comment_rate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.project_request_comments
      where author_id = new.author_id and created_at > now() - interval '1 minute') >= 60 then
    raise exception 'Comment rate limit reached: 60 per minute' using errcode = '54000';
  end if;
  if (select count(*) from public.project_request_comments
      where author_id = new.author_id and created_at > now() - interval '1 hour') >= 1000 then
    raise exception 'Comment rate limit reached: 1000 per hour' using errcode = '54000';
  end if;
  return new;
end $$;
create trigger request_comments_rate_limit
before insert on project_request_comments
for each row execute function limit_request_comment_rate();

-- Permanent record, like VOs (0014): only a project hard-delete cascade removes rows.
create trigger project_requests_no_delete before delete on project_requests
for each row execute function prevent_vo_record_delete();
create trigger request_people_no_delete before delete on project_request_people
for each row execute function prevent_vo_record_delete();
create trigger request_comments_no_delete before delete on project_request_comments
for each row execute function prevent_vo_record_delete();
create trigger request_attachments_no_delete before delete on project_request_attachments
for each row execute function prevent_vo_record_delete();


-- =====================================================================
-- 3. RLS
-- =====================================================================

-- Requests the caller can see: every one in projects where they are owner/member, plus the
-- ones they are included in (guests, viewers). Active members of live projects only.
create function private.my_requests() returns setof uuid
language sql security definer stable set search_path = '' as $$
  select r.id from public.project_requests r
  where r.project_id in (select private.my_projects(array['owner','member']))
  union
  select p.request_id from public.project_request_people p
  where p.user_id = (select auth.uid())
    and p.project_id in (select private.my_projects())
$$;

create function private.can_see_request(rid uuid) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(rid in (select private.my_requests()), false)
$$;

revoke execute on function private.my_requests(), private.can_see_request(uuid) from public, anon;
grant execute on function private.my_requests(), private.can_see_request(uuid) to authenticated;

alter table project_requests            enable row level security;
alter table project_request_people      enable row level security;
alter table project_request_comments    enable row level security;
alter table project_request_attachments enable row level security;
alter table project_request_reads       enable row level security;

revoke all on project_requests, project_request_people, project_request_comments,
              project_request_attachments, project_request_reads
  from anon, authenticated;

create policy "read requests" on project_requests for select to authenticated
  using (id in (select private.my_requests()));
create policy "read request people" on project_request_people for select to authenticated
  using (request_id in (select private.my_requests()));
create policy "read request comments" on project_request_comments for select to authenticated
  using (request_id in (select private.my_requests()));
create policy "read request attachments" on project_request_attachments for select to authenticated
  using (request_id in (select private.my_requests()));
create policy "own request reads" on project_request_reads for select to authenticated
  using (user_id = (select auth.uid()));

grant select on project_requests, project_request_people, project_request_comments,
                project_request_attachments, project_request_reads
  to authenticated;
grant select on project_requests, project_request_people to service_role;


-- =====================================================================
-- 4. STORAGE: a request's photos and voice notes, for the people who can see it
-- =====================================================================

create policy "attachments: read request photos" on storage.objects for select to authenticated
  using (
    bucket_id = 'attachments'
    and exists (select 1 from public.project_request_attachments a
                where a.kind = 'photo' and a.storage_path = name
                  and a.request_id in (select private.my_requests()))
  );

create policy "audio: read request voice notes" on storage.objects for select to authenticated
  using (
    bucket_id = 'audio'
    and exists (select 1 from public.project_request_attachments a
                where a.kind = 'voice' and a.storage_path = name
                  and a.request_id in (select private.my_requests()))
  );


-- =====================================================================
-- 5. PROFILE VISIBILITY: 0027's version plus people on requests
-- =====================================================================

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
                           and vp.user_id = uid)
              or exists (select 1 from public.project_requests r
                         where r.project_id = mine.project_id
                           and (r.sent_by = uid or r.responded_by = uid))
              or exists (select 1 from public.project_request_people rp
                         where rp.project_id = mine.project_id
                           and rp.user_id = uid)
              or exists (select 1 from public.project_request_comments rc
                         where rc.project_id = mine.project_id
                           and rc.author_id = uid)))
      )
  )
$$;


-- =====================================================================
-- 6. PRIVATE HELPERS
-- =====================================================================

create function private.request_code(kind text, number integer) returns text
language sql immutable set search_path = '' as $$
  select upper(kind) || '-' || number
$$;

-- 0014's attach_vo_media for requests (no transcription queue yet).
create function private.attach_request_media(rid uuid, pid uuid, cid uuid, items jsonb)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  item jsonb;
  k text;
  p text;
  bkt text;
  mime text;
  dur integer;
  n integer := 0;
begin
  if items is null or items = 'null'::jsonb then
    return 0;
  end if;
  if jsonb_typeof(items) <> 'array' then
    raise exception 'attachments must be a JSON array' using errcode = '22023';
  end if;
  if jsonb_array_length(items) > 20 then
    raise exception 'Attachment limit reached: 20 per post' using errcode = '54000';
  end if;

  for item in select value from jsonb_array_elements(items) loop
    if jsonb_typeof(item) <> 'object' then
      raise exception 'Each attachment must be a JSON object' using errcode = '22023';
    end if;
    k := item->>'kind';
    p := item->>'path';
    if k = 'photo' then
      bkt := 'attachments';
    elsif k = 'voice' then
      bkt := 'audio';
    else
      raise exception 'Attachment kind must be photo or voice' using errcode = '22023';
    end if;
    if p is null or private.path_project_id(p) is distinct from pid then
      raise exception 'Attachment path must be <project id>/<file name> in this project' using errcode = '22023';
    end if;

    select o.metadata->>'mimetype' into mime
    from storage.objects o
    where o.bucket_id = bkt and o.name = p and o.owner_id = uid::text;
    if not found then
      raise exception 'Upload not found: %', p using errcode = 'P0002';
    end if;
    if k = 'photo' and (mime is null or mime not like 'image/%') then
      raise exception 'Photos must be image files' using errcode = '22023';
    end if;

    dur := null;
    if k = 'voice' and item ? 'duration_ms' and jsonb_typeof(item->'duration_ms') <> 'null' then
      if jsonb_typeof(item->'duration_ms') <> 'number' then
        raise exception 'duration_ms must be a number' using errcode = '22023';
      end if;
      dur := round((item->>'duration_ms')::numeric);
    end if;

    insert into public.project_request_attachments
      (request_id, project_id, comment_id, uploaded_by, kind, storage_path, mime_type, duration_ms)
    values (rid, pid, cid, uid, k, p, left(mime, 100), dur);
    n := n + 1;
  end loop;
  return n;
end $$;

-- Adds people to a request. Responders must be owners/members (they answer for the project) and
-- not the sender; others can be any active member. Someone already on it as a non-responder
-- becomes a responder. Notifies the people newly added (or newly made responders).
create function private.add_request_people(rid uuid, pid uuid, uids uuid[], as_responders boolean)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  r public.project_requests;
  added uuid[];
  adder_name text;
  code text;
begin
  if uids is null or cardinality(uids) = 0 then
    return 0;
  end if;
  if cardinality(uids) > 200 then
    raise exception 'People limit reached: 200 per request' using errcode = '54000';
  end if;
  select * into r from public.project_requests where id = rid;

  if exists (
    select 1 from unnest(uids) as u(id)
    where u.id is null
       or not exists (select 1 from public.project_members m
                      where m.project_id = pid and m.user_id = u.id and m.left_at is null
                        and (not as_responders or m.role in ('owner','member')))
  ) then
    raise exception '%', case when as_responders
      then 'Only project owners and members can answer an RFI or RFA'
      else 'Everyone included must be a member of this project' end
      using errcode = '22023';
  end if;
  if as_responders and r.sent_by = any(uids) then
    raise exception 'The sender cannot answer their own %', upper(r.kind) using errcode = '22023';
  end if;

  with ins as (
    insert into public.project_request_people (request_id, project_id, user_id, responder, added_by)
    select rid, pid, u.id, as_responders, uid from (select distinct id from unnest(uids) as x(id)) u
    on conflict (request_id, user_id) do update set responder = true
      where as_responders and not public.project_request_people.responder
    returning user_id
  )
  select coalesce(array_agg(user_id), '{}') into added from ins;

  if cardinality(added) > 0 then
    code := private.request_code(r.kind, r.number);
    select display_name into adder_name from public.profiles where id = uid;
    perform private.push_to_users(
      added,
      case when as_responders
        then code || (case when r.kind = 'rfi' then ' needs your answer' else ' needs your review' end)
        else code || ' shared with you' end,
      coalesce(adder_name, 'Someone') || ' included you in "' || r.name || '".',
      jsonb_build_object('type', case when as_responders then 'request_response_needed' else 'request_shared' end,
                         'projectId', pid, 'requestId', rid));
  end if;
  return cardinality(added);
end $$;

revoke execute on function
  private.request_code(text, integer),
  private.attach_request_media(uuid, uuid, uuid, jsonb),
  private.add_request_people(uuid, uuid, uuid[], boolean)
from public, anon, authenticated;


-- =====================================================================
-- 7. RPCs (caller's JWT)
-- =====================================================================

-- Creates an RFI or RFA (sent by the caller, now), with its photos / voice notes and people,
-- and logs the submitted event so its response deadline starts. Returns
-- {"request_id", "event_id", "reference"}.
create function create_project_request(
  pid uuid,
  req_kind text,
  req_name text,
  req_requested_by text,
  req_location text default null,
  req_description text default null,
  attachments jsonb default null,
  responders uuid[] default null,
  participants uuid[] default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  next_number integer;
  rid uuid;
  eid uuid;
  ref text;
  my_party text;
begin
  if not private.has_project_role(pid, array['owner','member']) then
    raise exception 'Only project owners and members can raise RFIs and RFAs' using errcode = '42501';
  end if;
  if req_kind is null or req_kind not in ('rfi','rfa') then
    raise exception 'Kind must be rfi or rfa' using errcode = '22023';
  end if;
  if (select count(*) from public.project_requests
      where sent_by = uid and sent_at > now() - interval '1 hour') >= 30 then
    raise exception 'RFI / RFA limit reached: 30 per hour' using errcode = '54000';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('request-number:' || req_kind || ':' || pid::text, 0));
  select coalesce(max(number), 0) + 1 into next_number
  from public.project_requests where project_id = pid and kind = req_kind;
  ref := private.request_code(req_kind, next_number);

  insert into public.project_requests (project_id, kind, number, name, location, requested_by, description, sent_by)
  values (pid, req_kind, next_number, btrim(req_name), nullif(btrim(req_location), ''), btrim(req_requested_by),
          nullif(btrim(req_description), ''), uid)
  returning id into rid;

  insert into public.project_request_people (request_id, project_id, user_id, added_by)
  values (rid, pid, uid, uid);

  perform private.attach_request_media(rid, pid, null, attachments);
  perform private.add_request_people(rid, pid, array(select distinct x from unnest(responders) x where x is not null), true);
  perform private.add_request_people(
    rid, pid,
    array(select distinct x from unnest(participants) x
          where x is not null and x <> uid and not (x = any(coalesce(responders, '{}')))),
    false);

  select contract_party into my_party from public.project_members
  where project_id = pid and user_id = uid and left_at is null;
  eid := public.log_project_event(pid, req_kind || '_submitted', now(), now(), ref, my_party, null,
                                  null, null, null, '{}', left(btrim(req_name), 2000));
  update public.project_requests set submitted_event_id = eid where id = rid;

  return jsonb_build_object('request_id', rid, 'event_id', eid, 'reference', ref);
end $$;

-- Answers an RFI (outcome 'answered') or reviews an RFA ('approved' | 'approved_as_noted' |
-- 'rejected'). Posts the answer in the thread, logs the response event (closing the deadline)
-- and tells the sender. A rejection or "approved as noted" needs a note; an RFI answer needs
-- text or a photo / voice note.
create function respond_to_project_request(
  rid uuid,
  outcome text,
  response_body text default null,
  attachments jsonb default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  r public.project_requests;
  b text := nullif(btrim(response_body), '');
  has_media boolean := coalesce(jsonb_typeof(attachments) = 'array' and jsonb_array_length(attachments) > 0, false);
  cid uuid;
  eid uuid;
  my_party text;
  responder_name text;
  code text;
begin
  select * into r from public.project_requests where id = rid for update;
  if r.id is null or not private.can_see_request(rid) then
    raise exception 'RFI or RFA not found' using errcode = 'P0002';
  end if;
  if not private.has_project_role(r.project_id, array['owner','member']) then
    raise exception 'Only project owners and members can answer' using errcode = '42501';
  end if;
  if not (private.is_project_owner(r.project_id)
          or exists (select 1 from public.project_request_people p
                     where p.request_id = rid and p.user_id = uid and p.responder)) then
    raise exception 'Only the people asked to answer, or a project owner, can answer this' using errcode = '42501';
  end if;
  if r.status <> 'open' then
    raise exception 'This % is closed', upper(r.kind) using errcode = '22023';
  end if;
  if (r.kind = 'rfi' and outcome is distinct from 'answered')
     or (r.kind = 'rfa' and (outcome is null or outcome not in ('approved','approved_as_noted','rejected'))) then
    raise exception 'An RFI is answered; an RFA is approved, approved as noted or rejected' using errcode = '22023';
  end if;
  if r.kind = 'rfi' and b is null and not has_media then
    raise exception 'Write the answer or add a photo or voice note' using errcode = '22023';
  end if;
  if outcome in ('approved_as_noted','rejected') and b is null then
    raise exception 'Add a note saying what to change' using errcode = '22023';
  end if;

  insert into public.project_request_comments (request_id, project_id, author_id, kind, body, to_status)
  values (rid, r.project_id, uid, 'response', b, outcome)
  returning id into cid;
  perform private.attach_request_media(rid, r.project_id, cid, attachments);

  code := private.request_code(r.kind, r.number);
  select contract_party into my_party from public.project_members
  where project_id = r.project_id and user_id = uid and left_at is null;
  eid := public.log_project_event(r.project_id, r.kind || '_responded', now(), now(), code, my_party, null,
                                  r.submitted_event_id, null, null, '{}',
                                  -- Event notes allow no angle brackets (0020).
                                  left(replace(outcome, '_', ' ') || coalesce(': ' || regexp_replace(b, '[<>]', '', 'g'), ''), 2000));

  update public.project_requests set
    status = outcome, status_at = now(), response = b, responded_by = uid, responded_at = now(),
    response_event_id = eid
  where id = rid;

  if r.sent_by is not null and r.sent_by <> uid then
    select display_name into responder_name from public.profiles where id = uid;
    perform private.push_to_users(
      array[r.sent_by],
      code || ' ' || replace(outcome, '_', ' '),
      coalesce(responder_name, 'Someone') || ' ' || replace(outcome, '_', ' ') || ' "' || r.name || '".',
      jsonb_build_object('type', 'request_answered', 'projectId', r.project_id, 'requestId', rid));
  end if;
  return cid;
end $$;

-- Withdraws an open RFI / RFA: its deadlines are waived (kept on record).
create function withdraw_project_request(rid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  r public.project_requests;
begin
  select * into r from public.project_requests where id = rid for update;
  if r.id is null or not private.can_see_request(rid) then
    raise exception 'RFI or RFA not found' using errcode = 'P0002';
  end if;
  if not (private.is_project_owner(r.project_id)
          or (r.sent_by = uid and private.has_project_role(r.project_id, array['owner','member']))) then
    raise exception 'Only the sender or a project owner can withdraw this' using errcode = '42501';
  end if;
  if r.status <> 'open' then
    raise exception 'This % is closed', upper(r.kind) using errcode = '22023';
  end if;

  update public.project_requests set status = 'withdrawn', status_at = now() where id = rid;
  insert into public.project_request_comments (request_id, project_id, author_id, kind, to_status)
  values (rid, r.project_id, uid, 'status', 'withdrawn');
  update public.obligations
  set status = 'waived', closed_by = uid, closed_at = now(),
      close_note = private.request_code(r.kind, r.number) || ' withdrawn'
  where trigger_event_id = r.submitted_event_id and status in ('open','overdue','suggested');
end $$;

create function post_project_request_comment(
  rid uuid,
  comment_body text default null,
  attachments jsonb default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  pid uuid;
  b text := nullif(btrim(comment_body), '');
  cid uuid;
begin
  select project_id into pid from public.project_requests where id = rid;
  if pid is null or not private.can_see_request(rid) then
    raise exception 'RFI or RFA not found' using errcode = 'P0002';
  end if;
  if not private.has_project_role(pid, array['owner','member']) then
    raise exception 'Only project owners and members can post' using errcode = '42501';
  end if;
  if b is null and not coalesce(jsonb_typeof(attachments) = 'array' and jsonb_array_length(attachments) > 0, false) then
    raise exception 'Write a comment or add a photo or voice note' using errcode = '22023';
  end if;

  insert into public.project_request_comments (request_id, project_id, author_id, body)
  values (rid, pid, uid, b)
  returning id into cid;
  perform private.attach_request_media(rid, pid, cid, attachments);
  return cid;
end $$;

-- Adds people (as responders or just included). The sender or a project owner, while open.
create function add_project_request_people(rid uuid, people uuid[], as_responders boolean default false)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  r public.project_requests;
begin
  select * into r from public.project_requests where id = rid for update;
  if r.id is null or not private.can_see_request(rid) then
    raise exception 'RFI or RFA not found' using errcode = 'P0002';
  end if;
  if not (private.is_project_owner(r.project_id)
          or (r.sent_by = uid and private.has_project_role(r.project_id, array['owner','member']))) then
    raise exception 'Only the sender or a project owner can add people' using errcode = '42501';
  end if;
  if as_responders and r.status <> 'open' then
    raise exception 'This % is closed', upper(r.kind) using errcode = '22023';
  end if;
  return private.add_request_people(rid, r.project_id, people, coalesce(as_responders, false));
end $$;

create function mark_project_request_read(rid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  pid uuid;
begin
  select project_id into pid from public.project_requests where id = rid;
  if pid is null or not private.can_see_request(rid) then
    raise exception 'RFI or RFA not found' using errcode = 'P0002';
  end if;
  insert into public.project_request_reads (request_id, project_id, user_id, last_read_at)
  values (rid, pid, (select auth.uid()), now())
  on conflict (request_id, user_id) do update set last_read_at = excluded.last_read_at;
end $$;

-- Requests in a project, visible to the caller, with a comment or answer by someone else since
-- they last opened it.
create function unread_project_requests(pid uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select r.id
  from public.project_requests r
  left join public.project_request_reads rd on rd.request_id = r.id and rd.user_id = (select auth.uid())
  where r.project_id = pid
    and r.id in (select private.my_requests())
    and exists (
      select 1 from public.project_request_comments c
      where c.request_id = r.id
        and c.kind in ('comment','response')
        and c.author_id is distinct from (select auth.uid())
        and c.created_at > coalesce(rd.last_read_at, '-infinity'::timestamptz)
    )
$$;

grant execute on function
  create_project_request(uuid, text, text, text, text, text, jsonb, uuid[], uuid[]),
  respond_to_project_request(uuid, text, text, jsonb),
  withdraw_project_request(uuid),
  post_project_request_comment(uuid, text, jsonb),
  add_project_request_people(uuid, uuid[], boolean),
  mark_project_request_read(uuid),
  unread_project_requests(uuid)
to authenticated;

revoke execute on function
  create_project_request(uuid, text, text, text, text, text, jsonb, uuid[], uuid[]),
  respond_to_project_request(uuid, text, text, jsonb),
  withdraw_project_request(uuid),
  post_project_request_comment(uuid, text, jsonb),
  add_project_request_people(uuid, uuid[], boolean),
  mark_project_request_read(uuid),
  unread_project_requests(uuid)
from public, anon;


-- =====================================================================
-- 8. REALTIME
-- =====================================================================

do $$
declare
  t text;
begin
  foreach t in array array['project_requests','project_request_people','project_request_comments'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
