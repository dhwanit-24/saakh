import { afterEach, describe, expect, it, vi } from 'vitest';
import { call, supabase } from './supabase';

// A fake answer from supabase.rpc(...).abortSignal(...): each entry is what one try gives back.
function answers(...tries: ({ data: unknown } | { error: { message: string } })[]) {
  const rpc = vi.spyOn(supabase, 'rpc');
  for (const t of tries) {
    rpc.mockImplementationOnce((() => ({ abortSignal: () => Promise.resolve({ data: null, error: null, ...t }) })) as never);
  }
  return rpc;
}

describe('calls to Saakh when the connection is bad', () => {
  afterEach(() => vi.restoreAllMocks());

  it('a look-up that got no answer is tried once more', async () => {
    const rpc = answers({ error: { message: 'TimeoutError: signal timed out' } }, { data: { name: 'Rahul' } });
    await expect(call('open_person', { p_person_id: 'x' })).resolves.toEqual({ name: 'Rahul' });
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('a look-up is not tried a third time', async () => {
    const rpc = answers({ error: { message: 'TimeoutError: signal timed out' } }, { error: { message: 'TimeoutError: signal timed out' } });
    await expect(call('me')).rejects.toMatchObject({ message: /timed out/ });
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('a lock is never sent twice by itself', async () => {
    const rpc = answers({ error: { message: 'TimeoutError: signal timed out' } }, { data: 'id' });
    await expect(call('lock_person', { p_phone: '9815000001' })).rejects.toMatchObject({ message: /timed out/ });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('a real answer from Saakh (like a refused action) is not retried', async () => {
    const rpc = answers({ error: { message: 'saakh:page_limit' } });
    await expect(call('open_person', { p_person_id: 'x' })).rejects.toMatchObject({ message: 'saakh:page_limit' });
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
