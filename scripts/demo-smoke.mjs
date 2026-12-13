/**
 * Smoke test for the fixture stub behind `npm run demo`.
 *
 * The demo exists so the screens can be clicked through without a database. That
 * only helps if the stub behaves like the real client — the first version of the
 * query filter was inverted, so every page rendered empty while the console
 * stayed clean. This script drives the real pages in a headless browser and
 * asserts the numbers actually appear, so a silent stub regression fails loudly.
 *
 * Run with the demo server already up:
 *
 *   npm run demo            # in one terminal
 *   npm run demo:check      # in another
 *
 * Staff do not trade, so the investor screens and the hub and admin screens belong to
 * different people. The demo is signed in as an investor by default; a page that is for
 * staff says `as: 'staff'` and is visited with `?as=staff`.
 */

import { chromium } from 'playwright'

const BASE = process.env.DEMO_URL ?? 'http://127.0.0.1:5173'

const expectations = [
  {
    path: '/',
    name: 'Home',
    must: [
      // Wallet balance, holdings, the collection code and the gain sentence.
      'UGX 187,000',
      'Maize',
      'Cost, gain and storage',
      'Collection code:',
    ],
  },
  {
    path: '/portfolio',
    name: 'Portfolio',
    must: ['Cost of what you hold', 'UGX 376,000', 'Gain if you sold today', '+UGX 36,650', 'Cost not recorded'],
  },
  {
    path: '/receipts',
    name: 'Receipts',
    must: ['LB-261210-000004', 'Bought produce', 'Money in', 'Money out'],
  },
  {
    path: '/wallet',
    name: 'Wallet',
    must: ['All receipts', 'UGX 187,000', 'Transactions'],
  },
  {
    path: '/hub',
    as: 'staff',
    name: 'Hub',
    must: ['Owed to farmers', 'John Okello', 'No price agreed yet', 'Set price', 'Consignment',
           // The hub-side payout panel, narrowed to this hub: Moses is at Mbale and
           // must not appear on the Kampala screen.
           'Pay farmers', 'Payments in progress', 'already on its way'],
  },
  {
    // The admin farmers screen, even though the demo account is only a hub
    // manager: it is routed through RequireRole, so this asserts the queue data
    // arrives and the three blocks render.
    path: '/admin/farmers',
    as: 'staff',
    name: 'Farmer payouts',
    must: ['Owed to farmers', 'John Okello', 'Payouts in progress', 'MTN Mobile Money', 'Moses Kigozi'],
  },
  {
    // A farmer's own page: what is owed, what is on its way (kept separate) and
    // the reference they would quote if the money did not arrive.
    path: '/farmer',
    as: 'staff',
    name: 'Farmer account',
    must: ['Owed to you now', 'UGX 74,000', 'On its way', 'UGX 100,000', 'MOMO-778813',
           'quote this if the money has not arrived', 'Still at the hub', 'Not agreed yet'],
  },
  {
    // Roles: the request an admin can approve, and the one they cannot because
    // they asked for it themselves.
    path: '/admin/roles',
    as: 'staff',
    name: 'Role changes',
    must: ['Waiting for a second admin', 'Grace Auma', 'Covering Mbale hub',
           'Approve', 'another admin has to decide it', 'Recently decided'],
  },
  {
    // The buy-back screens. What matters here is that the difference between a
    // funded offer and a conditional one is stated in words, and that the expired
    // row says the produce came back rather than looking like a failed sale.
    path: '/buyback',
    name: 'Buy-backs',
    must: ['Sell back to Luba', 'Offers waiting on you', 'Money is there now', 'UGX 74,000',
           'Agreed, waiting for Luba to pay', 'UGX 82,800', 'Waiting for Luba', 'came back to you',
           'Ask Luba to buy'],
  },
  {
    // The marketplace: somebody else's produce at a price below the platform's,
    // an offer waiting on the demo account, and the fee said out loud.
    path: '/marketplace',
    name: 'Marketplace',
    must: ['Marketplace', 'Peter Ssemakula', 'UGX 950', 'Luba sells at UGX 1,000',
           'UGX 3,100', 'Luba sells at UGX 2,900',
           'Offers on your produce', 'UGX 19,000', 'Offers you have made', "is Luba's fee"],
  },
  {
    path: '/admin/buyback',
    as: 'staff',
    name: 'Buy-back queue',
    must: ['Luba can fund right now', 'UGX 62,000', 'Waiting for a price', 'Quote a price',
           'school fees', 'waiting for Luba to pay'],
  },
  {
    path: '/statement',
    name: 'Statement',
    must: ['Money in', 'Money out', 'Produce', 'Wallet balance at the end of the month', 'LB-261210-000004'],
  },
]

const problems = []

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 390, height: 900 } })

const consoleErrors = []
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()) })
page.on('pageerror', (e) => consoleErrors.push(String(e)))

// Wait for content, never for a fixed delay: Vite transforms modules on first
// request, so the first navigation of a run is much slower than the rest and a
// hard-coded sleep would fail intermittently.
async function waitForText(needles, timeout = 45000) {
  const started = Date.now()
  for (;;) {
    // No body yet means the document is mid-navigation; reading it throws rather
    // than returning an empty string, which used to abort the whole run.
    let text = ''
    try {
      text = await page.innerText('body', { timeout: 2000 })
    } catch {
      text = ''
    }
    if (needles.every((n) => text.includes(n))) return text
    if (Date.now() - started > timeout) return text
    await page.waitForTimeout(250)
  }
}

// `domcontentloaded`, not `load`: Vite serves hundreds of unbundled modules and a
// module script holds the load event until every one of them has arrived, which on
// a cold transform takes tens of seconds. What this test cares about is the text
// on screen, and waitForText is what waits for that.
for (const { path, name, must, as = 'investor' } of expectations) {
  await page.goto(`${BASE}${path}?as=${as}`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  const text = await waitForText(must)
  for (const expected of must) {
    if (!text.includes(expected)) problems.push(`${name} (${path}): missing "${expected}"`)
  }
}

// The trade dialog must hand the investor a reference, not just a success note.
await page.goto(`${BASE}/?as=investor`, { waitUntil: 'domcontentloaded', timeout: 60000 })
const sell = page.getByRole('button', { name: 'Sell' }).first()
const hasSell = await sell.waitFor({ timeout: 15000 }).then(() => true, () => false)
if (hasSell) {
  await sell.click()
  await page.getByLabel('Quantity (kg)').fill('5')
  await page.getByRole('button', { name: 'Get price' }).click()
  await page.waitForTimeout(600)
  await page.getByRole('button', { name: /Confirm/ }).click()
  await page.waitForTimeout(1200)
  const dialog = await page.innerText('[role="dialog"]')
  if (!dialog.includes('Reference')) problems.push('Trade confirmation has no receipt reference')
  if (!/LB-\d{6}-\d{6}/.test(dialog)) problems.push('Trade confirmation reference is not in the LB-YYMMDD-NNNNNN form')
} else {
  problems.push('No Sell button on Home — the demo fixtures did not load')
}

if (consoleErrors.length) problems.push(`Console errors: ${consoleErrors.slice(0, 3).join(' | ')}`)

await browser.close()

if (problems.length) {
  console.error(`✗ demo smoke test failed (${problems.length})`)
  for (const p of problems) console.error(`  - ${p}`)
  process.exit(1)
}
console.log('✓ demo smoke test passed — the investor screens, the hub and admin screens and trade confirmation all render data')
