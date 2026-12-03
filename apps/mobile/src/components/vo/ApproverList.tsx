import { Text, View } from 'react-native';

import type { VariationOrder } from '@/lib/variation-orders';

/** Everyone else the VO is shared with who isn't on a step (the sender is shown elsewhere). */
export function IncludedList({ vo, me }: { vo: VariationOrder; me: string | undefined }) {
  const approverIds = new Set(vo.stepApprovers.map((a) => a.userId));
  const others = vo.participants.filter((p) => p.userId !== vo.sentById && !approverIds.has(p.userId));
  return (
    <View className="gap-1">
      <Text className="font-manrope-semibold text-xs text-text-secondary dark:text-text-secondary-dark">
        Also included · {others.length}
      </Text>
      <Text className="font-manrope text-sm text-text-primary dark:text-text-primary-dark">
        {others.length === 0
          ? 'Nobody else. Only the sender and the people on its steps can see this VO.'
          : others.map((p) => `${p.name ?? 'Unnamed'}${p.userId === me ? ' (you)' : ''}`).join(', ')}
      </Text>
    </View>
  );
}
