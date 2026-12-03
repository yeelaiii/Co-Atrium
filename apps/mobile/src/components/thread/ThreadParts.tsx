import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MAX_ATTACHMENTS, PendingAttachments, RecordButton, usePhotoSource, useVoiceRecorder } from '@/components/vo/capture';
import { VoIcon } from '@/components/vo/icons';
import { useStatusColor } from '@/components/vo/StatusBadge';
import { VoiceNote } from '@/components/vo/VoiceNote';
import { PhotoStrip } from '@/components/vo/VoPhoto';
import type { ThreadAttachment } from '@/hooks/use-vo-thread';
import { cleanMultiline, formatSentAt, uploadAttachments, voErrorMessage, type LocalAttachment } from '@/lib/variation-orders';
import { useTheme } from '@/theme/use-theme';

// Pieces shared by the VO thread and the RFI / RFA thread.

/** Uploaded attachments for a post, as the RPCs expect them. */
export type UploadedAttachment = Awaited<ReturnType<typeof uploadAttachments>>[number];

export function Media({ attachments }: { attachments: ThreadAttachment[] }) {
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

type CommentEntry = { authorName: string | null; createdAt: string; body: string | null; attachments: ThreadAttachment[] };

export function Comment({ entry, mine, label }: { entry: CommentEntry; mine: boolean; label?: string }) {
  return (
    <View
      className={`max-w-[88%] gap-2 rounded-card border p-3 ${mine ? 'self-end border-border bg-background dark:border-border-dark dark:bg-background-dark' : 'self-start border-border bg-surface dark:border-border-dark dark:bg-surface-dark'}`}>
      <Text className="font-manrope-semibold text-xs text-text-secondary dark:text-text-secondary-dark">
        {mine ? 'You' : (entry.authorName ?? 'Former member')}{label ? ` · ${label}` : ''} · {formatSentAt(entry.createdAt)}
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
export function LogLine({ text, at, accent = false, icon = 'check' }: { text: string; at: string; accent?: boolean; icon?: 'check' | 'close' | 'alert' }) {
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

/**
 * Message box with photo and voice buttons. `post` sends the text and uploaded attachments
 * (null when none); throw to show an error.
 */
export function Composer({
  projectId,
  post,
  onPosted,
  errorMessage = voErrorMessage,
}: {
  projectId: string;
  post: (body: string | null, attachments: UploadedAttachment[] | null) => Promise<void>;
  onPosted: () => void;
  errorMessage?: (e: unknown) => string;
}) {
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
      await post(body || null, attachments.length ? attachments : null);
      setText('');
      setMedia([]);
      onPosted();
    } catch (e) {
      Alert.alert('Could not send', errorMessage(e));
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
