// Where investors send bank transfers. Set in .env.local (see .env.example);
// the account must be the company's trust/escrow account, confirmed by Luba.
const env = import.meta.env

export const depositAccount = {
  bankName: env.VITE_DEPOSIT_BANK_NAME as string | undefined,
  accountName: env.VITE_DEPOSIT_ACCOUNT_NAME as string | undefined,
  accountNumber: env.VITE_DEPOSIT_ACCOUNT_NUMBER as string | undefined,
}

export const depositAccountConfigured = Boolean(
  depositAccount.bankName && depositAccount.accountName && depositAccount.accountNumber,
)

// Mobile Money deposits. The screens exist, but money can only arrive once the aggregator
// is chosen and the callback function is deployed (docs/BUSINESS_DECISIONS.md, open
// matters). Until someone sets VITE_MOMO_DEPOSITS_ENABLED=true the investor is not offered
// the option, so nobody starts a payment that nothing would match.
export const momoDepositsEnabled = env.VITE_MOMO_DEPOSITS_ENABLED === 'true'

// Optional: where to send the money, when the aggregator gives a collection number rather
// than a payment prompt. Shown beside the reference only when set.
export const momoPayTo = {
  number: env.VITE_MOMO_PAYTO_NUMBER as string | undefined,
  name: env.VITE_MOMO_PAYTO_NAME as string | undefined,
}
