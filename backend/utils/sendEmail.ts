import nodemailer from 'nodemailer';
import logger from './logger';
import { getEnvValue } from './env';

export interface SendEmailOptions {
  email: string;
  subject: string;
  message: string;
  html?: string;
}

export const sendEmailDirect = async (options: SendEmailOptions) => {
  const emailUser = getEnvValue('EMAIL_USER');
  const emailPass = getEnvValue('EMAIL_PASS');
  if (!emailUser || !emailPass) {
    throw new Error('Email credentials are not configured (EMAIL_USER/EMAIL_PASS).');
  }
  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: emailUser,
      pass: emailPass,
    },
  });

  const message = {
    from: `"${process.env.FROM_NAME || 'Atlas AI'}" <${getEnvValue('FROM_EMAIL') || emailUser}>`,
    to: options.email,
    subject: options.subject,
    text: options.message,
    html: options.html,
  };

  const info = await transporter.sendMail(message);
  logger.info(`Email sent to ${options.email}: ${info.messageId}`);
};

const sendEmail = sendEmailDirect;
export default sendEmail;
