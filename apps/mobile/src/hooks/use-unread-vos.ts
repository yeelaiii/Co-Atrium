import { useEffect, useRef } from 'react';

import { invalidateQueries, useCachedQuery } from '@/lib/query-cache';
import { channelName } from '@/lib/realtime';
import { supabase } from '@/lib/supabase';

const EMPTY = new Set<string>();

export const unreadVosKey = (projectId: string) => `project:${projectId}:unread-vos`;

/**
 * VOs in a project with a message from someone else since this person last opened the thread
 * (migration 0028). Kept live: a new comment anywhere in the project refetches it.
 */
export function useUnreadVos(projectId: string) {
  const { data, reload } = useCachedQuery<Set<string>>(
    unreadVosKey(projectId),
    async (prev) => {
      const { data, error } = await supabase.rpc('unread_variation_orders', { pid: projectId });
      if (error) return prev ?? EMPTY;
      return new Set((data as string[] | null) ?? []);
    },
    { staleTime: 30_000 },
  );

  // A burst of comments collapses into one refetch.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const later = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void reload(), 300);
    };
    const channel = supabase
      .channel(channelName(`vo-comments:${projectId}`))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'variation_order_comments', filter: `project_id=eq.${projectId}` }, later)
      .subscribe();
    return () => {
      if (timer.current) clearTimeout(timer.current);
      supabase.removeChannel(channel);
    };
  }, [projectId, reload]);

  return data ?? EMPTY;
}

/** Records that this person has read a VO's thread up to now, and clears its unread marker. */
export async function markVoRead(projectId: string, voId: string) {
  const { error } = await supabase.rpc('mark_variation_order_read', { vid: voId });
  if (!error) invalidateQueries(unreadVosKey(projectId));
}
