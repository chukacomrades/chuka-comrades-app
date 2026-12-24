import { useEffect, useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';

type Settings = {
  mpesa_enabled: boolean;
  mpesa_method: 'phone' | 'till' | 'paybill';
  mpesa_phone_number: string;
  mpesa_till_number: string;
  mpesa_paybill_number: string;
  mpesa_account_number: string;
  mpesa_account_name: string;
  bank_enabled: boolean;
  bank_name: string;
  bank_account_name: string;
  bank_account_number: string;
  legacy_mpesa: string;
  legacy_bank: string;
};
const blank: Settings = { mpesa_enabled: false, mpesa_method: 'phone', mpesa_phone_number: '', mpesa_till_number: '', mpesa_paybill_number: '', mpesa_account_number: '', mpesa_account_name: '', bank_enabled: false, bank_name: '', bank_account_name: '', bank_account_number: '', legacy_mpesa: '', legacy_bank: '' };

function makeInstructions(values: Settings) {
  const mpesa = values.mpesa_enabled
    ? values.mpesa_method === 'phone'
      ? `M-Pesa · Send money to ${values.mpesa_phone_number} · Display name: ${values.mpesa_account_name}`
      : values.mpesa_method === 'till'
        ? `M-Pesa · Buy Goods Till ${values.mpesa_till_number} · Display name: ${values.mpesa_account_name}`
        : `M-Pesa · Paybill ${values.mpesa_paybill_number} · Account ${values.mpesa_account_number} · Display name: ${values.mpesa_account_name}`
    : null;
  const bank = values.bank_enabled
    ? `Bank transfer · ${values.bank_name} · Account name: ${values.bank_account_name} · Account number: ${values.bank_account_number}`
    : null;
  return { mpesa_instructions: mpesa, bank_instructions: bank, cash_instructions: null };
}

export default function LandlordPaymentSettings({ userId }: { userId: string }) {
  const [values, setValues] = useState<Settings>(blank);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    const load = async () => {
      if (!supabase) { setError('Supabase is not connected.'); setLoading(false); return; }
      const { data, error: loadError } = await supabase.from('landlord_payment_instructions')
        .select('mpesa_enabled,mpesa_method,mpesa_phone_number,mpesa_till_number,mpesa_paybill_number,mpesa_account_number,mpesa_account_name,bank_enabled,bank_name,bank_account_name,bank_account_number,mpesa_instructions,bank_instructions')
        .eq('landlord_user_id', userId).maybeSingle();
      if (!active) return;
      if (loadError) setError(loadError.message);
      else if (data) setValues({
        mpesa_enabled: data.mpesa_enabled ?? Boolean(data.mpesa_instructions), mpesa_method: data.mpesa_method ?? 'phone',
        mpesa_phone_number: data.mpesa_phone_number ?? '', mpesa_till_number: data.mpesa_till_number ?? '', mpesa_paybill_number: data.mpesa_paybill_number ?? '', mpesa_account_number: data.mpesa_account_number ?? '', mpesa_account_name: data.mpesa_account_name ?? '',
        bank_enabled: data.bank_enabled ?? Boolean(data.bank_instructions), bank_name: data.bank_name ?? '', bank_account_name: data.bank_account_name ?? '', bank_account_number: data.bank_account_number ?? '',
        legacy_mpesa: data.mpesa_instructions ?? '', legacy_bank: data.bank_instructions ?? '',
      });
      setLoading(false);
    };
    void load(); return () => { active = false; };
  }, [userId]);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (!supabase) { setError('Supabase is not connected.'); return; }
    if (!values.mpesa_enabled && !values.bank_enabled) { setError('Select at least one payment method.'); return; }
    if (values.mpesa_enabled && (!values.mpesa_account_name.trim() || (values.mpesa_method === 'phone' && !values.mpesa_phone_number.trim()) || (values.mpesa_method === 'till' && !values.mpesa_till_number.trim()) || (values.mpesa_method === 'paybill' && (!values.mpesa_paybill_number.trim() || !values.mpesa_account_number.trim())))) { setError('Complete the selected M-Pesa payment details.'); return; }
    if (values.bank_enabled && (!values.bank_name.trim() || !values.bank_account_name.trim() || !values.bank_account_number.trim())) { setError('Complete the bank name, account name and account number.'); return; }
    setSaving(true); setError(''); setNotice('');
    const details = makeInstructions(values);
    const payload = {
      landlord_user_id: userId, ...details,
      mpesa_enabled: values.mpesa_enabled, mpesa_method: values.mpesa_enabled ? values.mpesa_method : null,
      mpesa_phone_number: values.mpesa_enabled && values.mpesa_method === 'phone' ? values.mpesa_phone_number.trim() : null,
      mpesa_till_number: values.mpesa_enabled && values.mpesa_method === 'till' ? values.mpesa_till_number.trim() : null,
      mpesa_paybill_number: values.mpesa_enabled && values.mpesa_method === 'paybill' ? values.mpesa_paybill_number.trim() : null,
      mpesa_account_number: values.mpesa_enabled && values.mpesa_method === 'paybill' ? values.mpesa_account_number.trim() : null,
      mpesa_account_name: values.mpesa_enabled ? values.mpesa_account_name.trim() : null,
      bank_enabled: values.bank_enabled, bank_name: values.bank_enabled ? values.bank_name.trim() : null,
      bank_account_name: values.bank_enabled ? values.bank_account_name.trim() : null, bank_account_number: values.bank_enabled ? values.bank_account_number.trim() : null,
      updated_at: new Date().toISOString(),
    };
    const { error: saveError } = await supabase.from('landlord_payment_instructions').upsert(payload, { onConflict: 'landlord_user_id' });
    if (saveError) setError(saveError.message); else setNotice('Your payment details are saved. Students linked to your rooms can see the enabled methods.');
    setSaving(false);
  };
  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => setValues((old) => ({ ...old, [key]: value }));

  return <section className="landlord-payment-settings">
    <div className="landlord-payment-settings-heading"><div><span className="eyebrow">DIRECT TO YOU</span><h2>Rent & deposit payment details</h2><p>Students pay you directly using these details. Chuka Comrades only records payments and balances.</p></div><span className="landlord-payment-settings-mark" aria-hidden="true">↗</span></div>
    {error && <p className="form-error" role="alert">{error}</p>}{notice && <p className="staff-success" role="status">{notice}</p>}
    <form className="landlord-payment-settings-form structured-payment-settings" onSubmit={(event) => void save(event)}>
      <fieldset className="payment-method-select"><legend>Payment methods you accept</legend><label><input type="checkbox" checked={values.mpesa_enabled} onChange={(event) => set('mpesa_enabled', event.target.checked)} /> M-Pesa</label><label><input type="checkbox" checked={values.bank_enabled} onChange={(event) => set('bank_enabled', event.target.checked)} /> Bank transfer</label></fieldset>
      {values.mpesa_enabled && <fieldset className="payment-method-details"><legend>M-Pesa details</legend><label className="payment-setting-field"><span>Payment option</span><select value={values.mpesa_method} onChange={(event) => set('mpesa_method', event.target.value as Settings['mpesa_method'])}><option value="phone">Send money to phone</option><option value="till">Buy Goods Till</option><option value="paybill">Paybill</option></select></label>
        {values.mpesa_method === 'phone' && <label className="payment-setting-field"><span>M-Pesa phone number</span><input type="tel" inputMode="tel" autoComplete="tel" maxLength={20} value={values.mpesa_phone_number} onChange={(event) => set('mpesa_phone_number', event.target.value)} placeholder="07xx xxx xxx" required /></label>}
        {values.mpesa_method === 'till' && <label className="payment-setting-field"><span>Till number</span><input inputMode="numeric" maxLength={32} value={values.mpesa_till_number} onChange={(event) => set('mpesa_till_number', event.target.value)} required /></label>}
        {values.mpesa_method === 'paybill' && <><label className="payment-setting-field"><span>Paybill number</span><input inputMode="numeric" maxLength={32} value={values.mpesa_paybill_number} onChange={(event) => set('mpesa_paybill_number', event.target.value)} required /></label><label className="payment-setting-field"><span>Account number</span><input maxLength={80} value={values.mpesa_account_number} onChange={(event) => set('mpesa_account_number', event.target.value)} required /></label></>}
        <label className="payment-setting-field"><span>Display name</span><input maxLength={120} value={values.mpesa_account_name} onChange={(event) => set('mpesa_account_name', event.target.value)} placeholder="Name students should see before paying" required /></label>
      </fieldset>}
      {values.bank_enabled && <fieldset className="payment-method-details"><legend>Bank transfer details</legend><label className="payment-setting-field"><span>Bank name</span><input maxLength={120} value={values.bank_name} onChange={(event) => set('bank_name', event.target.value)} required /></label><label className="payment-setting-field"><span>Account name</span><input maxLength={120} value={values.bank_account_name} onChange={(event) => set('bank_account_name', event.target.value)} required /></label><label className="payment-setting-field"><span>Account number</span><input maxLength={80} value={values.bank_account_number} onChange={(event) => set('bank_account_number', event.target.value)} required /></label></fieldset>}
      {(values.legacy_mpesa || values.legacy_bank) && <p className="legacy-payment-note">Existing saved payment notes will be replaced when you save these structured details.</p>}
      <div className="landlord-payment-settings-footer"><small>Students can submit a payment record; you confirm it to update the tracker.</small><button className="button button-dark" disabled={loading || saving}>{loading ? 'Loading…' : saving ? 'Saving…' : 'Save payment details'}</button></div>
    </form>
  </section>;
}
