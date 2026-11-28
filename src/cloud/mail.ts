/**
 * Sending email (password resets). With RESEND_API_KEY it goes through Resend (resend.com: a
 * free tier, an HTTP API, your own domain as the sender). With MAIL_LOG_FILE each message is
 * appended there as a JSON line instead (tests, or before email is set up); otherwise it is
 * printed to the log, so a reset link can still be handed over by hand.
 */
import fs from 'node:fs';
import type { CloudConfig } from './config';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export type Mailer = (mail: Mail) => Promise<void>;

export const createMailer = (cfg: CloudConfig, f: typeof fetch = fetch): Mailer => async (mail) => {
  if (cfg.resendApiKey) {
    const res = await f('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.resendApiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: cfg.mailFrom, to: [mail.to], subject: mail.subject, text: mail.text, ...(mail.html ? { html: mail.html } : {}) }),
    });
    if (!res.ok) throw new Error(`Email not sent (${res.status}): ${(await res.text()).slice(0, 200)}`);
    return;
  }
  if (cfg.mailLogFile) {
    fs.appendFileSync(cfg.mailLogFile, JSON.stringify({ at: new Date().toISOString(), ...mail }) + '\n');
    return;
  }
  console.warn(`[cloud] no RESEND_API_KEY: email to ${mail.to} not sent. ${mail.subject}\n${mail.text}`);
};
