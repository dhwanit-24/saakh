import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { call } from '../../lib/supabase';
import { explain } from '../../lib/errors';
import { useWide } from '../../ui/Frames';
import { Icon } from '../../ui/Icon';
import { Field, focusFirstError } from '../../ui/Field';
import { SectionList } from '../../ui/SectionList';
import { AdminFrame, LoadFailed, useAdminList, useToast } from './Admin';
import { GROUPS, checkSetting, toJson, type Key } from '../../lib/admin';

type All = Record<string, unknown>;
// Limits, payment and help details used across Saakh (designs 46, 53).
export function AdminSettings() {
  const wide = useWide();
  const { rows, failed, reload } = useAdminList<All>('admin_get_settings');
  const [v, setV] = useState<Record<Key, string> | null>(null);
  const [base, setBase] = useState<Record<Key, string> | null>(null); // what the database holds now
  const [errors, setErrors] = useState<Partial<Record<Key | 'form', string>>>({});
  const [busy, setBusy] = useState('');
  const toast = useToast();

  useEffect(() => {
    if (!rows || v) return; // filled once; a reload after saving must not wipe what is being typed
    const x = {} as Record<Key, string>;
    for (const g of GROUPS) for (const k of g.keys) x[k] = rows[k] == null ? '' : String(rows[k]);
    x.payment_message = x.payment_message.replaceAll('{firm}', '{lathi}'); // the screen says "lathi"; both words fill in
    setV(x); setBase(x);
  }, [rows, v]);

  if (failed) return <AdminFrame title="Settings"><LoadFailed what="settings" message={failed} retry={reload} /></AdminFrame>;
  if (!v || !base || !rows) return <AdminFrame title="Settings" sub="Loading…">{null}</AdminFrame>;

  const set = (k: Key) => (x: string) => { setV({ ...v, [k]: x }); setErrors(e => ({ ...e, [k]: undefined, form: undefined })); };
  const save = async (keys: Key[], group: string) => {
    const found: Partial<Record<Key, string>> = {};
    for (const k of keys) { const e = checkSetting(k, v[k]); if (e) found[k] = e; }
    setErrors(found);
    if (Object.keys(found).length) { focusFirstError(); return; }
    const changed = keys.filter(k => toJson(k, v[k]) !== toJson(k, base[k]));
    if (!changed.length) return toast.show('Nothing changed');
    setBusy(group);
    try {
      for (const k of changed) { await call('admin_set_setting', { p_key: k, p_value: toJson(k, v[k]) }); setBase(b => ({ ...b!, [k]: v[k] })); }
      toast.show('Saved');
    } catch (err) { setErrors({ form: explain(err).message }); }
    setBusy('');
  };

  const fields: Record<Key, ReactNode> = {
    typed_search_limit_per_hour: <Field key="s" label="Searches per lathi per hour" value={v.typed_search_limit_per_hour} onChange={set('typed_search_limit_per_hour')} maxLength={9} error={errors.typed_search_limit_per_hour} inputMode="numeric" />,
    page_open_limit_per_hour: <Field key="o" label="Record opens per person per hour" value={v.page_open_limit_per_hour} onChange={set('page_open_limit_per_hour')} maxLength={9} error={errors.page_open_limit_per_hour} inputMode="numeric" />,
    lock_limit_per_hour: <Field key="l" label="New locks per lathi per hour" value={v.lock_limit_per_hour} onChange={set('lock_limit_per_hour')} maxLength={9} error={errors.lock_limit_per_hour} inputMode="numeric" />,
    membership_price_inr: <Field key="p" label="Plan price" pre="₹" value={v.membership_price_inr} onChange={set('membership_price_inr')} error={errors.membership_price_inr} inputMode="numeric" maxLength={9} />,
    payment_whatsapp: <Field key="w" label="Payment WhatsApp number" pre="+91" value={v.payment_whatsapp} onChange={set('payment_whatsapp')} error={errors.payment_whatsapp} kind="phone" />,
    payment_message: <Field key="m" label="Payment message" area max={500} value={v.payment_message} onChange={set('payment_message')} error={errors.payment_message} />,
    help_whatsapp: <Field key="h" label="Help WhatsApp number" pre="+91" value={v.help_whatsapp} onChange={set('help_whatsapp')} error={errors.help_whatsapp} kind="phone" placeholder="Same as payment number" />,
    help_hours: <Field key="t" label="Help hours" value={v.help_hours} onChange={set('help_hours')} error={errors.help_hours} placeholder="e.g. 9 am to 7 pm, Monday to Saturday" />,
  };
  const formError = errors.form && <p className="err" role="alert"><Icon name="alert" size={16} /><span>{errors.form}</span></p>;

  if (wide) {
    return (
      <AdminFrame title="Settings" sub="Limits, payment and help details used across Saakh.">
        <SectionList sections={GROUPS.map(g => ({ id: g.id, name: g.name, body: (
          <form className="panel pad stack g16" noValidate onSubmit={(e: FormEvent) => { e.preventDefault(); save(g.keys, g.id); }}>
            <div className="fieldset">{g.keys.map(k => fields[k])}</div>
            {busy === '' && formError}
            <button className="btn primary small" style={{ alignSelf: 'flex-end' }} disabled={busy === g.id}>{busy === g.id ? 'Saving…' : 'Save'}</button>
          </form>) }))} />
        {toast.el}
      </AdminFrame>
    );
  }
  const all = GROUPS.flatMap(g => g.keys);
  return (
    <AdminFrame title="Settings" sub="Limits, payment and help details used across Saakh.">
      <form className="stack g24" noValidate onSubmit={(e: FormEvent) => { e.preventDefault(); save(all, 'all'); }}>
        {GROUPS.map(g => <section className="stack g12" key={g.id} aria-labelledby={`ps-${g.id}`}><h2 id={`ps-${g.id}`} style={{ fontSize: 18, fontWeight: 600 }}>{g.name}</h2>
          <div className="fieldset">{g.keys.map(k => fields[k])}</div></section>)}
        {formError}
        <button className="btn primary block" disabled={busy === 'all'}>{busy === 'all' ? 'Saving…' : 'Save settings'}</button>
      </form>
      {toast.el}
    </AdminFrame>
  );
}
