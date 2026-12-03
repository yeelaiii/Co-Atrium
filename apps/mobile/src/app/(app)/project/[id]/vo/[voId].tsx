import { VO_STATUS_LABEL, VO_STEP_LABEL } from '@shared/contracts/variations.ts';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef } from 'react';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Platform, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Comment, Composer, LogLine, Media } from '@/components/thread/ThreadParts';
import { StatusBadge } from '@/components/vo/StatusBadge';
import { StepAction } from '@/components/vo/StepAction';
import { ContractStatusPill } from '@/components/vo/ContractStatusPill';
import { useMyMembership } from '@/hooks/use-my-role';
import { markVoRead } from '@/hooks/use-unread-vos';
import { useVoThread, type ThreadAttachment, type ThreadEntry } from '@/hooks/use-vo-thread';
import { supabase } from '@/lib/supabase';
import { formatSentAt, voBucket, voCode, type VariationOrder } from '@/lib/variation-orders';
import { useAuth } from '@/providers/AuthProvider';
import { useTheme } from '@/theme/use-theme';

type Item = { type: 'opening'; key: string } | { type: 'entry'; key: string; entry: ThreadEntry };

function OpeningPost({ vo, media }: { vo: VariationOrder; media: ThreadAttachment[] }) {
  return (
    <View className="gap-3 rounded-card border border-border bg-surface p-4 dark:border-border-dark dark:bg-surface-dark">
      <Text className="font-manrope-semibold text-sm text-text-primary dark:text-text-primary-dark">
        {vo.sentByName ?? 'Former member'}
        <Text className="font-manrope text-text-secondary dark:text-text-secondary-dark"> sent {voCode(vo)} · {formatSentAt(vo.sentAt)}</Text>
      </Text>
      <View className="gap-1">
        {vo.location && <Text className="font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">Location: {vo.location}</Text>}
        <Text className="font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">Requested by: {vo.requestedBy}</Text>
      </View>
      {vo.description && (
        <Text selectable className="font-manrope text-base leading-6 text-text-primary dark:text-text-primary-dark">
          {vo.description}
        </Text>
      )}
      <Media attachments={media} />
    </View>
  );
}

export default function VariationOrderThread() {
  const { id, voId } = useLocalSearchParams<{ id: string; voId: string }>();
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const { session } = useAuth();
  const me = session?.user.id;
  const { membership } = useMyMembership(id);
  const role = membership?.role ?? null;
  const canWrite = role === 'owner' || role === 'member';
  const { vo, opening, entries, loading, failed, reload } = useVoThread(voId);
  const listRef = useRef<FlatList<Item>>(null);

  // Opening the thread, and new messages arriving while it is open, count as read.
  const loaded = vo != null;
  const lastEntryId = entries.at(-1)?.id;
  useEffect(() => {
    if (loaded) void markVoRead(id, voId);
  }, [id, voId, loaded, lastEntryId]);

  const items = useMemo<Item[]>(() => {
    if (!vo) return [];
    return [{ type: 'opening', key: 'opening' }, ...entries.map((entry) => ({ type: 'entry' as const, key: entry.id, entry }))];
  }, [vo, entries]);

  const bucket = vo ? voBucket(vo, me) : 'pending';

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      className="flex-1 bg-background dark:bg-background-dark"
      style={{ paddingTop: insets.top }}>
      <View className="gap-2 border-b border-border px-6 pb-3 pt-4 dark:border-border-dark">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => router.back()}
          hitSlop={8}
          className="min-h-11 justify-center self-start active:opacity-70">
          <Text className="font-manrope-semibold text-base text-accent dark:text-accent-dark">‹ Back</Text>
        </Pressable>
        {vo && (
          <>
            <View className="flex-row flex-wrap items-center gap-2">
              <Text className="font-manrope-bold text-sm text-text-secondary dark:text-text-secondary-dark">{voCode(vo)} · Thread</Text>
              <ContractStatusPill status={vo.contract.status} />
              {bucket === 'yours' && <StatusBadge bucket="yours" />}
            </View>
            <Text accessibilityRole="header" numberOfLines={2} className="font-manrope-bold text-xl text-text-primary dark:text-text-primary-dark">
              {vo.name}
            </Text>
            <StepAction vo={vo} me={me} onDone={reload} />
          </>
        )}
      </View>

      {loading && !vo ? (
        <ActivityIndicator color={theme.accent} className="mt-8" />
      ) : !vo ? (
        <Text className="px-6 pt-6 font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">
          {failed ? 'Could not load this thread. Go back and try again.' : 'Variation order not found.'}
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
            if (item.type === 'opening') return <OpeningPost vo={vo} media={opening} />;
            const { entry } = item;
            const who = entry.authorId === me ? 'You' : (entry.authorName ?? 'A former member');
            if (entry.kind === 'approval' && entry.step) {
              return <LogLine text={`${who} approved the ${VO_STEP_LABEL[entry.step].toLowerCase()}`} at={entry.createdAt} />;
            }
            if (entry.kind === 'status' && entry.toStatus) {
              const s = entry.toStatus;
              if (s === 'agreed') return <LogLine text="VO agreed" at={entry.createdAt} accent />;
              if (s === 'rejected') return <LogLine text={`${who} rejected this VO`} at={entry.createdAt} icon="close" />;
              if (s === 'withdrawn') return <LogLine text={`${who} withdrew this VO`} at={entry.createdAt} icon="close" />;
              if (s === 'disputed') return <LogLine text="VO disputed" at={entry.createdAt} icon="alert" />;
              return <LogLine text={`Moved to ${VO_STATUS_LABEL[s]}`} at={entry.createdAt} />;
            }
            return <Comment entry={entry} mine={entry.authorId === me} />;
          }}
        />
      )}

      {vo && canWrite ? (
        <Composer
          projectId={id}
          post={async (body, attachments) => {
            const { error } = await supabase.rpc('post_variation_order_comment', { vid: voId, comment_body: body, attachments });
            if (error) throw error;
          }}
          onPosted={reload}
        />
      ) : vo && role ? (
        <View className="border-t border-border px-6 pt-3 dark:border-border-dark" style={{ paddingBottom: Math.max(insets.bottom, 12) }}>
          <Text className="text-center font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">
            You can read this thread. Only owners and members can post.
          </Text>
        </View>
      ) : null}

    </KeyboardAvoidingView>
  );
}
