// A VO's card in the project's Items list (components/items/ItemsPanel).
import { stepState, VO_STEP_LABEL, VO_STEPS, type StepState, type VoContractStatus, type VoStep } from '@shared/contracts/variations.ts';
import { Pressable, Text, View } from 'react-native';

import { formatSentAt, progressText, stepCompleted, voCode, type VariationOrder, type VoBucket } from '@/lib/variation-orders';
import { useTheme } from '@/theme/use-theme';

import { VoIcon } from './icons';
import { NoPhoto, VoPhoto } from './VoPhoto';

type StepCell = { step: VoStep; state: StepState };

/** The steps this VO needs (not-required ones left out), each with how far it has got. */
function requiredSteps(vo: VariationOrder): StepCell[] {
  return VO_STEPS.filter((step) => vo.steps.includes(step)).map((step) => ({
    step,
    state: stepState(step, vo.contract.status, vo.steps, stepCompleted(vo, step)),
  }));
}

/** Quiet gray bar, one named segment per required step, filled once the step is done. */
function StepsBar({ steps }: { steps: StepCell[] }) {
  if (steps.length === 0) return null;
  return (
    <View className="flex-row gap-1" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {steps.map(({ step, state }) => (
        <View key={step} className="flex-1 gap-1">
          <View className={`h-1 rounded-full ${state === 'done' ? 'bg-text-secondary dark:bg-text-secondary-dark' : 'bg-border dark:bg-border-dark'}`} />
          {/* The current step is bold, so where the VO is doesn't rely on shade alone. */}
          <Text
            numberOfLines={1}
            className={
              state === 'current'
                ? 'font-manrope-bold text-xs text-text-primary dark:text-text-primary-dark'
                : 'font-manrope text-xs text-text-secondary dark:text-text-secondary-dark'
            }>
            {VO_STEP_LABEL[step]}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** Off the main line, which the bar alone can't show. */
const OFF_LINE: Partial<Record<VoContractStatus, string>> = { disputed: 'Disputed', rejected: 'Rejected', withdrawn: 'Withdrawn' };

/** Opens the VO's message thread; an accent dot and "New" when someone else has posted since you last read it. */
export function ThreadsButton({ unread, onPress }: { unread: boolean; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={unread ? 'Threads, new messages' : 'Threads'}
      onPress={onPress}
      hitSlop={4}
      className="min-h-11 flex-row items-center gap-1.5 self-end rounded-button border border-border px-3 active:opacity-70 dark:border-border-dark">
      <View>
        <VoIcon name="thread" color={unread ? theme.textPrimary : theme.textSecondary} size={18} />
        {unread && (
          <View className="absolute -right-1 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-surface bg-accent dark:border-surface-dark dark:bg-accent-dark" />
        )}
      </View>
      <Text
        className={
          unread
            ? 'font-manrope-semibold text-sm text-text-primary dark:text-text-primary-dark'
            : 'font-manrope-semibold text-sm text-text-secondary dark:text-text-secondary-dark'
        }>
        Threads
      </Text>
      {/* A word as well as the dot, so the signal isn't colour alone. */}
      {unread && <Text className="font-manrope-semibold text-xs text-accent dark:text-accent-dark">New</Text>}
    </Pressable>
  );
}

type RowProps = { vo: VariationOrder; bucket: VoBucket; unread: boolean; onPress: () => void; onOpenThread: () => void };

export function VoRow({ vo, bucket, unread, onPress, onOpenThread }: RowProps) {
  const progress = progressText(vo);
  const sender = vo.sentByName ?? 'Former member';
  const steps = requiredSteps(vo);
  const offLine = OFF_LINE[vo.contract.status];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${voCode(vo)}, ${vo.name}. ${vo.location ?? ''}. Sent by ${sender}, ${formatSentAt(vo.sentAt)}. ${progress}.${unread ? ' New messages.' : ''} Open`}
      // The card is one accessible element, so the Threads button is also offered as an action.
      accessibilityActions={[{ name: 'threads', label: unread ? 'Open threads, new messages' : 'Open threads' }]}
      onAccessibilityAction={(e) => e.nativeEvent.actionName === 'threads' && onOpenThread()}
      onPress={onPress}
      className="min-h-20 flex-row gap-3 rounded-card border border-border bg-surface p-3 active:opacity-70 dark:border-border-dark dark:bg-surface-dark">
      {/* Accent marker on the items waiting for this person, echoing the orange bar in the logo. */}
      {bucket === 'yours' && <View className="w-1 rounded-full bg-accent dark:bg-accent-dark" />}
      <View className="flex-1 gap-3">
        <View className="flex-row gap-3">
          <View className="overflow-hidden rounded-button">
            {vo.photos[0] ? <VoPhoto path={vo.photos[0]} style={{ width: 64, height: 64 }} /> : <NoPhoto style={{ width: 64, height: 64 }} />}
          </View>
          <View className="flex-1 gap-0.5">
            <View className="flex-row items-baseline justify-between gap-2">
              <Text className="font-manrope-bold text-xs text-text-secondary dark:text-text-secondary-dark">{voCode(vo)}</Text>
              <Text className="font-manrope text-xs text-text-secondary dark:text-text-secondary-dark">{formatSentAt(vo.sentAt)}</Text>
            </View>
            <Text numberOfLines={2} className="font-manrope-semibold text-base text-text-primary dark:text-text-primary-dark">
              {vo.name}
            </Text>
            {vo.location && (
              <Text numberOfLines={1} className="font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">
                {vo.location}
              </Text>
            )}
            <Text numberOfLines={1} className="font-manrope text-xs text-text-secondary dark:text-text-secondary-dark">
              {sender}
              {offLine && <Text className="font-manrope-semibold text-text-primary dark:text-text-primary-dark"> · {offLine}</Text>}
            </Text>
          </View>
        </View>
        <StepsBar steps={steps} />
        <ThreadsButton unread={unread} onPress={onOpenThread} />
      </View>
    </Pressable>
  );
}
