import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';

import { useUnreadVos } from '@/hooks/use-unread-vos';
import type { useVariationOrders } from '@/hooks/use-variation-orders';
import { useAuth } from '@/providers/AuthProvider';
import { useTheme } from '@/theme/use-theme';

import { VoListView } from './VoListView';
import { VoIcon } from './icons';

type Props = {
  projectId: string;
  data: ReturnType<typeof useVariationOrders>;
  canCreate: boolean;
};

/** The Variation orders tab of a project: every VO grouped by status. Tap one to open it. */
export function VariationOrdersPanel({ projectId, data, canCreate }: Props) {
  const theme = useTheme();
  const { session } = useAuth();
  const unread = useUnreadVos(projectId);

  return (
    <View className="flex-1">
      <View className="flex-row items-center justify-end gap-2 px-6 pb-1 pt-3">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="VO register: contractual status, amounts and export"
          onPress={() => router.push({ pathname: '/project/[id]/vo/register', params: { id: projectId } })}
          className="min-h-12 flex-row items-center gap-1 rounded-button border border-border px-3 active:opacity-70 dark:border-border-dark">
          <VoIcon name="file" color={theme.textPrimary} size={18} />
          <Text className="font-manrope-semibold text-sm text-text-primary dark:text-text-primary-dark">Register</Text>
        </Pressable>
        {canCreate && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="New variation order"
            onPress={() => router.push({ pathname: '/project/[id]/vo/new', params: { id: projectId } })}
            className="min-h-12 flex-row items-center gap-1 rounded-button border border-accent px-3 active:opacity-70 dark:border-accent-dark">
            <VoIcon name="plus" color={theme.accent} size={18} strokeWidth={2.4} />
            <Text className="font-manrope-semibold text-sm text-accent dark:text-accent-dark">New VO</Text>
          </Pressable>
        )}
      </View>

      <VoListView
        variationOrders={data.variationOrders}
        me={session?.user.id}
        loading={data.loading}
        failed={data.failed}
        reload={data.reload}
        onOpen={(vo) => router.push({ pathname: '/project/[id]/vo/view/[voId]', params: { id: projectId, voId: vo.id } })}
        onOpenThread={(vo) => router.push({ pathname: '/project/[id]/vo/[voId]', params: { id: projectId, voId: vo.id } })}
        unread={unread}
      />
    </View>
  );
}
