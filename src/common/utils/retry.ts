/**
 * Retry utility with exponential backoff and jitter.
 *
 * Policies:
 *  - Bounded: never retries indefinitely (maxAttempts).
 *  - Exponential backoff: delay ≈ base * 2^attempt.
 *  - Jitter: randomizes the delay so a fleet of clients that failed together
 *    don't retry together ("thundering herd").
 *  - Only retries errors the caller explicitly classifies as transient:
 *    timeouts, connection failures, 429/5xx, deadlocks — never 4xx client errors.
 */

export interface RetryOptions {
  /** Total number of attempts, including the first one. Default 3. */
  maxAttempts?: number;
  /** Base delay in ms for the first retry. Default 200. */
  baseDelayMs?: number;
  /** Upper bound for the delay in ms (prevents unbounded sleeps). Default 5000. */
  maxDelayMs?: number;
  /** Randomization factor 0..1 applied on top of the computed delay. Default 0.5. */
  jitterRatio?: number;
  /** Decides whether `err` is transient and therefore retryable. Required. */
  isRetryable: (err: unknown) => boolean;
  /** Called before each retry with attempt info (useful for logs/tests). */
  onRetry?: (info: { attempt: number; delayMs: number; error: unknown }) => void;
}

export class RetryAborted extends Error {
  constructor(
    public readonly cause: unknown,
    public readonly attempts: number,
  ) {
    super(`Operation failed after ${attempts} attempt(s): ${(cause as Error)?.message ?? cause}`);
    this.name = 'RetryAborted';
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** delay ≈ min(base * 2^(attempt-1), maxDelay) * (1 + jitter) */
export function computeBackoffDelay(
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number,
  jitterRatio: number,
): number {
  const exponential = baseDelayMs * 2 ** (attempt - 1);
  const capped = Math.min(exponential, maxDelayMs);
  const jitter = 1 + (Math.random() * 2 - 1) * jitterRatio;
  return Math.max(0, Math.round(capped * jitter));
}

export async function withRetry<T>(fn: () => Promise<T>, options: RetryOptions): Promise<T> {
  const maxAttempts = options.maxAttempts ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 200;
  const maxDelayMs = options.maxDelayMs ?? 5000;
  const jitterRatio = options.jitterRatio ?? 0.5;

  // Attempt 1 runs immediately (akam: a successful first attempt costs zero latency).
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= maxAttempts || !options.isRetryable(err)) {
        throw new RetryAborted(err, attempt);
      }
      const delayMs = computeBackoffDelay(attempt, baseDelayMs, maxDelayMs, jitterRatio);
      options.onRetry?.({ attempt, delayMs, error: err });
      await sleep(delayMs);
    }
  }
  /* istanbul ignore next -- unreachable, keeps TS happy */
  throw new Error('unreachable');
}

/**
 * Common transient errors worth retrying at the infrastructure level:
 * timeouts, connection resets/refusals, 429, 5xx, DB deadlocks.
 */
export function isTransientError(err: unknown): boolean {
  if (err instanceof RetryAborted) return false;
  if (err && typeof err === 'object') {
    const e = err as { code?: string; status?: number; name?: string };
    if (e.name === 'TimeoutError') return true;
    if (e.name?.includes('AbortError')) return true;
    if (typeof e.code === 'string') {
      return [
        'ETIMEDOUT',
        'ECONNREFUSED',
        'ECONNRESET',
        'EAI_AGAIN',
        'EPIPE',
        '40P01', // postgres deadlock
        '40001', // postgres serialization failure
      ].includes(e.code);
    }
    if (typeof e.status === 'number') {
      return e.status === 429 || (e.status >= 500 && e.status < 600);
    }
  }
  return false;
}