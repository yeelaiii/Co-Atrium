// RFIs and RFAs as records (migration 0030): types, fetching and display helpers.

import { supabase } from '@/lib/supabase';
import type { VoBucket } from '@/lib/variation-orders';

export type RequestKind = 'rfi' | 'rfa';
export type RequestStatus = 'open' | 'answered' | 'approved' | 'approved_as_noted' | 'rejected' | 'withdrawn';
/** What a responder can record: an RFI is answered, an RFA reviewed. */
export type RequestOutcome = Exclude<RequestStatus, 'open' | 'withdrawn'>;

export const RFA_OUTCOMES: RequestOutcome[] = ['approved', 'approved_as_noted', 'rejected'];

export const REQUEST_KIND_LABEL: Record<RequestKind, string> = {
  rfi: 'Request for information',
  rfa: 'Request for approval',
};

export const REQUEST_STATUS_LABEL: Record<RequestStatus, string> = {
  open: 'Open',
  answered: 'Answered',
  approved: 'Approved',
  approved_as_noted: 'Approved as noted',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
};

export type RequestPerson = { userId: string; name: string | null; responder: boolean };

export type ProjectRequest = {
  id: string;
  projectId: string;
  kind: RequestKind;
  number: number;
  name: string;
  location: string | null;
  requestedBy: string;
  description: string | null;
  status: RequestStatus;
  statusAt: string;
  response: string | null;
  respondedById: string | null;
  respondedByName: string | null;
  respondedAt: string | null;
  submittedEventId: string | null;
  responseEventId: string | null;
  sentAt: string;
  sentById: string | null;
  sentByName: string | null;
  people: RequestPerson[];
  /** Photos sent with the request (not those added later in the thread). */
  photos: string[];
};

export const requestCode = (r: Pick<ProjectRequest, 'kind' | 'number'>) => `${r.kind.toUpperCase()}-${r.number}`;

export const responders = (r: ProjectRequest) => r.people.filter((p) => p.responder);

/** Whether this person may record the answer / review: a responder, or a project owner. */
export const canRespond = (r: ProjectRequest, me: string | undefined, isOwner: boolean) =>
  r.status === 'open' && (isOwner || responders(r).some((p) => p.userId === me));

/** Same buckets as VOs: waiting on you (you must answer), still open, or closed. */
export function requestBucket(r: ProjectRequest, me: string | undefined): VoBucket {
  if (r.status !== 'open') return 'completed';
  return responders(r).some((p) => p.userId === me) ? 'yours' : 'pending';
}

// ---------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------

const REQUEST_SELECT = `id, project_id, kind, number, name, location, requested_by, description, status, status_at,
  response, responded_by, responded_at, submitted_event_id, response_event_id, sent_at, sent_by,
  sender:profiles!sent_by(display_name),
  responder_profile:profiles!responded_by(display_name),
  project_request_people(user_id, responder, created_at, profile:profiles!user_id(display_name)),
  project_request_attachments(storage_path, kind, comment_id, created_at)`;

type RequestRow = {
  id: string;
  project_id: string;
  kind: RequestKind;
  number: number;
  name: string;
  location: string | null;
  requested_by: string;
  description: string | null;
  status: RequestStatus;
  status_at: string;
  response: string | null;
  responded_by: string | null;
  responded_at: string | null;
  submitted_event_id: string | null;
  response_event_id: string | null;
  sent_at: string;
  sent_by: string | null;
  sender: { display_name: string | null } | null;
  responder_profile: { display_name: string | null } | null;
  project_request_people: { user_id: string; responder: boolean; created_at: string; profile: { display_name: string | null } | null }[];
  project_request_attachments: { storage_path: string; kind: string; comment_id: string | null; created_at: string }[];
};

export function mapRequestRow(row: RequestRow): ProjectRequest {
  return {
    id: row.id,
    projectId: row.project_id,
    kind: row.kind,
    number: row.number,
    name: row.name,
    location: row.location,
    requestedBy: row.requested_by,
    description: row.description,
    status: row.status,
    statusAt: row.status_at,
    response: row.response,
    respondedById: row.responded_by,
    respondedByName: row.responder_profile?.display_name ?? null,
    respondedAt: row.responded_at,
    submittedEventId: row.submitted_event_id,
    responseEventId: row.response_event_id,
    sentAt: row.sent_at,
    sentById: row.sent_by,
    sentByName: row.sender?.display_name ?? null,
    people: [...(row.project_request_people ?? [])]
      .sort((a, b) => Number(b.responder) - Number(a.responder) || a.created_at.localeCompare(b.created_at))
      .map((p) => ({ userId: p.user_id, name: p.profile?.display_name ?? null, responder: p.responder })),
    photos: (row.project_request_attachments ?? [])
      .filter((a) => a.kind === 'photo' && !a.comment_id)
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((a) => a.storage_path),
  };
}

/** Request-level photos only: attachments posted later in the thread are left out of the embed. */
export const requestQuery = () =>
  supabase
    .from('project_requests')
    .select(REQUEST_SELECT)
    .is('project_request_attachments.comment_id', null)
    .eq('project_request_attachments.kind', 'photo');

/** Turns an error from the request RPCs into something to show the user. */
export function requestErrorMessage(error: unknown): string {
  const { code, message } = (error ?? {}) as { code?: string; message?: string };
  switch (code) {
    case '42501':
      return message ?? 'You do not have permission to do this.';
    case '22023':
    case '23505':
    case '54000':
      return message ?? 'That could not be saved.';
    case 'P0002':
      return message?.startsWith('Upload') ? message : 'This RFI or RFA is no longer available.';
    case '23514':
      return 'Some details are too long or contain characters that are not allowed.';
    default:
      return 'Something went wrong. Check your connection and try again.';
  }
}
