import { stepState, VO_STATUS_LABEL, VO_STEP_LABEL, VO_STEPS, type StepState, type VoStep } from '@shared/contracts/variations.ts';
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

import { approversOf, formatSentAt, stepCompleted, type VariationOrder } from '@/lib/variation-orders';
import { formatMoney } from '@/lib/vo-contract';
import { useTheme } from '@/theme/use-theme';

import { useStatusColor } from './StatusBadge';
import { VoIcon } from './icons';

const STATE_TEXT: Record<StepState, string> = {
  done: 'Done',
  current: 'Current step',
  upcoming: 'Next',
  skipped: 'Not required',
  stopped: 'Not reached',
};

/** What the step recorded, when there is something to show. */
function recordText(vo: VariationOrder, step: VoStep, currency: string): string | null {
  const c = vo.contract;
  switch (step) {
    case 'instructed':
      return c.instructionReference ? `Instruction ${c.instructionReference}` : null;
    case 'quotation_submitted':
      return c.claimed === null ? null : `${formatMoney(c.claimed, currency)} claimed${c.timeClaimed ? ` · ${c.timeClaimed} days` : ''}`;
    case 'valuation_issued':
      return c.assessed === null ? null : `${formatMoney(c.assessed, currency)} assessed`;
    case 'agreed':
      return c.agreed === null ? null : `${formatMoney(c.agreed, currency)} agreed${c.timeAgreed ? ` · ${c.timeAgreed} days` : ''}`;
  }
}

function Marker({ state }: { state: StepState | 'raised' }) {
  const theme = useTheme();
  const green = useStatusColor('completed');
  if (state === 'done' || state === 'raised') {
    return (
      <View className="h-6 w-6 items-center justify-center rounded-full border-2" style={{ borderColor: green }}>
        <VoIcon name="check" color={green} size={14} strokeWidth={3} />
      </View>
    );
  }
  if (state === 'current') {
    // The one accent mark on the line, echoing the orange bar in the logo.
    return (
      <View className="h-6 w-6 items-center justify-center rounded-full bg-accent dark:bg-accent-dark">
        <VoIcon name="clock" color={theme.textOnAccent} size={14} strokeWidth={2.4} />
      </View>
    );
  }
  return (
    <View
      className={`h-6 w-6 rounded-full border-2 border-border dark:border-border-dark ${state === 'skipped' ? 'border-dashed' : ''}`}
    />
  );
}

type Props = {
  vo: VariationOrder;
  me: string | undefined;
  currency?: string;
  /** Whether the signed-in user can choose people for this step; shows an "Add" link. */
  canAdd?: (step: VoStep) => boolean;
  onAdd?: (step: VoStep) => void;
};

/**
 * Where the VO is in its process: raised, then each step with who approves it, ticks for those
 * who did, and the current step marked. Off the line (disputed, rejected, withdrawn) it says so.
 */
export function VoProgress({ vo, me, currency = 'SGD', canAdd, onAdd }: Props) {
  const theme = useTheme();
  const green = useStatusColor('completed');
  const status = vo.contract.status;
  const offLine = status === 'disputed' || status === 'rejected' || status === 'withdrawn';

  const rows = VO_STEPS.map((step) => ({ step, state: stepState(step, status, vo.steps, stepCompleted(vo, step)) }));

  return (
    <View>
      <Row
        marker={<Marker state="raised" />}
        title="Raised"
        detail={`${vo.sentByName ?? 'Former member'} · ${formatSentAt(vo.sentAt)}${status === 'unconfirmed' ? ' · oral instruction, to be confirmed in writing' : ''}`}
        last={false}
        a11y={`Raised by ${vo.sentByName ?? 'a former member'}, ${formatSentAt(vo.sentAt)}`}
      />
      {rows.map(({ step, state }, i) => {
        const people = approversOf(vo, step);
        const record = state === 'skipped' ? null : recordText(vo, step, currency);
        const addable = !!onAdd && !!canAdd?.(step) && (state === 'current' || state === 'upcoming' || (state === 'skipped' && !offLine));
        const last = i === rows.length - 1 && !offLine;
        return (
          <Row
            key={step}
            marker={<Marker state={state} />}
            title={VO_STEP_LABEL[step]}
            state={state}
            last={last}
            a11y={`${VO_STEP_LABEL[step]}: ${STATE_TEXT[state]}`}>
            {record && <Text className="font-manrope text-sm text-text-primary dark:text-text-primary-dark">{record}</Text>}
            {state !== 'skipped' &&
              (people.length === 0 ? (
                state !== 'done' && state !== 'stopped' && (
                  <Text className="font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">Nobody chosen yet</Text>
                )
              ) : (
                people.map((p, j) => (
                  <View key={p.userId ?? `gone-${j}`} className="flex-row items-center gap-1.5">
                    <VoIcon
                      name={p.approvedAt ? 'check' : 'clock'}
                      color={p.approvedAt ? green : theme.textSecondary}
                      size={14}
                      strokeWidth={2.4}
                    />
                    <Text className="shrink font-manrope text-sm text-text-primary dark:text-text-primary-dark">
                      {p.name ?? 'Former member'}
                      {p.userId === me ? ' (you)' : ''}
                    </Text>
                    <Text className="font-manrope text-xs text-text-secondary dark:text-text-secondary-dark">
                      {p.approvedAt ? `approved ${formatSentAt(p.approvedAt)}` : state === 'current' ? 'waiting' : ''}
                    </Text>
                  </View>
                ))
              ))}
            {addable && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Choose who approves the ${VO_STEP_LABEL[step].toLowerCase()}`}
                onPress={() => onAdd!(step)}
                hitSlop={6}
                className="min-h-11 flex-row items-center gap-1 self-start active:opacity-70">
                <VoIcon name="plus" color={theme.accent} size={16} strokeWidth={2.4} />
                <Text className="font-manrope-semibold text-sm text-accent dark:text-accent-dark">
                  {state === 'skipped' ? 'Make required' : people.length ? 'Add people' : 'Choose people'}
                </Text>
              </Pressable>
            )}
          </Row>
        );
      })}
      {offLine && (
        <Row
          marker={
            <View className="h-6 w-6 items-center justify-center rounded-full border-2 border-text-secondary dark:border-text-secondary-dark">
              <VoIcon name={status === 'disputed' ? 'alert' : 'close'} color={theme.textSecondary} size={14} strokeWidth={2.6} />
            </View>
          }
          title={VO_STATUS_LABEL[status]}
          detail={status === 'disputed' ? 'Settle it by agreement, or reject or withdraw the VO.' : 'Closed. No more steps.'}
          last
          a11y={`${VO_STATUS_LABEL[status]}`}
        />
      )}
    </View>
  );
}

function Row({
  marker,
  title,
  detail,
  state,
  last,
  a11y,
  children,
}: {
  marker: ReactNode;
  title: string;
  detail?: string;
  state?: StepState;
  last: boolean;
  a11y: string;
  children?: ReactNode;
}) {
  const dim = state === 'skipped' || state === 'stopped';
  return (
    <View className="flex-row gap-3">
      <View className="items-center">
        {marker}
        {!last && <View className="w-0.5 flex-1 bg-border dark:bg-border-dark" />}
      </View>
      <View className={`flex-1 gap-1 ${last ? '' : 'pb-4'}`}>
        <View accessible accessibilityLabel={a11y} className="flex-row flex-wrap items-baseline gap-x-2">
          <Text
            className={`font-manrope-semibold text-base ${dim ? 'text-text-secondary dark:text-text-secondary-dark' : 'text-text-primary dark:text-text-primary-dark'}`}>
            {title}
          </Text>
          {state && state !== 'done' && (
            <Text
              className={`font-manrope-semibold text-xs ${state === 'current' ? 'text-accent dark:text-accent-dark' : 'text-text-secondary dark:text-text-secondary-dark'}`}>
              {STATE_TEXT[state]}
            </Text>
          )}
        </View>
        {detail && <Text className="font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">{detail}</Text>}
        {children}
      </View>
    </View>
  );
}
