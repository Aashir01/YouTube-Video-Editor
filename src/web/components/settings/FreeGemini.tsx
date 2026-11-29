import React, { useState } from 'react';
import { toast } from 'sonner';
import { Check, ExternalLink, KeyRound, Sparkles } from 'lucide-react';
import { PRODUCT } from '../../../shared/product';
import { api, type CloudStatus } from '../../lib/api';
import { useStudio } from '../../lib/store';
import { cn, errorText } from '../../lib/utils';
import { Badge, Spinner } from '../ui';

/**
 * Free forever: the person's own Gemini key from Google AI Studio runs the Director, so the AI costs
 * neither them nor us anything. Three steps, no Google Cloud project needed.
 */
export const FreeGemini: React.FC<{ status: CloudStatus; onChange: (s: CloudStatus) => void; className?: string }> = ({ status, onChange, className }) => {
  const g = status.gemini;
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const refreshSystem = useStudio((s) => s.refreshSystem);
  if (!g) return null;
  const run = async (fn: () => Promise<CloudStatus>, done: (s: CloudStatus) => string) => {
    setBusy(true);
    setError('');
    try {
      const s = await fn();
      onChange(s);
      void refreshSystem();
      toast.success(done(s));
      setKey('');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  if (g.connected)
    return (
      <div className={cn('rounded-xl border border-ok/30 bg-ok/[0.06] p-4', className)} data-testid="free-gemini">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Check className="size-4 text-ok" /> Your free Gemini key is connected
          <Badge tone="ok">free</Badge>
        </div>
        <p className="mt-1 text-[11px] leading-relaxed text-muted">
          {g.inUse ? (
            <>
              The Director runs on <span className="font-mono text-text">{g.model}</span> with your own key: it uses none of your {PRODUCT.name} credits. Google's free tier has limits per minute and per day.
            </>
          ) : (
            <>The key is saved, but the Director uses {PRODUCT.name} AI right now.</>
          )}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {status.signedIn && g.inUse && (
            <button className="btn btn-sm" disabled={busy} onClick={() => void run(() => api.cloudUse(), () => `The Director runs on ${PRODUCT.name} AI again`)}>
              Use {PRODUCT.name} AI credits instead
            </button>
          )}
          <button className="btn btn-sm btn-ghost text-dim" disabled={busy} onClick={() => void run(() => api.disconnectGemini(), () => 'Gemini key removed')}>
            Remove key
          </button>
        </div>
      </div>
    );
  return (
    <div className={cn('rounded-xl border border-accent-2/30 bg-accent-2/[0.06] p-4', className)} data-testid="free-gemini">
      <button className="flex w-full items-center gap-2 text-left text-sm font-semibold" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <KeyRound className="size-4 text-accent-2-ink" />
        <span className="flex-1">Free forever: use your own Google Gemini key</span>
        <Badge tone="accent">1 minute</Badge>
      </button>
      <p className="mt-1 text-[11px] leading-relaxed text-muted">Google gives everyone a free Gemini API key. Connect yours and the Director runs on Gemini without using credits, even when your free credits run out.</p>
      {open ? (
        <div className="mt-3 grid gap-2.5 text-xs">
          <ol className="grid gap-1.5 text-muted">
            <li>
              <span className="font-semibold text-text">1.</span> Open{' '}
              <a className="font-semibold text-accent-2-ink hover:underline" href={g.keyUrl} target="_blank" rel="noreferrer">
                Google AI Studio <ExternalLink className="inline size-3" />
              </a>{' '}
              and sign in with any Google account.
            </li>
            <li>
              <span className="font-semibold text-text">2.</span> Click <b>Create API key</b>, then copy the key (it starts with “AIza”).
            </li>
            <li>
              <span className="font-semibold text-text">3.</span> Paste it here:
            </li>
          </ol>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void run(() => api.connectGemini(key), (s) => `The Director now runs free on ${s.gemini?.model ?? 'Gemini'}`);
            }}
          >
            <input className="field flex-1 font-mono text-xs" aria-label="Gemini API key" placeholder="AIza…" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" spellCheck={false} />
            <button className="btn btn-primary btn-sm" disabled={busy || key.trim().length < 10}>
              {busy ? <Spinner /> : <Sparkles className="size-3.5" />} Connect
            </button>
          </form>
          {error && <div className="rounded-lg bg-danger/10 px-3 py-2 text-danger">{error}</div>}
          <p className="text-[10px] leading-relaxed text-dim">The key stays in your {PRODUCT.name} settings and is only sent to Google. Google's free tier has limits per minute and per day, and Google may use free-tier requests to improve its products.</p>
        </div>
      ) : (
        <button className="btn btn-sm mt-3" onClick={() => setOpen(true)}>
          Set it up
        </button>
      )}
    </div>
  );
};
