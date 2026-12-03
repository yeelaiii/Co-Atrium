import { Pressable, Text, View } from 'react-native';

import type { Member } from '@/hooks/use-project-members';
import { jobRoleLabel, roleLabel } from '@/lib/projects';
import { useTheme } from '@/theme/use-theme';

import { VoIcon } from './icons';

// Guests and viewers can be included (they read the thread) but can't approve a step.
export const canApprove = (m: { role: Member['role'] }) => m.role === 'owner' || m.role === 'member';

export const memberDetail = (m: Member) => [roleLabel(m.role), jobRoleLabel(m.job_role), m.company_name].filter(Boolean).join(' · ');

type Props = {
  members: Member[];
  value: Set<string>;
  onChange: (next: Set<string>) => void;
  /** People already in the VO: shown checked and can't be removed. */
  existing?: Set<string>;
};

/** Checklist of project members: who can see the VO. Who approves each step is chosen separately. */
export function PeoplePicker({ members, value, onChange, existing = new Set() }: Props) {
  const theme = useTheme();

  const toggle = (uid: string) => {
    const next = new Set(value);
    if (next.has(uid)) next.delete(uid);
    else next.add(uid);
    onChange(next);
  };

  return (
    <View className="overflow-hidden rounded-card border border-border bg-surface dark:border-border-dark dark:bg-surface-dark">
      {members.map((m, i) => {
        const had = existing.has(m.user_id);
        const included = had || value.has(m.user_id);
        const name = m.display_name ?? 'Unnamed';
        return (
          <Pressable
            key={m.user_id}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: included, disabled: had }}
            accessibilityLabel={`Include ${name}, ${roleLabel(m.role)}`}
            disabled={had}
            onPress={() => toggle(m.user_id)}
            className={`min-h-16 flex-row items-center gap-3 px-4 py-2 active:opacity-70 ${i > 0 ? 'border-t border-border dark:border-border-dark' : ''}`}>
            <View
              className={`h-6 w-6 items-center justify-center rounded-md border-2 ${included ? 'border-accent bg-accent dark:border-accent-dark dark:bg-accent-dark' : 'border-border dark:border-border-dark'} ${had ? 'opacity-50' : ''}`}>
              {included && <VoIcon name="check" color={theme.textOnAccent} size={16} strokeWidth={3} />}
            </View>
            <View className="flex-1">
              <Text className="font-manrope-semibold text-base text-text-primary dark:text-text-primary-dark">{name}</Text>
              <Text className="font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">
                {memberDetail(m)}
                {had ? ' · Already included' : ''}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}
