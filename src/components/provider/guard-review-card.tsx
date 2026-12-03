import { Pressable, View } from 'react-native';

import { Badge } from '@/components/ui/badge';
import { Text } from '@/components/ui/text';

export type GuardReviewCardProps = {
  /** The guard's name, or their email while they have no name yet. */
  title: string;
  /** The email under the name. Leave out when the title already is the email. */
  email?: string;
  onDetails: () => void;
  /** Opens the guard at the fields the provider must fill in (work area and availability) before approving. */
  onConfigure: () => void;
};

/**
 * A guard waiting for approval: who they are on top, and a footer split in two, Details on the left
 * and Configure on the right. The footer's actions are flat and share the full width, divided by one line.
 */
export function GuardReviewCard({ title, email, onDetails, onConfigure }: GuardReviewCardProps) {
  return (
    <View className="overflow-hidden rounded-xl border border-border bg-surface shadow-sm">
      <View className="flex-row items-center gap-3 px-4 py-3.5">
        <View className="min-w-0 flex-1 gap-0.5">
          <Text variant="label" className="font-sans-semibold" numberOfLines={1}>
            {title}
          </Text>
          {email ? (
            <Text variant="small" tone="muted" numberOfLines={1}>
              {email}
            </Text>
          ) : null}
        </View>
        <Badge label="In review" kind="warning" />
      </View>

      <View className="flex-row border-t border-border">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Details for ${title}`}
          onPress={onDetails}
          className="h-10 flex-1 items-center justify-center active:bg-surface-muted">
          <Text variant="label" tone="secondary">
            Details
          </Text>
        </Pressable>

        <View className="w-px bg-border" accessible={false} />

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Configure ${title}`}
          accessibilityHint="Set their work area and availability"
          onPress={onConfigure}
          className="h-10 flex-1 items-center justify-center active:bg-primary-soft">
          <Text variant="label" tone="inherit" className="font-sans-semibold text-primary">
            Configure
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
