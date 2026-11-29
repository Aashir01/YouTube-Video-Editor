# The Taraash website

People use Taraash in their browser: they create an account and work in their own private studio. That studio is the same editor as the desktop app, with the Director already signed in to Taraash AI. Nothing to install.

```
browser ─ https ─▶ Caddy ─▶ web hub (src/hub, :8080) ──▶ studio of person A (127.0.0.1:random)
                              │  sign-up / sign-in       ──▶ studio of person B
                              │  session cookie            (started on demand, stopped when idle)
                              ▼
                       Taraash Cloud (:8787): accounts, credits, AI gateway
```

- **The hub** shows the sign-up page, which is also the landing page. Accounts are Taraash Cloud accounts. A new account then lands on `/verify` to enter the 6-digit code from its email (that's when the free credits arrive); it can skip that and enter the code later in Settings. The link in the email works too, even on another device.
  - **Sessions:** after sign-in the browser holds only a random session id, in an HttpOnly, SameSite cookie. The person's Cloud token stays on the server.
  - **Passing traffic through:** every other request goes to that person's studio, including live updates, uploads and video seeking.
- **A studio** is the normal app in website mode (`TARAASH_HOSTED=1`). It has its own data folder (`HUB_DATA/users/<account>/data`) and listens only on 127.0.0.1.
  - **Start and stop:** it starts on first use, in a second or two. It stops after `HUB_IDLE_MINUTES` without use, unless it is rendering, running the Director or working on a job.
  - **Shared caches:** studios share the render bundle and AI models (`HUB_DATA/shared-cache`), so only the first render ever bundles.
- **Website mode** changes four things:
  - No MCP: MCP servers start programs, and there is no `/mcp` endpoint.
  - Server-side downloads of user-given URLs can't reach private networks: the hub, other studios, or the cloud provider's metadata service.
  - A storage quota by plan, and an upload size limit.
  - Renders up to 1080p, with a limited number of frames worked on at once.

## Deploy

The website runs on the same server as Taraash Cloud.

1. Point a domain at the server, for example `cutroom.aashirnoman.dev`, with an A record.
2. Run, as root:

```bash
curl -fsSL https://raw.githubusercontent.com/Aashir01/YouTube-Video-Editor/main/scripts/setup-web-server.sh | WEB_DOMAIN=cutroom.aashirnoman.dev bash
```

[scripts/setup-web-server.sh](../scripts/setup-web-server.sh) does the following:

- installs FFmpeg, fonts and the libraries the render browser needs;
- updates the code and builds the editor;
- downloads the render browser;
- writes `.env.hub`;
- runs the hub as the `cutroom-web` systemd service, with its memory capped below the server's;
- adds the domain to Caddy without touching the Cloud site.

Run it again to update. Open studios restart.

## Settings (`.env.hub`)

| | Default | |
|---|---|---|
| `CLOUD_URL` | `http://127.0.0.1:8787` | Taraash Cloud on the same server; the hub passes each visitor's address on for its sign-up limits |
| `HUB_MAX_APPS` | 40 | studios running at once; when full, the one unused longest (and not busy) stops |
| `HUB_IDLE_MINUTES` | 20 | stop a studio this long after its last use (an open tab counts as use) |
| `STORAGE_FREE_MB` / `STORAGE_CREATOR_MB` | 3000 / 30000 | storage per person, by plan (read when the studio starts) |
| `MAX_UPLOAD_MB` | 4096 | largest single upload |
| `RENDER_CONCURRENCY` | 2 | frames each render works on at once |
| `STUDIO_MEMORY_MB` | 3072 | memory each studio's Node process may use |
| `HUB_ISOLATE` | off (on from the setup script) | run each studio as its own system user |
| `HUB_UID_BASE`, `HUB_STUDIO_GID` | 200000, 200000 | the studios' system user ids and their group |
| `YOUTUBE_API_KEY` | | a Data API key every studio's idea radar may use (one shared daily quota) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | | Taraash's Google sign-in, so people connect YouTube in one click (see below) |
| `CONTACT_EMAIL` | | shown on the Privacy and Terms pages |

**Sizing:** an idle studio uses about 150–300 MB. Rendering is CPU-bound and shared between everyone, so with 4 vCPU only a few renders run quickly at the same time.

**Watching it:**
- `curl 127.0.0.1:8080/hub/health` shows how many studios are running.
- `journalctl -u cutroom-web` shows the hub's log.
- Each studio's log is `HUB_DATA/logs/<account>.log`.

## Local AI models

Transcription (Whisper) and AI voices (Kokoro) run on the server, for free, no credits used. The setup script downloads their models once into `HUB_DATA/shared-cache/models` (about 165 MB, [scripts/preload-models.mjs](../scripts/preload-models.mjs)), so studios only read them.

When the website starts, it opens what it put in the shared cache to the studios' group. If a studio still can't write where a model goes, it uses its own cache instead.

## Isolation

With `HUB_ISOLATE=1`, which the setup script turns on, each studio runs as its own system user: 200000 and up, one per account, in the `cutroom-studios` group. Even a studio that was broken into can't reach anyone else.

- **Its folder:** `HUB_DATA/users/<account>` belongs to that user with mode 700. Other studios can't open it, and neither can the hub.
- **No privileges:** a studio starts through `setpriv` with no capabilities and *no new privileges*. Nothing it runs (FFmpeg, the render browser, the AI's tools) can become anyone else.
- **Secrets stay out of reach:** studios read the app's code, but not `.env.cloud` or `.env.hub` (600), the accounts or sessions databases, or other studios' logs (`HUB_DATA/logs`, readable only by the hub).
- **A secret per studio:** the hub sends a secret with every request it passes on, and a studio refuses requests without it. Another studio, or a page rendering in a browser, can't talk to it on 127.0.0.1. Its own render browser gets media with the secret as a key.
- **Shared caches:** studios share only `HUB_DATA/shared-cache` (the render bundle and AI models), through their group.
- **What the hub may do:** the hub service runs as `cutroom` with just `CAP_SETUID CAP_SETGID CAP_CHOWN CAP_KILL`. That is enough to start each studio as its own user, hand it its folder, and stop it, and nothing more.
- **The sign-in:** a studio's Taraash AI sign-in is handed to it when it starts. The studio writes it into its own settings, so the hub never touches a person's files.

## YouTube uploads (Taraash's Google sign-in)

With a Google OAuth client set on the website, Settings → YouTube is a single **Connect your YouTube channel** button. People sign in with Google, pick their channel, and can then upload or schedule from Export or the Shorts autopilot. Without one, the section asks each person for their own Google project, as in the desktop app.

**Setting it up** (in [Google Cloud Console](https://console.cloud.google.com/), about 20 minutes):

1. **Project:** create a project, for example "Taraash". Under **APIs & Services → Library**, enable **YouTube Data API v3**.
2. **Branding** (Google Auth Platform → Branding):
   - app name **Taraash**, a support email and a logo;
   - home page `https://cutroom.aashirnoman.dev`;
   - privacy policy `https://cutroom.aashirnoman.dev/privacy`;
   - terms `https://cutroom.aashirnoman.dev/terms`;
   - authorized domain `aashirnoman.dev`.
3. **Audience:** choose **External**.
4. **Data access:** add the scopes `…/auth/youtube.upload`, `…/auth/youtube.readonly` and `…/auth/youtube.force-ssl` (the last one is for captions).
5. **Clients:** choose **Create client** → **Web application**, with the authorized redirect URI `https://cutroom.aashirnoman.dev/api/youtube/callback`.
6. **Connect it to the website:** put the client ID and secret in `.env.hub` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, with `CONTACT_EMAIL` set to your support email. Then run `systemctl restart cutroom-web`.

**Before Google approves:**

- **Testing mode:** the app starts in *Testing*. Only test users you add under **Audience** (up to 100 Google accounts) can connect, and Google makes them re-connect every 7 days.
- **Approval:** to open it to everyone, choose **Publish app**, then go through verification. Google wants the Privacy and Terms pages, a short video showing the sign-in and an upload, and why each scope is needed. It usually takes a few days to a few weeks.
- **Upload quota:** the YouTube API gives a project 10,000 quota units a day, and each upload costs about 1,600. That's roughly 6 uploads a day for the whole website. Ask for more with Google's YouTube API quota extension form (an audit) once people start using it.

The Privacy and Terms pages are starting points. Review them, ideally with a lawyer, and replace them by putting your own HTML in `HUB_DATA/privacy.html` and `HUB_DATA/terms.html`.

## Backups

Two layers. Use both.

**1. Whole-server backups at Vultr** cover everything, people's media included:

1. In the [Vultr dashboard](https://my.vultr.com/), open **Products** and click the server (*AI-video-editor*).
2. Open the **Backups** tab and click **Enable Backups**. The cost is about 20% of the server's monthly price.
3. Choose a schedule: **Daily** is best once people use the site, with a time when it's quiet (for example 03:00 in Pakistan).

To restore, use the same tab and **Restore** a backup onto the server, or onto a new one to test first. Take a manual **Snapshot** before big updates too.

**2. Nightly backups on the server** run at 03:30, from `/etc/cron.d/cutroom-backup` ([scripts/backup-cutroom.sh](../scripts/backup-cutroom.sh)). They save the small things you can't make again:

- the accounts database (`cloud.db`);
- the website's sessions database;
- everyone's projects and settings, without their media and renders.

They are written to `/var/backups/cutroom/<date>/`, readable only by root, and the last 7 days are kept. The log is in `/var/log/cutroom-backup.log`. To run one now:

```bash
sudo /usr/local/sbin/cutroom-backup
```

To restore:

```bash
# the accounts database
systemctl stop cutroom-cloud
cp /var/backups/cutroom/2026-12-01/cloud.db /home/cutroom/cloud.db && chown cutroom:cutroom /home/cutroom/cloud.db && chmod 600 /home/cutroom/cloud.db
rm -f /home/cutroom/cloud.db-wal /home/cutroom/cloud.db-shm
systemctl start cutroom-cloud
# people's projects (owners and permissions are kept)
tar -xzf /var/backups/cutroom/2026-12-01/projects.tar.gz -C /home/cutroom/web/users
```

Both layers are on the same server. For a copy somewhere else, copy `/var/backups/cutroom` to another machine or to storage such as Backblaze B2 or Cloudflare R2 (for example with `rclone`) from a second cron line.
