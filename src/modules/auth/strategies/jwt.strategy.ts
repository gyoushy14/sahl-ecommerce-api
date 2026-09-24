import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { USERS_REPOSITORY, UsersRepository } from '../../users/repositories/users-repository.interface';
import { JwtPayload } from '../interfaces/jwt-payload.interface';
import { Inject } from '@nestjs/common';

/**
 * Access-token strategy (strategy name: 'jwt').
 *
 * Passport verifies signature + expiry. `validate` is the AUTHORIZATION hook:
 * we re-hydrate the user (so deactivated/deleted users lose access the moment
 * they are deactivated, not when their token expires) and return the principal
 * that Nest attaches to `request.user`.
 */
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    configService: ConfigService,
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.get<string>('jwt.accessSecret')!,
    });
  }

  async validate(payload: JwtPayload): Promise<AuthenticatedUser> {
    if (payload.type !== 'access') {
      throw new UnauthorizedException('Invalid token type');
    }
    const user = await this.users.findById(payload.sub);
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Account is disabled or no longer exists');
    }
    return { sub: user.id, email: user.email, role: user.role };
  }
}