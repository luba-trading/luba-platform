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
