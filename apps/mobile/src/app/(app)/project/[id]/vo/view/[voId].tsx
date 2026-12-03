import { router, useLocalSearchParams } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { TriageView } from '@/components/vo/TriageView';
import { useVariationOrders } from '@/hooks/use-variation-orders';
import { useAuth } from '@/providers/AuthProvider';

/** One VO, photo first, opened from the VO list or a notification. Swipe to move to the next VO. */
export default function VariationOrderScreen() {
  const { id, voId } = useLocalSearchParams<{ id: string; voId: string }>();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const { variationOrders, loading, failed, reload } = useVariationOrders(id);

  return (
    <View className="flex-1 bg-background dark:bg-background-dark" style={{ paddingTop: insets.top }}>
      <View className="flex-row items-center gap-3 border-b border-border px-6 pb-2 pt-4 dark:border-border-dark">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => router.back()}
          hitSlop={8}
          className="min-h-11 justify-center active:opacity-70">
          <Text className="font-manrope-semibold text-base text-accent dark:text-accent-dark">‹ Back</Text>
        </Pressable>
        <Text accessibilityRole="header" className="font-manrope-bold text-base text-text-primary dark:text-text-primary-dark">
          Variation orders
        </Text>
      </View>
      <TriageView
        key={voId}
        variationOrders={variationOrders}
        me={session?.user.id}
        initialVoId={voId}
        loading={loading}
        failed={failed}
        reload={reload}
      />
    </View>
  );
}
