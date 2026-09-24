import { RetryAborted, computeBackoffDelay, isTransientError, withRetry } from './retry';

describe('retry utility (exponential backoff + jitter)', () => {
  describe('computeBackoffDelay', () => {
    it('grows exponentially per attempt', () => {
      // jitterRatio 0 → deterministic delays
      expect(computeBackoffDelay(1, 200, 5000, 0)).toBe(200);
      expect(computeBackoffDelay(2, 200, 5000, 0)).toBe(400);
      expect(computeBackoffDelay(3, 200, 5000, 0)).toBe(800);
    });

    it('caps at maxDelayMs', () => {
      expect(computeBackoffDelay(10, 200, 1000, 0)).toBe(1000);
    });

    it('applies jitter within the configured ratio', () => {
      for (let i = 0; i < 200; i++) {
        const delay = computeBackoffDelay(2, 200, 5000, 0.5);
        // exponential(base=200, attempt=2) = 400 → allowed window = 400*0.5 .. 400*1.5
        expect(delay).toBeGreaterThanOrEqual(200);
        expect(delay).toBeLessThanOrEqual(600);
      }
    });
  });

  describe('withRetry', () => {
    it('returns the result on the first attempt (no wasted latency)', async () => {
      const fn = jest.fn().mockResolvedValue('ok');
      await expect(withRetry(fn, { isRetryable: () => true })).resolves.toBe('ok');
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('retries transient failures and succeeds', async () => {
      const fn = jest
        .fn()
        .mockRejectedValueOnce(Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' }))
        .mockRejectedValueOnce(Object.assign(new Error('Service Unavailable'), { status: 503 }))
        .mockResolvedValue('recovered');
      const onRetry = jest.fn();
      await expect(
        withRetry(fn, { maxAttempts: 4, baseDelayMs: 1, isRetryable: isTransientError, onRetry }),
      ).resolves.toBe('recovered');
      expect(fn).toHaveBeenCalledTimes(3);
      expect(onRetry).toHaveBeenCalledTimes(2);
    });

    it('aborts after maxAttempts and reports the cause', async () => {
      const error = new Error('persistent 503');
      const fn = jest.fn().mockRejectedValue(error);
      await expect(
        withRetry(fn, { maxAttempts: 3, baseDelayMs: 1, isRetryable: () => true }),
      ).rejects.toMatchObject({ name: 'RetryAborted', attempts: 3, cause: error });
      expect(fn).toHaveBeenCalledTimes(3);
    });

    it('never retries non-retryable errors (4xx etc.)', async () => {
      const fn = jest.fn().mockRejectedValue(new Error('400 Bad Request'));
      // First run: aborts after the 1st attempt (non-retryable), no retries.
      await expect(
        withRetry(fn, { maxAttempts: 5, baseDelayMs: 1, isRetryable: isTransientError }),
      ).rejects.toMatchObject({ name: 'RetryAborted', attempts: 1 });
      // Second independent run behaves the same → exactly 2 invocations total.
      await expect(
        withRetry(fn, { maxAttempts: 5, baseDelayMs: 1, isRetryable: isTransientError }),
      ).rejects.toMatchObject({ name: 'RetryAborted', attempts: 1 });
      expect(fn).toHaveBeenCalledTimes(2);
    });
  });

  describe('isTransientError', () => {
    it.each([
      ['ETIMEDOUT', true],
      ['ECONNREFUSED', true],
      ['ECONNRESET', true],
      ['EAI_AGAIN', true],
      ['EPIPE', true],
      ['40P01', true], // postgres deadlock
      ['40001', true], // postgres serialization failure
      ['23505', false], // unique violation → NOT transient
      ['ENOENT', false],
    ])('classifies code "%s" as transient=%p', (code, transient) => {
      expect(isTransientError({ code })).toBe(transient);
    });

    it('treats 429 and 5xx as transient', () => {
      expect(isTransientError({ status: 429 })).toBe(true);
      expect(isTransientError({ status: 502 })).toBe(true);
      expect(isTransientError({ status: 503 })).toBe(true);
      expect(isTransientError({ status: 504 })).toBe(true);
      expect(isTransientError({ status: 400 })).toBe(false);
      expect(isTransientError({ status: 401 })).toBe(false);
      expect(isTransientError({ status: 403 })).toBe(false);
      expect(isTransientError({ status: 404 })).toBe(false);
    });

    it('never treats RetryAborted itself as retryable', () => {
      expect(isTransientError(new RetryAborted(new Error('x'), 3))).toBe(false);
    });
  });
});