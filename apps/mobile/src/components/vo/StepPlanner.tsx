import { VO_STEP_HINT, VO_STEP_LABEL, VO_STEPS, type VoStep } from '@shared/contracts/variations.ts';
import { useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';

import type { Member } from '@/hooks/use-project-members';
import { useTheme } from '@/theme/use-theme';

import { StepPeopleSheet } from './StepPeopleSheet';

/** The steps that apply (keys) and who approves each (values). Agreed is always there. */
export type StepPlan = Map<VoStep, string[]>;

export const defaultPlan = (): StepPlan => new Map(VO_STEPS.map((s) => [s, []]));

/** The `steps` argument of create_variation_order / record_site_instruction. */
export const planToJson = (plan: StepPlan) => [...plan].map(([step, approvers]) => ({ step, approvers }));

type Props = {
  plan: StepPlan;
  onChange: (next: StepPlan) => void;
  members: Member[];
  me: string | undefined;
  /** Steps that must apply (agreed always; the instruction for a site instruction). */
  locked: VoStep[];
  /** Only a project owner or confirming role chooses who agrees. */
  canChooseAgreed: boolean;
};

/** One card per step: whether it applies, and who approves it. */
export function StepPlanner({ plan, onChange, members, me, locked, canChooseAgreed }: Props) {
  const theme = useTheme();
  const [editing, setEditing] = useState<VoStep | null>(null);
  const nameOf = (uid: string) => (uid === me ? 'You' : (members.find((m) => m.user_id === uid)?.display_name ?? 'Unnamed'));

  const setRequired = (step: VoStep, on: boolean) => {
    const next = new Map(plan);
    if (on) next.set(step, []);
    else next.delete(step);
    onChange(new Map(VO_STEPS.filter((s) => next.has(s)).map((s) => [s, next.get(s)!])));
  };

  return (
    <View className="overflow-hidden rounded-card border border-border bg-surface dark:border-border-dark dark:bg-surface-dark">
      {VO_STEPS.map((step, i) => {
        const required = plan.has(step);
        const isLocked = step === 'agreed' || locked.includes(step);
        const people = plan.get(step) ?? [];
        const choosable = step !== 'agreed' || canChooseAgreed;
        return (
          <View key={step} className={`gap-2 px-4 py-3 ${i > 0 ? 'border-t border-border dark:border-border-dark' : ''}`}>
            <View className="min-h-11 flex-row items-center gap-3">
              <View className="flex-1">
                <Text
                  className={`font-manrope-semibold text-base ${required ? 'text-text-primary dark:text-text-primary-dark' : 'text-text-secondary dark:text-text-secondary-dark'}`}>
                  {i + 1}. {VO_STEP_LABEL[step]}
                </Text>
                <Text className="font-manrope text-xs text-text-secondary dark:text-text-secondary-dark">
                  {required ? VO_STEP_HINT[step] : 'Not required for this VO'}
                </Text>
              </View>
              {!isLocked && (
                <Switch
                  accessibilityLabel={`${VO_STEP_LABEL[step]} required`}
                  value={required}
                  onValueChange={(on) => setRequired(step, on)}
                  trackColor={{ true: theme.accent }}
                />
              )}
            </View>
            {required &&
              (choosable ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Who approves the ${VO_STEP_LABEL[step].toLowerCase()}: ${people.length ? people.map(nameOf).join(', ') : 'nobody yet'}. Change`}
                  onPress={() => setEditing(step)}
                  className="min-h-11 flex-row items-center justify-between gap-2 rounded-button border border-border px-3 py-2 active:opacity-70 dark:border-border-dark">
                  <Text
                    numberOfLines={2}
                    className={`flex-1 font-manrope text-sm ${people.length ? 'text-text-primary dark:text-text-primary-dark' : 'text-text-secondary dark:text-text-secondary-dark'}`}>
                    {people.length ? people.map(nameOf).join(', ') : 'Choose who approves'}
                  </Text>
                  <Text className="font-manrope-semibold text-sm text-accent dark:text-accent-dark">{people.length ? 'Change' : 'Choose'}</Text>
                </Pressable>
              ) : (
                <Text className="font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">
                  A project owner, QS, PM, project director or contract administrator chooses who agrees, once the VO is sent.
                </Text>
              ))}
          </View>
        );
      })}
      <StepPeopleSheet
        step={editing}
        members={members}
        senderId={me}
        initial={editing ? (plan.get(editing) ?? []) : []}
        onClose={() => setEditing(null)}
        onDone={(picked) => {
          if (editing) onChange(new Map([...plan].map(([s, p]) => [s, s === editing ? picked : p])));
          setEditing(null);
        }}
      />
    </View>
  );
}
