import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { FastifyReply, FastifyRequest } from 'fastify';
import { BypassSessionCache } from '../../common/decorators/bypass-session-cache.decorator';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { appConfig } from '../../config/app.config';
import { AuthService } from './auth.service';
import { ChangePasswordDto } from './dto/change-password.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { VerifyEmailDto } from './dto/verify-email.dto';
import { SESSION_COOKIE_NAME, SessionAuthGuard } from './guards/session-auth.guard';

const COOKIE_MAX_AGE_SECONDS = 14 * 24 * 60 * 60;

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    @Inject(appConfig.KEY)
    private readonly config: ConfigType<typeof appConfig>,
  ) {}

  @Post('register')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Register a new user with personal organization and default project' })
  async register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Authenticate with email and password and set HttpOnly session cookie' })
  async login(
    @Body() dto: LoginDto,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const result = await this.authService.login(dto, {
      deviceName: request.headers['user-agent'],
      ipAddress: request.ip,
    });

    this.setSessionCookie(reply, result.sessionToken);
    return {
      user: result.user,
      sessionId: result.sessionId,
    };
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionAuthGuard)
  @ApiCookieAuth('vl_session')
  @ApiOperation({ summary: 'Revoke current session and clear cookie' })
  async logout(
    @Req() request: FastifyRequest & { cookies?: Record<string, string | undefined> },
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    await this.authService.logout(request.cookies?.[SESSION_COOKIE_NAME]);
    reply.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    return { message: 'Logged out successfully' };
  }

  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify email using token from verification link' })
  async verifyEmail(@Body() dto: VerifyEmailDto) {
    return this.authService.verifyEmail(dto);
  }

  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Request password reset link' })
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto);
  }

  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reset password with token and revoke all active sessions' })
  async resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }

  @Patch('password')
  @UseGuards(SessionAuthGuard)
  @BypassSessionCache()
  @ApiCookieAuth('vl_session')
  @ApiOperation({ summary: 'Change password while logged in and revoke all active sessions' })
  async changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangePasswordDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const result = await this.authService.changePassword(user.id, dto);
    reply.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    return result;
  }

  @Get('me')
  @UseGuards(SessionAuthGuard)
  @ApiCookieAuth('vl_session')
  @ApiOperation({ summary: 'Get authenticated user profile and organizations' })
  async me(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.getMe(user.id);
  }

  @Get('sessions')
  @UseGuards(SessionAuthGuard)
  @ApiCookieAuth('vl_session')
  @ApiOperation({ summary: 'List active browser sessions for authenticated user' })
  async listSessions(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.listSessions(user.id, user.sessionId);
  }

  @Delete('sessions/:sessionId')
  @UseGuards(SessionAuthGuard)
  @BypassSessionCache()
  @ApiCookieAuth('vl_session')
  @ApiOperation({ summary: 'Revoke a specific browser session' })
  async revokeSession(
    @CurrentUser() user: AuthenticatedUser,
    @Param('sessionId', new ParseUUIDPipe()) sessionId: string,
  ) {
    await this.authService.revokeSession(user.id, sessionId);
    return { message: 'Session revoked' };
  }

  @Delete('sessions')
  @UseGuards(SessionAuthGuard)
  @BypassSessionCache()
  @ApiCookieAuth('vl_session')
  @ApiOperation({ summary: 'Revoke all other active browser sessions except current' })
  async revokeOtherSessions(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.revokeOtherSessions(user.id, user.sessionId);
  }

  @Get('google')
  @ApiOperation({ summary: 'Redirect to Google OAuth consent screen' })
  async googleLogin(@Res() reply: FastifyReply) {
    const url = await this.authService.getOAuthRedirectUrl('google');
    return reply.redirect(url, 302);
  }

  @Get('google/callback')
  @ApiOperation({ summary: 'Handle Google OAuth callback and set HttpOnly session cookie' })
  async googleCallback(
    @Query('code') code: string,
    @Query('state') state: string,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    const result = await this.authService.handleOAuthCallback('google', code, state, {
      deviceName: request.headers['user-agent'],
      ipAddress: request.ip,
    });
    this.setSessionCookie(reply, result.sessionToken);
    return reply.redirect(`${this.config.appUrl}/dashboard`, 302);
  }

  @Get('github')
  @ApiOperation({ summary: 'Redirect to GitHub OAuth consent screen' })
  async githubLogin(@Res() reply: FastifyReply) {
    const url = await this.authService.getOAuthRedirectUrl('github');
    return reply.redirect(url, 302);
  }

  @Get('github/callback')
  @ApiOperation({ summary: 'Handle GitHub OAuth callback and set HttpOnly session cookie' })
  async githubCallback(
    @Query('code') code: string,
    @Query('state') state: string,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    const result = await this.authService.handleOAuthCallback('github', code, state, {
      deviceName: request.headers['user-agent'],
      ipAddress: request.ip,
    });
    this.setSessionCookie(reply, result.sessionToken);
    return reply.redirect(`${this.config.appUrl}/dashboard`, 302);
  }

  private setSessionCookie(reply: FastifyReply, token: string): void {
    reply.setCookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.config.cookieSecure,
      path: '/',
      maxAge: COOKIE_MAX_AGE_SECONDS,
    });
  }
}
