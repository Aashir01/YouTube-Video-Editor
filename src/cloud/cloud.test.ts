import { describe, expect, it } from 'vitest';
import { createCloudApp } from './app';
import { DEFAULT_MODELS, type CloudModel } from './catalog';
import { loadCloudConfig } from './config';
import { creditsFor, estimateInputTokens } from './gateway';
import { addMonths, Ledger } from './ledger';

const cfg = { ...loadCloudConfig({}), signupCredits: 300, freeMonthlyCredits: 50, creatorMonthlyCredits: 2000, markup: 1.15, creditUsd: 0.001, adminToken: 'admin-secret', upstreamKey: 'k', upstreamUrl: 'http://upstream.test/v1', signupsPerIpPerDay: 3, freeDailyBudgetUsd: Infinity, verifyEmail: false };

const clock = (start = Date.UTC(2026, 0, 31, 10)) => {
  let t = start;
  return { now: () => t, set: (v: number) => (t = v) };
};

describe('addMonths', () => {
  it('keeps the day, clamped to the end of shorter months', () => {
    expect(new Date(addMonths(Date.UTC(2026, 0, 31), 1)).toISOString().slice(0, 10)).toBe('2026-02-28');
    expect(new Date(addMonths(Date.UTC(2026, 0, 15), 13)).toISOString().slice(0, 10)).toBe('2027-02-15');
  });
});

describe('ledger', () => {
  it('gives signup credits and spends the monthly bucket first, then gifts, then bought credits', () => {
    const l = new Ledger(':memory:', cfg);
    const { token, account } = l.signup({ email: ' Ada@Example.com ', password: 'longenough' });
    expect(account.credits).toEqual({ total: 350, monthly: 50, bonus: 300, extra: 0 });
    expect(l.userByToken(token)).toBe(account.id);
    l.grant(account.id, 100);
    const after = l.charge(account.id, 80.2, { model: 'auto' });
    expect(after.credits).toEqual({ total: 369, monthly: 0, bonus: 269, extra: 100 });
    expect(l.charge(account.id, 400, {}).credits).toEqual({ total: -31, monthly: -31, bonus: 0, extra: 0 });
    expect(() => l.signup({ email: 'ada@example.com', password: 'longenough' })).toThrow(/exists already/);
    expect(() => l.login({ email: 'ada@example.com', password: 'wrong-password' })).toThrow(/Wrong email/);
    expect(l.login({ email: 'ADA@example.com', password: 'longenough' }).account.id).toBe(account.id);
  });

  it('resets monthly credits each month and ends plans when they run out', () => {
    const c = clock();
    const l = new Ledger(':memory:', cfg, c.now);
    const { account } = l.signup({ email: 'b@example.com', password: 'longenough' });
    l.charge(account.id, 40, {});
    const creator = l.purchase(account.id, 'creator_month').account;
    expect(creator.plan).toBe('creator');
    expect(creator.credits.monthly).toBe(2000);
    expect(creator.premium).toBe(true);
    l.charge(account.id, 1500, {});
    // a month on: fresh allowance (no rollover), plan over: back to the free allowance
    c.set(addMonths(c.now(), 1) + 1000);
    const later = l.account(account.id);
    expect(later.plan).toBe('free');
    expect(later.credits.monthly).toBe(50);
    expect(later.premium).toBe(false);
    // the ledger explains every change
    const { entries } = l.usage(account.id);
    expect(entries.map((e) => e.kind).reverse()).toEqual(['signup', 'charge', 'plan', 'charge', 'monthly']);
    expect(entries[0]!.balance).toBe(later.credits.total);
  });

  it('extends a running plan and applies a payment once', () => {
    const c = clock(Date.UTC(2026, 2, 1));
    const l = new Ledger(':memory:', cfg, c.now);
    const { account } = l.signup({ email: 'c@example.com', password: 'longenough' });
    l.purchase(account.id, 'creator_quarter', 'pay_1');
    expect(l.purchase(account.id, 'creator_quarter', 'pay_1').duplicate).toBe(true);
    const a = l.purchase(account.id, 'creator_month', 'pay_2').account;
    expect(new Date(a.planUntil!).toISOString().slice(0, 10)).toBe('2026-07-01');
    expect(l.purchase(account.id, 'pack_5').account.credits.extra).toBe(4000);
    // taking credits away empties the monthly allowance first, then gifts, then bought credits
    expect(l.grant(account.id, -5000).credits).toEqual({ total: 1300, monthly: 0, bonus: 0, extra: 1300 });
  });

  it('limits signups per network', () => {
    const l = new Ledger(':memory:', cfg);
    for (let i = 0; i < 3; i++) l.signup({ email: `n${i}@example.com`, password: 'longenough', ip: '1.2.3.4' });
    expect(() => l.signup({ email: 'n9@example.com', password: 'longenough', ip: '1.2.3.4' })).toThrow(/Too many new accounts/);
  });
});

describe('password reset', () => {
  it('emails a one-time link, sets the new password and signs every device out', async () => {
    const ledger = new Ledger(':memory:', cfg);
    const sent: { to: string; text: string }[] = [];
    const app = createCloudApp({ cfg: { ...cfg, publicWebUrl: 'https://web.test' }, ledger, catalog: DEFAULT_MODELS, mail: async (m) => void sent.push(m) });
    const post = (path: string, body: unknown, token?: string) => app.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    const { token: old } = (await (await post('/v1/account/signup', { email: 'r@example.com', password: 'old password', name: 'Ria' })).json()) as { token: string };

    // the same answer for an unknown email, and nothing is sent
    const unknown = (await (await post('/v1/account/forgot', { email: 'nobody@example.com' })).json()) as { ok: boolean };
    expect(unknown.ok).toBe(true);
    expect(sent).toHaveLength(0);

    await post('/v1/account/forgot', { email: 'R@Example.com' });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe('r@example.com');
    expect(sent[0]!.text).toMatch(/^Hi Ria,/);
    const code = decodeURIComponent(/https:\/\/web\.test\/reset\?code=(\S+)/.exec(sent[0]!.text)![1]!);

    expect((await post('/v1/account/reset', { code, password: 'short' })).status).toBe(400);
    const done = (await (await post('/v1/account/reset', { code, password: 'new password!' })).json()) as { token: string; account: { email: string } };
    expect(done.account.email).toBe('r@example.com');
    // the link works once; old devices are signed out; the new password works, the old one not
    expect((await post('/v1/account/reset', { code, password: 'another one!' })).status).toBe(400);
    expect((await app.request('/v1/account', { headers: { Authorization: `Bearer ${old}` } })).status).toBe(401);
    expect((await app.request('/v1/account', { headers: { Authorization: `Bearer ${done.token}` } })).status).toBe(200);
    expect((await post('/v1/account/login', { email: 'r@example.com', password: 'old password' })).status).toBe(401);
    expect((await post('/v1/account/login', { email: 'r@example.com', password: 'new password!' })).status).toBe(200);
  });

  it('expires links after an hour and limits how often one can be asked for', () => {
    let now = Date.UTC(2026, 0, 1);
    const l = new Ledger(':memory:', cfg, () => now);
    l.signup({ email: 'x@example.com', password: 'longenough' });
    const a = l.createReset('x@example.com')!;
    now += 61 * 60_000;
    expect(() => l.resetPassword(a.code, 'new password!')).toThrow(/expired/);
    expect(l.createReset('x@example.com')).not.toBeNull();
    expect(l.createReset('x@example.com')).not.toBeNull();
    expect(l.createReset('x@example.com')).not.toBeNull();
    expect(l.createReset('x@example.com')).toBeNull();
  });
});

describe('referrals', () => {
  it('gifts the invitee, then rewards the inviter for real use and for a first purchase, once each', () => {
    const l = new Ledger(':memory:', cfg);
    const inviter = l.signup({ email: 'host@example.com', password: 'longenough' }).account;
    const friend = l.signup({ email: 'friend@example.com', password: 'longenough', referral: inviter.referralCode.toLowerCase() }).account;
    expect(friend.credits.bonus).toBe(400);
    expect(l.signup({ email: 'other@example.com', password: 'longenough', referral: 'NOPE' }).account.credits.bonus).toBe(300);
    expect(l.account(inviter.id).referrals).toEqual({ invited: 1, active: 0, earned: 0 });

    // signing up is not enough: the reward comes once the friend has used 100 credits of AI
    l.charge(friend.id, 60, {});
    expect(l.account(inviter.id).credits.bonus).toBe(300);
    l.charge(friend.id, 50, {});
    l.charge(friend.id, 50, {});
    expect(l.account(inviter.id).credits.bonus).toBe(600);
    expect(l.account(inviter.id).referrals).toEqual({ invited: 1, active: 1, earned: 300 });

    l.purchase(friend.id, 'pack_5', 'p1');
    l.purchase(friend.id, 'pack_10', 'p2');
    expect(l.account(inviter.id).credits.bonus).toBe(1600);
    expect(l.usage(inviter.id).entries[0]!.note).toMatch(/^Invite bought a plan or credits: f…@example\.com$/);
  });

  it('caps the activity rewards a month', () => {
    const l = new Ledger(':memory:', { ...cfg, signupsPerIpPerDay: 99, referral: { ...cfg.referral, monthlyCap: 2 } });
    const inviter = l.signup({ email: 'cap@example.com', password: 'longenough' }).account;
    for (let i = 0; i < 4; i++) {
      const f = l.signup({ email: `f${i}@example.com`, password: 'longenough', referral: inviter.referralCode }).account;
      l.charge(f.id, 150, {});
    }
    expect(l.account(inviter.id).referrals).toMatchObject({ invited: 4, active: 2, earned: 600 });
  });
});

describe('pricing', () => {
  it('turns upstream cost into credits with the markup, rounding up', () => {
    const m = DEFAULT_MODELS[0]!;
    expect(creditsFor(cfg, m, 0.001)).toBe(2);
    expect(creditsFor(cfg, m, 0.01)).toBe(12);
    expect(creditsFor(cfg, { ...m, markup: 2 }, 0.01)).toBe(23);
  });
  it('estimates prompt size, counting images', () => {
    expect(estimateInputTokens({ messages: [{ role: 'user', content: 'x'.repeat(400) }] })).toBe(100);
    expect(estimateInputTokens({ messages: [{ role: 'user', content: [{ type: 'text', text: 'abcd' }, { type: 'image_url' }] }] })).toBe(1501);
  });
});

// a scripted upstream: streams two chunks and a usage chunk with OpenRouter's cost
const fakeUpstream = (seen: Record<string, unknown>[], opts: { cost?: number } = {}): typeof fetch =>
  (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    seen.push(body);
    const usage = { prompt_tokens: 1000, completion_tokens: 200, ...(opts.cost !== undefined ? { cost: opts.cost } : {}) };
    if (!body.stream) return new Response(JSON.stringify({ id: 'gen-1', model: body.model, choices: [{ message: { role: 'assistant', content: 'hi' } }], usage }), { headers: { 'Content-Type': 'application/json' } });
    const lines = [{ choices: [{ delta: { content: 'he' } }], model: 'google/gemini-2.5-flash' }, { choices: [{ delta: { content: 'llo' }, finish_reason: 'stop' }] }, { choices: [], usage }];
    const text = ': OPENROUTER PROCESSING\n\n' + lines.map((l) => `data: ${JSON.stringify(l)}\n\n`).join('') + 'data: [DONE]\n\n';
    return new Response(text, { headers: { 'Content-Type': 'text/event-stream' } });
  }) as never;

const setup = (opts: { cost?: number; catalog?: CloudModel[]; cfg?: Partial<typeof cfg> } = {}) => {
  const c = { ...cfg, ...opts.cfg };
  const ledger = new Ledger(':memory:', c);
  const seen: Record<string, unknown>[] = [];
  const app = createCloudApp({ cfg: c, ledger, catalog: opts.catalog ?? DEFAULT_MODELS, fetch: fakeUpstream(seen, opts) });
  const call = (path: string, body?: unknown, token?: string) =>
    app.request(path, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { ledger, seen, call };
};

describe('gateway', () => {
  it('streams through, routes "auto" with fallbacks and charges the reported cost', async () => {
    const { call, seen } = setup({ cost: 0.0042 });
    const { token } = (await (await call('/v1/account/signup', { email: 'g@example.com', password: 'longenough' })).json()) as { token: string };
    const res = await call('/v1/chat/completions', { model: 'auto', stream: true, messages: [{ role: 'user', content: 'Hello' }] }, token);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain('"llo"');
    expect(seen[0]).toMatchObject({ model: 'deepseek/deepseek-v3.2', models: DEFAULT_MODELS[0]!.route, usage: { include: true }, stream_options: { include_usage: true } });
    const account = (await (await call('/v1/account', undefined, token)).json()) as { credits: { total: number } };
    expect(account.credits.total).toBe(350 - 5); // 0.0042 * 1.15 / 0.001 = 4.83 -> 5
    const usage = (await (await call('/v1/account/usage', undefined, token)).json()) as { entries: { model: string; inputTokens: number; costUsd: number }[]; period: { spent: number; requests: number } };
    expect(usage.entries[0]).toMatchObject({ model: 'auto → google/gemini-2.5-flash', inputTokens: 1000, costUsd: 0.0042 });
    expect(usage.period).toMatchObject({ spent: 5, requests: 1 });
  });

  it('sends requests with images to the vision route', async () => {
    const { call, seen } = setup({ cost: 0.001 });
    const { token } = (await (await call('/v1/account/signup', { email: 'v@example.com', password: 'longenough' })).json()) as { token: string };
    await call('/v1/chat/completions', { model: 'auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'Look' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } }] }] }, token);
    expect(seen[0]).toMatchObject({ model: 'google/gemini-2.5-flash', models: DEFAULT_MODELS[0]!.visionRoute });
  });

  it('prices by tokens when the upstream reports no cost', async () => {
    const { call } = setup();
    const { token } = (await (await call('/v1/account/signup', { email: 'h@example.com', password: 'longenough' })).json()) as { token: string };
    const res = await call('/v1/chat/completions', { model: 'auto-fast', messages: [{ role: 'user', content: 'Hello' }] }, token);
    expect(res.status).toBe(200);
    // (1000 * 0.1 + 200 * 0.4) / 1e6 = 0.00018 USD -> 0.207 credits -> 1
    expect(res.headers.get('x-taraash-credits')).toBe('349');
  });

  it("hides the upstream's own advice when its account is out of credit, and alerts the operator once", async () => {
    const ledger = new Ledger(':memory:', cfg);
    const mails: { to: string; subject: string }[] = [];
    const broke = (async () => new Response(JSON.stringify({ error: { message: 'This request requires more credits. To increase, visit https://openrouter.ai/settings/credits and upgrade to a paid account' } }), { status: 402 })) as typeof fetch;
    const app = createCloudApp({ cfg: { ...cfg, alertEmail: 'ops@example.com' }, ledger, catalog: DEFAULT_MODELS, fetch: broke, mail: async (m) => void mails.push(m) });
    const { token } = ledger.signup({ email: 'u@example.com', password: 'longenough' });
    const ask = () => app.request('/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'Hi' }] }) });
    const r = await ask();
    expect(r.status).toBe(503);
    const msg = ((await r.json()) as { error: { message: string } }).error.message;
    expect(msg).toMatch(/Taraash AI is temporarily unavailable/);
    expect(msg).not.toMatch(/openrouter|upgrade/i);
    await ask();
    await new Promise((res) => setTimeout(res, 10));
    expect(mails.map((m) => m.subject)).toEqual(['Taraash Cloud: upstream-402']);
    expect(ledger.account(ledger.idByEmail('u@example.com')).credits.total).toBe(350);
  });

  it('refuses without a token, unknown models, Pro models on the free plan and empty balances', async () => {
    const { call, ledger } = setup({ cost: 0.001 });
    const msg = { messages: [{ role: 'user', content: 'Hi' }] };
    expect((await call('/v1/chat/completions', { model: 'auto', ...msg })).status).toBe(401);
    const { token, account } = (await (await call('/v1/account/signup', { email: 'i@example.com', password: 'longenough' })).json()) as { token: string; account: { id: string } };
    expect((await call('/v1/chat/completions', { model: 'nope', ...msg }, token)).status).toBe(400);
    const pro = await call('/v1/chat/completions', { model: 'anthropic/claude-sonnet-4.5', ...msg }, token);
    expect(pro.status).toBe(403);
    expect(((await pro.json()) as { error: { code: string } }).error.code).toBe('pro_model');
    ledger.grant(account.id, -350);
    const broke = await call('/v1/chat/completions', { model: 'auto', ...msg }, token);
    expect(broke.status).toBe(402);
    expect(((await broke.json()) as { error: { message: string } }).error.message).toMatch(/out of Taraash AI credits/);
    // a credit pack brings it back and unlocks Pro models
    ledger.purchase(account.id, 'pack_5');
    expect((await call('/v1/chat/completions', { model: 'anthropic/claude-sonnet-4.5', ...msg }, token)).status).toBe(200);
  });

  it('keeps admin endpoints behind the admin token', async () => {
    const { call } = setup();
    await call('/v1/account/signup', { email: 'j@example.com', password: 'longenough' });
    expect((await call('/v1/admin/grant', { email: 'j@example.com', credits: 10 })).status).toBe(403);
    const r = await call('/v1/admin/purchase', { email: 'j@example.com', product: 'creator_year' }, 'admin-secret');
    expect(((await r.json()) as { account: { plan: string } }).account.plan).toBe('creator');
    const models = (await (await call('/v1/models')).json()) as { data: { id: string; tier: string }[] };
    expect(models.data.find((m) => m.id === 'auto')?.tier).toBe('standard');
  });

  it("caps what the free plan costs in a day, everyone together, but never makes paying accounts wait", async () => {
    const { call, ledger } = setup({ cost: 0.3, cfg: { freeDailyBudgetUsd: 0.5, signupCredits: 3000 } });
    const msg = { model: 'auto', messages: [{ role: 'user', content: 'Hi' }] };
    const signup = async (email: string) => ((await (await call('/v1/account/signup', { email, password: 'longenough' }, undefined, )).json()) as { token: string; account: { id: string } });
    const a = await signup('fa@example.com');
    const b = await signup('fb@example.com');
    expect((await call('/v1/chat/completions', msg, a.token)).status).toBe(200);
    expect((await call('/v1/chat/completions', msg, b.token)).status).toBe(200);
    expect(ledger.freeSpentToday()).toEqual({ usd: 0.6, requests: 2 });
    // the budget is spent: free accounts wait until tomorrow and hear how to keep going for free
    const r = await call('/v1/chat/completions', msg, a.token);
    expect(r.status).toBe(429);
    const err = ((await r.json()) as { error: { code: string; message: string } }).error;
    expect(err.code).toBe('free_budget');
    expect(err.message).toMatch(/free AI is used up.*Gemini key/s);
    // a paying account goes on, and doesn't count toward the free budget
    ledger.purchase(b.account.id, 'pack_5');
    expect((await call('/v1/chat/completions', msg, b.token)).status).toBe(200);
    expect(ledger.freeSpentToday().requests).toBe(2);
    const stats = (await (await call('/v1/admin/stats', undefined, 'admin-secret')).json()) as { freeToday: { spentUsd: number; budgetUsd: number } };
    expect(stats.freeToday).toMatchObject({ spentUsd: 0.6, budgetUsd: 0.5 });
    // 0 turns free AI off
    const off = setup({ cfg: { freeDailyBudgetUsd: 0 } });
    const c = (await (await off.call('/v1/account/signup', { email: 'fc@example.com', password: 'longenough' })).json()) as { token: string };
    expect((await off.call('/v1/chat/completions', msg, c.token)).status).toBe(429);
  });

  it('starts the free budget again each UTC day', () => {
    const c = clock(Date.UTC(2026, 4, 3, 23, 30));
    const l = new Ledger(':memory:', cfg, c.now);
    l.addFreeSpend(0.25);
    expect(l.freeSpentToday().usd).toBe(0.25);
    expect(l.freeBudgetResetsAt()).toBe(Date.UTC(2026, 4, 4));
    c.set(Date.UTC(2026, 4, 4, 0, 1));
    expect(l.freeSpentToday()).toEqual({ usd: 0, requests: 0 });
  });
});

describe('email verification', () => {
  it('holds the free credits until the emailed code is entered', async () => {
    const vcfg = { ...cfg, verifyEmail: true, publicWebUrl: 'https://web.test' };
    const ledger = new Ledger(':memory:', vcfg);
    const sent: { to: string; subject: string; text: string }[] = [];
    const app = createCloudApp({ cfg: vcfg, ledger, catalog: DEFAULT_MODELS, fetch: fakeUpstream([], { cost: 0.001 }), mail: async (m) => void sent.push(m) });
    const post = (path: string, body: unknown, token?: string) => app.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    const inviter = ledger.signup({ email: 'host@example.com', password: 'longenough' });
    const r = (await (await post('/v1/account/signup', { email: 'new@example.com', password: 'longenough', referral: inviter.account.referralCode })).json()) as { token: string; verifyCode?: string; account: { verified: boolean; pendingCredits: number; credits: { total: number } } };
    expect(r.verifyCode).toBeUndefined(); // only ever in the email
    expect(r.account).toMatchObject({ verified: false, pendingCredits: 300 + 100 + 50, credits: { total: 0 } });
    expect(sent).toHaveLength(1);
    const code = /\b(\d{6})\b/.exec(sent[0]!.subject)![1]!;
    expect(sent[0]!.text).toContain(`https://web.test/verify?email=new%40example.com&code=${code}`);

    // no credits yet: the AI says how to get them
    const ai = await post('/v1/chat/completions', { model: 'auto', messages: [{ role: 'user', content: 'Hi' }] }, r.token);
    expect(ai.status).toBe(402);
    expect(((await ai.json()) as { error: { code: string } }).error.code).toBe('verify_email');

    // wrong codes count; the right one releases the credits, once
    const wrong = code === '000000' ? '111111' : '000000';
    expect((await post('/v1/account/verify', { email: 'new@example.com', code: wrong })).status).toBe(400);
    const ok = (await (await post('/v1/account/verify', { email: 'NEW@example.com', code })).json()) as { verified: boolean; credits: { total: number; monthly: number; bonus: number } };
    expect(ok).toMatchObject({ verified: true, credits: { total: 450, monthly: 50, bonus: 400 } });
    expect(((await (await post('/v1/account/verify', { email: 'new@example.com', code })).json()) as { credits: { total: number } }).credits.total).toBe(450);
    expect((await post('/v1/chat/completions', { model: 'auto', messages: [{ role: 'user', content: 'Hi' }] }, r.token)).status).toBe(200);
    // already confirmed: no new code
    expect(((await (await post('/v1/account/verify/resend', {}, r.token)).json()) as { verified: boolean }).verified).toBe(true);
  });

  it('allows 5 tries a code and 5 codes an hour', () => {
    const l = new Ledger(':memory:', { ...cfg, verifyEmail: true });
    const { account, verifyCode } = l.signup({ email: 'slow@example.com', password: 'longenough' });
    const bad = verifyCode === '123456' ? '654321' : '123456';
    for (let i = 0; i < 5; i++) expect(() => l.verifyEmail('slow@example.com', bad)).toThrow(/not right/);
    expect(() => l.verifyEmail('slow@example.com', verifyCode!)).toThrow(/Too many wrong codes/);
    const fresh = l.resendVerifyCode(account.id)!;
    expect(l.verifyEmail('slow@example.com', fresh.code).verified).toBe(true);
    const l2 = new Ledger(':memory:', { ...cfg, verifyEmail: true });
    const u = l2.signup({ email: 'many@example.com', password: 'longenough' }).account;
    for (let i = 0; i < 4; i++) l2.resendVerifyCode(u.id);
    expect(() => l2.resendVerifyCode(u.id)).toThrow(/Too many codes/);
  });

  it('keeps accounts from before verification existed as they were', () => {
    const l = new Ledger(':memory:', { ...cfg, verifyEmail: true });
    l.db.exec("INSERT INTO users (id, email, pass, period_start, created_at, referral_code, monthly, bonus) VALUES ('u_old', 'old@example.com', 'x', 0, 0, 'OLDCODE1', 50, 300)");
    expect(l.account('u_old')).toMatchObject({ verified: true, pendingCredits: 0 });
  });
});
