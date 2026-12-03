import * as Notifications from 'expo-notifications';
import { router, Stack } from 'expo-router';
import { useEffect, useRef } from 'react';

import { obligationNotificationData, registerForPushNotifications, requestNotificationData, voNotificationData, watchPushToken } from '@/lib/push';
import { useAuth } from '@/providers/AuthProvider';

// Show VO notifications as banners even while the app is open.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

/** Registers this device for push and opens the right VO or deadline when a notification is tapped. */
function usePushNotifications() {
  const { session } = useAuth();
  const userId = session?.user.id;
  const lastResponse = Notifications.useLastNotificationResponse();
  const handled = useRef<string | null>(null);

  useEffect(() => {
    if (!userId) return;
    registerForPushNotifications(userId);
    const sub = watchPushToken(userId);
    return () => sub.remove();
  }, [userId]);

  useEffect(() => {
    if (!lastResponse || lastResponse.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    const key = lastResponse.notification.request.identifier;
    if (handled.current === key) return;
    handled.current = key;
    Notifications.clearLastNotificationResponse();

    const reminder = obligationNotificationData(lastResponse);
    if (reminder) {
      // A deadline reminder: open that deadline.
      router.push({ pathname: '/project/[id]/deadlines/[obligationId]', params: { id: reminder.projectId, obligationId: reminder.obligationId } });
      return;
    }

    const request = requestNotificationData(lastResponse);
    if (request) {
      // An RFI / RFA: open it over its project.
      router.push({ pathname: '/project/[id]', params: { id: request.projectId, request: request.requestId } });
      return;
    }

    const data = voNotificationData(lastResponse);
    if (!data) return;
    if (data.type === 'vo_approval_request' || data.type === 'vo_shared') {
      // Asked to approve, or included: open that VO, photo first (with Approve if asked), over its project.
      router.push({ pathname: '/project/[id]', params: { id: data.projectId, vo: data.variationOrderId } });
    } else {
      // Someone approved your VO: the approval log line is in the thread.
      router.push({ pathname: '/project/[id]/vo/[voId]', params: { id: data.projectId, voId: data.variationOrderId } });
    }
  }, [lastResponse]);
}

export default function AppLayout() {
  usePushNotifications();
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="(tabs)" />
    </Stack>
  );
}
