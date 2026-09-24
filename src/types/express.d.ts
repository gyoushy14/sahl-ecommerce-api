/**
 * Global augmentation: NestJS records the raw request body when the app is
 * created with `{ rawBody: true }` (see main.ts). Express's own types don't
 * know about it, so we teach them here.
 */
declare namespace Express {
  interface Request {
    rawBody?: Buffer;
  }
}