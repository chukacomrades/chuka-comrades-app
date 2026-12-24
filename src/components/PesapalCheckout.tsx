import { useState, type FormEvent } from 'react';

type Props = {
  title: string;
  description: string;
  amountKes: number;
  phoneNumber?: string | null;
  onStartCheckout: (phoneNumber: string) => Promise<{ authorizationUrl: string; amountKes?: number; billingPhone?: string }>;
  onClose: () => void;
};

export default function PesapalCheckout({ title, description, amountKes, phoneNumber, onStartCheckout, onClose }: Props) {
  const [frameLoaded, setFrameLoaded] = useState(false);
  const [phone, setPhone] = useState(phoneNumber || '');
  const [order, setOrder] = useState<{ url: string; amountKes: number; phoneNumber: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const beginCheckout = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await onStartCheckout(phone.trim());
      setOrder({ url: result.authorizationUrl, amountKes: result.amountKes ?? amountKes, phoneNumber: result.billingPhone || phone.trim() });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not open Pesapal checkout. Try again.');
    } finally { setBusy(false); }
  };
  return <div className="pesapal-checkout-overlay" role="dialog" aria-modal="true" aria-labelledby="pesapal-checkout-title">
    <section className="pesapal-checkout-sheet">
      <header className="pesapal-checkout-header">
        <a className="pesapal-checkout-brand" href={`${import.meta.env.BASE_URL}`} aria-label="Chuka Comrades home">
          <img src={`${import.meta.env.BASE_URL}hostel-logo.png`} alt="" />
          <span>chuka<span>comrades</span><small>ACCOMMODATION</small></span>
        </a>
        <button className="pesapal-checkout-close" type="button" onClick={onClose} aria-label="Close checkout">×</button>
      </header>
      <div className="pesapal-checkout-content">
        <aside className="pesapal-checkout-summary">
          <span className="eyebrow">SECURE CHECKOUT</span>
          <h1 id="pesapal-checkout-title">{title}</h1>
          <p>{description}</p>
          <div className="pesapal-checkout-amount"><small>Amount due</small><strong>KSh {amountKes.toLocaleString('en-KE')}</strong></div>
          {!order ? <form className="pesapal-checkout-phone-form" onSubmit={(event) => void beginCheckout(event)}><label htmlFor="pesapal-phone-number">Mobile number for this payment</label><input id="pesapal-phone-number" type="tel" autoComplete="tel" inputMode="tel" required value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="e.g. 0712 345 678" /><small>Prefilled from your account. Edit it if you’ll pay from another number.</small><span>Pesapal may still ask you to confirm the number for your selected payment method.</span>{error && <p className="form-error" role="alert">{error}</p>}<button className="button button-dark" type="submit" disabled={busy || !phone.trim()}>{busy ? 'Preparing secure checkout…' : 'Continue to Pesapal →'}</button></form> : <div className="pesapal-checkout-phone"><small>Mobile number for this payment</small><strong>{order.phoneNumber}</strong><span>Payment status will update after Pesapal confirms it.</span></div>}
          <div className="pesapal-checkout-security"><span aria-hidden="true">⌑</span><p><strong>Secure payment by Pesapal</strong><small>Your payment details are entered on Pesapal’s protected checkout.</small></p></div>
          {order && <a className="button button-quiet pesapal-open-link" href={order.url} target="_blank" rel="noreferrer">Open Pesapal checkout in a new tab ↗</a>}
        </aside>
        <div className={`pesapal-frame-wrap${order ? '' : ' checkout-not-started'}`} aria-busy={Boolean(order && !frameLoaded)}>
          {order ? <>{!frameLoaded && <div className="pesapal-frame-loading"><span className="account-route-spinner" /><strong>Opening secure Pesapal checkout…</strong></div>}<iframe src={order.url} title="Secure Pesapal payment checkout" onLoad={() => setFrameLoaded(true)} allow="payment *; fullscreen; clipboard-read; clipboard-write" /></> : <div className="pesapal-precheckout-preview"><img src={`${import.meta.env.BASE_URL}hostel-logo.png`} alt="" /><strong>Chuka Comrades accommodation</strong><span>Your secure Pesapal payment page will open here.</span><small>You’ll be able to choose from the payment methods available to your Pesapal merchant account.</small></div>}
        </div>
      </div>
      <footer className="pesapal-checkout-footer"><span>CHUKA COMRADES · OFF-CAMPUS ACCOMMODATION</span><span>Payments verified automatically</span></footer>
    </section>
  </div>;
}