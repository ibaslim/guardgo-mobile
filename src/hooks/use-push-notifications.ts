import * as Notifications from 'expo-notifications';
import { router, type Href } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { fetchUnreadCount, markNotificationRead, notificationTarget } from '@/services/notifications';
import { isPushSupported, parsePushData, registerForPush, subscribePushTokenChanges } from '@/services/push';
import type { AppNotification } from '@/types/notification';
import type { RoleArea } from '@/types/roles';

type Options = {
  /** Signed in and past onboarding: the moment to ask for permission and register this device. */
  register: boolean;
  /** The signed-in screens are mounted, so a tapped push can open its screen. */
  canOpen: boolean;
  /** Signed out with the app ready: a push tapped earlier belongs to whoever left and is dropped. */
  signedOut: boolean;
  area: RoleArea | null;
};

const AREAS_WITH_ALERTS: readonly RoleArea[] = ['guard', 'client', 'provider'];

/** Where a tapped push goes when its notification has no screen of its own: the Alerts tab, if the area has one. */
function fallbackScreen(area: RoleArea) {
  return AREAS_WITH_ALERTS.includes(area) ? `/${area}/notifications` : null;
}

/**
 * Push notifications for the signed-in session, from the root layout. Registers this device with the
 * server (and again when the OS changes its token, or on the next return to the app after a failure),
 * and opens the screen of a tapped push, also when the tap launched the app. A tap that arrives before
 * the signed-in screens exist waits for them.
 */
export function usePushNotifications({ register, canOpen, signedOut, area }: Options) {
  useEffect(() => {
    if (!register || !isPushSupported()) return;
    let registered = false;
    const attempt = () => {
      registerForPush().then((ok) => {
        registered = ok;
      });
    };
    attempt();
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active' && !registered) attempt();
    });
    const unsubscribeToken = subscribePushTokenChanges(attempt);
    return () => {
      appState.remove();
      unsubscribeToken();
    };
  }, [register]);

  // The tapped notification waiting to be opened. A counter wakes the effect below when one arrives.
  const pending = useRef<AppNotification | null>(null);
  const [taps, setTaps] = useState(0);

  useEffect(() => {
    if (!isPushSupported()) return;
    const take = (response: Notifications.NotificationResponse | null) => {
      if (!response || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
      // Handled once: without this, the same tap would reopen its screen on the next launch.
      Notifications.clearLastNotificationResponse();
      const notification = parsePushData(response.notification.request.content.data);
      if (!notification) return;
      pending.current = notification;
      setTaps((count) => count + 1);
    };
    // The tap that launched the app, if any, then every later one.
    const launch = Notifications.getLastNotificationResponse();
    if (launch) queueMicrotask(() => take(launch));
    const subscription = Notifications.addNotificationResponseReceivedListener(take);
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (signedOut) pending.current = null;
    const notification = pending.current;
    if (!notification || !canOpen || area === null) return;
    pending.current = null;

    const target = notificationTarget(notification, area) ?? fallbackScreen(area);
    // A frame later, so the signed-in stack that just mounted has settled before a screen goes on top.
    if (target) setTimeout(() => router.push(target as Href), 0);
    markNotificationRead(notification.id)
      .then(() => fetchUnreadCount())
      .catch(() => undefined);
  }, [taps, canOpen, signedOut, area]);
}
