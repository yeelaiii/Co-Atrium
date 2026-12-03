import { useEffect, useMemo, useRef } from 'react';

import { invalidateQueries, useCachedQuery } from '@/lib/query-cache';
import { channelName } from '@/lib/realtime';
import { mapRequestRow, requestBucket, requestQuery, type ProjectRequest } from '@/lib/requests';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/providers/AuthProvider';

const EMPTY: ProjectRequest[] = [];
const EMPTY_SET = new Set<string>();

export const requestsKey = (projectId: string) => `project:${projectId}:requests`;
export const unreadRequestsKey = (projectId: string) => `project:${projectId}:unread-requests`;

/** Every RFI and RFA in a project the user can see (migration 0030), newest first, kept live. */
export function useRequests(projectId: string) {
  const { session } = useAuth();
  const me = session?.user.id;
  const { data, loading, reload } = useCachedQuery<{ rows: ProjectRequest[]; failed: boolean }>(
    requestsKey(projectId),
    async (prev) => {
      const { data, error } = await requestQuery().eq('project_id', projectId).order('sent_at', { ascending: false });
      if (error) return { rows: prev?.rows ?? EMPTY, failed: true };
      return { rows: (data ?? []).map((r) => mapRequestRow(r as never)), failed: false };
    },
    { staleTime: 30_000 },
  );
  const requests = data?.rows ?? EMPTY;
  const failed = data?.failed ?? false;

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const later = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void reload(), 300);
    };
    const filter = `project_id=eq.${projectId}`;
    const channel = supabase
      .channel(channelName(`requests:${projectId}`))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'project_requests', filter }, later)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'project_request_people', filter }, later)
      .subscribe();
    return () => {
      if (timer.current) clearTimeout(timer.current);
      supabase.removeChannel(channel);
    };
  }, [projectId, reload]);

  const awaitingMe = useMemo(() => requests.filter((r) => requestBucket(r, me) === 'yours').length, [requests, me]);
  return { requests, awaitingMe, loading, failed, reload };
}

/** RFIs / RFAs with a comment or answer from someone else since this person last opened them. */
export function useUnreadRequests(projectId: string) {
  const { data, reload } = useCachedQuery<Set<string>>(
    unreadRequestsKey(projectId),
    async (prev) => {
      const { data, error } = await supabase.rpc('unread_project_requests', { pid: projectId });
      if (error) return prev ?? EMPTY_SET;
      return new Set((data as string[] | null) ?? []);
    },
    { staleTime: 30_000 },
  );

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const later = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void reload(), 300);
    };
    const channel = supabase
      .channel(channelName(`request-comments:${projectId}`))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'project_request_comments', filter: `project_id=eq.${projectId}` }, later)
      .subscribe();
    return () => {
      if (timer.current) clearTimeout(timer.current);
      supabase.removeChannel(channel);
    };
  }, [projectId, reload]);

  return data ?? EMPTY_SET;
}

/** Records that this person has read a request's thread up to now. */
export async function markRequestRead(projectId: string, requestId: string) {
  const { error } = await supabase.rpc('mark_project_request_read', { rid: requestId });
  if (!error) invalidateQueries(unreadRequestsKey(projectId));
}
