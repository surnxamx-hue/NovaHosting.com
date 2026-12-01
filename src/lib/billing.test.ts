import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateOrderQuote, calculateProrationCredit } from './billing';

test('calculateOrderQuote computes free tier at zero, promo + credit balance + 7% VAT for premium', () => {
  const freeQuote = calculateOrderQuote({
    plan: { slug: 'free', name: 'Free Hosting', monthly_price_thb: 0, annual_price_thb: 0 },
    billingCycle: 'monthly',
  });
  assert.equal(freeQuote.totalThb, 0);

  const starterQuote = calculateOrderQuote({
    plan: { slug: 'starter', name: 'Starter', monthly_price_thb: 200, annual_price_thb: 2000 },
    billingCycle: 'monthly',
    promoCode: 'nova20',
  });
  assert.equal(starterQuote.discountThb, 40);
  assert.equal(starterQuote.taxVatThb, 11.2);
  assert.equal(starterQuote.totalThb, 171.2);
  assert.equal(starterQuote.appliedPromo, 'NOVA20');

  const withCredit = calculateOrderQuote({
    plan: { slug: 'starter', name: 'Starter', monthly_price_thb: 200, annual_price_thb: 2000 },
    billingCycle: 'monthly',
    promoCode: 'NOVA20',
    creditBalanceThb: 60,
  });
  assert.equal(withCredit.creditAppliedThb, 60);
  assert.equal(withCredit.taxVatThb, 7);
  assert.equal(withCredit.totalThb, 107);
});

test('calculateProrationCredit calculates remaining days and guards bounds accurately', () => {
  assert.equal(calculateProrationCredit(300, 15, 30), 150);
  assert.equal(calculateProrationCredit(300, 45, 30), 300);
  assert.equal(calculateProrationCredit(0, 15, 30), 0);
  assert.equal(calculateProrationCredit(300, 0, 30), 0);
});
