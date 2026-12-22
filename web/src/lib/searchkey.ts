import { useEffect } from 'react';
import { useSearchParams } from 'react-router';

// Search text (a customer's mobile, bank account number...) stays out of the address bar, so it doesn't land in
// browser history or synced history. The address carries a short key; the text is kept for this tab only, so
// refresh and Back still show the same results. An old-style ?q= link still opens: it is swapped for a key at once.
const PREFIX = 'saakh-q-';

export function keyFor(text: string): string {
  const k = Math.random().toString(36).slice(2, 8);
  sessionStorage.setItem(PREFIX + k, text);
  return k;
}

export function useSearchKey() {
  const [params, setParams] = useSearchParams();
  const old = params.get('q');
  useEffect(() => {
    if (old === null) return;
    const next = new URLSearchParams(params);
    next.delete('q');
    if (old) next.set('s', keyFor(old));
    setParams(next, { replace: true });
  }, [old, params, setParams]);
  const key = params.get('s') ?? '';
  const q = old ?? ((key && sessionStorage.getItem(PREFIX + key)) || '');
  return { q, key, params, setParams };
}
