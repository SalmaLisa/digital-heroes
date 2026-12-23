/**
 * Centralized platform configuration for currency, tax, and business defaults.
 *
 * Keeping these values in one file avoids hardcoding "₹" or "18%" across
 * multiple components, making it easy to update tax rates or switch currency later.
 *
 * Tax Assumption (Documented for PRD Review):
 * The PRD specifies "VAT-inclusive totals shown at a glance". Because Digital Heroes
 * is based in India, this platform uses Indian GST at 18% as the initial default
 * (standard slab for most commercial print, signage, and custom fabrication jobs).
 * You can override these defaults anytime via environment variables or this config.
 */

export const SITE_CONFIG = {
  name: "Digital Heroes",
  tagline: "Six Print Divisions. One Owned Platform.",
  description:
    "Configure, design, proof, and order custom print products online — from vinyl labels and race numbers to MTB boards, stamps, trophies, and laser-cut work.",
  location: "India",
  supportEmail: "orders@digitalheroes.co.in",
  copyrightYear: 2026,
};

export const COMMERCE_CONFIG = {
  // Currency defaults (INR for India)
  currencyCode: process.env.NEXT_PUBLIC_CURRENCY_CODE || "INR",
  currencySymbol: process.env.NEXT_PUBLIC_CURRENCY_SYMBOL || "₹",
  locale: process.env.NEXT_PUBLIC_LOCALE || "en-IN",

  // Tax defaults (18% GST — standard commercial printing assumption in India)
  taxLabel: process.env.NEXT_PUBLIC_TAX_LABEL || "GST",
  taxRate: Number(process.env.NEXT_PUBLIC_TAX_RATE || 0.18),
  showTaxInclusive: true,
};

/**
 * Formats a numeric amount using the configured currency and locale.
 * Example: formatCurrency(1250) -> "₹1,250.00" (or "₹1,250" when showDecimals is false)
 */
export function formatCurrency(amount, { showDecimals = false } = {}) {
  const numericAmount = Number(amount) || 0;

  return new Intl.NumberFormat(COMMERCE_CONFIG.locale, {
    style: "currency",
    currency: COMMERCE_CONFIG.currencyCode,
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  }).format(numericAmount);
}

/**
 * Helper label for tax badges and checkout summaries.
 * Example: "incl. 18% GST"
 */
export function getTaxInclusiveLabel() {
  const percent = Math.round(COMMERCE_CONFIG.taxRate * 100);
  return `incl. ${percent}% ${COMMERCE_CONFIG.taxLabel}`;
}
