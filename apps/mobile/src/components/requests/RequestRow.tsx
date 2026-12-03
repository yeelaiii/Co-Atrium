import { Pressable, Text, View } from 'react-native';

import { NoPhoto, VoPhoto } from '@/components/vo/VoPhoto';
import { REQUEST_STATUS_LABEL, requestCode, responders, type ProjectRequest } from '@/lib/requests';
import type { VoBucket } from '@/lib/variation-orders';
import { formatSentAt } from '@/lib/variation-orders';

import { RequestStatusPill } from './RequestStatusPill';

type Props = { request: ProjectRequest; bucket: VoBucket; unread: boolean; onPress: () => void };

/** An RFI / RFA in the project's list: photo, code, name, who must answer and its status. */
export function RequestRow({ request: r, bucket, unread, onPress }: Props) {
  const sender = r.sentByName ?? 'Former member';
  const answerers = responders(r).map((p) => p.name ?? 'Former member');
  const verb = r.kind === 'rfi' ? 'Answer from' : 'Review by';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${requestCode(r)}, ${r.name}. ${r.location ?? ''}. Sent by ${sender}, ${formatSentAt(r.sentAt)}. ${REQUEST_STATUS_LABEL[r.status]}.${unread ? ' New messages.' : ''} Open`}
      onPress={onPress}
      className="min-h-20 flex-row gap-3 rounded-card border border-border bg-surface p-3 active:opacity-70 dark:border-border-dark dark:bg-surface-dark">
      {/* Accent marker on the items waiting for this person, echoing the orange bar in the logo. */}
      {bucket === 'yours' && <View className="w-1 rounded-full bg-accent dark:bg-accent-dark" />}
      <View className="flex-1 flex-row gap-3">
        <View className="overflow-hidden rounded-button">
          {r.photos[0] ? <VoPhoto path={r.photos[0]} style={{ width: 64, height: 64 }} /> : <NoPhoto style={{ width: 64, height: 64 }} />}
        </View>
        <View className="flex-1 gap-1">
          <View className="flex-row items-baseline justify-between gap-2">
            <Text className="font-manrope-bold text-xs text-text-secondary dark:text-text-secondary-dark">{requestCode(r)}</Text>
            <Text className="font-manrope text-xs text-text-secondary dark:text-text-secondary-dark">{formatSentAt(r.sentAt)}</Text>
          </View>
          <Text numberOfLines={2} className="font-manrope-semibold text-base text-text-primary dark:text-text-primary-dark">
            {r.name}
          </Text>
          {r.location && (
            <Text numberOfLines={1} className="font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">
              {r.location}
            </Text>
          )}
          <Text numberOfLines={1} className="font-manrope text-xs text-text-secondary dark:text-text-secondary-dark">
            {sender}
            {answerers.length > 0 && ` · ${verb} ${answerers.join(', ')}`}
          </Text>
          <View className="flex-row flex-wrap items-center gap-2">
            <RequestStatusPill status={r.status} />
            {/* A word as well as the dot, so the signal isn't colour alone. */}
            {unread && (
              <View className="flex-row items-center gap-1">
                <View className="h-2 w-2 rounded-full bg-accent dark:bg-accent-dark" />
                <Text className="font-manrope-semibold text-xs text-accent dark:text-accent-dark">New messages</Text>
              </View>
            )}
          </View>
        </View>
      </View>
    </Pressable>
  );
}
