import { SetMetadata } from '@nestjs/common';

export const BARE_RESPONSE_KEY = 'bareResponse';

/**
 * Skips the global { success, data } response wrapper for a handler
 * (used by /health and the raw Express routes, which manage their own bodies).
 */
export const BareResponse = () => SetMetadata(BARE_RESPONSE_KEY, true);