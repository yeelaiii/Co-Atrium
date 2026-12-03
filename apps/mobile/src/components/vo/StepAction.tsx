import { VO_STEP_LABEL, type VoStep } from '@shared/contracts/variations.ts';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Text, View } from 'react-native';

import { supabase } from '@/lib/supabase';
import { isMyTurn, stepRecorded, voCode, voCurrentStep, voErrorMessage, type VariationOrder } from '@/lib/variation-orders';
import { formatMoney, type VoAction } from '@/lib/vo-contract';
import { useTheme } from '@/theme/use-theme';

import { VoIcon } from './icons';

/** The form that records a step; saving it counts as the person's approval. */
const RECORD: Record<VoStep, { action: VoAction; label: string }> = {
  instructed: { action: 'instruction', label: 'Log the instruction' },
  quotation_submitted: { action: 'quotation', label: 'Log the quotation' },
  valuation_issued: { action: 'valuation', label: 'Log the valuation' },
  agreed: { action: 'agree', label: 'Enter what was agreed' },
};

/** The form that records the VO's current step (an oral instruction is confirmed rather than issued). */
export function recordActionFor(vo: VariationOrder): VoAction | null {
  const step = voCurrentStep(vo);
  if (!step) return null;
  return step === 'instructed' && vo.contract.status === 'unconfirmed' ? 'confirmation' : RECORD[step].action;
}

/** What the person approves, in one line for the confirmation. */
function approvalSummary(vo: VariationOrder, step: VoStep) {
  const c = vo.contract;
  switch (step) {
    case 'instructed':
      return c.instructionReference ? `instruction ${c.instructionReference}` : 'the instruction';
    case 'quotation_submitted':
      return `the quotation of ${formatMoney(c.claimed)}`;
    case 'valuation_issued':
      return `the valuation of ${formatMoney(c.assessed)}`;
    case 'agreed':
      return `the agreed amount of ${formatMoney(c.agreed)}`;
  }
}

/**
 * The primary action for someone on the VO's current step: approve it, or, if nothing has been
 * recorded for it yet (no instruction logged, no amount), record it first. Shows nothing when it
 * is not this person's turn.
 */
export function StepAction({ vo, me, onDone }: { vo: VariationOrder; me: string | undefined; onDone?: () => void }) {
  const theme = useTheme();
  const [busy, setBusy] = useState(false);
  const step = voCurrentStep(vo);
  if (!step || !isMyTurn(vo, me)) return null;

  const label = VO_STEP_LABEL[step].toLowerCase();
  const recorded = stepRecorded(vo, step);
  const record = RECORD[step];
  const recordAction = recordActionFor(vo)!;

  const approve = async () => {
    setBusy(true);
    const { error } = await supabase.rpc('approve_variation_step', { vid: vo.id });
    setBusy(false);
    if (error) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert('Could not approve', voErrorMessage(error));
      return;
    }
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    onDone?.();
  };

  const confirm = () =>
    Alert.alert(`Approve the ${label}?`, `You approve ${approvalSummary(vo, step)} for ${voCode(vo)}. This is added to the thread and can't be undone.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Approve', onPress: approve },
    ]);

  const openRecord = () =>
    router.push({ pathname: '/project/[id]/vo/contract/update', params: { id: vo.projectId, voId: vo.id, action: recordAction } });

  return (
    <View className="gap-1.5">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={recorded ? `Approve the ${label} for ${voCode(vo)}` : `${record.label} for ${voCode(vo)}`}
        accessibilityState={{ busy, disabled: busy }}
        disabled={busy}
        onPress={recorded ? confirm : openRecord}
        className={`min-h-12 flex-row items-center justify-center gap-2 rounded-button bg-accent px-5 dark:bg-accent-dark ${busy ? 'opacity-60' : 'active:opacity-80'}`}>
        {busy ? (
          <ActivityIndicator color={theme.textOnAccent} />
        ) : (
          <>
            <VoIcon name={recorded ? 'check' : 'file'} color={theme.textOnAccent} size={20} strokeWidth={2.4} />
            <Text className="font-manrope-semibold text-base text-text-on-accent dark:text-text-on-accent-dark">
              {recorded ? `Approve ${label}` : record.label}
            </Text>
          </>
        )}
      </Pressable>
      <Text className="text-center font-manrope text-xs text-text-secondary dark:text-text-secondary-dark">
        {recorded
          ? `Your turn: you are on the ${label} step.`
          : `Your turn. Nothing is recorded for the ${label} yet; saving it counts as your approval.`}
      </Text>
    </View>
  );
}
