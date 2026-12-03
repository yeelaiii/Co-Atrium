import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ErrorText, PrimaryButton } from '@/components/deadlines/ui';
import { MAX_ATTACHMENTS, PendingAttachments, usePhotoSource } from '@/components/vo/capture';
import { VoIcon } from '@/components/vo/icons';
import {
  REQUEST_STATUS_LABEL,
  requestCode,
  requestErrorMessage,
  RFA_OUTCOMES,
  type ProjectRequest,
  type RequestOutcome,
} from '@/lib/requests';
import { supabase } from '@/lib/supabase';
import { cleanMultiline, uploadAttachments, type LocalAttachment } from '@/lib/variation-orders';
import { useTheme } from '@/theme/use-theme';

const OUTCOME_HELP: Partial<Record<RequestOutcome, string>> = {
  approved: 'Go ahead as submitted.',
  approved_as_noted: 'Go ahead with the changes in your note.',
  rejected: 'Do not proceed. Say why, or what to resubmit.',
};

type Props = { request: ProjectRequest; visible: boolean; onClose: () => void; onDone: () => void };

/** Records the answer to an RFI, or the review of an RFA: posted in the thread, closing its deadline. */
export function RespondSheet({ request: r, visible, onClose, onDone }: Props) {
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const isRfi = r.kind === 'rfi';
  const [outcome, setOutcome] = useState<RequestOutcome | null>(isRfi ? 'answered' : null);
  const [text, setText] = useState('');
  const [media, setMedia] = useState<LocalAttachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { openPhotoSource, photoSheet } = usePhotoSource((photos) => setMedia((m) => [...m, ...photos]), MAX_ATTACHMENTS - media.length);

  const body = text.trim();
  const needsNote = outcome === 'approved_as_noted' || outcome === 'rejected';
  const valid =
    !!outcome &&
    cleanMultiline(body, 4000) &&
    (isRfi ? body.length > 0 || media.length > 0 : !needsNote || body.length > 0);

  const submit = async () => {
    if (!valid || !outcome) return;
    setBusy(true);
    setError(null);
    try {
      const attachments = await uploadAttachments(r.projectId, media);
      const { error: e } = await supabase.rpc('respond_to_project_request', {
        rid: r.id,
        outcome,
        response_body: body || null,
        attachments: attachments.length ? attachments : null,
      });
      if (e) throw e;
      setText('');
      setMedia([]);
      onDone();
    } catch (e) {
      setError(requestErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1">
        <Pressable accessibilityLabel="Close" onPress={onClose} className="flex-1 justify-end bg-black/50">
          <Pressable
            onPress={() => {}}
            className="gap-3 rounded-t-card border border-border bg-surface px-6 pt-5 dark:border-border-dark dark:bg-surface-dark"
            style={{ paddingBottom: insets.bottom + 16 }}>
            <Text accessibilityRole="header" className="font-manrope-bold text-lg text-text-primary dark:text-text-primary-dark">
              {isRfi ? `Answer ${requestCode(r)}` : `Review ${requestCode(r)}`}
            </Text>

            {!isRfi && (
              <View accessibilityRole="radiogroup" className="gap-1">
                {RFA_OUTCOMES.map((o) => {
                  const selected = outcome === o;
                  return (
                    <Pressable
                      key={o}
                      accessibilityRole="radio"
                      accessibilityState={{ selected }}
                      onPress={() => setOutcome(o)}
                      className="min-h-12 flex-row items-center gap-3 active:opacity-70">
                      <View className={`h-6 w-1.5 rounded-full ${selected ? 'bg-accent dark:bg-accent-dark' : 'bg-transparent'}`} />
                      <View className="flex-1">
                        <Text className={`text-base text-text-primary dark:text-text-primary-dark ${selected ? 'font-manrope-bold' : 'font-manrope'}`}>
                          {REQUEST_STATUS_LABEL[o]}
                        </Text>
                        <Text className="font-manrope text-xs text-text-secondary dark:text-text-secondary-dark">{OUTCOME_HELP[o]}</Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            )}

            <TextInput
              accessibilityLabel={isRfi ? 'Answer' : 'Note'}
              value={text}
              onChangeText={setText}
              placeholder={isRfi ? 'The answer, with drawing or clause references' : needsNote ? 'What must change (required)' : 'Note (optional)'}
              placeholderTextColor={theme.textSecondary}
              multiline
              maxLength={4000}
              textAlignVertical="top"
              className="min-h-28 rounded-button border border-border bg-background px-4 py-3 font-manrope text-base text-text-primary dark:border-border-dark dark:bg-background-dark dark:text-text-primary-dark"
            />
            <PendingAttachments items={media} onRemove={(i) => setMedia((m) => m.filter((_, j) => j !== i))} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add photo"
              disabled={busy || media.length >= MAX_ATTACHMENTS}
              onPress={openPhotoSource}
              className="min-h-11 flex-row items-center gap-2 self-start active:opacity-70">
              <VoIcon name="camera" color={theme.textPrimary} size={20} />
              <Text className="font-manrope-semibold text-sm text-text-primary dark:text-text-primary-dark">Add photo or sketch</Text>
            </Pressable>

            <ErrorText message={error} />
            <PrimaryButton
              label={isRfi ? 'Send answer' : outcome ? `Send: ${REQUEST_STATUS_LABEL[outcome].toLowerCase()}` : 'Choose an outcome'}
              onPress={submit}
              disabled={!valid}
              busy={busy}
            />
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
      {photoSheet}
    </Modal>
  );
}
