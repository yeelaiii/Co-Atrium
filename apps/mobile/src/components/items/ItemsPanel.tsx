import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, SectionList, Text, View } from 'react-native';

import { RequestRow } from '@/components/requests/RequestRow';
import { VoIcon } from '@/components/vo/icons';
import { VoRow } from '@/components/vo/VoRow';
import type { useRequests } from '@/hooks/use-requests';
import { useUnreadRequests } from '@/hooks/use-requests';
import { useUnreadVos } from '@/hooks/use-unread-vos';
import type { useVariationOrders } from '@/hooks/use-variation-orders';
import { requestBucket, type ProjectRequest } from '@/lib/requests';
import { VO_BUCKETS, voBucket, type VariationOrder, type VoBucket } from '@/lib/variation-orders';
import { useAuth } from '@/providers/AuthProvider';
import { useTheme } from '@/theme/use-theme';

type Filter = 'all' | 'vo' | 'rfi' | 'rfa';
const FILTERS: { key: Filter; label: string; a11y: string }[] = [
  { key: 'all', label: 'All', a11y: 'All items' },
  { key: 'vo', label: 'VOs', a11y: 'Variation orders' },
  { key: 'rfi', label: 'RFIs', a11y: 'Requests for information' },
  { key: 'rfa', label: 'RFAs', a11y: 'Requests for approval' },
];

type Item = { type: 'vo'; key: string; at: string; vo: VariationOrder } | { type: 'request'; key: string; at: string; request: ProjectRequest };

type Props = {
  projectId: string;
  vos: ReturnType<typeof useVariationOrders>;
  requests: ReturnType<typeof useRequests>;
  canCreate: boolean;
};

/**
 * The Items tab of a project: VOs, RFIs and RFAs in one list, grouped by whether they are
 * waiting on you, still open, or closed. Filter by kind; "New" raises any of them.
 */
export function ItemsPanel({ projectId, vos, requests, canCreate }: Props) {
  const theme = useTheme();
  const { session } = useAuth();
  const me = session?.user.id;
  const unreadVos = useUnreadVos(projectId);
  const unreadRequests = useUnreadRequests(projectId);
  const [filter, setFilter] = useState<Filter>('all');
  const [refreshing, setRefreshing] = useState(false);

  const counts = useMemo(
    () => ({
      all: vos.variationOrders.length + requests.requests.length,
      vo: vos.variationOrders.length,
      rfi: requests.requests.filter((r) => r.kind === 'rfi').length,
      rfa: requests.requests.filter((r) => r.kind === 'rfa').length,
    }),
    [vos.variationOrders, requests.requests],
  );

  const sections = useMemo(() => {
    const items: (Item & { bucket: VoBucket })[] = [
      ...(filter === 'all' || filter === 'vo'
        ? vos.variationOrders.map((vo) => ({ type: 'vo' as const, key: `vo-${vo.id}`, at: vo.sentAt, vo, bucket: voBucket(vo, me) }))
        : []),
      ...requests.requests
        .filter((r) => filter === 'all' || filter === r.kind)
        .map((r) => ({ type: 'request' as const, key: `rq-${r.id}`, at: r.sentAt, request: r, bucket: requestBucket(r, me) })),
    ];
    return VO_BUCKETS.map(({ bucket, label }) => ({
      bucket,
      label,
      data: items.filter((i) => i.bucket === bucket).sort((a, b) => b.at.localeCompare(a.at)),
    }));
  }, [filter, vos.variationOrders, requests.requests, me]);

  const loading = (vos.loading && vos.variationOrders.length === 0) || (requests.loading && requests.requests.length === 0);
  const failed = vos.failed || requests.failed;

  const refresh = async () => {
    setRefreshing(true);
    await Promise.all([vos.reload(), requests.reload()]);
    setRefreshing(false);
  };

  return (
    <View className="flex-1">
      <View className="flex-row items-center justify-end gap-2 px-6 pb-1 pt-3">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="VO register: contractual status, amounts and export"
          onPress={() => router.push({ pathname: '/project/[id]/vo/register', params: { id: projectId } })}
          className="min-h-12 flex-row items-center gap-1 rounded-button border border-border px-3 active:opacity-70 dark:border-border-dark">
          <VoIcon name="file" color={theme.textPrimary} size={18} />
          <Text className="font-manrope-semibold text-sm text-text-primary dark:text-text-primary-dark">VO register</Text>
        </Pressable>
        {canCreate && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="New VO, RFI or RFA"
            onPress={() =>
              router.push({ pathname: '/project/[id]/new', params: { id: projectId, ...(filter !== 'all' && { type: filter }) } })
            }
            className="min-h-12 flex-row items-center gap-1 rounded-button border border-accent px-3 active:opacity-70 dark:border-accent-dark">
            <VoIcon name="plus" color={theme.accent} size={18} strokeWidth={2.4} />
            <Text className="font-manrope-semibold text-sm text-accent dark:text-accent-dark">New</Text>
          </Pressable>
        )}
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2 px-6 py-2" className="grow-0">
        {FILTERS.map((f) => {
          const selected = filter === f.key;
          return (
            <Pressable
              key={f.key}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityLabel={`${f.a11y}, ${counts[f.key]}`}
              onPress={() => setFilter(f.key)}
              className={`min-h-11 flex-row items-center gap-1.5 rounded-full border px-4 active:opacity-70 ${selected ? 'border-text-primary bg-surface dark:border-text-primary-dark dark:bg-surface-dark' : 'border-border dark:border-border-dark'}`}>
              <Text
                className={
                  selected
                    ? 'font-manrope-bold text-sm text-text-primary dark:text-text-primary-dark'
                    : 'font-manrope-semibold text-sm text-text-secondary dark:text-text-secondary-dark'
                }>
                {f.label}
              </Text>
              <Text className="font-manrope text-xs text-text-secondary dark:text-text-secondary-dark">{counts[f.key]}</Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {loading ? (
        <ActivityIndicator color={theme.accent} className="mt-8" />
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(item) => item.key}
          refreshing={refreshing}
          onRefresh={refresh}
          stickySectionHeadersEnabled={false}
          contentContainerClassName="px-6 pb-28"
          ItemSeparatorComponent={() => <View className="h-3" />}
          ListHeaderComponent={
            failed ? (
              <Text accessibilityRole="alert" className="pt-2 font-manrope text-sm text-red-700 dark:text-red-400">
                Error: Could not load everything. Pull down to try again.
              </Text>
            ) : undefined
          }
          renderSectionHeader={({ section }) => (
            <View className="flex-row items-center gap-2 pb-2 pt-4">
              <Text accessibilityRole="header" className="font-manrope-semibold text-sm text-text-secondary dark:text-text-secondary-dark">
                {section.label}
              </Text>
              <Text className="font-manrope-semibold text-sm text-text-secondary dark:text-text-secondary-dark">· {section.data.length}</Text>
            </View>
          )}
          renderSectionFooter={({ section }) =>
            section.data.length === 0 ? (
              <Text className="font-manrope text-sm text-text-secondary dark:text-text-secondary-dark">
                {section.bucket === 'yours' ? 'Nothing is waiting on you.' : 'None.'}
              </Text>
            ) : null
          }
          extraData={[unreadVos, unreadRequests]}
          renderItem={({ item, section }) =>
            item.type === 'vo' ? (
              <VoRow
                vo={item.vo}
                bucket={section.bucket}
                unread={unreadVos.has(item.vo.id)}
                onPress={() => router.push({ pathname: '/project/[id]/vo/view/[voId]', params: { id: projectId, voId: item.vo.id } })}
                onOpenThread={() => router.push({ pathname: '/project/[id]/vo/[voId]', params: { id: projectId, voId: item.vo.id } })}
              />
            ) : (
              <RequestRow
                request={item.request}
                bucket={section.bucket}
                unread={unreadRequests.has(item.request.id)}
                onPress={() => router.push({ pathname: '/project/[id]/request/[requestId]', params: { id: projectId, requestId: item.request.id } })}
              />
            )
          }
        />
      )}
    </View>
  );
}
