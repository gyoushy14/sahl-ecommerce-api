/**
 * Cursor (keyset) pagination helpers.
 *
 * A cursor encodes the LAST item seen: { createdAt, id }.
 * The next page is fetched with a keyset predicate instead of OFFSET, so the
 * database never has to scan-and-discard skipped rows:
 *
 *   WHERE (created_at < :createdAt) OR (created_at = :createdAt AND id < :id)
 *   ORDER BY created_at DESC, id DESC
 *   LIMIT :limit + 1            -- fetch one extra to learn "has more"
 *
 * This is stable under INSERTs between page requests (offset pagination
 * duplicates/skips rows in that scenario).
 */
import { createHash } from 'crypto';

export interface CursorPayload {
  createdAt: string; // ISO timestamp
  id: string;
}

export interface CursorPage<T> {
  items: T[];
  meta: {
    nextCursor: string | null;
    hasMore: boolean;
    limit: number;
  };
}

export function encodeCursor(payload: CursorPayload): string {
  const json = JSON.stringify(payload);
  return Buffer.from(json, 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): CursorPayload {
  try {
    const json = Buffer.from(cursor, 'base64url').toString('utf8');
    const parsed = JSON.parse(json) as CursorPayload;
    if (typeof parsed.createdAt !== 'string' || typeof parsed.id !== 'string') {
      throw new Error('malformed cursor');
    }
    return parsed;
  } catch {
    throw new Error('Invalid cursor');
  }
}

/** Stable hash fingerprint so malformed/tampered cursors can be rejected up-front. */
export function cursorFingerprint(cursor: string): string {
  return createHash('sha256').update(cursor).digest('hex').slice(0, 12);
}