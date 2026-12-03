import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DeadlinesPanel } from '@/components/deadlines/DeadlinesPanel';
import { MembersPanel } from '@/components/project/MembersPanel';
import { ProjectSummary } from '@/components/project/ProjectSummary';
import { ItemsPanel } from '@/components/items/ItemsPanel';
import { useMyRole } from '@/hooks/use-my-role';
import { useProject } from '@/hooks/use-project';
import { useRequests } from '@/hooks/use-requests';
import { useVariationOrders } from '@/hooks/use-variation-orders';
import { supabase } from '@/lib/supabase';

const TABS = [
  { key: 'vos', label: 'Items', a11y: 'Items: variation orders, RFIs and RFAs' },
  { key: 'deadlines', label: 'Deadlines', a11y: 'Deadlines' },
  { key: 'members', label: 'Members', a11y: 'Members' },
] as const;
type TabKey = (typeof TABS)[number]['key'];

const isTab = (value: string | undefined): value is TabKey => TABS.some((t) => t.key === value);

export default function ProjectScreen() {
  // `vo` / `request` open that VO or RFI / RFA on top of the Items tab (push notifications, a newly sent one).
  const { id, tab: initialTab, vo, request } = useLocalSearchParams<{ id: string; tab?: string; vo?: string; request?: string }>();
  const insets = useSafeAreaInsets();
  const { project, failed } = useProject(id);
  const variationOrders = useVariationOrders(id);
  const requests = useRequests(id);
  const { canWrite } = useMyRole(id);
  const [tab, setTab] = useState<TabKey>(isTab(initialTab) ? initialTab : 'vos');
  const awaiting = variationOrders.awaitingMe + requests.awaitingMe;
  const overdue = useOverdueCount(id);

  // A notification for another item can arrive while this project is already open: back on the Items tab.
  const [seen, setSeen] = useState(`${vo ?? ''}|${request ?? ''}`);
  if (`${vo ?? ''}|${request ?? ''}` !== seen) {
    setSeen(`${vo ?? ''}|${request ?? ''}`);
    if (vo || request) setTab('vos');
  }
  useEffect(() => {
    if (!vo) return;
    router.push({ pathname: '/project/[id]/vo/view/[voId]', params: { id, voId: vo } });
  }, [id, vo]);
  useEffect(() => {
    if (!request) return;
    router.push({ pathname: '/project/[id]/request/[requestId]', params: { id, requestId: request } });
  }, [id, request]);

  return (
    <View className="flex-1 bg-background dark:bg-background-dark" style={{ paddingTop: insets.top }}>
      <View className="gap-2 px-6 pt-2">
        {/* Back on the left, project name centred in the same row; equal side slots keep the title truly centred. */}
        <View className="min-h-11 flex-row items-center">
          <View className="w-16">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back"
              onPress={() => router.back()}
              hitSlop={8}
              className="min-h-11 justify-center self-start active:opacity-70">
              <Text className="font-manrope-semibold text-base text-accent dark:text-accent-dark">‹ Back</Text>
            </Pressable>
          </View>
          <Text
            accessibilityRole="header"
            numberOfLines={1}
            className="flex-1 text-center font-manrope-bold text-lg text-text-primary dark:text-text-primary-dark">
            {project?.name ?? ' '}
          </Text>
          <View className="w-16" />
        </View>
        <ProjectSummary project={project} failed={failed} />
      </View>

      <View accessibilityRole="tablist" className="mt-2 flex-row border-b border-border px-6 dark:border-border-dark">
        {TABS.map(({ key, label, a11y }) => {
          const selected = tab === key;
          const badge = key === 'vos' && awaiting > 0 ? awaiting : key === 'deadlines' && overdue > 0 ? overdue : null;
          const badgeA11y = key === 'vos' ? 'waiting on you' : 'overdue';
          return (
            <Pressable
              key={key}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              accessibilityLabel={badge ? `${a11y}, ${badge} ${badgeA11y}` : a11y}
              onPress={() => setTab(key)}
              className="min-h-12 flex-1 flex-row items-center justify-center gap-1.5 active:opacity-70">
              <Text
                className={
                  selected
                    ? 'font-manrope-semibold text-base text-text-primary dark:text-text-primary-dark'
                    : 'font-manrope-semibold text-base text-text-secondary dark:text-text-secondary-dark'
                }>
                {label}
              </Text>
              {/* A number, not just a dot, so the signal isn't colour alone. */}
              {badge && (
                <View className="h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1.5 dark:bg-accent-dark">
                  <Text className="font-manrope-bold text-xs text-text-on-accent dark:text-text-on-accent-dark">{badge}</Text>
                </View>
              )}
              {/* Accent marker on the selected tab, echoing the orange bar in the logo. */}
              <View
                className={`absolute bottom-0 h-0.5 w-full rounded-full ${selected ? 'bg-accent dark:bg-accent-dark' : 'bg-transparent'}`}
              />
            </Pressable>
          );
        })}
      </View>

      {tab === 'vos' ? (
        <ItemsPanel projectId={id} vos={variationOrders} requests={requests} canCreate={canWrite} />
      ) : tab === 'deadlines' ? (
        <DeadlinesPanel projectId={id} />
      ) : (
        <MembersPanel projectId={id} />
      )}
    </View>
  );
}

/** Overdue obligations the user can see (RLS), for the Deadlines tab badge. */
function useOverdueCount(projectId: string) {
  const [count, setCount] = useState(0);
  useFocusEffect(
    useCallback(() => {
      supabase
        .from('obligations')
        .select('id', { count: 'exact', head: true })
        .eq('project_id', projectId)
        .eq('status', 'overdue')
        .then(({ count: n }) => setCount(n ?? 0));
    }, [projectId]),
  );
  return count;
}
