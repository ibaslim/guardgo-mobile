import * as Location from 'expo-location';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Text } from '@/components/ui/text';
import { jobsErrorMessage } from '@/services/guard-jobs';
import { checkInToSlot, checkOutOfSlot } from '@/services/guard-shifts';
import { toast } from '@/services/toast';
import { formatCountdown, formatTime } from '@/utils/format';

const TABULAR = { fontVariant: ['tabular-nums' as const] };

/** Development only: coordinates typed by hand, used for the check-in instead of the phone's location. */
export type ManualPosition = { latitude: string; longitude: string };

/**
 * Counts down to a time once a second ("Shift starts in 12:05"); once it has passed, it says how long ago
 * in red ("Shift started 3:12 ago"), since the guard is late to act.
 */
function TimeTo({ at, before, after, side }: { at: Date; before: string; after: string; side: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const left = at.getTime() - now;
  const over = left <= 0;
  return (
    <View className="flex-row items-center justify-between gap-3" accessibilityLiveRegion="none">
      <Text variant="label" tone={over ? 'danger' : 'default'} style={TABULAR}>
        {over ? `${after} ${formatCountdown(-left)} ago` : `${before} ${formatCountdown(left)}`}
      </Text>
      <Text variant="small" tone="muted" style={TABULAR}>
        {side} {formatTime(at)}
      </Text>
    </View>
  );
}

type Question = { title: string; message: string };

export type ShiftActionBarProps = {
  /** The guard's step on their position: check in at the site, or check out at the end. */
  step: 'check_in' | 'check_out';
  slotId: string;
  start: Date | null;
  end: Date | null;
  siteName: string;
  /** Development only: sent instead of the phone's location on check-in. */
  manual: ManualPosition;
  /** The phone's bottom safe area, so the button clears the home indicator. */
  bottomInset: number;
  onDone: () => void;
};

/**
 * The guard's main move on the shift, pinned to the bottom of the screen with the time it is due: Check in
 * (counting down to the start) and later Check out (counting down to the end). Both ask first: check-in
 * records where the guard is, and check-out ends the shift for them.
 */
export function ShiftActionBar({ step, slotId, start, end, siteName, manual, bottomInset, onDone }: ShiftActionBarProps) {
  const [asking, setAsking] = useState<Question | null>(null);
  const checkingIn = step === 'check_in';
  const due = checkingIn ? start : end;

  // Worded when the button is pressed, since it depends on whether the time has passed yet.
  const ask = () => {
    const early = due !== null && due.getTime() > Date.now();
    setAsking(
      checkingIn
        ? {
            title: 'Check in at the site?',
            message: `Your location is checked against ${siteName || 'the site'}, so do this once you are there. The client then confirms you arrived.`,
          }
        : {
            title: 'Check out of this shift?',
            message:
              early && end
                ? `The shift runs until ${formatTime(end)}. Checking out now ends it for you early, and it can't be undone.`
                : "This records your check-out time and ends the shift for you. It can't be undone.",
          }
    );
  };

  const checkIn = async () => {
    try {
      if (__DEV__) {
        const latitude = Number(manual.latitude);
        const longitude = Number(manual.longitude);
        if (!manual.latitude.trim() || !manual.longitude.trim() || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
          toast.failure('Enter a valid latitude and longitude to check in.');
          return;
        }
        await checkInToSlot(slotId, { latitude, longitude });
      } else {
        const { granted } = await Location.requestForegroundPermissionsAsync();
        if (!granted) {
          toast.failure('Allow location in Settings to check in. It proves you are at the site.');
          return;
        }
        const { coords } = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
        await checkInToSlot(slotId, { latitude: coords.latitude, longitude: coords.longitude });
      }
      toast.success("You're checked in. Waiting for the client to confirm.");
      onDone();
    } catch (failure) {
      toast.failure(jobsErrorMessage(failure, "Couldn't check you in. Try again."));
    }
  };

  const checkOut = async () => {
    try {
      await checkOutOfSlot(slotId);
      toast.success('Checked out. Shift complete.');
      onDone();
    } catch (failure) {
      toast.failure(jobsErrorMessage(failure, "Couldn't check you out. Try again."));
    }
  };

  return (
    <View
      className="gap-3 rounded-t-2xl border-t border-border bg-surface px-4 pt-3"
      style={{ paddingBottom: bottomInset + 8, boxShadow: '0 -4px 16px rgba(15, 23, 42, 0.06)' }}>
      {due ? (
        checkingIn ? (
          <TimeTo at={due} before="Shift starts in" after="Shift started" side="Starts" />
        ) : (
          <TimeTo at={due} before="Shift ends in" after="Shift ended" side="Ends" />
        )
      ) : null}
      <Button title={checkingIn ? 'Check in' : 'Check out'} variant={checkingIn ? 'primary' : 'danger'} onPress={ask} />

      <ConfirmDialog
        visible={asking !== null}
        onClose={() => setAsking(null)}
        title={asking?.title ?? ''}
        message={asking?.message}
        confirmLabel={checkingIn ? 'Check in' : 'Check out'}
        tone={checkingIn ? 'primary' : 'danger'}
        onConfirm={checkingIn ? checkIn : checkOut}
      />
    </View>
  );
}
