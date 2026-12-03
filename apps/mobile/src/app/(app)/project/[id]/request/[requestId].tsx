import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, KeyboardAvoidingView, Platform, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PrimaryButton, SecondaryButton } from '@/components/deadlines/ui';
import { RequestStatusPill } from '@/components/requests/RequestStatusPill';
import { RespondSheet } from '@/components/requests/RespondSheet';
import { Comment, Composer, LogLine, Media } from '@/components/thread/ThreadParts';
import { useMyMembership } from '@/hooks/use-my-role';
import { useRequestThread, type RequestThreadEntry } from '@/hooks/use-request-thread';
import { markRequestRead, requestsKey } from '@/hooks/use-requests';
import type { ThreadAttachment } from '@/hooks/use-vo-thread';
import { invalidateQueries } from '@/lib/query-cache';
import {
  canRespond,
  REQUEST_KIND_LABEL,
  REQUEST_STATUS_LABEL,
  requestCode,
  requestErrorMessage,
  responders,
  type ProjectRequest,
} from '@/lib/requests';
import { supabase } from '@/lib/supabase';
import { formatSentAt } from '@/lib/variation-orders';
import { useAuth } from '@/providers/AuthProvider';
import { useTheme } from '@/theme/use-theme';

type Item = { type: 'opening'; key: string } | { type: 'entry'; key: string; entry: RequestThreadEntry };

const names = (list: { name: string | null }[]) => list.map((p) => p.name ?? 'Former member').join(', ');

function OpeningPost({ request: r, media }: { request: ProjectRequest; media: ThreadAttachment[] }) {
  const answerers = responders(r);
  const included = r.people.filter((p) => !p.responder && p.userId !== r.sentById);
  return (
    <View className="gap-3 rounded-card border border-border bg-surface p-4 dark:border-border-dark dark:bg-surface-dark">
      <Text className="font-manrope-semibold text-sm text-text-primary dark:text-text-primary-dark">
        {r.sentByName ?? 'Former member'}
        <Text className="font-manrope text-text-secondary dark:text-text-secondary-dark"> sent {requestCode(r)} · {formatSentAt(r.sentAt)}</Text>
      </Text>
      <View className="gap-1">
        {r.location && <Text className="font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">Location: {r.location}</Text>}
        <Text className="font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">Requested by: {r.requestedBy}</Text>
        <Text className="font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">
          {r.kind === 'rfi' ? 'Answer from' : 'Review by'}: {answerers.length ? names(answerers) : 'a project owner'}
        </Text>
        {included.length > 0 && (
          <Text className="font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">Also included: {names(included)}</Text>
        )}
      </View>
      {r.description && (
        <Text selectable className="font-manrope text-base leading-6 text-text-primary dark:text-text-primary-dark">
          {r.description}
        </Text>
      )}
      <Media attachments={media} />
    </View>
  );
}

/**
 * An RFI or RFA (migration 0030): what was asked, the thread, and the answer / review. The
 * people asked (or a project owner) respond here; once answered, a VO can be raised from it.
 */
export default function RequestScreen() {
  const { id, requestId } = useLocalSearchParams<{ id: string; requestId: string }>();
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const { session } = useAuth();
  const me = session?.user.id;
  const { membership } = useMyMembership(id);
  const role = membership?.role ?? null;
  const staff = role === 'owner' || role === 'member';
  const { request: r, opening, entries, loading, failed, reload } = useRequestThread(requestId);
  const listRef = useRef<FlatList<Item>>(null);
  const [responding, setResponding] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);

  // Opening the thread, and new messages arriving while it is open, count as read.
  const loaded = r != null;
  const lastEntryId = entries.at(-1)?.id;
  useEffect(() => {
    if (loaded) void markRequestRead(id, requestId);
  }, [id, requestId, loaded, lastEntryId]);

  const items = useMemo<Item[]>(
    () => (r ? [{ type: 'opening', key: 'opening' }, ...entries.map((entry) => ({ type: 'entry' as const, key: entry.id, entry }))] : []),
    [r, entries],
  );

  const changed = () => {
    invalidateQueries(requestsKey(id));
    // Answering or withdrawing closes or waives the deadline.
    invalidateQueries(`project:${id}:obligations`);
    void reload();
  };

  const withdraw = () => {
    if (!r) return;
    Alert.alert(`Withdraw ${requestCode(r)}?`, 'It stays on record, and its deadline is waived.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Withdraw',
        style: 'destructive',
        onPress: async () => {
          setWithdrawing(true);
          const { error } = await supabase.rpc('withdraw_project_request', { rid: r.id });
          setWithdrawing(false);
          if (error) Alert.alert('Could not withdraw', requestErrorMessage(error));
          else changed();
        },
      },
    ]);
  };

  const mayRespond = !!r && staff && canRespond(r, me, role === 'owner');
  const mayWithdraw = !!r && r.status === 'open' && (role === 'owner' || (staff && r.sentById === me));
  // A response that changes the scope (or an approved substitution) can become a VO.
  const mayRaiseVo = !!r && staff && (r.status === 'answered' || r.status === 'approved' || r.status === 'approved_as_noted');

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      className="flex-1 bg-background dark:bg-background-dark"
      style={{ paddingTop: insets.top }}>
      <View className="gap-2 border-b border-border px-6 pb-3 pt-4 dark:border-border-dark">
        <View className="flex-row items-center justify-between">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={() => router.back()}
            hitSlop={8}
            className="min-h-11 justify-center self-start active:opacity-70">
            <Text className="font-manrope-semibold text-base text-accent dark:text-accent-dark">‹ Back</Text>
          </Pressable>
          {mayWithdraw && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Withdraw ${r ? requestCode(r) : ''}`}
              disabled={withdrawing}
              onPress={withdraw}
              hitSlop={8}
              className="min-h-11 justify-center active:opacity-70">
              <Text className="font-manrope-semibold text-sm text-text-secondary dark:text-text-secondary-dark">Withdraw</Text>
            </Pressable>
          )}
        </View>
        {r && (
          <>
            <View className="flex-row flex-wrap items-center gap-2">
              <Text className="font-manrope-bold text-sm text-text-secondary dark:text-text-secondary-dark">
                {requestCode(r)} · {REQUEST_KIND_LABEL[r.kind]}
              </Text>
              <RequestStatusPill status={r.status} />
            </View>
            <Text accessibilityRole="header" numberOfLines={2} className="font-manrope-bold text-xl text-text-primary dark:text-text-primary-dark">
              {r.name}
            </Text>
            {mayRespond && (
              <PrimaryButton label={r.kind === 'rfi' ? 'Answer' : 'Review'} onPress={() => setResponding(true)} />
            )}
            {mayRaiseVo && (
              <SecondaryButton
                icon="plus"
                label="Raise a VO from this"
                onPress={() =>
                  router.push({
                    pathname: '/project/[id]/new',
                    params: { id, type: 'vo', event: r.responseEventId ?? r.submittedEventId ?? '' },
                  })
                }
              />
            )}
          </>
        )}
      </View>

      {loading && !r ? (
        <ActivityIndicator color={theme.accent} className="mt-8" />
      ) : !r ? (
        <Text className="px-6 pt-6 font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">
          {failed ? 'Could not load this. Go back and try again.' : 'This RFI or RFA is not available.'}
        </Text>
      ) : (
        <FlatList
          ref={listRef}
          data={items}
          keyExtractor={(item) => item.key}
          contentContainerClassName="gap-3 px-4 py-4"
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })}
          renderItem={({ item }) => {
            if (item.type === 'opening') return <OpeningPost request={r} media={opening} />;
            const { entry } = item;
            const who = entry.authorId === me ? 'You' : (entry.authorName ?? 'A former member');
            if (entry.kind === 'status') {
              return <LogLine text={`${who} withdrew this ${r.kind.toUpperCase()}`} at={entry.createdAt} icon="close" />;
            }
            if (entry.kind === 'response' && entry.toStatus) {
              const label = r.kind === 'rfi' ? 'Answer' : REQUEST_STATUS_LABEL[entry.toStatus];
              // The answer is the record people come back for: it gets the accent marker.
              return (
                <View className="gap-1">
                  <LogLine text={r.kind === 'rfi' ? `${who} answered` : `${who}: ${label.toLowerCase()}`} at={entry.createdAt} accent icon={entry.toStatus === 'rejected' ? 'close' : 'check'} />
                  {(entry.body || entry.attachments.length > 0) && <Comment entry={entry} mine={entry.authorId === me} label={label} />}
                </View>
              );
            }
            return <Comment entry={entry} mine={entry.authorId === me} />;
          }}
        />
      )}

      {r && staff ? (
        <Composer
          projectId={id}
          post={async (body, attachments) => {
            const { error } = await supabase.rpc('post_project_request_comment', { rid: requestId, comment_body: body, attachments });
            if (error) throw error;
          }}
          onPosted={reload}
          errorMessage={requestErrorMessage}
        />
      ) : r && role ? (
        <View className="border-t border-border px-6 pt-3 dark:border-border-dark" style={{ paddingBottom: Math.max(insets.bottom, 12) }}>
          <Text className="text-center font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">
            You can read this thread. Only owners and members can post.
          </Text>
        </View>
      ) : null}

      {r && mayRespond && (
        <RespondSheet
          request={r}
          visible={responding}
          onClose={() => setResponding(false)}
          onDone={() => {
            setResponding(false);
            changed();
          }}
        />
      )}
    </KeyboardAvoidingView>
  );
}
