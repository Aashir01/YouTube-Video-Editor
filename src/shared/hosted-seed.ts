/**
 * Website studios: the person's Taraash AI sign-in and the website's defaults, applied to the
 * studio's settings when it starts (the studio does this itself, from what the hub hands it, so
 * the hub never needs to touch the person's files).
 */
export interface HostedAccount {
  token: string;
  email: string;
  plan: string;
  /** frames each render works on at once (first start) */
  renderConcurrency?: number;
  /** a YouTube Data API key the website shares (idea radar) */
  youtubeApiKey?: string;
}

export const applyHostedAccount = (raw: Record<string, any>, a: HostedAccount): Record<string, any> => {
  const s = structuredClone(raw ?? {});
  const fresh = !s.cloud?.email;
  s.cloud = { ...(s.cloud ?? {}), url: '', token: a.token, email: a.email, plan: a.plan };
  s.llm ??= {};
  // Taraash AI runs the Director unless the person chose another model
  if (!s.llm.main) s.llm.main = { providerId: 'taraash', model: 'auto' };
  if (!s.llm.fast) s.llm.fast = { providerId: 'taraash', model: 'auto-fast' };
  if (fresh && a.renderConcurrency) s.render = { ...(s.render ?? {}), concurrency: a.renderConcurrency };
  if (a.youtubeApiKey) s.keys = { ...(s.keys ?? {}), youtube: s.keys?.youtube || a.youtubeApiKey };
  s.mcpServers = {};
  return s;
};
