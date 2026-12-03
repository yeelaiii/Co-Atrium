import { VO_STEP_HINT, VO_STEP_LABEL, type VoStep } from '@shared/contracts/variations.ts';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Member } from '@/hooks/use-project-members';
import { isSuggestedFor } from '@/lib/variation-orders';
import { useTheme } from '@/theme/use-theme';

import { VoIcon } from './icons';
import { canApprove, memberDetail } from './PeoplePicker';

type Props = {
  step: VoStep | null;
  /** Project members; guests, viewers and (for the agreed step) the sender are left out here. */
  members: Member[];
  /** The VO's sender: never on their own VO's agreed step. */
  senderId: string | undefined;
  /** Already on the step: shown checked, can't be removed. */
  existing?: string[];
  /** Picked so far (when planning a new VO). */
  initial?: string[];
  busy?: boolean;
  onClose: () => void;
  /** Planning a new VO: everyone picked. Adding to an existing VO (`existing` given): only the new people. */
  onDone: (picked: string[]) => void;
};

/** Bottom sheet: choose who approves one step. People who usually do the step are listed first. */
export function StepPeopleSheet({ step, members, senderId, existing = [], initial = [], busy = false, onClose, onDone }: Props) {
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const [picked, setPicked] = useState<Set<string>>(new Set(initial));

  // Start from the current picks each time the sheet opens for a step.
  const openKey = step ? `${step}|${initial.join(',')}` : null;
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  if (openKey !== openedFor) {
    setOpenedFor(openKey);
    setPicked(new Set(initial));
  }

  const eligible = useMemo(() => {
    if (!step) return [];
    return members
      .filter((m) => canApprove(m) && !(step === 'agreed' && m.user_id === senderId))
      .map((m) => ({ m, suggested: isSuggestedFor(step, m) }))
      .sort((a, b) => Number(b.suggested) - Number(a.suggested) || (a.m.display_name ?? '').localeCompare(b.m.display_name ?? ''));
  }, [members, step, senderId]);

  const had = new Set(existing);
  const changed = [...picked].filter((u) => !had.has(u));

  const toggle = (uid: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });

  return (
    <Modal visible={!!step} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable accessibilityLabel="Close" onPress={onClose} className="flex-1 justify-end bg-black/50">
        <Pressable
          onPress={() => {}}
          className="max-h-[80%] rounded-t-card border border-border bg-surface dark:border-border-dark dark:bg-surface-dark"
          style={{ paddingBottom: insets.bottom + 12 }}>
          {step && (
            <>
              <Text accessibilityRole="header" className="px-6 pb-1 pt-5 font-manrope-bold text-lg text-text-primary dark:text-text-primary-dark">
                Who approves the {VO_STEP_LABEL[step].toLowerCase()}?
              </Text>
              <Text className="px-6 pb-3 font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">
                {VO_STEP_HINT[step]}. Everyone you pick must approve before the VO moves on.
                {step === 'agreed' ? ' The sender cannot agree their own VO.' : ''}
              </Text>
              <ScrollView contentContainerClassName="px-4">
                {eligible.length === 0 ? (
                  <Text className="px-2 py-4 font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">
                    Nobody can approve this step yet. Only owners and members can approve; add them from the Members tab.
                  </Text>
                ) : (
                  <View className="overflow-hidden rounded-card border border-border dark:border-border-dark">
                    {eligible.map(({ m, suggested }, i) => {
                      const locked = had.has(m.user_id);
                      const on = locked || picked.has(m.user_id);
                      const name = m.display_name ?? 'Unnamed';
                      return (
                        <Pressable
                          key={m.user_id}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: on, disabled: locked }}
                          accessibilityLabel={`${name}${suggested ? ', suggested' : ''}, ${memberDetail(m)}`}
                          disabled={locked}
                          onPress={() => toggle(m.user_id)}
                          className={`min-h-16 flex-row items-center gap-3 px-4 py-2 active:opacity-70 ${i > 0 ? 'border-t border-border dark:border-border-dark' : ''}`}>
                          <View
                            className={`h-6 w-6 items-center justify-center rounded-md border-2 ${on ? 'border-accent bg-accent dark:border-accent-dark dark:bg-accent-dark' : 'border-border dark:border-border-dark'} ${locked ? 'opacity-50' : ''}`}>
                            {on && <VoIcon name="check" color={theme.textOnAccent} size={16} strokeWidth={3} />}
                          </View>
                          <View className="flex-1">
                            <Text className="font-manrope-semibold text-base text-text-primary dark:text-text-primary-dark">{name}</Text>
                            <Text className="font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">
                              {memberDetail(m)}
                              {locked ? ' · Already on this step' : ''}
                            </Text>
                          </View>
                          {suggested && (
                            <View className="rounded-full border border-border px-2 py-0.5 dark:border-border-dark">
                              <Text className="font-manrope-semibold text-xs text-text-secondary dark:text-text-secondary-dark">Suggested</Text>
                            </View>
                          )}
                        </Pressable>
                      );
                    })}
                  </View>
                )}
              </ScrollView>
              <View className="px-6 pt-3">
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ busy, disabled: busy }}
                  disabled={busy}
                  onPress={() => onDone(existing.length ? changed : [...picked])}
                  className={`min-h-12 items-center justify-center rounded-button bg-accent dark:bg-accent-dark ${busy ? 'opacity-60' : 'active:opacity-80'}`}>
                  {busy ? (
                    <ActivityIndicator color={theme.textOnAccent} />
                  ) : (
                    <Text className="font-manrope-semibold text-base text-text-on-accent dark:text-text-on-accent-dark">Done</Text>
                  )}
                </Pressable>
              </View>
            </>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}
