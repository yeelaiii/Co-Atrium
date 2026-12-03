-- =====================================================================
-- Migration 0028: unread messages in VO threads
-- Requires: 0017, 0027
-- =====================================================================
--
-- variation_order_reads   when each person last opened a VO's thread. A VO has unread messages for
--                         someone when another person posted a comment (kind = 'comment') after
--                         that. Approval and status lines don't count: the card shows those already.
--
-- Clients never write the table directly: mark_variation_order_read() stamps "now" for the caller,
-- and unread_variation_orders() lists the VOs in a project with something new for the caller.


-- =====================================================================
-- 1. TABLE
-- =====================================================================

create table variation_order_reads (
  variation_order_id uuid not null,
  project_id uuid not null,
  user_id uuid not null references profiles(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (variation_order_id, user_id),
  foreign key (variation_order_id, project_id)
    references variation_orders (id, project_id) on delete cascade
);

create index variation_order_reads_user_project on variation_order_reads (user_id, project_id);

alter table variation_order_reads enable row level security;

create policy "own vo reads" on variation_order_reads for select to authenticated
  using (user_id = (select auth.uid()));

revoke insert, update, delete, truncate on variation_order_reads from public, anon, authenticated;
grant select on variation_order_reads to authenticated;

-- Everything already posted counts as read, so the feature doesn't start with every thread lit up.
insert into variation_order_reads (variation_order_id, project_id, user_id)
select p.variation_order_id, p.project_id, p.user_id
from variation_order_participants p
on conflict do nothing;

-- Unread lookups scan a VO's comments by time.
create index if not exists variation_order_comments_vo_created
  on variation_order_comments (variation_order_id, created_at);


-- =====================================================================
-- 2. RPCs
-- =====================================================================

create or replace function mark_variation_order_read(vid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  pid uuid;
begin
  select project_id into pid from public.variation_orders where id = vid;
  if pid is null or not private.can_see_vo(vid) then
    raise exception 'Variation order not found' using errcode = 'P0002';
  end if;

  insert into public.variation_order_reads (variation_order_id, project_id, user_id, last_read_at)
  values (vid, pid, uid, now())
  on conflict (variation_order_id, user_id) do update set last_read_at = excluded.last_read_at;
end $$;

-- VOs in a project, visible to the caller, with a comment by someone else since they last read it.
create or replace function unread_variation_orders(pid uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select v.id
  from public.variation_orders v
  left join public.variation_order_reads r
    on r.variation_order_id = v.id and r.user_id = (select auth.uid())
  where v.project_id = pid
    and v.id in (select private.my_variation_orders())
    and exists (
      select 1 from public.variation_order_comments c
      where c.variation_order_id = v.id
        and c.kind = 'comment'
        and c.author_id is distinct from (select auth.uid())
        and c.created_at > coalesce(r.last_read_at, '-infinity'::timestamptz)
    )
$$;

revoke execute on function mark_variation_order_read(uuid), unread_variation_orders(uuid) from public, anon;
grant execute on function mark_variation_order_read(uuid), unread_variation_orders(uuid) to authenticated;
