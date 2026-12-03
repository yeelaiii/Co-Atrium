import { currentStep, VO_STATUS_LABEL, VO_STEP_LABEL, VO_STEPS, type VoContractStatus, type VoSource, type VoStep } from '@shared/contracts/variations.ts';
import type { Party } from '@shared/deadlines/rules.ts';
import { File } from 'expo-file-system';

import type { JobRole } from '@/lib/projects';
import { supabase } from '@/lib/supabase';

/** Someone chosen to approve one step of a VO (migration 0027). */
export type StepApprover = { step: VoStep; userId: string | null; name: string | null; approvedAt: string | null };
/** Someone the VO is shared with (the sender, people they included, and every step approver). */
export type Participant = { userId: string; name: string | null };

export type VariationOrder = {
  id: string;
  projectId: string;
  number: number;
  name: string;
  location: string | null;
  requestedBy: string;
  description: string | null;
  sentAt: string;
  sentById: string | null;
  sentByName: string | null;
  /** The steps that apply to this VO, in order (always ending with agreed). */
  steps: VoStep[];
  stepApprovers: StepApprover[];
  participants: Participant[];
  /** Storage paths of the photos sent with the VO (not those added later in the thread). */
  photos: string[];
  /** Contractual layer (migration 0023). Its status is the VO's only status, moved along by step approvals. */
  contract: VoContract;
};

export type VoContract = {
  status: VoContractStatus;
  statusAt: string;
  source: VoSource | null;
  instructingParty: Party | null;
  instructionEventId: string | null;
  instructionReference: string | null;
  /** The RFI / RFA (or its response) the VO came from (migration 0029). */
  originEventId: string | null;
  claimed: number | null;
  assessed: number | null;
  agreed: number | null;
  isOmission: boolean;
  timeClaimed: number | null;
  timeAgreed: number | null;
  eotEventId: string | null;
};

/** Where a VO sits for the signed-in user: their turn to approve, still moving, or closed. */
export type VoBucket = 'yours' | 'pending' | 'completed';

// Display order of the list view and the triage view.
export const VO_BUCKETS: { bucket: VoBucket; label: string }[] = [
  { bucket: 'yours', label: 'Waiting on you' },
  { bucket: 'pending', label: 'In progress' },
  { bucket: 'completed', label: 'Closed' },
];

/** The step waiting to be approved; null once agreed, rejected or withdrawn. */
export const voCurrentStep = (vo: VariationOrder) => currentStep(vo.contract.status, vo.steps);

export const approversOf = (vo: VariationOrder, step: VoStep) => vo.stepApprovers.filter((a) => a.step === step);

/** Everyone on the step approved it (a finished step's approvals never change). */
export const stepCompleted = (vo: VariationOrder, step: VoStep) => {
  const list = approversOf(vo, step);
  return list.length > 0 && list.every((a) => a.approvedAt);
};

/** Whether the step's record exists, so it can be approved. Mirrors private.vo_step_recorded. */
export const stepRecorded = (vo: VariationOrder, step: VoStep) => {
  const c = vo.contract;
  switch (step) {
    case 'instructed':
      return c.instructionEventId !== null;
    case 'quotation_submitted':
      return c.claimed !== null;
    case 'valuation_issued':
      return c.assessed !== null;
    case 'agreed':
      return c.agreed !== null;
  }
};

/** The signed-in user is on the current step and has not approved it yet. */
export const isMyTurn = (vo: VariationOrder, me: string | undefined) => {
  const step = voCurrentStep(vo);
  return !!me && !!step && approversOf(vo, step).some((a) => a.userId === me && !a.approvedAt);
};

export const voBucket = (vo: VariationOrder, me: string | undefined): VoBucket => {
  if (!voCurrentStep(vo)) return 'completed';
  return isMyTurn(vo, me) ? 'yours' : 'pending';
};

/** One line on where the VO stands: "Quotation · 1 of 2 approved", "Valuation · nobody chosen", "Agreed". */
export function progressText(vo: VariationOrder): string {
  const step = voCurrentStep(vo);
  if (!step) return VO_STATUS_LABEL[vo.contract.status];
  const list = approversOf(vo, step);
  const prefix = vo.contract.status === 'disputed' ? 'Disputed · ' : '';
  if (list.length === 0) return `${prefix}${VO_STEP_LABEL[step]} · nobody chosen`;
  return `${prefix}${VO_STEP_LABEL[step]} · ${list.filter((a) => a.approvedAt).length} of ${list.length} approved`;
}

// Who usually handles each step, by member role and contract side: suggested first when choosing
// people. A QS on the contractor's side quotes; one on the client's side values.
const SUGGEST: Record<VoStep, { jobRoles: JobRole[]; parties: Party[] }> = {
  instructed: { jobRoles: ['contract_admin', 'project_director'], parties: ['contract_admin', 'employer'] },
  quotation_submitted: { jobRoles: ['quantity_surveyor', 'trades'], parties: ['contractor', 'subcontractor'] },
  valuation_issued: { jobRoles: ['quantity_surveyor'], parties: ['qs', 'consultant', 'contract_admin'] },
  agreed: { jobRoles: ['project_director', 'project_manager', 'contract_admin'], parties: ['employer', 'contract_admin'] },
};

export function isSuggestedFor(step: VoStep, m: { job_role: JobRole | null; contract_party: Party | null }) {
  const s = SUGGEST[step];
  if (m.contract_party && s.parties.includes(m.contract_party)) return true;
  return !!m.job_role && s.jobRoles.includes(m.job_role) && !m.contract_party;
}

/** VOs in bucket order, newest first within each bucket. */
export function sortVariationOrders(list: VariationOrder[], me: string | undefined) {
  const rank = (vo: VariationOrder) => VO_BUCKETS.findIndex((b) => b.bucket === voBucket(vo, me));
  return [...list].sort((a, b) => rank(a) - rank(b) || b.sentAt.localeCompare(a.sentAt));
}

export const voCode = (vo: Pick<VariationOrder, 'number'>) => `VO-${vo.number}`;

// ---------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------

export const VO_SELECT = `id, project_id, number, name, location, requested_by, description, sent_at, sent_by, steps,
  contract_status, contract_status_at, source, instructing_party, instruction_event_id, instruction_reference, origin_event_id,
  claimed_amount, assessed_amount, agreed_amount, is_omission, time_impact_days_claimed, time_impact_days_agreed, eot_event_id,
  sender:profiles!sent_by(display_name),
  variation_order_step_approvers(step, user_id, approved_at, created_at, profile:profiles!user_id(display_name)),
  variation_order_participants(user_id, created_at, profile:profiles!user_id(display_name)),
  variation_order_attachments(storage_path, kind, comment_id, created_at)`;

type VoRow = {
  id: string;
  project_id: string;
  number: number;
  name: string;
  location: string | null;
  requested_by: string;
  description: string | null;
  sent_at: string;
  sent_by: string | null;
  steps: VoStep[];
  contract_status: VoContractStatus;
  contract_status_at: string;
  source: VoSource | null;
  instructing_party: Party | null;
  instruction_event_id: string | null;
  instruction_reference: string | null;
  origin_event_id: string | null;
  claimed_amount: number | string | null;
  assessed_amount: number | string | null;
  agreed_amount: number | string | null;
  is_omission: boolean;
  time_impact_days_claimed: number | null;
  time_impact_days_agreed: number | null;
  eot_event_id: string | null;
  sender: { display_name: string | null } | null;
  variation_order_step_approvers: {
    step: VoStep;
    user_id: string | null;
    approved_at: string | null;
    created_at: string;
    profile: { display_name: string | null } | null;
  }[];
  variation_order_participants: { user_id: string; created_at: string; profile: { display_name: string | null } | null }[];
  variation_order_attachments: { storage_path: string; kind: string; comment_id: string | null; created_at: string }[];
};

// PostgREST may send numeric columns as strings for very large values.
const num = (v: number | string | null) => (v === null ? null : Number(v));

export function mapVoRow(row: VoRow): VariationOrder {
  return {
    id: row.id,
    projectId: row.project_id,
    number: row.number,
    name: row.name,
    location: row.location,
    requestedBy: row.requested_by,
    description: row.description,
    sentAt: row.sent_at,
    sentById: row.sent_by,
    sentByName: row.sender?.display_name ?? null,
    steps: VO_STEPS.filter((s) => row.steps.includes(s)),
    stepApprovers: [...(row.variation_order_step_approvers ?? [])]
      .sort((a, b) => VO_STEPS.indexOf(a.step) - VO_STEPS.indexOf(b.step) || a.created_at.localeCompare(b.created_at))
      .map((a) => ({ step: a.step, userId: a.user_id, name: a.profile?.display_name ?? null, approvedAt: a.approved_at })),
    participants: [...(row.variation_order_participants ?? [])]
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((p) => ({ userId: p.user_id, name: p.profile?.display_name ?? null })),
    photos: row.variation_order_attachments
      .filter((a) => a.kind === 'photo' && !a.comment_id)
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((a) => a.storage_path),
    contract: {
      status: row.contract_status,
      statusAt: row.contract_status_at,
      source: row.source,
      instructingParty: row.instructing_party,
      instructionEventId: row.instruction_event_id,
      instructionReference: row.instruction_reference,
      originEventId: row.origin_event_id,
      claimed: num(row.claimed_amount),
      assessed: num(row.assessed_amount),
      agreed: num(row.agreed_amount),
      isOmission: row.is_omission,
      timeClaimed: row.time_impact_days_claimed,
      timeAgreed: row.time_impact_days_agreed,
      eotEventId: row.eot_event_id,
    },
  };
}

/** VO-level photos only: attachments posted later in the thread are left out of the embed. */
export const voQuery = () =>
  supabase
    .from('variation_orders')
    .select(VO_SELECT)
    .is('variation_order_attachments.comment_id', null)
    .eq('variation_order_attachments.kind', 'photo');

// ---------------------------------------------------------------------
// Uploads
// ---------------------------------------------------------------------

export type LocalPhoto = { kind: 'photo'; uri: string; mimeType: string };
export type LocalVoice = { kind: 'voice'; uri: string; durationMs: number };
export type LocalAttachment = LocalPhoto | LocalVoice;

const uniqueName = (ext: string) =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 10)}.${ext}`;

const extFor = (mime: string) => (mime === 'image/png' ? 'png' : mime === 'image/heic' ? 'heic' : mime === 'image/webp' ? 'webp' : 'jpg');

/**
 * Uploads local photos / voice notes to storage and returns the JSON the VO RPCs expect.
 * Paths are '<project id>/<unique name>' (enforced by the database).
 */
export async function uploadAttachments(projectId: string, items: LocalAttachment[]) {
  return Promise.all(
    items.map(async (item) => {
      const isPhoto = item.kind === 'photo';
      const mime = isPhoto ? item.mimeType : 'audio/mp4';
      const path = `${projectId}/${uniqueName(isPhoto ? extFor(mime) : 'm4a')}`;
      const body = await new File(item.uri).arrayBuffer();
      const { error } = await supabase.storage
        .from(isPhoto ? 'attachments' : 'audio')
        .upload(path, body, { contentType: mime, upsert: false });
      if (error) throw error;
      return isPhoto ? { kind: 'photo', path } : { kind: 'voice', path, duration_ms: Math.round(item.durationMs) };
    }),
  );
}

// ---------------------------------------------------------------------
// Validation (mirrors the table constraints in migration 0014)
// ---------------------------------------------------------------------

export const cleanLine = (value: string, max: number) => value.length <= max && !/[\p{Cc}<>]/u.test(value);
export const cleanMultiline = (value: string, max: number) => value.length <= max && !/[^\P{Cc}\t\n\r]|[<>]/u.test(value);

/** Turns an error from the VO RPCs or uploads into something to show the user. */
export function voErrorMessage(error: unknown): string {
  const { code, message } = (error ?? {}) as { code?: string; message?: string };
  switch (code) {
    case '42501':
      return message ?? 'You do not have permission to do this.';
    case '22023':
    case '23505':
    case '54000':
      return message ?? 'That could not be saved.';
    case 'P0002':
      return 'This variation order is no longer available.';
    case '23514':
      return 'Some details are too long or contain characters that are not allowed.';
    default:
      return 'Something went wrong. Check your connection and try again.';
  }
}

// ---------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------

/** "Today, 3:41 pm", "Yesterday, 9:05 am", or "4 Nov 2026, 3:41 pm". */
export function formatSentAt(iso: string) {
  const date = new Date(iso);
  const now = new Date();
  const time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (days === 0) return `Today, ${time}`;
  if (days === 1) return `Yesterday, ${time}`;
  const day = date.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
  });
  return `${day}, ${time}`;
}

export const formatDuration = (ms: number) => {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};
