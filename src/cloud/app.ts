/**
 * Cutroom Cloud's HTTP API.
 *
 *   GET  /v1/health
 *   GET  /v1/models                       the catalog (OpenAI list format, with Cutroom fields)
 *   GET  /v1/plans                        plans, products, checkout links
 *   POST /v1/account/signup               { email, password, name?, device?, referral? } -> { token, account }
 *   POST /v1/account/login                { email, password, device? } -> { token, account }
 *   POST /v1/account/logout               (token) forget this token
 *   POST /v1/account/forgot               { email } -> emails a reset link (same answer whether the account exists)
 *   POST /v1/account/reset                { code, password, device? } -> { token, account }; other devices signed out
 *   POST /v1/account/verify               { email, code } -> account; confirms the email, the free credits arrive
 *   POST /v1/account/verify/resend        (token) email a new confirmation code
 *   GET  /v1/account                      (token) plan and credits
 *   GET  /v1/account/usage?limit=50       (token) ledger and this period's totals
 *   POST /v1/chat/completions             (token) OpenAI-compatible, billed in credits
 *   POST /v1/admin/grant                  (admin) { email, credits, bucket?, note? }
 *   POST /v1/admin/plan                   (admin) { email, plan, months? }
 *   POST /v1/admin/purchase               (admin) { email, product, ref? }  manual payments, later webhooks
 *   GET  /v1/admin/users?q=               (admin)
 *   GET  /v1/admin/stats                  (admin)
 */
import crypto from 'node:crypto';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { z } from 'zod';
import type { CloudConfig } from './config';
import type { CloudModel } from './catalog';
import { handleChat, openaiError } from './gateway';
import { CloudError, type Ledger } from './ledger';
import { PRODUCTS, plansOf } from './plans';
import { createMailer, type Mailer } from './mail';

export interface CloudDeps {
  cfg: CloudConfig;
  ledger: Ledger;
  catalog: CloudModel[];
  fetch?: typeof fetch;
  mail?: Mailer;
}

type Env = { Variables: { userId: string; token: string } };

const bearer = (c: Context) => (c.req.header('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();

const clientIp = (c: Context, trustProxy: boolean) => {
  if (trustProxy) {
    const fwd = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
    if (fwd) return fwd;
  }
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming;
  return incoming?.socket?.remoteAddress ?? 'unknown';
};

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

export const createCloudApp = (deps: CloudDeps) => {
  const { cfg, ledger, catalog } = deps;
  const mail = deps.mail ?? createMailer(cfg);
  // the operator hears about problems on our side (at most once an hour each)
  const alerted = new Map<string, number>();
  const alert = (kind: string, detail: string) => {
    if (Date.now() - (alerted.get(kind) ?? 0) < 3_600_000) return;
    alerted.set(kind, Date.now());
    console.error(`[cloud] ALERT ${kind}: ${detail}`);
    if (cfg.alertEmail)
      void mail({ to: cfg.alertEmail, subject: `Cutroom Cloud: ${kind}`, text: `${detail}\n\nFor a 402, top up the OpenRouter account (openrouter.ai/settings/credits). For a 401, check OPENROUTER_API_KEY in .env.cloud.\n\n— Cutroom Cloud` }).catch(() => undefined);
  };
  const app = new Hono<Env>();
  const failedLogins = new Map<string, { n: number; until: number }>();

  app.use('/v1/*', cors({ origin: '*', allowHeaders: ['Authorization', 'Content-Type'], exposeHeaders: ['X-Cutroom-Credits'] }));
  app.use('/v1/*', bodyLimit({ maxSize: 32 * 1024 * 1024, onError: (c) => c.json({ error: { message: 'Request too large', code: 'too_large' } }, 413) }));

  app.onError((err, c) => {
    if (err instanceof CloudError) return c.json({ error: { message: err.message, code: err.code } }, err.status as 400);
    if (err instanceof z.ZodError) return c.json({ error: { message: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '), code: 'bad_request' } }, 400);
    console.error('[cloud]', err);
    return c.json({ error: { message: 'Something went wrong on Cutroom Cloud', code: 'server_error' } }, 500);
  });

  const auth = async (c: Context<Env>, next: () => Promise<void>) => {
    const token = bearer(c);
    const userId = token ? ledger.userByToken(token) : null;
    if (!userId) return c.json({ error: { message: 'Sign in to Cutroom AI again (the sign-in expired or was revoked)', code: 'unauthorized' } }, 401);
    c.set('userId', userId);
    c.set('token', token);
    await next();
  };

  const admin = async (c: Context<Env>, next: () => Promise<void>) => {
    if (!cfg.adminToken || !same(bearer(c), cfg.adminToken)) return c.json({ error: { message: 'Admin only', code: 'forbidden' } }, 403);
    await next();
  };

  app.get('/v1/health', (c) => c.json({ ok: true, models: catalog.length, upstream: new URL(cfg.upstreamUrl).host }));

  app.get('/v1/models', (c) =>
    c.json({
      object: 'list',
      data: catalog.map((m) => ({ id: m.id, object: 'model', owned_by: 'cutroom', name: m.name, tier: m.tier, vision: m.vision, note: m.note, price: m.price })),
    }),
  );

  app.get('/v1/plans', (c) => {
    const plans = plansOf(cfg);
    return c.json({
      creditUsd: cfg.creditUsd,
      markup: cfg.markup,
      signupCredits: cfg.signupCredits,
      verifyEmail: cfg.verifyEmail,
      referral: cfg.referral,
      plans: Object.values(plans),
      products: PRODUCTS.map((p) => ({ ...p, checkoutUrl: cfg.checkoutUrls[p.id] ?? null })),
      contactUrl: cfg.contactUrl || null,
      forgotUrl: cfg.publicWebUrl ? `${cfg.publicWebUrl}/forgot` : null,
    });
  });

  // -- accounts ---------------------------------------------------------------

  const Credentials = z.object({ email: z.string().max(200), password: z.string().min(1).max(200), device: z.string().max(80).optional() });

  /** Email the 6-digit code that confirms an address (and so releases the free credits). */
  const sendVerifyCode = (to: { email: string; name: string }, code: string, credits: number) => {
    const link = cfg.publicWebUrl ? `${cfg.publicWebUrl}/verify?email=${encodeURIComponent(to.email)}&code=${code}` : '';
    const hello = to.name ? `Hi ${to.name},` : 'Hi,';
    return mail({
      to: to.email,
      subject: `${code} is your Cutroom code`,
      text: `${hello}\n\nWelcome to Cutroom! Your code is:\n\n${code}\n\nEnter it in Cutroom (Settings → Cutroom AI) to confirm your email and get your ${credits} free AI credits.${link ? ` Or open this link:\n\n${link}` : ''}\n\nThe code works for a day. If you didn't sign up, ignore this email.\n\nCutroom`,
      html: `<p>${hello}</p><p>Welcome to Cutroom! Your code is:</p><p style="font-size:30px;font-weight:700;letter-spacing:6px;font-family:monospace">${code}</p><p>Enter it in Cutroom (Settings → Cutroom AI) to confirm your email and get your ${credits} free AI credits.</p>${link ? `<p><a href="${link}" style="display:inline-block;padding:10px 18px;background:#ff5a1f;color:#fff;border-radius:8px;text-decoration:none;font-weight:600">Confirm my email</a></p>` : ''}<p style="color:#666">The code works for a day. If you didn't sign up, ignore this email.</p><p>Cutroom</p>`,
    }).catch((err) => console.error('[cloud] confirmation email failed:', (err as Error).message));
  };

  app.post('/v1/account/signup', async (c) => {
    const body = Credentials.extend({ name: z.string().max(80).optional(), referral: z.string().max(20).optional() }).parse(await c.req.json());
    const { verifyCode, ...r } = ledger.signup({ ...body, ip: clientIp(c, cfg.trustProxy) });
    if (verifyCode) await sendVerifyCode(r.account, verifyCode, r.account.pendingCredits);
    return c.json(r);
  });

  app.post('/v1/account/verify', async (c) => {
    const b = z.object({ email: z.string().max(200), code: z.string().max(20) }).parse(await c.req.json());
    return c.json(ledger.verifyEmail(b.email, b.code));
  });

  app.post('/v1/account/verify/resend', auth, async (c) => {
    const r = ledger.resendVerifyCode(c.get('userId'));
    if (!r) return c.json({ ok: true, verified: true, message: 'Your email is confirmed already' });
    await sendVerifyCode(r, r.code, ledger.account(c.get('userId')).pendingCredits);
    return c.json({ ok: true, verified: false, message: `A new code is on its way to ${r.email}. Check your inbox (and spam).` });
  });

  app.post('/v1/account/login', async (c) => {
    const ip = clientIp(c, cfg.trustProxy);
    const f = failedLogins.get(ip);
    if (f && f.n >= 20 && f.until > Date.now()) return c.json({ error: { message: 'Too many failed sign-ins; try again in a few minutes', code: 'rate_limited' } }, 429);
    const body = Credentials.parse(await c.req.json());
    try {
      const r = ledger.login(body);
      failedLogins.delete(ip);
      return c.json(r);
    } catch (err) {
      if (err instanceof CloudError && err.code === 'bad_login') failedLogins.set(ip, { n: (f && f.until > Date.now() ? f.n : 0) + 1, until: Date.now() + 15 * 60_000 });
      throw err;
    }
  });

  app.post('/v1/account/forgot', async (c) => {
    const { email } = z.object({ email: z.string().max(200) }).parse(await c.req.json());
    if (!cfg.publicWebUrl) return c.json({ error: { message: 'Password reset is not set up on this server yet; contact support', code: 'not_configured' } }, 503);
    const r = ledger.createReset(email, clientIp(c, cfg.trustProxy));
    if (r) {
      const link = `${cfg.publicWebUrl}/reset?code=${encodeURIComponent(r.code)}`;
      const hello = r.name ? `Hi ${r.name},` : 'Hi,';
      await mail({
        to: r.email,
        subject: 'Reset your Cutroom password',
        text: `${hello}\n\nSomeone (hopefully you) asked to reset the password of your Cutroom account. Choose a new one here (the link works for an hour, once):\n\n${link}\n\nIf it wasn't you, ignore this email: your password stays the same.\n\nCutroom`,
        html: `<p>${hello}</p><p>Someone (hopefully you) asked to reset the password of your Cutroom account. The link works for an hour, once:</p><p><a href="${link}" style="display:inline-block;padding:10px 18px;background:#ff5a1f;color:#fff;border-radius:8px;text-decoration:none;font-weight:600">Choose a new password</a></p><p style="color:#666">If it wasn't you, ignore this email: your password stays the same.</p><p>Cutroom</p>`,
      }).catch((err) => console.error('[cloud] reset email failed:', (err as Error).message));
    }
    return c.json({ ok: true, message: 'If an account uses that email, a reset link is on its way. Check your inbox (and spam).' });
  });

  app.post('/v1/account/reset', async (c) => {
    const b = z.object({ code: z.string().min(10).max(200), password: z.string().min(1).max(200), device: z.string().max(80).optional() }).parse(await c.req.json());
    return c.json(ledger.resetPassword(b.code, b.password, b.device));
  });

  app.post('/v1/account/logout', auth, (c) => {
    ledger.revoke(c.get('token'));
    return c.json({ ok: true });
  });

  app.get('/v1/account', auth, (c) => c.json(ledger.account(c.get('userId'))));

  app.get('/v1/account/usage', auth, (c) => c.json(ledger.usage(c.get('userId'), Number(c.req.query('limit')) || 50)));

  // -- the gateway ------------------------------------------------------------

  app.post('/v1/chat/completions', auth, async (c) => {
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return openaiError(400, 'bad_request', 'The body must be JSON');
    }
    return handleChat({ cfg, ledger, catalog, fetch: deps.fetch ?? fetch, alert }, c.get('userId'), body, c.req.raw.signal);
  });

  // -- admin ------------------------------------------------------------------

  app.post('/v1/admin/grant', admin, async (c) => {
    const b = z.object({ email: z.string(), credits: z.number().int(), bucket: z.enum(['bonus', 'extra']).default('extra'), note: z.string().max(200).default('Granted') }).parse(await c.req.json());
    return c.json(ledger.grant(ledger.idByEmail(b.email), b.credits, b.bucket, b.note));
  });

  app.post('/v1/admin/plan', admin, async (c) => {
    const b = z.object({ email: z.string(), plan: z.enum(['free', 'creator']), months: z.number().int().min(1).max(36).default(1) }).parse(await c.req.json());
    return c.json(ledger.setPlan(ledger.idByEmail(b.email), b.plan, b.months));
  });

  app.post('/v1/admin/purchase', admin, async (c) => {
    const b = z.object({ email: z.string(), product: z.string(), ref: z.string().max(200).optional() }).parse(await c.req.json());
    return c.json(ledger.purchase(ledger.idByEmail(b.email), b.product, b.ref));
  });

  app.get('/v1/admin/users', admin, (c) => c.json(ledger.listUsers(c.req.query('q') ?? '', Number(c.req.query('limit')) || 50)));

  app.get('/v1/admin/stats', admin, (c) => c.json(ledger.stats()));

  return app;
};
