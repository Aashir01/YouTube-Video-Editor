import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, RefreshCw } from 'lucide-react';
import { api } from '../../lib/api';
import { cn, errorText } from '../../lib/utils';
import { Spinner } from '../ui';

export type ModelLists = { chat: string[]; image: string[] };

type ProviderLike = { id: string; type: string; name: string; baseUrl?: string; apiKey: string; models: string[] };

// what each key can use, fetched once per provider and key while Settings is open
const cache = new Map<string, Promise<ModelLists>>();
const keyOf = (p: ProviderLike) => `${p.id}|${p.baseUrl ?? ''}|${p.apiKey.slice(-6)}`;

/** Ask the provider which models its key can use (chat and image), once. */
export const fetchModelLists = (p: ProviderLike, fresh = false): Promise<ModelLists> => {
  const k = keyOf(p);
  if (fresh || !cache.has(k)) {
    const pending = api.models(p).then((r) => ({ chat: r.models, image: r.imageModels ?? [] }));
    pending.catch(() => cache.delete(k));
    cache.set(k, pending);
  }
  return cache.get(k)!;
};

/** The live model list of a provider, fetched when it is picked (or asked for again). */
export const useModelLists = (p: ProviderLike | undefined, onFetched?: (lists: ModelLists) => void) => {
  const [lists, setLists] = useState<ModelLists | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const cb = useRef(onFetched);
  cb.current = onFetched;
  const load = (fresh = false) => {
    if (!p) return;
    setLoading(true);
    setError('');
    fetchModelLists(p, fresh)
      .then((l) => {
        setLists(l);
        cb.current?.(l);
      })
      .catch((err) => setError(errorText(err)))
      .finally(() => setLoading(false));
  };
  const key = p ? keyOf(p) : '';
  useEffect(() => {
    setLists(null);
    setError('');
  }, [key]);
  return { lists, loading, error, load };
};

/**
 * A model field: type any id, or pick from the models the provider's key can use (searchable).
 */
export const ModelSelect: React.FC<{
  value: string;
  onChange: (v: string) => void;
  options: string[];
  loading?: boolean;
  error?: string;
  /** asked when the list opens (fetch the models if not done yet) */
  onOpen?: () => void;
  onRefresh?: () => void;
  source?: string;
  placeholder?: string;
  disabled?: boolean;
  label?: string;
  kind?: 'chat' | 'image';
}> = ({ value, onChange, options, loading, error, onOpen, onRefresh, source, placeholder = 'model id', disabled, label, kind = 'chat' }) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? options.filter((m) => m.toLowerCase().includes(q)) : options;
  }, [options, query]);
  const show = () => {
    if (disabled) return;
    setQuery('');
    setOpen(true);
    onOpen?.();
  };
  return (
    <div className="relative" ref={box}>
      <div className="flex">
        <input
          className="field rounded-r-none font-mono text-xs"
          aria-label={label}
          value={value}
          disabled={disabled}
          placeholder={placeholder}
          onFocus={show}
          onChange={(e) => {
            onChange(e.target.value);
            setQuery(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
        />
        <button type="button" className="btn btn-sm rounded-l-none border-l-0 px-2" aria-label={label ? `Choose ${label}` : 'Choose a model'} disabled={disabled} onClick={() => (open ? setOpen(false) : show())}>
          <ChevronDown className="size-3.5" />
        </button>
      </div>
      {open && (
        <div className="absolute left-0 right-0 top-full z-50 mt-1 overflow-hidden rounded-lg border border-line-2 bg-panel shadow-2xl" role="listbox" aria-label={label}>
          <div className="flex items-center gap-2 border-b border-line px-2.5 py-1.5 text-[11px] text-dim">
            <span className="min-w-0 flex-1 truncate">
              {loading ? 'Asking the provider which models this key can use…' : error ? <span className="text-danger">{error}</span> : `${options.length} ${kind === 'image' ? 'image' : 'chat'} model${options.length === 1 ? '' : 's'}${source ? ` from ${source}` : ''}${query ? ` · ${shown.length} match` : ''}`}
            </span>
            {loading ? (
              <Spinner className="size-3" />
            ) : (
              onRefresh && (
                <button type="button" className="hover:text-text" title="Ask the provider again" onClick={onRefresh}>
                  <RefreshCw className="size-3" />
                </button>
              )
            )}
          </div>
          <div className="max-h-64 overflow-y-auto py-1">
            {shown.map((m) => (
              <button
                key={m}
                type="button"
                role="option"
                aria-selected={m === value}
                className={cn('block w-full truncate px-2.5 py-1 text-left font-mono text-xs hover:bg-white/[0.07]', m === value && 'text-accent-ink')}
                title={m}
                onClick={() => {
                  onChange(m);
                  setOpen(false);
                }}
              >
                {m}
              </button>
            ))}
            {!loading && !shown.length && <div className="px-2.5 py-2 text-[11px] text-dim">{options.length ? 'No model matches; the name you typed is used as it is.' : kind === 'image' ? 'This key lists no image models. Type a model id if you know one.' : 'No models listed. Type a model id.'}</div>}
          </div>
        </div>
      )}
    </div>
  );
};
