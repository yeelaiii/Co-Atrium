import { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useProjectMembers } from '@/hooks/use-project-members';
import { supabase } from '@/lib/supabase';
import { voErrorMessage, type VariationOrder } from '@/lib/variation-orders';
import { useTheme } from '@/theme/use-theme';

import { PeoplePicker } from './PeoplePicker';

/** Bottom sheet: include more project members in a VO. */
export function AddPeopleSheet({ vo, projectId, visible, onClose, onAdded }: { vo: VariationOrder; projectId: string; visible: boolean; onClose: () => void; onAdded: () => void }) {
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const { members } = useProjectMembers(projectId);
  const [picks, setPicks] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const existing = useMemo(() => new Set(vo.participants.map((p) => p.userId)), [vo]);
  const candidates = members.filter((m) => m.user_id !== vo.sentById);
  const changes = [...picks].filter((uid) => !existing.has(uid));

  const close = () => {
    setPicks(new Set());
    onClose();
  };

  const add = async () => {
    setBusy(true);
    const { error } = await supabase.rpc('add_variation_order_participants', { vid: vo.id, participants: changes });
    setBusy(false);
    onAdded();
    if (error) return Alert.alert('Could not add everyone', voErrorMessage(error));
    close();
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close} statusBarTranslucent>
      <Pressable accessibilityLabel="Close" onPress={close} className="flex-1 justify-end bg-black/50">
        <Pressable
          onPress={() => {}}
          className="max-h-[80%] rounded-t-card border border-border bg-surface dark:border-border-dark dark:bg-surface-dark"
          style={{ paddingBottom: insets.bottom + 12 }}>
          <Text className="px-6 pb-1 pt-5 font-manrope-bold text-lg text-text-primary dark:text-text-primary-dark">Add people</Text>
          <Text className="px-6 pb-3 font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">
            They will see the whole thread, including earlier messages, and get a notification. To ask someone to approve, add them to a step under Progress.
          </Text>
          <ScrollView contentContainerClassName="px-4">
            <PeoplePicker members={candidates} value={picks} onChange={setPicks} existing={existing} />
          </ScrollView>
          <View className="px-6 pt-3">
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: changes.length === 0 || busy, busy }}
              disabled={changes.length === 0 || busy}
              onPress={add}
              className={`min-h-12 items-center justify-center rounded-button bg-accent dark:bg-accent-dark ${changes.length === 0 || busy ? 'opacity-40' : 'active:opacity-80'}`}>
              {busy ? (
                <ActivityIndicator color={theme.textOnAccent} />
              ) : (
                <Text className="font-manrope-semibold text-base text-text-on-accent dark:text-text-on-accent-dark">
                  {changes.length > 0 ? `Add ${changes.length}` : 'Add'}
                </Text>
              )}
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
