/** The website's own pages (everything else is the person's studio). Plain HTML, no scripts needed. */

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const STYLE = `
:root { color-scheme: dark; --bg:#05060a; --panel:rgba(255,255,255,.04); --line:rgba(255,255,255,.1); --text:#eef0f7; --muted:#a3a9bb; --dim:#6f768a; --accent:#ff5a1f; --accent2:#8b7bff; --danger:#ff4d6d; }
* { box-sizing: border-box; }
body { margin:0; min-height:100vh; font: 15px/1.5 Inter, system-ui, -apple-system, 'Segoe UI', sans-serif; color:var(--text);
  background: radial-gradient(60% 50% at 15% 0%, rgba(255,90,31,.16), transparent 70%), radial-gradient(50% 50% at 90% 10%, rgba(139,123,255,.16), transparent 70%), var(--bg); }
.wrap { max-width: 1060px; margin: 0 auto; padding: 28px 20px 60px; display: grid; grid-template-columns: 1.15fr .85fr; gap: 48px; align-items: center; min-height: 100vh; }
@media (max-width: 860px) { .wrap { grid-template-columns: 1fr; gap: 28px; padding-top: 24px; } }
.brand { display:flex; align-items:center; gap:10px; font-weight:700; font-size:18px; letter-spacing:-.02em; }
.logo { width:34px; height:34px; border-radius:10px; background:var(--accent); display:grid; place-items:center; box-shadow:0 6px 20px -6px rgba(255,90,31,.6); }
h1 { font-size: clamp(32px, 5vw, 50px); line-height:1.05; letter-spacing:-.035em; margin: 22px 0 14px; }
h1 span { background: linear-gradient(90deg, var(--accent), var(--accent2)); -webkit-background-clip:text; background-clip:text; color:transparent; }
.lead { color:var(--muted); font-size:16px; max-width: 520px; }
ul.feats { list-style:none; padding:0; margin: 22px 0 0; display:grid; gap:9px; color:var(--muted); font-size:14px; }
ul.feats li::before { content:'✦'; color:var(--accent); margin-right:9px; }
.card { background: var(--panel); border:1px solid var(--line); border-radius: 18px; padding: 22px; backdrop-filter: blur(20px); box-shadow: 0 30px 80px -30px rgba(0,0,0,.9); }
.tabs { display:flex; gap:4px; background: rgba(0,0,0,.3); padding:3px; border-radius:10px; margin-bottom:16px; }
.tabs a { flex:1; text-align:center; padding:7px; border-radius:8px; color:var(--muted); text-decoration:none; font-weight:600; font-size:13px; }
.tabs a.on { background: rgba(255,255,255,.09); color:var(--text); }
label { display:block; font-size:12px; color:var(--dim); margin: 10px 0 4px; font-weight:600; }
input { width:100%; padding:10px 12px; border-radius:10px; border:1px solid var(--line); background: rgba(0,0,0,.35); color:var(--text); font:inherit; }
input:focus { outline: none; border-color: rgba(255,90,31,.7); }
button { width:100%; margin-top:16px; padding: 11px; border:0; border-radius: 10px; background: var(--accent); color:#fff; font: 600 15px inherit; font-family: inherit; cursor:pointer; box-shadow: 0 8px 24px -10px rgba(255,90,31,.8); }
.err { margin-top: 12px; padding: 9px 12px; border-radius: 10px; background: rgba(255,77,109,.12); color: var(--danger); font-size: 13px; }
.note { margin-top: 12px; color: var(--dim); font-size: 12px; text-align:center; }
.foot { color: var(--dim); font-size: 12px; margin-top: 26px; }
`;

const page = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="Cutroom: an AI video editor for YouTube creators. Edit, caption, make Shorts and publish, with an AI Director.">
<style>${STYLE}</style></head><body>${body}</body></html>`;

const LOGO = `<span class="logo"><svg viewBox="0 0 24 24" width="18" height="18" fill="#fff"><path d="M8 5v14l11-7z"/></svg></span>`;

export const authPage = (opts: { mode: 'signup' | 'login'; error?: string; email?: string; name?: string; invite?: string; next?: string }) => {
  const signup = opts.mode === 'signup';
  const hidden = opts.next ? `<input type="hidden" name="next" value="${esc(opts.next)}">` : '';
  const q = (m: string) => `/${m}${opts.invite ? `?invite=${encodeURIComponent(opts.invite)}` : ''}`;
  return page(
    signup ? 'Cutroom: create your free account' : 'Cutroom: sign in',
    `<main class="wrap">
  <section>
    <div class="brand">${LOGO} Cutroom</div>
    <h1>Edit YouTube videos with an <span>AI Director</span></h1>
    <p class="lead">Describe the video you want. The Director scripts, cuts, captions, adds music and graphics, finds your best Shorts and gets it ready for YouTube. Right here in your browser.</p>
    <ul class="feats">
      <li>Free AI credits to start, no API keys</li>
      <li>Find Shorts, auto captions, subtitles in other languages</li>
      <li>Retention coach, multicam podcasts, background removal</li>
      <li>Creator plan $3 a month, or pay as you go</li>
    </ul>
  </section>
  <section class="card">
    <div class="tabs"><a href="${q('signup')}" class="${signup ? 'on' : ''}">Create account</a><a href="${q('login')}" class="${signup ? '' : 'on'}">Sign in</a></div>
    <form method="post" action="/${opts.mode}">
      ${hidden}
      ${signup ? `<label for="name">Name (optional)</label><input id="name" name="name" autocomplete="name" value="${esc(opts.name ?? '')}">` : ''}
      <label for="email">Email</label><input id="email" name="email" type="email" required autocomplete="email" value="${esc(opts.email ?? '')}">
      <label for="password">Password</label><input id="password" name="password" type="password" required minlength="${signup ? 8 : 1}" autocomplete="${signup ? 'new-password' : 'current-password'}">
      ${signup ? `<label for="invite">Invite code (optional)</label><input id="invite" name="invite" value="${esc(opts.invite ?? '')}" style="text-transform:uppercase">` : ''}
      ${opts.error ? `<div class="err" role="alert">${esc(opts.error)}</div>` : ''}
      <button type="submit">${signup ? 'Create account and get free credits' : 'Sign in'}</button>
    </form>
    <div class="note">${signup ? 'Free to start. Your projects stay private to your account.' : '<a href="/forgot" style="color:#c7beff">Forgot your password?</a>'}</div>
    <div class="note"><a href="/privacy" style="color:#6f768a">Privacy</a> · <a href="/terms" style="color:#6f768a">Terms</a></div>
  </section>
</main>`,
  );
};

const smallCard = (title: string, inner: string) =>
  page(`Cutroom: ${title}`, `<main class="wrap" style="grid-template-columns:1fr;max-width:480px"><section class="card"><div class="brand">${LOGO} Cutroom</div><h1 style="font-size:26px">${esc(title)}</h1>${inner}</section></main>`);

export const forgotPage = (opts: { email?: string; error?: string } = {}) =>
  smallCard(
    'Reset your password',
    `<p class="lead" style="font-size:14px">Enter the email of your account. We'll send a link to choose a new password.</p>
<form method="post" action="/forgot"><label for="email">Email</label><input id="email" name="email" type="email" required autocomplete="email" value="${esc(opts.email ?? '')}">
${opts.error ? `<div class="err" role="alert">${esc(opts.error)}</div>` : ''}<button type="submit">Send the reset link</button></form>
<div class="note"><a href="/login" style="color:#c7beff">Back to sign in</a></div>`,
  );

export const resetPage = (opts: { code: string; error?: string }) =>
  smallCard(
    'Choose a new password',
    `<form method="post" action="/reset"><input type="hidden" name="code" value="${esc(opts.code)}">
<label for="password">New password</label><input id="password" name="password" type="password" required minlength="8" autocomplete="new-password">
<label for="confirm">The same again</label><input id="confirm" name="confirm" type="password" required minlength="8" autocomplete="new-password">
${opts.error ? `<div class="err" role="alert">${esc(opts.error)}</div>` : ''}<button type="submit">Save and sign in</button></form>
<div class="note">This signs you out on your other devices.</div>`,
  );

export const verifyPage = (opts: { email: string; credits?: number; error?: string; info?: string; next?: string }) =>
  smallCard(
    'Confirm your email',
    `<p class="lead" style="font-size:14px">We sent a 6-digit code to <b>${esc(opts.email)}</b>. Enter it to get your ${opts.credits ? `${opts.credits} ` : ''}free AI credits. Check your spam folder if it isn't in your inbox.</p>
<form method="post" action="/verify"><input type="hidden" name="email" value="${esc(opts.email)}">${opts.next ? `<input type="hidden" name="next" value="${esc(opts.next)}">` : ''}
<label for="code">Code</label><input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required style="font-size:22px;letter-spacing:8px;text-align:center;font-family:monospace">
${opts.error ? `<div class="err" role="alert">${esc(opts.error)}</div>` : ''}${opts.info ? `<div class="note" role="status" style="color:#a3a9bb">${esc(opts.info)}</div>` : ''}<button type="submit">Confirm and get my credits</button></form>
<form method="post" action="/verify/resend"><input type="hidden" name="email" value="${esc(opts.email)}"><button type="submit" style="background:rgba(255,255,255,.08);box-shadow:none;margin-top:10px">Send a new code</button></form>
<div class="note"><a href="${esc(opts.next ?? '/')}" style="color:#c7beff">Skip for now and open my studio</a></div>`,
  );

/**
 * The Privacy Policy and Terms pages Google asks for before approving the YouTube sign-in. These
 * are starting points to review (ideally with a lawyer); put your own HTML in HUB_DATA/privacy.html
 * or HUB_DATA/terms.html to replace them.
 */
export const legalPage = (kind: 'privacy' | 'terms', site: string, contact: string, custom?: string) => {
  const title = kind === 'privacy' ? 'Privacy Policy' : 'Terms of Service';
  const body =
    custom ??
    (kind === 'privacy'
      ? `<p>Cutroom (“we”) runs the Cutroom website at ${esc(site)}, an AI video editor. This policy says what we collect and why.</p>
<h2>What we keep</h2><ul>
<li><b>Your account:</b> your email, name (if you give one) and a hashed password.</li>
<li><b>Your projects:</b> the media you upload and the projects, renders and settings you make, stored on our server so you can edit them. Only your account can open them.</li>
<li><b>AI use:</b> for each AI request, the model, the number of tokens and the cost, to charge credits. The content of your requests is sent to the AI provider that answers it (through OpenRouter) and is not kept by us beyond your project.</li>
<li><b>Payments:</b> what you bought and when. Card or wallet details are handled by the payment provider, not us.</li></ul>
<h2>Google and YouTube</h2>
<p>If you connect your YouTube channel, Cutroom asks Google for permission to upload videos to your channel, to read your channel's name, and to add captions to the videos you upload. Cutroom uses this access only when you ask it to upload or schedule a video. We store the access Google gives us (a refresh token) on our server so uploads work later; you can remove it any time with Disconnect in Settings → YouTube, or at <a href="https://myaccount.google.com/permissions">myaccount.google.com/permissions</a>.</p>
<p>Cutroom's use of information received from Google APIs adheres to the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements. Cutroom uses the YouTube API Services; by connecting YouTube you also agree to the <a href="https://www.youtube.com/t/terms">YouTube Terms of Service</a>, and Google's use of data is described in the <a href="https://policies.google.com/privacy">Google Privacy Policy</a>. We do not sell this data, use it for advertising, or let people read it.</p>
<h2>Deleting your data</h2><p>Ask us at ${esc(contact)} to delete your account and everything in it; we do it within 30 days (backups roll over within a further 30).</p>
<h2>Contact</h2><p>${esc(contact)}</p>`
      : `<p>By using Cutroom at ${esc(site)} you agree to these terms.</p>
<h2>Your content</h2><p>You keep all rights to what you upload and make. You give us only the permission needed to store and process it to provide the service. Only upload what you have the right to use.</p>
<h2>Acceptable use</h2><p>Don't use Cutroom for anything illegal, to infringe others' rights, to make spam, or to try to break or overload the service. We may suspend accounts that do.</p>
<h2>AI credits and payments</h2><p>Free credits are a gift and may change. Bought credits don't expire; plans renew only when you pay again. AI output can be wrong: check what you publish.</p>
<h2>YouTube</h2><p>Uploading to YouTube through Cutroom is subject to the <a href="https://www.youtube.com/t/terms">YouTube Terms of Service</a>.</p>
<h2>The service</h2><p>Cutroom is provided as it is, without warranties. We aren't liable for lost data or indirect damages; keep copies of important work. We may change these terms and will say so on this page.</p>
<h2>Contact</h2><p>${esc(contact)}</p>`);
  return page(`Cutroom: ${title}`, `<main class="wrap" style="display:block;max-width:760px;min-height:0"><div class="brand">${LOGO} Cutroom</div><h1 style="font-size:32px">${title}</h1><div class="lead" style="max-width:none">${body}</div><p class="foot"><a href="/" style="color:#c7beff">Cutroom</a> · <a href="/privacy" style="color:#c7beff">Privacy</a> · <a href="/terms" style="color:#c7beff">Terms</a></p></main>`);
};

export const messagePage = (title: string, text: string, link?: { href: string; label: string }) =>
  page(`Cutroom: ${title}`, `<main class="wrap" style="grid-template-columns:1fr;max-width:560px"><section class="card"><div class="brand">${LOGO} Cutroom</div><h1 style="font-size:28px">${esc(title)}</h1><p class="lead">${esc(text)}</p>${link ? `<p><a href="${esc(link.href)}" style="color:#c7beff">${esc(link.label)}</a></p>` : ''}</section></main>`);
