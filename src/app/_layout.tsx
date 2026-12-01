import '../global.css';

import {
  IBMPlexSans_400Regular,
  IBMPlexSans_500Medium,
  IBMPlexSans_600SemiBold,
  IBMPlexSans_700Bold,
  useFonts,
} from '@expo-google-fonts/ibm-plex-sans';
import { Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { useUniwind } from 'uniwind';

import { ToastHost } from '@/components/ui/toast-host';
import { useNavigationTheme } from '@/hooks/use-navigation-theme';
import { usePushNotifications } from '@/hooks/use-push-notifications';
import { useRealtimeBridge } from '@/hooks/use-realtime-bridge';
import { ONBOARDING_AREAS, ONBOARDING_ROUTES, ROLE_AREA_NAMES } from '@/constants/roles';
import { HeaderBackButton } from '@/components/navigation/header-back-button';
import { useAwaitingApproval, useIsLoggedIn, useNeedsOnboarding, useOnboardingArea, useRoleArea } from '@/hooks/use-session';
import { restoreSession, startSessionMonitor } from '@/services/api';
import { loadServerConfig } from '@/services/server-config';
import { loadThemePreference } from '@/services/theme';

SplashScreen.preventAutoHideAsync();

// Screens shown when the session changes, with no swipe back since there is nothing to go back to.
/** Signed in: an instant swap. Login animates out first and the home screen builds itself in. */
const ENTER_APP = { animation: 'none', gestureEnabled: false } as const;
/** Signed out (logout, expired session): the login screen fades in. */
const SHOW_LOGIN = { animation: 'fade', animationDuration: 250, gestureEnabled: false } as const;

export default function RootLayout() {
  const { theme } = useUniwind();
  const navigationTheme = useNavigationTheme();
  const isLoggedIn = useIsLoggedIn();
  const area = useRoleArea();
  const needsOnboarding = useNeedsOnboarding();
  const onboardingArea = useOnboardingArea();
  const awaitingApproval = useAwaitingApproval();
  const [fontsLoaded, fontError] = useFonts({ IBMPlexSans_400Regular, IBMPlexSans_500Medium, IBMPlexSans_600SemiBold, IBMPlexSans_700Bold });
  const [settingsLoaded, setSettingsLoaded] = useState(false);

  // Apply the saved server and theme, and sign back in from the saved token, before any screen
  // renders or makes API requests. Signing in waits for the server address, which its refresh uses.
  useEffect(() => {
    Promise.all([loadServerConfig().then(restoreSession), loadThemePreference()]).finally(() => setSettingsLoaded(true));
  }, []);

  // Keep the session token fresh when the app returns from the background.
  useEffect(() => startSessionMonitor(), []);

  // Live updates from Pusher for the signed-in session: connect after sign-in, disconnect at sign-out.
  useRealtimeBridge(isLoggedIn);

  const ready = settingsLoaded && (fontsLoaded || fontError !== null);

  // Push notifications: register this device once past onboarding, and open the screen of a tapped push.
  usePushNotifications({
    register: isLoggedIn && !needsOnboarding,
    canOpen: ready && isLoggedIn && !needsOnboarding && !awaitingApproval && area !== null,
    signedOut: ready && !isLoggedIn,
    area,
  });

  useEffect(() => {
    if (ready) SplashScreen.hideAsync();
  }, [ready]);

  if (!ready) {
    return null;
  }

  return (
    // KeyboardProvider tracks the keyboard for FormScrollView (keeps focused fields above it).
    <KeyboardProvider>
      <ThemeProvider value={navigationTheme}>
        <StatusBar style={theme === 'dark' ? 'light' : 'dark'} />
        {/*
          When the session changes, the router moves to the first screen that is still allowed, in the
          order below: after login that is the user's role area, after logout the login screen.
        */}
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Protected guard={isLoggedIn}>
            {/* First, so a user who still has to onboard lands here instead of on their home screen. */}
            {ONBOARDING_AREAS.map((name) => (
              <Stack.Protected key={name} guard={onboardingArea === name}>
                <Stack.Screen name={ONBOARDING_ROUTES[name]} />
              </Stack.Protected>
            ))}
            {/* A user whose profile needs approval (a guard or service provider) waits here until an admin approves the profile. */}
            <Stack.Protected guard={awaitingApproval && !needsOnboarding}>
              <Stack.Screen name="under-review" options={ENTER_APP} />
            </Stack.Protected>
            {ROLE_AREA_NAMES.map((name) => (
              <Stack.Protected key={name} guard={area === name && !needsOnboarding && !awaitingApproval}>
                <Stack.Screen name={name} options={ENTER_APP} />
              </Stack.Protected>
            ))}
            {/* Signed in with a role the mobile app doesn't support. */}
            <Stack.Protected guard={area === null && !needsOnboarding}>
              <Stack.Screen name="index" options={ENTER_APP} />
            </Stack.Protected>
          </Stack.Protected>
          {/* Opened from an invite link, signed in or not. */}
          <Stack.Screen name="invite/[token]" />
          <Stack.Screen name="reset/[token]" />
          {/*
            Signed out (sign-in screen) or signed in (Account > Configurations). Closed while onboarding or
            waiting for approval: when the current screen goes away, the router falls back to the allowed
            route with the shortest name, and 'server-config' would beat 'guard-onboarding' and
            'provider-onboarding', leaving the user on this screen with nothing to go back to.
          */}
          <Stack.Protected guard={!isLoggedIn || (!needsOnboarding && !awaitingApproval)}>
            <Stack.Screen
              name="server-config"
              options={{ headerShown: true, title: 'IP Config', headerTitleStyle: { fontFamily: 'IBMPlexSans_600SemiBold' } }}
            />
          </Stack.Protected>
          <Stack.Protected guard={!isLoggedIn}>
            <Stack.Screen name="login" options={SHOW_LOGIN} />
            <Stack.Screen name="verify-email" />
            {/* Opened by the email confirmation page with the link's result. Signed out only: once it signs the user in, it closes like the sign-in screen. */}
            <Stack.Screen name="welcome/[status]" />
            <Stack.Screen name="account-blocked" />
            <Stack.Screen name="register"/>
            <Stack.Screen name="forgot-password" />
          </Stack.Protected>
          {/* A section of the profile, opened from the Account screen. It has no header bar: its heading carries the back chevron. */}
          <Stack.Protected guard={isLoggedIn && !needsOnboarding && !awaitingApproval}>
            <Stack.Screen name="edit-profile/[step]" options={{ headerShown: false }} />
            {/* A service provider reviewing a guard who is waiting for approval. It has its own heading with the back chevron. */}
            <Stack.Screen name="review-guard/[id]" options={{ headerShown: false }} />
            {/* A service provider's guard seeing the work area and availability the provider set for them, read only. */}
            <Stack.Screen name="assigned-schedule" options={{ headerShown: false }} />
            {/* One job request, read only. Opened from a request list; it has its own heading with the back chevron. */}
            <Stack.Screen name="request/[id]" options={{ headerShown: false }} />
            {/* One job offered to a guard, with its answers. It has its own heading with the back chevron. */}
            <Stack.Screen name="job/[id]" options={{ headerShown: false }} />
            {/* One shift of a guard's schedule, opened from the Shifts calendar. It has its own heading with the back chevron. */}
            <Stack.Screen name="shift/[id]" options={{ headerShown: false }} />
            {/* Creating a job request, or editing a draft. It has its own heading with the back chevron. */}
            <Stack.Screen name="request-form" options={{ headerShown: false }} />
            {/* A client planning how a live request repeats as shifts. It has its own heading with the back chevron. */}
            <Stack.Screen name="request-schedule/[id]" options={{ headerShown: false }} />
          </Stack.Protected>
          {/*
            Development-only preview. It is only available once signed in and past onboarding: when the
            current screen goes away, the router falls back to the first allowed route with the shortest
            name, and 'form-preview' would beat 'guard-onboarding' and send guards here.
          */}
          <Stack.Protected guard={__DEV__ && isLoggedIn && !needsOnboarding && !awaitingApproval}>
            <Stack.Screen
              name="form-preview"
              options={{
                headerShown: true,
                title: 'Form components',
                headerTitleStyle: { fontFamily: 'IBMPlexSans_600SemiBold' },
                headerLeft: () => <HeaderBackButton />,
              }}
            />
          </Stack.Protected>
        </Stack>
        <ToastHost />
      </ThemeProvider>
    </KeyboardProvider>
  );
}
