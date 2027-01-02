import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import { appConfig } from '../../config/app.config';

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private readonly transporter: nodemailer.Transporter | null;

  constructor(
    @Inject(appConfig.KEY)
    private readonly config: ConfigType<typeof appConfig>,
  ) {
    this.transporter = this.config.email.host
      ? nodemailer.createTransport({
          host: this.config.email.host,
          port: this.config.email.port,
          secure: this.config.email.port === 465,
          auth: this.config.email.user
            ? {
                user: this.config.email.user,
                pass: this.config.email.pass,
              }
            : undefined,
        })
      : null;
  }

  async sendVerificationEmail(to: string, token: string): Promise<void> {
    const verifyUrl = `${this.config.appUrl}/verify-email?token=${encodeURIComponent(token)}`;
    await this.send(
      to,
      'Verify your Valvelane email address',
      `Verify your email by opening this link (valid for 30 minutes): ${verifyUrl}`,
      verifyUrl,
    );
  }

  async sendPasswordResetEmail(to: string, token: string): Promise<void> {
    const resetUrl = `${this.config.appUrl}/reset-password?token=${encodeURIComponent(token)}`;
    await this.send(
      to,
      'Reset your Valvelane password',
      `Reset your password by opening this link (valid for 30 minutes): ${resetUrl}`,
      resetUrl,
    );
  }

  private async send(to: string, subject: string, text: string, fallbackUrl: string): Promise<void> {
    if (!this.transporter) {
      this.logger.log(`[Email Fallback] To: ${to} | Subject: ${subject} | Link: ${fallbackUrl}`);
      return;
    }

    await this.transporter.sendMail({
      from: this.config.email.from,
      to,
      subject,
      text,
    });
  }
}
