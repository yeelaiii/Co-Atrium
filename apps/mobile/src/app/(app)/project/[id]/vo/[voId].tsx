import { VO_STATUS_LABEL, VO_STEP_LABEL } from '@shared/contracts/variations.ts';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MAX_ATTACHMENTS, PendingAttachments, RecordButton, usePhotoSource, useVoiceRecorder } from '@/components/vo/capture';
import { VoIcon } from '@/components/vo/icons';
import { StatusBadge, useStatusColor } from '@/components/vo/StatusBadge';
import { StepAction } from '@/components/vo/StepAction';
import { ContractStatusPill } from '@/components/vo/ContractStatusPill';
import { VoiceNote } from '@/components/vo/VoiceNote';
import { PhotoStrip } from '@/components/vo/VoPhoto';
import { useMyMembership } from '@/hooks/use-my-role';
import { markVoRead } from '@/hooks/use-unread-vos';
import { useVoThread, type ThreadAttachment, type ThreadEntry } from '@/hooks/use-vo-thread';
import { supabase } from '@/lib/supabase';
import {
  cleanMultiline,
  formatSentAt,
  uploadAttachments,
  voBucket,
  voCode,
  voErrorMessage,
  type LocalAttachment,
  type VariationOrder,
} from '@/lib/variation-orders';
import { useAuth } from '@/providers/AuthProvider';
import { useTheme } from '@/theme/use-theme';

type Item = { type: 'opening'; key: string } | { type: 'entry'; key: string; entry: ThreadEntry };

function Media({ attachments }: { attachments: ThreadAttachment[] }) {
  const photos = attachments.filter((a) => a.kind === 'photo').map((a) => a.path);
  const voices = attachments.filter((a) => a.kind === 'voice');
  if (attachments.length === 0) return null;
  return (
    <View className="gap-2">
      <PhotoStrip paths={photos} />
      {voices.map((v) => (
        <VoiceNote key={v.id} path={v.path} durationMs={v.durationMs} transcript={v.transcript} />
      ))}
    </View>
  );
}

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

function Comment({ entry, mine }: { entry: ThreadEntry; mine: boolean }) {
  return (
    <View
      className={`max-w-[88%] gap-2 rounded-card border p-3 ${mine ? 'self-end border-border bg-background dark:border-border-dark dark:bg-background-dark' : 'self-start border-border bg-surface dark:border-border-dark dark:bg-surface-dark'}`}>
      <Text className="font-manrope-semibold text-xs text-text-secondary dark:text-text-secondary-dark">
        {mine ? 'You' : (entry.authorName ?? 'Former member')} · {formatSentAt(entry.createdAt)}
      </Text>
      {entry.body && (
        <Text selectable className="font-manrope text-base leading-6 text-text-primary dark:text-text-primary-dark">
          {entry.body}
        </Text>
      )}
      <Media attachments={entry.attachments} />
    </View>
  );
}

/** System line in the thread: an approval or a status change. */
function LogLine({ text, at, accent = false, icon = 'check' }: { text: string; at: string; accent?: boolean; icon?: 'check' | 'close' | 'alert' }) {
  const green = useStatusColor('completed');
  const theme = useTheme();
  return (
    <View accessible accessibilityLabel={`${text}, ${formatSentAt(at)}`} className="flex-row items-center justify-center gap-2 px-4 py-1">
      {accent && <View className="h-4 w-1 rounded-full bg-accent dark:bg-accent-dark" />}
      <VoIcon name={icon} color={icon === 'check' ? green : theme.textSecondary} size={16} strokeWidth={2.4} />
      <Text className="shrink font-manrope-semibold text-sm text-text-primary dark:text-text-primary-dark">{text}</Text>
      <Text className="font-manrope text-xs text-text-secondary dark:text-text-secondary-dark">{formatSentAt(at)}</Text>
    </View>
  );
}

function Composer({ projectId, voId, onPosted }: { projectId: string; voId: string; onPosted: () => void }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [text, setText] = useState('');
  const [media, setMedia] = useState<LocalAttachment[]>([]);
  const [sending, setSending] = useState(false);
  const recorder = useVoiceRecorder();
  const remaining = MAX_ATTACHMENTS - media.length;
  const { openPhotoSource, photoSheet } = usePhotoSource((photos) => setMedia((m) => [...m, ...photos]), remaining);

  const body = text.trim();
  const canSend = (body.length > 0 || media.length > 0) && cleanMultiline(body, 4000) && !sending && !recorder.recording;

  const send = async () => {
    if (!canSend) return;
    setSending(true);
    try {
      const attachments = await uploadAttachments(projectId, media);
      const { error } = await supabase.rpc('post_variation_order_comment', {
        vid: voId,
        comment_body: body || null,
        attachments: attachments.length ? attachments : null,
      });
      if (error) throw error;
      setText('');
      setMedia([]);
      onPosted();
    } catch (e) {
      Alert.alert('Could not send', voErrorMessage(e));
    } finally {
      setSending(false);
    }
  };

  return (
    <View className="gap-2 border-t border-border bg-surface px-3 pt-2 dark:border-border-dark dark:bg-surface-dark" style={{ paddingBottom: Math.max(insets.bottom, 8) }}>
      <PendingAttachments items={media} onRemove={(i) => setMedia((m) => m.filter((_, j) => j !== i))} />
      <View className="flex-row items-end gap-1">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Add photo"
          disabled={remaining <= 0 || sending}
          onPress={openPhotoSource}
          className={`h-11 w-11 items-center justify-center ${remaining <= 0 ? 'opacity-40' : 'active:opacity-70'}`}>
          <VoIcon name="camera" color={theme.textSecondary} size={24} />
        </Pressable>
        {!recorder.recording && (
          <TextInput
            accessibilityLabel="Message"
            value={text}
            onChangeText={setText}
            placeholder="Add to the thread"
            placeholderTextColor={theme.textSecondary}
            selectionColor={theme.accent}
            multiline
            maxLength={4000}
            className="max-h-32 min-h-11 flex-1 rounded-button border border-border bg-background px-3 py-2.5 font-manrope text-base text-text-primary dark:border-border-dark dark:bg-background-dark dark:text-text-primary-dark"
          />
        )}
        {recorder.recording && (
          <Text className="min-h-11 flex-1 py-3 text-center font-manrope-semibold text-sm text-text-secondary dark:text-text-secondary-dark">
            Recording… tap stop when done
          </Text>
        )}
        <RecordButton recorder={recorder} disabled={(remaining <= 0 && !recorder.recording) || sending} onRecorded={(v) => setMedia((m) => [...m, v])} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send"
          accessibilityState={{ disabled: !canSend, busy: sending }}
          disabled={!canSend}
          onPress={send}
          className={`h-11 w-11 items-center justify-center rounded-full bg-accent dark:bg-accent-dark ${canSend ? 'active:opacity-80' : 'opacity-40'}`}>
          {sending ? <ActivityIndicator color={theme.textOnAccent} /> : <VoIcon name="send" color={theme.textOnAccent} size={20} />}
        </Pressable>
      </View>
      {photoSheet}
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
        <Composer projectId={id} voId={voId} onPosted={reload} />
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
