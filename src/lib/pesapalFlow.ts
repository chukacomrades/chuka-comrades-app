export type PlatformPaymentType = 'student_subscription' | 'landlord_listing';

export function pesapalReturnUrls(paymentType: PlatformPaymentType) {
  const makeUrl = (state: 'return' | 'cancelled') => {
    const url = new URL(window.location.href);
    url.search = '';
    url.hash = '';
    url.searchParams.set('chuka_payment', state);
    url.searchParams.set('payment_type', paymentType);
    return url.toString();
  };
  return { callbackUrl: makeUrl('return'), cancellationUrl: makeUrl('cancelled') };
}

export function readPesapalReturn() {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const state = params.get('chuka_payment');
  if (state !== 'return' && state !== 'cancelled') return null;
  const paymentType = params.get('payment_type');
  return {
    state: state as 'return' | 'cancelled',
    paymentType: paymentType === 'landlord_listing' ? 'landlord_listing' as const : 'student_subscription' as const,
    trackingId: params.get('OrderTrackingId') || '',
    reference: params.get('OrderMerchantReference') || params.get('merchant_reference') || '',
  };
}