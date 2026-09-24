/**
 * Tiny duration parser: "15m", "7d", "24h", "90s", "2w" → milliseconds.
 * Used to convert JWT expiry config into concrete dates for session rows.
 */
export function parseDurationToMs(input: string): number {
  const match = /^(\d+)\s*(ms|s|m|h|d|w)?$/.exec(input.trim());
  if (!match) throw new Error(`Invalid duration: "${input}"`);
  const value = parseInt(match[1], 10);
  const unit = match[2] ?? 'ms';
  const multipliers: Record<string, number> = {
    ms: 1,
    s: 1000,
    m: 60_000,
    h: 3_600_000,
    d: 86_400_000,
    w: 604_800_000,
  };
  return value * multipliers[unit];
}