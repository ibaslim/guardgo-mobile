import { Image } from 'expo-image';
import { Fragment, useState, type ReactNode } from 'react';
import { View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { ICONS } from '@/constants/icons';
import { guardPhoto } from '@/services/provider-guards';
import { SLOT_STATUS_LABELS, slotActivity } from '@/services/guard-shifts';
import type { ShiftSlot, SlotActivityTone } from '@/types/shift';
import { formatDate, formatTime } from '@/utils/format';

const PHOTO = 48;
const DOT = 10;
const TABULAR = { fontVariant: ['tabular-nums' as const] };

const TONES: Record<SlotActivityTone, { note: string; ink: string; dot: string }> = {
  danger: { note: 'bg-danger-soft', ink: 'text-danger-soft-content', dot: 'bg-badge-danger' },
  warning: { note: 'bg-warning-soft', ink: 'text-warning-soft-content', dot: 'bg-badge-warning' },
  active: { note: 'bg-primary-soft', ink: 'text-primary-soft-content', dot: 'bg-badge-primary' },
  neutral: { note: 'bg-surface-muted', ink: 'text-content-secondary', dot: 'bg-badge-secondary' },
};

const initialsOf = (name: string) =>
  name
    .trim()
    .split(/[\s._@-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join('');

/** The guard's round photo, their initials while it loads or fails, or an empty seat when no guard is named. */
function GuardPhoto({ guardId, name }: { guardId: string; name: string }) {
  const [failed, setFailed] = useState(false);
  const photo = guardId && !failed ? guardPhoto(guardId) : null;
  const initials = initialsOf(name);
  return (
    <View
      accessible={false}
      style={{ width: PHOTO, height: PHOTO, borderRadius: PHOTO / 2 }}
      className={`items-center justify-center overflow-hidden ${guardId ? 'bg-primary-soft' : 'border border-dashed border-border-strong'}`}>
      {guardId && initials ? (
        <Text variant="label" tone="inherit" className="text-primary-soft-content">
          {initials}
        </Text>
      ) : (
        <Icon icon={ICONS.user} size={20} tone="muted" />
      )}
      {photo ? (
        <Image
          source={{ uri: photo.uri, headers: photo.headers }}
          contentFit="cover"
          transition={150}
          onError={() => setFailed(true)}
          accessibilityIgnoresInvertColors
          style={{ position: 'absolute', width: PHOTO, height: PHOTO }}
        />
      ) : null}
    </View>
  );
}

type Step = { label: string; at: Date | null };

/**
 * A time on the shift's own day reads as "12:28"; one on another day (a night shift past midnight, a late
 * check-out) keeps its date so it isn't mistaken for the shift day.
 */
function clock(at: Date, shiftDay: string) {
  return formatDate(at) === shiftDay ? formatTime(at) : `${formatDate(at)}, ${formatTime(at)}`;
}

/** The guard's way through the shift, like a site sign-in sheet: each step with its time, or a hollow dot until it happens. */
function AttendanceSteps({ steps, shiftDay }: { steps: Step[]; shiftDay: string }) {
  return (
    <View className="px-4 pb-4 pt-1">
      {steps.map((step, index) => {
        const done = step.at !== null;
        const last = index === steps.length - 1;
        return (
          <Fragment key={step.label}>
            <View className="min-h-8 flex-row items-center gap-3" accessible accessibilityLabel={done ? `${step.label} ${clock(step.at!, shiftDay)}` : `${step.label}, not yet`}>
              <View className="w-4 items-center">
                <View
                  style={{ width: DOT, height: DOT, borderRadius: DOT / 2 }}
                  className={done ? 'bg-primary' : 'border-[1.5px] border-border-strong'}
                />
              </View>
              <Text variant="small" tone={done ? 'default' : 'muted'} className="min-w-0 flex-1">
                {step.label}
              </Text>
              <Text variant="small" tone={done ? 'secondary' : 'muted'} style={TABULAR}>
                {done ? clock(step.at!, shiftDay) : '—'}
              </Text>
            </View>
            {/* The rail between two dots: solid once the guard has reached the next step. */}
            {last ? null : (
              <View className="w-4 items-center" accessible={false}>
                <View className={`h-2 w-px ${steps[index + 1].at ? 'bg-primary' : 'bg-border-strong'}`} />
              </View>
            )}
          </Fragment>
        );
      })}
    </View>
  );
}

export type PositionCardProps = {
  slot: ShiftSlot;
  /** "Position 2", or "Your position" for a guard looking at their own. */
  title: string;
  /** The shift's day as `formatDate` writes it, so times on that day show without a date. */
  shiftDay: string;
  /** True when the signed-in guard works this position: the note speaks to them ("You checked in"). */
  own?: boolean;
  /** The guard's next step (check in, start, check out), at the foot of the card. */
  children?: ReactNode;
};

/**
 * One position on a shift: who is on it (photo and name), where it stands, what last happened in a
 * tinted note (red for a no-show, amber for a missed check-in, blue while the guard is on site), and the
 * guard's check-in, confirmation, start and check-out times. On the guard's own position the note says
 * what to do next and the button for it sits at the foot.
 */
export function PositionCard({ slot, title, shiftDay, own = false, children }: PositionCardProps) {
  const { summary, detail, tone } = slotActivity(slot, own);
  const look = TONES[slot.status === 'completed' || slot.completedAt ? 'neutral' : tone];
  const named = Boolean(slot.guardName || slot.guardId);
  const coverage = slot.coverageType === 'service_provider' ? 'Service provider' : slot.coverageType ? 'Direct guard' : '';
  const meta = [title, coverage, slot.isReplacement ? 'Replacement' : ''].filter(Boolean).join(' · ');

  const steps: Step[] = [
    { label: 'Checked in', at: slot.arrivedAt },
    { label: own ? 'Client confirmed' : 'Arrival confirmed', at: slot.confirmedAt },
    { label: 'Started', at: slot.startedAt },
    { label: 'Checked out', at: slot.completedAt },
  ];
  // Without a named guard, or when the position ended before anyone arrived, the note says it all.
  const showSteps = named && (steps.some((step) => step.at) || !['no_show_confirmed', 'unavailable', 'cancelled', 'replacement_required'].includes(slot.status));

  return (
    <View className="overflow-hidden rounded-xl border border-border bg-surface shadow-sm">
      <View className="flex-row items-center gap-3 px-4 pb-3 pt-4">
        <GuardPhoto guardId={slot.guardId} name={slot.guardName} />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text variant="body" numberOfLines={1} className="font-sans-medium" tone={named ? 'default' : 'secondary'}>
            {slot.guardName || (slot.guardId ? 'Guard assigned' : 'No guard yet')}
          </Text>
          <Text variant="caption" tone="muted" numberOfLines={1}>
            {meta}
          </Text>
        </View>
        <View className="flex-row items-center gap-1.5 self-start pt-1">
          <View style={{ width: 8, height: 8, borderRadius: 4 }} className={look.dot} accessible={false} />
          <Text variant="caption" tone="secondary">
            {SLOT_STATUS_LABELS[slot.status] ?? slot.status}
          </Text>
        </View>
      </View>

      <View className="px-4 pb-3">
        <View
          className={`gap-1 rounded-lg px-3 py-2 ${look.note}`}
          accessibilityRole={tone === 'danger' || tone === 'warning' ? 'alert' : undefined}>
          <Text variant="small" tone="inherit" className={look.ink}>
            {summary}
          </Text>
          {/* Once the steps list the times, the note doesn't repeat the latest one; it keeps no-show and report times. */}
          {detail && !(showSteps && steps.some((step) => step.at) && tone !== 'danger' && tone !== 'warning') ? (
            <Text variant="caption" tone="inherit" className={`${look.ink} opacity-80`} style={TABULAR}>
              {detail}
            </Text>
          ) : null}
        </View>
      </View>

      {showSteps ? (
        <>
          <View className="mx-4 h-px bg-border" accessible={false} />
          <AttendanceSteps steps={steps} shiftDay={shiftDay} />
        </>
      ) : null}

      {children ? <View className="gap-3 border-t border-border p-4">{children}</View> : null}
    </View>
  );
}
