import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { randomInt } from 'crypto';
import { EmailService } from '../email-service/email.service';
import { RolesService } from '../roles/roles.service';
import { UsersService, type UserWithRole } from '../users/users.service';
import { LoginDto } from './dto/login.dto';
import { ResendVerificationDto } from './dto/resend-verification.dto';
import { SignupDto } from './dto/signup.dto';
import { VerifyEmailDto } from './dto/verify-email.dto';
import type {
  AuthResponse,
  AuthUser,
  JwtPayload,
  SignupPendingResponse,
} from './interfaces/jwt-payload.interface';

const BCRYPT_ROUNDS = 12;
const DEFAULT_ROLE_CODE = 'user';
const CODE_TTL_MS = 15 * 60 * 1000;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly usersService: UsersService,
    private readonly rolesService: RolesService,
    private readonly jwtService: JwtService,
    private readonly emailService: EmailService,
  ) {}

  async signup(dto: SignupDto): Promise<SignupPendingResponse> {
    const email = dto.email.trim().toLowerCase();
    const existing = await this.usersService.findByEmail(email);

    if (existing) {
      throw new ConflictException('Email is already registered');
    }

    const role = await this.rolesService.findByCode(DEFAULT_ROLE_CODE);
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);
    const code = this.generateVerificationCode();
    const expiresAt = new Date(Date.now() + CODE_TTL_MS);

    const user = await this.usersService.create({
      email,
      passwordHash,
      fullName: dto.fullName?.trim() || null,
      roleId: role.id,
      verificationCode: code,
      verificationExpiresAt: expiresAt,
      emailVerifiedAt: null,
    });

    const sent = await this.emailService.sendVerificationCode(
      email,
      code,
      user.fullName,
    );

    if (!sent) {
      this.logger.warn(
        `User ${email} created but verification email failed to send`,
      );
    }

    return {
      requiresVerification: true,
      email,
      message: sent
        ? 'Account created. Check your email for a verification code.'
        : 'Account created, but we could not send the verification email. Use resend.',
    };
  }

  async login(dto: LoginDto): Promise<AuthResponse> {
    const email = dto.email.trim().toLowerCase();
    const user = await this.usersService.findByEmail(email);

    if (!user || !user.isActive) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const passwordValid = await bcrypt.compare(
      dto.password,
      user.passwordHash,
    );

    if (!passwordValid) {
      throw new UnauthorizedException('Invalid credentials');
    }

    if (!user.emailVerifiedAt) {
      throw new ForbiddenException({
        message: 'Email is not verified',
        code: 'EMAIL_NOT_VERIFIED',
        email: user.email,
      });
    }

    return this.buildAuthResponse(user);
  }

  async verifyEmail(dto: VerifyEmailDto): Promise<AuthResponse> {
    const email = dto.email.trim().toLowerCase();
    const code = dto.code.trim();
    const user = await this.usersService.findByEmail(email);

    if (!user || !user.isActive) {
      throw new BadRequestException('Invalid verification request');
    }

    if (user.emailVerifiedAt) {
      return this.buildAuthResponse(user);
    }

    if (
      !user.verificationCode ||
      !user.verificationExpiresAt ||
      user.verificationCode !== code
    ) {
      throw new BadRequestException('Invalid verification code');
    }

    if (user.verificationExpiresAt.getTime() < Date.now()) {
      throw new BadRequestException(
        'Verification code has expired. Please request a new one.',
      );
    }

    const verified = await this.usersService.markEmailVerified(user.id);
    return this.buildAuthResponse(verified);
  }

  async resendVerification(
    dto: ResendVerificationDto,
  ): Promise<{ message: string; email: string }> {
    const email = dto.email.trim().toLowerCase();
    const user = await this.usersService.findByEmail(email);

    // Avoid leaking whether the email exists
    if (!user || !user.isActive) {
      return {
        email,
        message: 'If that email is registered, a new code has been sent.',
      };
    }

    if (user.emailVerifiedAt) {
      throw new BadRequestException('Email is already verified. Please log in.');
    }

    const code = this.generateVerificationCode();
    const expiresAt = new Date(Date.now() + CODE_TTL_MS);
    await this.usersService.setVerificationCode(user.id, code, expiresAt);

    const sent = await this.emailService.sendVerificationCode(
      email,
      code,
      user.fullName,
    );

    if (!sent) {
      throw new BadRequestException(
        'Could not send verification email. Check email configuration.',
      );
    }

    return {
      email,
      message: 'A new verification code has been sent.',
    };
  }

  toAuthUser(user: UserWithRole): AuthUser {
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      emailVerified: Boolean(user.emailVerifiedAt),
      role: {
        code: user.role.code,
        name: user.role.name,
      },
    };
  }

  private generateVerificationCode(): string {
    return randomInt(0, 1_000_000).toString().padStart(6, '0');
  }

  private buildAuthResponse(user: UserWithRole): AuthResponse {
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      role: user.role.code,
    };

    return {
      accessToken: this.jwtService.sign(payload),
      user: this.toAuthUser(user),
    };
  }
}
