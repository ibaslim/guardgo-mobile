import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { AndroidImportance, AndroidNotificationVisibility, IosAuthorizationStatus } from 'expo-notifications';
import { Platform } from 'react-native';

import { ENDPOINTS } from '@/constants/endpoints';
import { api, getAccessToken, subscribeSession } from '@/services/api';
import { parseNotification } from '@/services/notifications';
import type { AppNotification } from '@/types/notification';

/**
 * Push notifications through Expo's push service. After sign-in the app asks for permission, gets this
 * device's Expo push token and sends it to the server. The server pushes whenever it saves an in-app
 * notification, so alerts reach a closed app too. Pusher (services/realtime.ts) still handles the open
 * app, which is why most pushes aren't shown while it is in front: only those the server marks with
 * `foreground: "1"` are, and the Pusher toast steps aside for them (see use-realtime-bridge).
 *
 * Contract with the backend (see docs/backend-push-notifications.md): the endpoints in ENDPOINTS.push,
 * the channel ids below, and the `data` keys read by parsePushData.
 */

/** Bumped by the server only for a breaking change to `data`; a push with another version is ignored. */
const PAYLOAD_VERSION = '1';

/**
 * The notification a push is about, from its `data`, or null for a push this build doesn't understand.
 * It carries only ids and the link, which is all notificationTarget needs to pick a screen.
 */
export function parsePushData(data: unknown): AppNotification | null {
  if (!data || typeof data !== 'object') return null;
  const raw = data as Record<string, unknown>;
  if (String(raw.v ?? '') !== PAYLOAD_VERSION || !raw.notification_id) return null;
  return parseNotification({
    id: raw.notification_id,
    source_module: raw.source_module,
    action_url: raw.action_url,
    metadata: { request_id: raw.request_id, assignment_id: raw.assignment_id, push_foreground: raw.foreground === '1' },
    is_read: false,
  });
}

/**
 * Android notification channels. The server names one on every push, and Android drops a push whose
 * channel isn't on the phone. A channel's importance can't change once it exists, so raising it means
 * a new id (`-v2`) here and on the server together.
 */
export const PUSH_CHANNELS = {
  jobs: 'job-updates-v1',
  general: 'general-v1',
} as const;

/** Revoking runs while logging out, so it must never hold that up for long. */
const REVOKE_TIMEOUT_MS = 5_000;

/**
 * Push needs a native build with a project id. Expo Go can't receive pushes (Android, since SDK 53),
 * and the web build has no push support here.
 */
export const isPushSupported = () =>
  Platform.OS !== 'web' && Constants.executionEnvironment !== ExecutionEnvironment.StoreClient;

const projectId = () => Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;

/** The token the server has for this device in this session, so logging out can revoke it. */
let registeredToken: string | null = null;
let inFlight: Promise<boolean> | null = null;

/** True once the server has this device's token in this session, so its pushes will reach it. */
export const isPushRegistered = () => registeredToken !== null;

// While the app is open, a banner would duplicate the toast Pusher shows for the same alert, so only
// the alerts the server marks as urgent are shown, and those get no toast.
if (isPushSupported()) {
  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      const show = parsePushData(notification.request.content.data)?.showWhileOpen ?? false;
      return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: show, shouldSetBadge: false };
    },
  });
}

/** Creates the channels. Safe to repeat: only the name and description of an existing channel can change. */
async function ensureChannels() {
  if (Platform.OS !== 'android') return;
  await Promise.all([
    Notifications.setNotificationChannelAsync(PUSH_CHANNELS.jobs, {
      name: 'Jobs and requests',
      description: 'New offers, changes to your jobs and requests, and shift reminders',
      importance: AndroidImportance.HIGH,
      lockscreenVisibility: AndroidNotificationVisibility.PRIVATE,
    }),
    Notifications.setNotificationChannelAsync(PUSH_CHANNELS.general, {
      name: 'General',
      description: 'Account, invoice and other updates',
      importance: AndroidImportance.DEFAULT,
      lockscreenVisibility: AndroidNotificationVisibility.PRIVATE,
    }),
  ]);
}

/** Asks once if the user hasn't answered yet. False when they said no (they can allow it later in Settings). */
async function ensurePermission() {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted || current.ios?.status === IosAuthorizationStatus.PROVISIONAL) return true;
  if (!current.canAskAgain) return false;
  const answer = await Notifications.requestPermissionsAsync();
  return answer.granted || answer.ios?.status === IosAuthorizationStatus.PROVISIONAL;
}

async function register(): Promise<boolean> {
  const id = projectId();
  if (!id) {
    if (__DEV__) console.warn('[push] No EAS project id in app.json (run `eas init`); push is off.');
    return false;
  }
  // Android only shows the permission prompt once a channel exists.
  await ensureChannels();
  if (!(await ensurePermission())) return false;

  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: id });
  // Logged before the server call, so a test push can be sent from https://expo.dev/notifications even
  // while the backend can't store tokens yet.
  if (__DEV__) console.log('[push] token', token);
  // Signed out while waiting for the token: don't tie this phone to the account that just left.
  if (getAccessToken() === null) return false;
  await api.post(ENDPOINTS.push.register, { token, platform: Platform.OS === 'ios' ? 'ios' : 'android' });
  registeredToken = token;
  if (__DEV__) console.log('[push] registered with the server');
  return true;
}

/**
 * Registers this device for the signed-in user. Calls made while one is running share it. Never
 * throws: false means not registered this time (no permission, offline, push not set up), and the
 * caller tries again later.
 */
export function registerForPush(): Promise<boolean> {
  if (!isPushSupported()) return Promise.resolve(false);
  inFlight ??= register()
    .catch((error) => {
      if (__DEV__) console.warn('[push] registration failed:', error);
      return false;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/** Resolves to undefined after `ms`, so a stalled step can't hold up logging out. */
const giveUpAfter = (ms: number) => new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), ms));

async function revokeCurrentToken(known: string | null) {
  // The token registered in this run, or else this phone's token asked fresh from Expo. The phone may
  // have been registered for this account in an earlier run (before a reload or restart) whose token
  // this run never learned, and that registration must not outlive the logout.
  let token = known;
  if (!token) {
    const id = projectId();
    if (!id) return;
    token = (await Notifications.getExpoPushTokenAsync({ projectId: id })).data;
  }
  await api.post(ENDPOINTS.push.revoke, { token }, { timeoutMs: REVOKE_TIMEOUT_MS });
}

/**
 * Stops pushes to this device for the signed-in account. Called while logging out, before the session
 * is dropped, since the server needs it to know whose token this is (it only deletes the caller's own
 * row, so revoking a token this account doesn't hold is harmless). Never throws and gives up after a few
 * seconds: a user must always be able to log out. If it fails, the server still moves the token when
 * this phone signs in as someone else, and drops it when Expo reports it dead.
 */
export async function revokePush() {
  const known = registeredToken;
  registeredToken = null;
  if (!isPushSupported()) return;
  try {
    await Promise.race([revokeCurrentToken(known), giveUpAfter(REVOKE_TIMEOUT_MS)]);
  } catch {
    // See above.
  }
}

/** Re-registers when the OS hands the app a new token (after a restore or a reinstall, for instance). */
export function subscribePushTokenChanges(onChange: () => void) {
  if (!isPushSupported()) return () => undefined;
  const subscription = Notifications.addPushTokenListener(onChange);
  return () => subscription.remove();
}

// Signed out, whether by logout or an expired session: forget the token, and clear this account's
// alerts from the tray so the next person to sign in doesn't see them.
subscribeSession(() => {
  if (getAccessToken() !== null || !isPushSupported()) return;
  registeredToken = null;
  Notifications.dismissAllNotificationsAsync().catch(() => undefined);
});
