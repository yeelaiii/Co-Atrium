-- =====================================================================
-- Migration 0029: where a variation order came from (an RFI or RFA)
-- Requires: 0020, 0023, 0027
-- =====================================================================
--
-- Many variations start with a question or a submittal, not an instruction:
--
--   RFI-023 (contractor asks) -> response changes the scope -> AI-014 issued -> VO-012
--   RFA-007 (substitution)    -> approved, costs more        -> AI-015 issued -> VO-013
--
-- variation_orders.origin_event_id points at that RFI / RFA (or its response). It is kept apart
-- from instruction_event_id: the origin is not the instruction, and does not move the VO. A VO
-- raised from one stays identified until the instruction is logged (a response or an approval is
-- not an instruction to vary).
--
-- Unlike an instruction linked to a VO, the origin event keeps variation_order_id null: RFIs and
-- RFAs are project records, so they stay visible to every owner/member and one response may start
-- several VOs.
--
-- source gains rfi_response and rfa_response (set from the origin when the VO has none).
-- Mirrored in _shared/contracts/variations.ts (VO_SOURCES, VO_ORIGIN_EVENT_TYPES).


-- =====================================================================
-- 1. COLUMNS
-- =====================================================================

alter table variation_orders
  add column origin_event_id uuid,
  add constraint vo_origin_event_fk foreign key (origin_event_id, project_id)
    references project_events (id, project_id),
  drop constraint vo_source_valid,
  add constraint vo_source_valid check (source is null or source in (
    'written_instruction','oral_instruction_confirmed','contractor_proposal','client_request',
    'rfi_response','rfa_response'));

create index on variation_orders (origin_event_id) where origin_event_id is not null;


-- =====================================================================
-- 2. RPC
-- =====================================================================

-- Sets (eid) or clears (null) the RFI / RFA a VO came from. Owner/member who can see the VO,
-- while it is open. Does not change the status or the event's own VO.
create function link_variation_origin(vid uuid, eid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  vo public.variation_orders;
  e public.project_events;
begin
  select * into vo from public.variation_orders where id = vid for update;
  if vo.id is null or not private.can_see_vo(vid) then
    raise exception 'Variation order not found' using errcode = 'P0002';
  end if;
  if not private.has_project_role(vo.project_id, array['owner','member']) then
    raise exception 'Only project owners and members can update variation orders' using errcode = '42501';
  end if;
  if vo.contract_status in ('agreed','rejected','withdrawn') then
    raise exception 'This variation order is closed' using errcode = '22023';
  end if;

  if eid is null then
    update public.variation_orders set origin_event_id = null where id = vid;
    return;
  end if;

  select * into e from public.project_events where id = eid;
  if e.id is null or e.project_id <> vo.project_id or e.voided_at is not null
     or (e.variation_order_id is not null and not private.can_see_vo(e.variation_order_id)) then
    raise exception 'Event not found' using errcode = 'P0002';
  end if;
  if e.event_type not in ('rfi_submitted','rfi_responded','rfa_submitted','rfa_responded') then
    raise exception 'Only an RFI or RFA (or its response) can be where a variation order came from'
      using errcode = '22023';
  end if;

  update public.variation_orders set
    origin_event_id = eid,
    source = coalesce(source, case when e.event_type like 'rfi%' then 'rfi_response' else 'rfa_response' end)
  where id = vid;
end $$;

grant execute on function link_variation_origin(uuid, uuid) to authenticated;
revoke execute on function link_variation_origin(uuid, uuid) from public, anon;
