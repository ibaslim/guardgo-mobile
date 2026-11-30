import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { EditHeading } from '@/components/account/edit-step-shell';
import { RosterSection } from '@/components/shifts/roster-section';
import { ShiftCountdown } from '@/components/shifts/shift-countdown';
import { SiteCard } from '@/components/shifts/site-card';
import { ShiftActionBar, type ManualPosition } from '@/components/shifts/shift-action-bar';
import { PositionCard } from '@/components/shifts/position-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FormScrollView } from '@/components/ui/form-scroll-view';
import { InfoCard } from '@/components/ui/info-card';
import { Screen } from '@/components/ui/screen';
import { Text } from '@/components/ui/text';
import { TextField } from '@/components/ui/text-field';
import { useRealtimeRefresh, useScreenFocused } from '@/hooks/use-realtime';
import { useRequestSite } from '@/hooks/use-request-site';
import { useRoleArea } from '@/hooks/use-session';
import { getGuardShift, SHIFT_STATUS_LABELS, shiftHours, shiftTone, slotStep, startSlot } from '@/services/guard-shifts';
import type { GuardShiftDetail, ShiftSlot, ShiftTone } from '@/types/shift';
import type { BadgeKind } from '@/types/ui';
import { dateFromKey } from '@/utils/calendar';
import { formatDate, formatTime } from '@/utils/format';
import { jobsErrorMessage } from '@/services/guard-jobs';
import { toast } from '@/services/toast';

const BADGE: Record<ShiftTone, BadgeKind> = {
  primary: 'primary',
  success: 'success',
  warning: 'warning',
  danger: 'danger',
  neutral: 'secondary',
};

/**
 * The guard's step on one position that stays in its card: once checked in, the countdown to the start,
 * then Start shift when the client has confirmed. Check in and Check out are pinned to the bottom of the
 * screen instead (`ShiftActionBar`).
 */
function SlotActions({ slot, start, onDone }: { slot: ShiftSlot; start: Date | null; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const step = slotStep(slot);

  // The card's note already says the client has to confirm; only the countdown to the start is left to show.
  if (step === 'wait_for_client') return <ShiftCountdown start={start} canStart={false} />;
  if (step !== 'start') return null;

  const run = async () => {
    setBusy(true);
    try {
      await startSlot(slot.id);
      toast.success('Shift started.');
      onDone();
    } catch (failure) {
      toast.failure(jobsErrorMessage(failure, "Couldn't update this shift. Try again."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View className="gap-3">
      <ShiftCountdown start={start} canStart />
      <Button title="Start shift" loading={busy} onPress={run} />
    </View>
  );
}

/** One shift the guard works: when and where it is, how many guards it has, and how each position is going. */
export default function ShiftScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [detail, setDetail] = useState<GuardShiftDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // The request holds the site's address and position; the shift only has its name.
  const request = useRequestSite(detail?.shift.requestId);
  // A guard works the shift (check in, start, check out); a service provider rosters its guards onto it.
  const role = useRoleArea();
  const isGuard = role === 'guard';

  useEffect(() => {
    let active = true;
    getGuardShift(id)
      .then((loaded) => {
        if (!active) return;
        setDetail(loaded);
        setFailed(false);
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [id, attempt]);

  // Development only: the check-in sends these instead of the phone's location. Start from the site's own position.
  const [typed, setTyped] = useState<Partial<ManualPosition>>({});
  const manual: ManualPosition = {
    latitude: typed.latitude ?? (request?.site.latitude || detail?.shift.siteLatitude) ?? '',
    longitude: typed.longitude ?? (request?.site.longitude || detail?.shift.siteLongitude) ?? '',
  };
  const setManual = (change: Partial<ManualPosition>) => setTyped((current) => ({ ...current, ...change }));

  const reload = useCallback(() => setAttempt((count) => count + 1), []);
  const focused = useScreenFocused();
  useRealtimeRefresh(reload, { sources: ['requests'], active: focused });

  const shift = detail?.shift;
  const tone = shift ? shiftTone(shift) : 'neutral';
  const date = shift?.dateLocal
    ? dateFromKey(shift.dateLocal).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
    : '';
  const hours = shift ? Math.round(shiftHours(shift) * 10) / 10 : 0;
  const insets = useSafeAreaInsets();
  // The guard's position to check in to or out of: that button is pinned to the bottom of the screen.
  // Checking out comes first, so a guard on duty is never shown the next position's check-in instead.
  const pinned = isGuard
    ? (['check_out', 'check_in'] as const)
        .map((step) => ({ step, slot: detail?.slots.find((slot) => slotStep(slot) === step) }))
        .find((entry) => entry.slot)
    : undefined;

  // Each position's card. On the guard's own, the step that stays in the card (start) sits at its foot.
  const positions =
    shift && detail ? (
      detail.slots.length > 0 ? (
        detail.slots.map((slot) => {
          // Check in and check out live in the pinned footer; the card keeps the wait and Start shift.
          const step = isGuard ? slotStep(slot) : 'none';
          const devCoords = __DEV__ && step === 'check_in' && pinned?.slot?.id === slot.id;
          const inCard = step === 'wait_for_client' || step === 'start' || devCoords;
          return (
            <PositionCard
              key={slot.id}
              slot={slot}
              own={isGuard}
              title={detail.slots.length > 1 || !isGuard ? `Position ${slot.number}` : 'Your position'}
              shiftDay={shift.start ? formatDate(shift.start) : ''}>
              {!inCard ? null : (
                <>
                  {devCoords ? (
                    <View className="gap-3 rounded-lg border border-dashed border-warning p-3">
                      <Text variant="caption" tone="muted">
                        Development only: check-in sends these coordinates instead of the phone&apos;s location.
                      </Text>
                      <TextField
                        label="Latitude"
                        value={manual.latitude}
                        onChangeText={(latitude) => setManual({ latitude })}
                        keyboardType="numbers-and-punctuation"
                      />
                      <TextField
                        label="Longitude"
                        value={manual.longitude}
                        onChangeText={(longitude) => setManual({ longitude })}
                        keyboardType="numbers-and-punctuation"
                      />
                    </View>
                  ) : null}
                  <SlotActions slot={slot} start={shift.start} onDone={reload} />
                </>
              )}
            </PositionCard>
          );
        })
      ) : (
        <View className="rounded-xl border border-dashed border-border-strong p-4">
          <Text tone="secondary">{isGuard ? 'No positions on this shift are assigned to you yet.' : 'No guards are on this shift yet.'}</Text>
        </View>
      )
    ) : null;

  return (
    // The pinned footer clears the home indicator itself, so the screen leaves the bottom edge to it.
    <Screen edges={pinned ? ['top'] : ['top', 'bottom']}>
      <EditHeading title={shift?.title ?? 'Shift'} />
      {failed && !detail ? (
        <View className="flex-1 items-center justify-center gap-4 px-6">
          <Text variant="heading" className="text-center">
            Could not load this shift
          </Text>
          <Text tone="secondary" className="text-center">
            Check your connection and try again.
          </Text>
          <Button title="Try again" variant="secondary" onPress={reload} />
        </View>
      ) : shift && detail ? (
        <FormScrollView contentContainerStyle={{ padding: 20, paddingBottom: 40, gap: 16 }}>
          <Card>
            <View className="gap-2 p-4">
              <View className="flex-row items-start justify-between gap-3">
                <Text variant="heading" numberOfLines={3} className="min-w-0 flex-1">
                  {shift.title}
                </Text>
                <Badge label={SHIFT_STATUS_LABELS[shift.status] ?? shift.status} kind={BADGE[tone]} />
              </View>
              <Text tone="secondary">{shift.siteName}</Text>
              {date ? (
                <Text variant="label" className="font-sans-semibold">
                  {date}
                </Text>
              ) : null}
            </View>
          </Card>

          {/* A guard opens the shift to act on it, so their position and its button come first; others read the facts first. */}
          {isGuard ? positions : null}

          <InfoCard
            title="Shift"
            rows={[
              { label: 'Starts', value: shift.start ? formatTime(shift.start) : '' },
              { label: 'Ends', value: shift.end ? formatTime(shift.end) : '' },
              { label: 'Length', value: hours ? `${hours} ${hours === 1 ? 'hour' : 'hours'}` : '' },
              {
                label: 'Guards',
                value: shift.required ? `${shift.staffed} of ${shift.required} on this shift` : '',
              },
            ]}
          />

          {request ? <SiteCard site={request.site} name={shift.siteName} /> : null}

          {isGuard ? null : positions}

          {role === 'provider' ? <RosterSection shift={shift} slots={detail.slots} onSaved={reload} /> : null}

          {shift.requestId ? (
            <Button
              title="View request details"
              variant="secondary"
              onPress={() => router.push({ pathname: '/request/[id]', params: { id: shift.requestId } })}
            />
          ) : null}
        </FormScrollView>
      ) : (
        <View className="flex-1 items-center justify-center gap-3" accessibilityLiveRegion="polite">
          <ActivityIndicator colorClassName="accent-primary" />
          <Text tone="muted">Loading…</Text>
        </View>
      )}
      {shift && pinned?.slot ? (
        <ShiftActionBar
          key={`${pinned.step}-${pinned.slot.id}`}
          step={pinned.step}
          slotId={pinned.slot.id}
          start={shift.start}
          end={shift.end}
          siteName={shift.siteName}
          manual={manual}
          bottomInset={insets.bottom}
          onDone={reload}
        />
      ) : null}
    </Screen>
  );
}
