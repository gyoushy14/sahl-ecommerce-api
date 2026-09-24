import { Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

/** Route-level guard that runs the 'jwt-refresh' strategy. */
@Injectable()
export class JwtRefreshGuard extends AuthGuard('jwt-refresh') {}