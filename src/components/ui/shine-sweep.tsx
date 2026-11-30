import { useEffect, useState } from 'react';
import { View } from 'react-native';
import Animated, {
  Easing,
  Extrapolation,
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

// The tracking site's sweep: a 45° white band on a background 220% of the host's width,
// moving from background-position 130% to -160% with CSS `ease`.
// 40% slower than the web's 2.8s: 2800 / 0.6.
const SWEEP_MS = 4667;
const SWEEP_SCALE = 2.2;
const CSS_EASE = Easing.bezier(0.25, 0.1, 0.25, 1);
// Clear stops are clear white, not `transparent` (clear black), so the band's edges don't go grey.
const SWEEP_GRADIENT =
  'linear-gradient(45deg, rgba(255, 255, 255, 0) 40%, rgba(255, 255, 255, 0.85) 50%, rgba(255, 255, 255, 0) 70%)';

export type ShineSweepProps = {
  /** Scales the band's brightness: 1 on a filled primary surface, lower on a quiet one. */
  strength?: number;
};

/**
 * A light band that sweeps across its parent on a loop. Put it as the first child of a view with
 * `overflow-hidden` and a corner radius, so the band is clipped to the shape and the content draws over it.
 * Respects the system's reduce-motion setting.
 */
export function ShineSweep({ strength = 1 }: ShineSweepProps) {
  const reduceMotion = useReducedMotion();
  const [width, setWidth] = useState(0);
  const progress = useSharedValue(0);

  useEffect(() => {
    if (reduceMotion || width === 0) return;
    progress.set(0);
    progress.set(withRepeat(withTiming(1, { duration: SWEEP_MS, easing: CSS_EASE }), -1, false));
    return () => cancelAnimation(progress);
  }, [reduceMotion, width, progress]);

  const sweepStyle = useAnimatedStyle(() => {
    // A background-position of p puts the image at (width - imageWidth) * p.
    const position = 1.3 - progress.get() * 2.9;
    // Where the band's centre is across the host: 0 at the left edge, 1 at the right.
    const across = SWEEP_SCALE / 2 - (SWEEP_SCALE - 1) * position;
    return {
      // Faint as it comes in, brightest mid-way, faint again as it leaves.
      opacity: strength * interpolate(across, [0, 0.5, 1], [0.25, 1, 0.25], Extrapolation.CLAMP),
      transform: [{ translateX: width * (1 - SWEEP_SCALE) * position }],
    };
  });

  return (
    <View
      pointerEvents="none"
      accessible={false}
      style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      {width > 0 && !reduceMotion ? (
        <Animated.View
          style={[
            { position: 'absolute', top: 0, bottom: 0, left: 0, width: width * SWEEP_SCALE, backgroundImage: SWEEP_GRADIENT },
            sweepStyle,
          ]}
        />
      ) : null}
    </View>
  );
}
