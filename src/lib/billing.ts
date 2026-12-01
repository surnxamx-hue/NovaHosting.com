export interface PlanPricing {
  slug: string;
  name: string;
  monthly_price_thb: number;
  annual_price_thb: number;
}

export interface PromoCode {
  code: string;
  discountPct: number;
}

const PROMO_CODES: Record<string, number> = {
  NOVA20: 20,
  LAUNCH50: 50,
  ANNUAL10: 10,
};

export function calculateOrderQuote(params: {
  plan: PlanPricing;
  billingCycle: 'monthly' | 'annual' | 'one_time';
  promoCode?: string;
  creditBalanceThb?: number;
}): {
  subtotalThb: number;
  discountThb: number;
  creditAppliedThb: number;
  taxVatThb: number;
  totalThb: number;
  appliedPromo: string | null;
} {
  const basePrice =
    params.billingCycle === 'annual'
      ? params.plan.annual_price_thb
      : params.plan.monthly_price_thb;

  const cleanPromo = params.promoCode?.trim().toUpperCase() || '';
  const promoPct = cleanPromo && PROMO_CODES[cleanPromo] ? PROMO_CODES[cleanPromo] : 0;
  const discountThb = Number(((basePrice * promoPct) / 100).toFixed(2));
  const afterPromo = Math.max(0, basePrice - discountThb);
  const creditAppliedThb = Number(Math.min(afterPromo, Math.max(0, params.creditBalanceThb ?? 0)).toFixed(2));
  const netBeforeVat = Math.max(0, afterPromo - creditAppliedThb);
  const taxVatThb = Number((netBeforeVat * 0.07).toFixed(2));
  const totalThb = Number((netBeforeVat + taxVatThb).toFixed(2));

  return {
    subtotalThb: basePrice,
    discountThb,
    creditAppliedThb,
    taxVatThb,
    totalThb,
    appliedPromo: promoPct > 0 ? cleanPromo : null,
  };
}

export function calculateProrationCredit(
  currentMonthlyPriceThb: number,
  daysRemaining: number,
  totalDaysInCycle = 30
): number {
  if (currentMonthlyPriceThb <= 0 || daysRemaining <= 0 || totalDaysInCycle <= 0) return 0;
  const ratio = Math.min(1, daysRemaining / totalDaysInCycle);
  return Number((currentMonthlyPriceThb * ratio).toFixed(2));
}
