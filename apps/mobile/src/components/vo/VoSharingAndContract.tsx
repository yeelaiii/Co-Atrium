import type { VoStep } from '@shared/contracts/variations.ts';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';

import { useMyMembership } from '@/hooks/use-my-role';
import { useProjectMembers } from '@/hooks/use-project-members';
import { isConfirmingRole } from '@/lib/projects';
import { supabase } from '@/lib/supabase';
import { approversOf, progressText, voErrorMessage, type VariationOrder } from '@/lib/variation-orders';
import { formatMoney, voCurrentAmount } from '@/lib/vo-contract';
import { useTheme } from '@/theme/use-theme';

import { AddPeopleSheet } from './AddPeopleSheet';
import { IncludedList } from './ApproverList';
import { StepPeopleSheet } from './StepPeopleSheet';
import { VoProgress } from './VoProgress';
import { VoIcon } from './icons';

type Props = {
  vo: VariationOrder;
  me: string | undefined;
  /** Refetch after people are added. */
  onChanged: () => void;
};

/**
 * On the VO page: progress and who it is shared with, read-only until Edit is tapped (then people can
 * be added to the VO or to a step), and the link to the VO's contract record.
 */
export function VoSharingAndContract({ vo, me, onChanged }: Props) {
  const theme = useTheme();
  const projectId = vo.projectId;
  const { membership } = useMyMembership(projectId);
  const { members } = useProjectMembers(projectId);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [stepToAdd, setStepToAdd] = useState<VoStep | null>(null);
  const [addingToStep, setAddingToStep] = useState(false);

  const role = membership?.role ?? null;
  const canWrite = role === 'owner' || role === 'member';
  const canConfirm = canWrite && isConfirmingRole(membership?.job_role);
  // Sender (owner/member) or a project owner who can see it.
  const canAddPeople = role === 'owner' || (canWrite && vo.sentById === me);
  // Choosing who agrees also needs a project owner or confirming role (migration 0027).
  const canAddToStep = (step: VoStep) => canAddPeople || (step === 'agreed' && canConfirm);
  const canEdit = canAddPeople || canConfirm;

  const addToStep = async (picked: string[]) => {
    if (!stepToAdd || picked.length === 0) return setStepToAdd(null);
    setAddingToStep(true);
    const { error } = await supabase.rpc('add_variation_step_approvers', { vid: vo.id, step: stepToAdd, approvers: picked });
    setAddingToStep(false);
    if (error) return Alert.alert('Could not add them', voErrorMessage(error));
    setStepToAdd(null);
    onChanged();
  };

  return (
    <View className="gap-1 rounded-card border border-border bg-surface px-4 py-2 dark:border-border-dark dark:bg-surface-dark">
      <View className="min-h-11 flex-row items-center justify-between gap-2">
        <Text numberOfLines={1} className="shrink font-manrope-semibold text-sm text-text-primary dark:text-text-primary-dark">
          {progressText(vo)}
          <Text className="font-manrope text-text-secondary dark:text-text-secondary-dark"> · Shared with {vo.participants.length}</Text>
        </Text>
        {canEdit && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={editing ? 'Done editing the timeline' : 'Edit the timeline and who it is shared with'}
            onPress={() => setEditing((e) => !e)}
            hitSlop={8}
            className="min-h-11 justify-center active:opacity-70">
            <Text className="font-manrope-semibold text-sm text-accent dark:text-accent-dark">{editing ? 'Done' : 'Edit'}</Text>
          </Pressable>
        )}
      </View>

      <View className="gap-4 pb-2">
        {/* Read-only until Edit: then steps show their add-people controls. */}
        <VoProgress vo={vo} me={me} canAdd={editing ? canAddToStep : undefined} onAdd={editing ? setStepToAdd : undefined} />
        <IncludedList vo={vo} me={me} />
        {editing && canAddPeople && (
          <Pressable accessibilityRole="button" onPress={() => setAdding(true)} className="min-h-11 flex-row items-center gap-1.5 self-start active:opacity-70">
            <VoIcon name="plus" color={theme.accent} size={18} strokeWidth={2.4} />
            <Text className="font-manrope-semibold text-sm text-accent dark:text-accent-dark">Include more people</Text>
          </Pressable>
        )}
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Contract: ${formatMoney(voCurrentAmount(vo))}. Open`}
        onPress={() => router.push({ pathname: '/project/[id]/vo/contract/[voId]', params: { id: projectId, voId: vo.id } })}
        className="min-h-11 flex-row items-center justify-between gap-2 border-t border-border active:opacity-70 dark:border-border-dark">
        <Text className="font-manrope-semibold text-sm text-text-primary dark:text-text-primary-dark">{formatMoney(voCurrentAmount(vo))}</Text>
        <Text className="font-manrope-semibold text-sm text-accent dark:text-accent-dark">Contract ›</Text>
      </Pressable>

      <AddPeopleSheet vo={vo} projectId={projectId} visible={adding} onClose={() => setAdding(false)} onAdded={onChanged} />
      <StepPeopleSheet
        step={stepToAdd}
        members={members}
        senderId={vo.sentById ?? undefined}
        existing={stepToAdd ? approversOf(vo, stepToAdd).flatMap((a) => (a.userId ? [a.userId] : [])) : []}
        busy={addingToStep}
        onClose={() => setStepToAdd(null)}
        onDone={addToStep}
      />
    </View>
  );
}
