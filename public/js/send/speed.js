/*
 * Purpose: the upload speed and time left shown to the sender: a moving average over the last few seconds, and the time left from it.
 * Added: v1.3.0
 * Notes: pure, with the clock passed in, so it is tested alone. The average is bytes seen in the window divided by the window (or by the
 *   time since the first byte while the window is not full yet, never less than one second), so one fast chunk does not make the number jump.
 */
export function createSpeedMeter(windowMs = 5000) {
  let samples = []; // [time in ms, bytes]
  const trim = (now) => {
    samples = samples.filter(([at]) => now - at <= windowMs);
  };
  return {
    add(bytes, now) {
      if (bytes > 0) samples.push([now, bytes]);
      trim(now);
    },
    /** Bytes per second over the window. */
    speed(now) {
      trim(now);
      if (samples.length === 0) return 0;
      const total = samples.reduce((sum, [, b]) => sum + b, 0);
      const span = Math.min(windowMs, Math.max(1000, now - samples[0][0]));
      return total / (span / 1000);
    },
    reset() {
      samples = [];
    },
  };
}

/** Seconds left at this speed, or null when the speed is not known. */
export const etaSeconds = (remainingBytes, speed) => (speed > 0 && remainingBytes >= 0 ? Math.ceil(remainingBytes / speed) : null);
