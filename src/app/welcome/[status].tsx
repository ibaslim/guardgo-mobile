import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Screen } from '@/components/ui/screen';
import { Text } from '@/components/ui/text';
import { signInAfterVerification } from '@/services/auth';

const RESULTS = {
  verified: { title: 'Email confirmed', message: 'Sign in to continue setting up your account.' },
  expired: {
    title: 'Confirmation link expired',
    message: 'Sign in to get a new confirmation email, then tap the link in it.',
  },
  invalid: {
    title: 'Confirmation link not valid',
    message: 'It may have been used already. Sign in: if your email still needs confirming, you can get a new link.',
  },
} as const;

type Result = keyof typeof RESULTS;

/**
 * Opened by `guardgomobile://welcome/<verified|expired|invalid>`, where the email confirmation page sends a
 * phone once it has checked the link. Right after a confirmed email the app signs the user in with the
 * details from registering, when it still has them; otherwise it says what happened and leads to sign in.
 */
export default function EmailConfirmedScreen() {
  const { status } = useLocalSearchParams<{ status: string }>();
  const result: Result = status in RESULTS ? (status as Result) : 'invalid';
  // Signing in on its own: only after a confirmed email, and only until it fails once.
  const [signingIn, setSigningIn] = useState(result === 'verified');

  useEffect(() => {
    if (result !== 'verified') return;
    let cancelled = false;
    // On success the root layout switches to the user's area (onboarding for a new account).
    signInAfterVerification()
      .then((signedIn) => !signedIn && !cancelled && setSigningIn(false))
      .catch(() => !cancelled && setSigningIn(false));
    return () => {
      cancelled = true;
    };
  }, [result]);

  if (signingIn) {
    return (
      <Screen>
        <View className="flex-1 items-center justify-center gap-3" accessibilityLiveRegion="polite">
          <ActivityIndicator colorClassName="accent-primary" />
          <Text tone="secondary">Email confirmed. Signing you in…</Text>
        </View>
      </Screen>
    );
  }

  const { title, message } = RESULTS[result];
  return (
    <Screen>
      <View className="flex-1 justify-center gap-6 p-6">
        <View className="gap-1.5">
          <Text variant="title" accessibilityRole="header">
            {title}
          </Text>
          <Text tone="secondary">{message}</Text>
        </View>
        <Button title="Go to sign in" size="lg" onPress={() => router.replace('/login')} />
      </View>
    </Screen>
  );
}
