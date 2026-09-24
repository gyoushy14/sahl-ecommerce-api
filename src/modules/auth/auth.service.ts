import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { createHash } from 'crypto';
import * as argon2 from 'argon2';
import {
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService, type JwtSignOptions } from '@nestjs/jwt';
import { Repository, Raw } from 'typeorm';
import { parseDurationToMs } from '../../common/utils/parse-duration';
import { RefreshToken } from '../users/entities/refresh-token.entity';
import { User } from '../users/entities/user.entity';
import { USERS_REPOSITORY, UsersRepository } from '../users/repositories/users-repository.interface';
import { toPublicUser, UsersService } from '../users/users.service';
import { LoginDto, RegisterDto } from './dto/auth.dto';
import { Inject } from '@nestjs/common';

export interface DeviceMetadata {
  userAgent?: string | null;
  ip?: string | null;
}

export interface AuthResult {
  accessToken: string;
  refreshToken: string;
  /** ISO timestamp when the access token expires (client schedules refresh). */
  accessTokenExpiresAt: string;
  user: ReturnType<typeof toPublicUser>;
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * Authentication service.
 *
 * Responsibilities (SRP):
 *  - verify credentials (who are you?)
 *  - issue short-lived access tokens + rotating refresh tokens
 *  - persist sessions server-side so they can be revoked
 *
 * Token rotation: every refresh invalidates the previous session row and links
 * it to the new one (see docs/authentication.md). A stolen, replayed refresh
 * token is detected because the session it belongs to is already rotated.
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly usersService: UsersService,
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @InjectRepository(RefreshToken) private readonly refreshTokens: Repository<RefreshToken>,
  ) {}

  async register(dto: RegisterDto, meta: DeviceMetadata): Promise<AuthResult> {
    const user = await this.usersService.createUser(dto);
    return this.issueTokenPair(user, meta);
  }

  async login(dto: LoginDto, meta: DeviceMetadata): Promise<AuthResult> {
    const user = await this.users.findByEmailWithPassword(dto.email);
    // Same message for "unknown email" and "wrong password" → no user enumeration.
    if (!user) throw new UnauthorizedException('Invalid credentials');
    const passwordMatches = await argon2.verify(user.passwordHash, dto.password);
    if (!passwordMatches) throw new UnauthorizedException('Invalid credentials');
    if (!user.isActive) throw new UnauthorizedException('Account is disabled');

    return this.issueTokenPair(user, meta);
  }

  /**
   * Refresh-token rotation.
   * Called after JwtRefreshGuard verified the token signature (payload.jti =
   * session row id). We still verify the session row server-side so revoked
   * sessions can never be reused, even if their JWT is not expired.
   */
  async refresh(payload: { sub: string; jti: string }, meta: DeviceMetadata): Promise<AuthResult> {
    const session = await this.refreshTokens.findOne({ where: { id: payload.jti } });
    if (!session || session.revokedAt !== null || session.expiresAt < new Date()) {
      throw new UnauthorizedException('Refresh token is invalid or has been revoked');
    }

    const user = await this.users.findById(session.userId);
    if (!user || !user.isActive) throw new UnauthorizedException('Account is disabled');

    // Rotate: revoke the old session, link it to its successor.
    const newSessionId = randomUUID();
    await this.refreshTokens.update(session.id, {
      revokedAt: new Date(),
      replacedByTokenId: newSessionId,
    });

    return this.issueTokenPair(user, meta, newSessionId);
  }

  /** Revoke one session (logout). Idempotent: already-revoked → still 200. */
  async logout(refreshToken: string): Promise<void> {
    const tokenHash = sha256Hex(refreshToken);
    const session = await this.refreshTokens.findOne({ where: { tokenHash } });
    if (session && session.revokedAt === null) {
      await this.refreshTokens.update(session.id, { revokedAt: new Date() });
    }
  }

  /** Revoke every session of a user ("log out everywhere"). */
  async revokeAllSessions(userId: string): Promise<void> {
    await this.refreshTokens.update(
      { userId, revokedAt: Raw((alias) => `${alias} IS NULL`) },
      { revokedAt: new Date() },
    );
  }

  // ── internals ────────────────────────────────────────────────────────────

  private async issueTokenPair(
    user: User,
    meta: DeviceMetadata,
    preassignedJti?: string,
  ): Promise<AuthResult> {
    const cfg = this.configService.getOrThrow('jwt') as {
      accessSecret: string;
      accessExpiresIn: string;
      refreshSecret: string;
      refreshExpiresIn: string;
    };
    const jti = preassignedJti ?? randomUUID();

    const accessPayload = { sub: user.id, email: user.email, role: user.role, type: 'access' as const };
    const refreshPayload = { sub: user.id, jti, type: 'refresh' as const };

    const accessToken = await this.jwtService.signAsync(accessPayload, {
      secret: cfg.accessSecret,
      expiresIn: cfg.accessExpiresIn as JwtSignOptions['expiresIn'],
    });
    const refreshToken = await this.jwtService.signAsync(refreshPayload, {
      secret: cfg.refreshSecret,
      expiresIn: cfg.refreshExpiresIn as JwtSignOptions['expiresIn'],
    });

    // Persist ONLY a hash of the refresh token + an absolute expiry.
    const refreshTtlMs = parseDurationToMs(cfg.refreshExpiresIn);
    await this.refreshTokens.insert({
      id: jti,
      userId: user.id,
      tokenHash: sha256Hex(refreshToken),
      expiresAt: new Date(Date.now() + refreshTtlMs),
      revokedAt: null,
      replacedByTokenId: null,
      userAgent: meta.userAgent ?? null,
      ip: meta.ip ?? null,
    });

    const decoded = this.jwtService.decode(accessToken) as { exp?: number };
    return {
      accessToken,
      refreshToken,
      accessTokenExpiresAt: new Date((decoded.exp ?? Date.now() / 1000) * 1000).toISOString(),
      user: toPublicUser(user),
    };
  }
}