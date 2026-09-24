export interface JwtPayload {
  sub: string;
  email?: string;
  role?: string;
  /** refresh-token row id (used to look up + rotate the session). */
  jti?: string;
  type: 'access' | 'refresh';
  iat: number;
  exp: number;
}