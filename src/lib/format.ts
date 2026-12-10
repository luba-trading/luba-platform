const ugx = new Intl.NumberFormat('en-UG', { maximumFractionDigits: 0 })

/** UGX whole shillings → "UGX 76,000" */
export const formatUGX = (amount: number | null | undefined) => `UGX ${ugx.format(amount ?? 0)}`

/** grams (bigint in DB) → "50 kg" / "12.5 kg" */
export const formatKg = (grams: number | null | undefined) => {
  const kg = (grams ?? 0) / 1000
  return `${kg.toLocaleString('en-UG', { maximumFractionDigits: 3 })} kg`
}

export const kgToGrams = (kg: number) => Math.round(kg * 1000)

/** Value of a holding at a per-kg price, rounded down (what a sale would pay before fees). */
export const valueOf = (grams: number, pricePerKg: number) => Math.floor((grams * pricePerKg) / 1000)
