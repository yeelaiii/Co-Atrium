import { useEffect, useRef } from 'react';

import type { ThreadAttachment } from '@/hooks/use-vo-thread';
import { useCachedQuery } from '@/lib/query-cache';
import { channelName } from '@/lib/realtime';
import { mapRequestRow, requestQuery, type ProjectRequest, type RequestStatus } from '@/lib/requests';
import { supabase } from '@/lib/supabase';

export type RequestThreadEntry = {
  id: string;
  /** comment, the answer / review (`toStatus` = its outcome), or a status line (withdrawn). */
  kind: 'comment' | 'response' | 'status';
  toStatus: RequestStatus | null;
  authorId: string | null;
  authorName: string | null;
  body: string | null;
  createdAt: string;
  attachments: ThreadAttachment[];
};

type AttachmentRow = { id: string; kind: 'photo' | 'voice'; storage_path: string; duration_ms: number | null; created_at: string };
const ATTACHMENT_SELECT = 'id, kind, storage_path, duration_ms, created_at';

// No transcripts for request voice notes yet (migration 0030).
const mapAttachments = (rows: AttachmentRow[]): ThreadAttachment[] =>
  [...rows]
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .map((a) => ({ id: a.id, kind: a.kind, path: a.storage_path, durationMs: a.duration_ms, transcript: null }));

type ThreadData = { request: ProjectRequest | null; opening: ThreadAttachment[]; entries: RequestThreadEntry[]; failed: boolean };
const EMPTY_ATTACHMENTS: ThreadAttachment[] = [];
const EMPTY_ENTRIES: RequestThreadEntry[] = [];

export const requestThreadKey = (requestId: string) => `request:${requestId}:thread`;

/** One RFI / RFA, the media sent with it, and its thread, kept live. */
export function useRequestThread(requestId: string) {
  const { data, loading, reload } = useCachedQuery<ThreadData>(
    requestThreadKey(requestId),
    async (prev) => {
      const [reqRes, mediaRes, commentsRes] = await Promise.all([
        requestQuery().eq('id', requestId).maybeSingle(),
        supabase.from('project_request_attachments').select(ATTACHMENT_SELECT).eq('request_id', requestId).is('comment_id', null),
        supabase
          .from('project_request_comments')
          .select(`id, kind, to_status, author_id, body, created_at, author:profiles!author_id(display_name), project_request_attachments(${ATTACHMENT_SELECT})`)
          .eq('request_id', requestId)
          .order('created_at', { ascending: true }),
      ]);
      const error = reqRes.error || mediaRes.error || commentsRes.error;
      if (error || !reqRes.data) {
        return { request: prev?.request ?? null, opening: prev?.opening ?? EMPTY_ATTACHMENTS, entries: prev?.entries ?? EMPTY_ENTRIES, failed: !!error };
      }
      return {
        request: mapRequestRow(reqRes.data as never),
        opening: mapAttachments((mediaRes.data ?? []) as AttachmentRow[]),
        entries: ((commentsRes.data ?? []) as unknown as {
          id: string;
          kind: RequestThreadEntry['kind'];
          to_status: RequestStatus | null;
          author_id: string | null;
          body: string | null;
          created_at: string;
          author: { display_name: string | null } | null;
          project_request_attachments: AttachmentRow[];
        }[]).map((c) => ({
          id: c.id,
          kind: c.kind,
          toStatus: c.to_status,
          authorId: c.author_id,
          authorName: c.author?.display_name ?? null,
          body: c.body,
          createdAt: c.created_at,
          attachments: mapAttachments(c.project_request_attachments ?? []),
        })),
        failed: false,
      };
    },
    { staleTime: 0 },
  );
  const request = data?.request ?? null;
  const opening = data?.opening ?? EMPTY_ATTACHMENTS;
  const entries = data?.entries ?? EMPTY_ENTRIES;
  const failed = data?.failed ?? false;

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const later = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(reload, 250);
    };
    const channel = supabase
      .channel(channelName(`request-thread:${requestId}`))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'project_request_comments', filter: `request_id=eq.${requestId}` }, later)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'project_requests', filter: `id=eq.${requestId}` }, later)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'project_request_people', filter: `request_id=eq.${requestId}` }, later)
      .subscribe();
    return () => {
      if (timer.current) clearTimeout(timer.current);
      supabase.removeChannel(channel);
    };
  }, [requestId, reload]);

  return { request, opening, entries, loading, failed, reload };
}
