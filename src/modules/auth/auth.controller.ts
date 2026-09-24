import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { JwtRefreshGuard } from './guards/jwt-refresh.guard';
import { AuthService } from './auth.service';
import { LoginDto, LogoutDto, RegisterDto } from './dto/auth.dto';

/**
 * Authentication endpoints.
 *
 * All methods are @Public(): they exchange credentials for tokens, so they
 * cannot require an access token themselves. `/auth/revoke-all` is the one
 * exception — it needs the access token to know WHICH user to revoke.
 */
@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @Public()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Register a new user account' })
  register(@Body() dto: RegisterDto, @Req() req: Request) {
    return this.authService.register(dto, this.metadata(req));
  }

  @Post('login')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Login, returns access + refresh token pair' })
  login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.authService.login(dto, this.metadata(req));
  }

  @Post('refresh')
  @Public()
  @UseGuards(JwtRefreshGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rotate a refresh token, get a fresh token pair' })
  refresh(@CurrentUser() payload: { sub: string; jti: string }, @Req() req: Request) {
    return this.authService.refresh(payload, this.metadata(req));
  }

  @Post('logout')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke the given refresh token (ends that session)' })
  async logout(@Body() dto: LogoutDto): Promise<{ success: true }> {
    await this.authService.logout(dto.refreshToken);
    return { success: true };
  }

  @Post('revoke-all')
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke every session of the authenticated user' })
  async revokeAll(@CurrentUser() user: AuthenticatedUser): Promise<{ success: true }> {
    await this.authService.revokeAllSessions(user.sub);
    return { success: true };
  }

  private metadata(req: Request): { userAgent: string | null; ip: string | null } {
    return {
      userAgent: (req.headers['user-agent'] as string) ?? null,
      ip: req.ip ?? req.socket?.remoteAddress ?? null,
    };
  }
}