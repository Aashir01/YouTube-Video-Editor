/**
 * Cutroom Cloud settings, from the environment or a .env.cloud next to the app (kept apart from the
 * app's own .env, so the operator's upstream key never becomes the app's provider by accident).
 *
 *   CLOUD_PORT                 port to listen on (default 8787)
 *   CLOUD_HOST                 interface (default 0.0.0.0)
 *   CLOUD_DB                   SQLite file (default data/cloud/cloud.db)
 *   OPENROUTER_API_KEY         the upstream key all AI requests are paid with
 *   OPENROUTER_BASE_URL        upstream (default https://openrouter.ai/api/v1)
 *   ADMIN_TOKEN                bearer token for /v1/admin/* (grants, plans, manual payments)
 *   CLOUD_MODELS               a JSON file that replaces the built-in model catalog
 *   CREDIT_USD                 what one credit is worth in upstream cost (default 0.001)
 *   CLOUD_MARKUP               multiplier over upstream cost (default 1.15: fees and free credits)
 *   SIGNUP_CREDITS             one-time gift for new accounts (default 100)
 *   FREE_MONTHLY_CREDITS       free plan's monthly top-up (default 50)
 *   CREATOR_MONTHLY_CREDITS    Creator plan's monthly credits (default 2000)
 *   FREE_DAILY_BUDGET_USD      most the free plan may cost you in a day, everyone together (default 1;
 *                              0 turns free AI off, "unlimited" removes the cap). Paying accounts never wait.
 *   VERIFY_EMAIL               free credits only after the email is confirmed: auto (default: on when
 *                              email can be sent, RESEND_API_KEY or MAIL_LOG_FILE), on, off
 *   SIGNUPS_PER_IP_PER_DAY     abuse limit (default 3)
 *   REFERRAL_INVITEE_CREDITS   extra gift for signing up with an invite code (default 100)
 *   REFERRAL_ACTIVE_CREDITS    for the inviter, once the friend has used REFERRAL_ACTIVE_AFTER credits (default 300 after 100)
 *   REFERRAL_PURCHASE_CREDITS  for the inviter, when the friend first buys something (default 1000)
 *   REFERRAL_MONTHLY_CAP       most activity rewards an inviter gets a month (default 10)
 *   CHECKOUT_URL_<PRODUCT>     payment link per product, e.g. CHECKOUT_URL_CREATOR_MONTH
 *   TRUST_PROXY                set when behind a reverse proxy (client IPs from X-Forwarded-For)
 *   PUBLIC_WEB_URL             the website (password reset links go there), e.g. https://cutroom.example.com
 *   RESEND_API_KEY             send email with Resend (password resets)
 *   MAIL_FROM                  the sender, e.g. "Cutroom <no-reply@example.com>" (a domain verified in Resend)
 *   ALERT_EMAIL                where to send problems on our side (OpenRouter out of credit, a bad key)
 *   MAIL_LOG_FILE              write emails to this file instead (tests, or before email is set up)
 *   CONTACT_URL                where to ask for a manual top-up (WhatsApp, email) until checkout links exist
 */
import fs from 'node:fs';
import path from 'node:path';

const APP_ROOT = path.resolve(import.meta.dirname, '..', '..');

try {
  const envFile = path.join(APP_ROOT, process.env.CLOUD_ENV_FILE || '.env.cloud');
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
} catch {
  /* ignore malformed .env */
}

const num = (name: string, fallback: number) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && process.env[name]?.trim() ? v : fallback;
};

export interface CloudConfig {
  port: number;
  host: string;
  db: string;
  upstreamUrl: string;
  upstreamKey: string;
  adminToken: string;
  modelsFile?: string;
  creditUsd: number;
  markup: number;
  signupCredits: number;
  freeMonthlyCredits: number;
  creatorMonthlyCredits: number;
  signupsPerIpPerDay: number;
  /** most the free plan may cost upstream per UTC day, all accounts together (Infinity: no cap) */
  freeDailyBudgetUsd: number;
  /** hold free credits until the email is confirmed */
  verifyEmail: boolean;
  referral: { invitee: number; active: number; activeAfter: number; purchase: number; monthlyCap: number };
  /** read the client address from X-Forwarded-For (behind a reverse proxy) */
  trustProxy: boolean;
  /** most AI requests one account may have running at once */
  maxConcurrent: number;
  checkoutUrls: Record<string, string>;
  contactUrl: string;
  publicWebUrl: string;
  resendApiKey: string;
  mailFrom: string;
  mailLogFile: string;
  alertEmail: string;
}

export const loadCloudConfig = (env: NodeJS.ProcessEnv = process.env): CloudConfig => ({
  port: num('CLOUD_PORT', 8787),
  host: env.CLOUD_HOST || '0.0.0.0',
  db: env.CLOUD_DB || path.join(APP_ROOT, 'data', 'cloud', 'cloud.db'),
  upstreamUrl: (env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/+$/, ''),
  upstreamKey: env.OPENROUTER_API_KEY || '',
  adminToken: env.ADMIN_TOKEN || '',
  modelsFile: env.CLOUD_MODELS || undefined,
  creditUsd: num('CREDIT_USD', 0.001),
  markup: num('CLOUD_MARKUP', 1.15),
  signupCredits: num('SIGNUP_CREDITS', 100),
  freeMonthlyCredits: num('FREE_MONTHLY_CREDITS', 50),
  creatorMonthlyCredits: num('CREATOR_MONTHLY_CREDITS', 2000),
  signupsPerIpPerDay: num('SIGNUPS_PER_IP_PER_DAY', 3),
  freeDailyBudgetUsd: /^(unlimited|none|off|no)$/i.test(env.FREE_DAILY_BUDGET_USD?.trim() ?? '') ? Infinity : Math.max(0, num('FREE_DAILY_BUDGET_USD', 1)),
  verifyEmail: (() => {
    const v = (env.VERIFY_EMAIL ?? 'auto').trim().toLowerCase();
    if (/^(1|on|true|yes)$/.test(v)) return true;
    if (/^(0|off|false|no)$/.test(v)) return false;
    return Boolean(env.RESEND_API_KEY || env.MAIL_LOG_FILE);
  })(),
  referral: {
    invitee: num('REFERRAL_INVITEE_CREDITS', 100),
    active: num('REFERRAL_ACTIVE_CREDITS', 300),
    activeAfter: num('REFERRAL_ACTIVE_AFTER', 100),
    purchase: num('REFERRAL_PURCHASE_CREDITS', 1000),
    monthlyCap: num('REFERRAL_MONTHLY_CAP', 10),
  },
  maxConcurrent: num('CLOUD_MAX_CONCURRENT', 4),
  trustProxy: /^(1|true|yes)$/i.test(env.TRUST_PROXY ?? ''),
  checkoutUrls: Object.fromEntries(
    Object.entries(env)
      .filter(([k, v]) => k.startsWith('CHECKOUT_URL_') && v)
      .map(([k, v]) => [k.slice('CHECKOUT_URL_'.length).toLowerCase(), v!]),
  ),
  contactUrl: env.CONTACT_URL || '',
  publicWebUrl: (env.PUBLIC_WEB_URL || '').replace(/\/+$/, ''),
  resendApiKey: env.RESEND_API_KEY || '',
  mailFrom: env.MAIL_FROM || 'Cutroom <onboarding@resend.dev>',
  mailLogFile: env.MAIL_LOG_FILE || '',
  alertEmail: env.ALERT_EMAIL || '',
});
