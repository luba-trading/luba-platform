# Luba Platform – Working Business Model Decisions

**Document status:** Working draft – decisions captured to date  
**Last updated:** 29 December 2026 (implementation notes only; no decision changed)  
**Purpose:** Record the business-model decisions agreed so far. This is a living reference, not a final product specification. Items not yet discussed or agreed remain open.

---

## 1. Core business model

Luba will operate through two complementary business models:

1. **Commodity trader:** Luba purchases produce outright from farmers, takes ownership, stores it and resells it.
2. **Marketplace:** Luba facilitates the sale of produce that remains owned by farmers or other third parties until a sale is completed.

The platform must always distinguish between:

- Luba-owned inventory.
- Farmer-owned or other third-party-owned inventory.
- Investor-owned commodity holdings.

Legal ownership must remain traceable independently of the physical location of the produce.

Investors may purchase commodities, hold them, sell them back to Luba under an accepted buy-back arrangement, sell to other investors through the marketplace, or request physical collection or delivery.

## 2. Farmer procurement and settlement

### 2.1 Farmer supply arrangements

Luba will support two arrangements:

- **Outright purchase:** Luba buys the produce and becomes its owner.
- **Consignment / marketplace sale:** The farmer retains ownership until the produce is sold.

Consigned produce may be sold to investors or external bulk buyers.

### 2.2 Outright purchases and farmer credit

Outright purchases may be settled through immediate payment or agreed credit terms.

Settlement terms must be configurable per farmer or purchase agreement. The applicable terms should be agreed before the purchase and recorded, including:

- Agreed purchase price.
- Settlement arrangement and due date.
- Amount paid and outstanding payable.
- Payment history.
- Relevant approvals.

Where Luba purchases on credit, it receives and owns the accepted produce while recording the amount owed to the farmer.

### 2.3 Consignment advances

Luba may pay a farmer an advance before consigned produce is sold. An advance must:

- Be recorded separately from an outright purchase payment.
- Be linked to the relevant farmer and consignment.
- Be recovered from the sale proceeds.
- Be accounted for before commissions, charges and the final balance payable to the farmer are calculated.

### 2.4 Farmer charges

Storage and handling may be free or chargeable depending on the farmer agreement or delivery arrangement. Supported charging methods may include fixed amounts, per-kilogram rates, per-day rates, percentages or other configurable methods.

## 3. Commodity quality, grading and acceptance

Quality grading applies to both outright purchases and consignments.

The system should record:

- Delivered, accepted and rejected quantities.
- Commodity-specific quality measures, such as moisture, impurities and damaged grain.
- Grades and applicable prices.
- Inspection photos and other evidence.
- Rejection reasons and farmer acknowledgement.
- Reinspection and dispute history.

Disputed quantities must be quarantined and unavailable for sale or allocation until resolved. A second inspection may be performed by an authorised person. The original inspection and evidence must be preserved. The final decision updates accepted, rejected and payable quantities.

The disposition of rejected produce must be recorded, for example returned, held pending dispute or disposed of.

### 3.1 Rejected stock: what happens to it

**Agreed (18 December 2026).**

- An admin records an outcome for stock rejected out of quarantine: **returned to the farmer**, **held pending dispute**, **disposed of**, or **sold as lower-grade (salvage)**. Each record carries a quantity and a note and cannot be edited.
- One admin is enough. There is no second approver for outcomes.
- For consignment stock the **farmer bears any loss** on disposal. Rejected stock leaves the farmer's ledger when it is rejected, so it is never part of what the farmer is owed and nothing is posted to the money ledger.
- "Held pending dispute" is a status, not an outcome: the quantity stays on the list until a final outcome is recorded.
- Built in `20261218110000_rejected_stock_dispositions`, shown under Admin → Quarantine.
- A hub cannot be closed while any lot has rejected stock without a final outcome (`20261218130000`). Held pending dispute still counts.
- Not covered: quantities rejected at the delivery desk (they never enter the stock ledger), who bears the loss on rejected outright-purchase stock (assumed to be Luba, as the owner), and what salvage proceeds are worth or who receives them. No money is recorded for a salvage sale.

## 4. Warehousing, stock ownership and traceability

### 4.1 Warehouses and stock states

Luba will support multiple warehouses or hubs. Stock records must distinguish:

- Physical stock.
- Legal owner.
- Available stock.
- Reserved stock.
- Quarantined stock.
- Damaged stock.
- Stock in transit.
- Investor allocations.

Stock in transit must not be available for sale. A warehouse transfer does not, by itself, change ownership.

### 4.2 Inter-warehouse transfers

Transfers should support request, approval, dispatch, in-transit status and receipt confirmation. The receiving warehouse records actual received weight and condition. Partial receipts and discrepancies must be supported and investigated.

Built rules for transfers:

- Only Luba-owned stock can be transferred for now. Investor cost basis and farmer consignment payables are kept per lot and do not follow the stock to the lot created at the destination, so moving investor- or farmer-owned stock would leave it unsellable or mis-valued. This lifts when those follow the stock.
- The same delivery moved to another hub is not a second delivery: farmer reports count original deliveries only.
- **Writing off stock that never arrived takes two admins.** One admin proposes it, with a reason. A different admin confirms it. Neither may be the person who dispatched or received the transfer. The proposal records the exact quantity, so it cannot be confirmed after the quantity in transit has changed; it has to be withdrawn and proposed again. Any admin can withdraw a proposal.

### 4.3 Storage loss and stock adjustments

Normal storage loss should be configurable by commodity, warehouse and agreement. The system must distinguish normal loss from exceptional loss, such as theft, fire, water damage, mishandling or unexplained shortages.

Responsibility for loss depends on ownership and contractual arrangements; it must not automatically be assigned to Luba.

Normal loss should be recorded as a separate stock movement and must not rewrite the original delivery record. Statements should show the deductions.

Physical stock reconciliation must support scheduled and surprise counts, comparison of system balances with actual stock, investigation of differences and authorised independent approval. A warehouse manager must not approve their own adjustment. Any related financial adjustment also requires the appropriate finance approval.

### 4.4 Batch and quantity traceability

Batch or lot traceability must run from farmer delivery through storage, movements, losses, allocations, sales and final destination. Batch splitting and merging should be supported with traceable genealogy.

Kilograms are the standard internal unit. The platform should also support tonnes, bags, bulk quantities, commodity-specific packaging and partial bags or loose quantities. Actual measured weight takes precedence over nominal bag weight. Packaging and tare should be recorded separately, conversions retained historically and rounding errors avoided.

## 5. Commodity catalogue and configuration

Authorised administrators should be able to configure commodities without code changes, including:

- Categories and subcategories.
- Varieties.
- Quality templates.
- Packaging.
- Storage requirements and rates.
- Handling charges.
- Pricing rules.
- Seasonal availability.
- Location-specific pricing.
- Minimum quantities.
- Active, suspended and discontinued status.

Historical transactions must preserve the configuration snapshot that applied when they were made. Later configuration changes must not rewrite historical records.

## 6. Pricing and commercial charges

### 6.1 Distinct pricing channels

The pricing engine must distinguish at least five channels:

1. Farmer purchase price.
2. Investor selling price.
3. Investor buy-back price.
4. Bulk buyer price.
5. Marketplace price for third-party-owned produce.

Prices may vary by commodity, grade, warehouse or location, channel, currency, quantity tier, effective date and expiry, minimum or maximum quantity, and approval/publication status.

The platform should calculate gross spread and net profitability after applicable storage, handling, financing, loss and fee costs.

Published prices and accepted negotiated prices must be locked into confirmed transactions. Later price changes must not rewrite transaction history.

The standard price publication schedule is 9:00 AM and 9:00 PM. Authorised emergency changes may be made at other times subject to approval and audit.

**How this is implemented (price alerts and the public price board).**

- ⚠️ *Not yet decided.* Publishing a price queues one SMS and one email for every active investor, per commodity (`20261212170000`). Five commodities at two windows is ten SMS a day to each investor, with no batching or cost limit. Investors can now switch the text and the email off themselves (`20261219110000`, Home → Notification settings), so the volume is no longer forced on anyone, but it is still the default. Whether to send one message per window, or alert only on a change beyond a set size, is for the business to decide, as is who bears the SMS cost.
- ⚠️ *Not yet decided.* The landing page shows the investor buy and sell prices of every open commodity to visitors who are not signed in (`public_price_board()`). The farmer price, notes and publisher stay private. Confirm that publishing these prices openly is intended.
- Pricing here is still two published prices per commodity, buy and sell, plus a separate farmer price. The other three channels in the list above (buy-back, bulk buyer, marketplace) exist only as the price on an individual arrangement or offer, not as a published channel price.

### 6.2 Negotiated prices

Negotiated prices should be available for bulk buyers and special agreements. They apply only to the relevant customer, commodity, quantity, agreement and validity period; they must not silently alter the general market price.

The workflow should support request, margin calculation, authorised review, approval/rejection/revision, a time-limited offer and acceptance that locks the agreed terms. Offers below configured margin thresholds should require higher approval.

**How this is implemented (bulk buyer offers, updated 15 December 2026).** ⚠️ *Smaller than the workflow above, and partly built before it was agreed.*

- A bulk buyer submits an offer and can cancel it while it is open. Admins can counter with a price and quantity, and both sides see the message thread.
- Accepting or rejecting needs a note, and an admin cannot decide their own offer.
- Fulfilment records a commercial sale and, for Luba-owned stock, removes it from the hub. No money moves on the platform.
- A negotiated counter needs the buyer's agreement before an admin can accept it; a new counter withdraws it. Fulfilment requires the offer to be accepted first (`20261215120000`, `20261215130000`).
- Not built from §6.2: margin calculation, approval thresholds and a time-limited offer.
- Open question: should acceptance reserve stock and lead to a settled sale, and who may accept below a margin floor? Until that is decided, an accepted offer should not be read as a commitment by either side.

### 6.3 Price history and analytics

Historical charts and analytics should support daily, weekly, monthly and yearly views; published versus actual transaction prices; channel, warehouse and grade comparisons; high/low prices; percentage changes; average transaction price; volume; gross margin; warehouse price differences; and volatility.

### 6.4 Configurable commercial revenue streams

Luba should support the following revenue streams:

- Commission on farmer consignment sales.
- Marketplace transaction fees.
- Investor buying and selling fees.
- Storage and handling charges.
- Delivery and logistics charges.

Rates and applicability should be configurable by transaction type, commodity, customer category and individual agreement rather than hardcoded universally.

The actual rate, method and terms applied must be preserved in each transaction.

### 6.5 Farmer consignment commission

Commission calculation methods should be configurable per farmer agreement. Supported methods include:

- Percentage of final sale value.
- Fixed amount per kilogram.
- Individually negotiated arrangements.
- Other configurable methods where needed.

The applicable method and rate must be captured on each completed transaction so later agreement changes do not alter historical transactions.

### 6.6 Marketplace fee allocation

For marketplace sales of farmer-owned or other third-party-owned produce, Luba may charge:

- The seller.
- The buyer.
- Both parties.

The fee-bearing party or parties and calculation method should be configurable by marketplace agreement or transaction type. The actual fee arrangement must be preserved on each completed transaction.

## 7. Investor portfolios and holdings

An investor portfolio should display:

- Total invested.
- Current holdings and quantities.
- Current market value.
- Unrealised profit or loss.
- Realised profit or loss.
- Storage charges.
- Transaction fees.
- Performance over time.

Realised and unrealised gains must be clearly distinguished. Unrealised appreciation is not withdrawable cash.

Cost basis should be derived from actual purchases. Storage losses and charges must be transparently allocated. Historical valuations must be preserved, multiple commodities supported and statements downloadable.

Investors should be able to see the actual batches and warehouses backing their holdings, not merely a financial balance.

## 8. Investor sales, buy-backs and liquidity

### 8.1 Investor buy-back requests

Investors may request that Luba buy back commodities they own, even when Luba does not yet have another buyer. However, Luba must not promise guaranteed or instant liquidity.

Luba may accept all, part or none of a request depending on its financial capacity, storage capacity, demand and applicable pricing.

### 8.2 Buy-back funding and settlement arrangements

Buy-backs must be limited to what Luba can afford at the relevant time, or structured as a conditional arrangement with a defined settlement deadline while Luba seeks another buyer.

Two arrangements are supported in principle:

- **Immediate/funded buy-back:** Luba accepts a quantity it can afford and settles within the agreed payment period.
- **Conditional deferred-settlement arrangement:** Luba and the investor agree on a price and a defined deadline. During that period, Luba may seek another investor or bulk buyer and arrange the funds needed to complete the transaction.

The platform must not create an unconditional or unfunded purchase obligation for Luba.

### 8.3 Expiry of conditional buy-back arrangements

If the deadline expires without a completed and funded transaction:

- The arrangement expires.
- Luba is not obligated to purchase or pay for the commodity.
- Ownership remains with the investor.
- The investor's holdings and available quantity are restored.
- The expiry and reason are recorded.
- The commodity must not remain indefinitely reserved or unavailable for resale.

The investor must be informed of the deadline and the conditional nature of the arrangement before accepting it.

*Now matches the code (15 December 2026).* The expiry runs every five minutes (`20261215130300`), so an arrangement past its deadline releases the produce, as the last bullet above requires. Marketplace listings expire the same way (section 8.5). An admin can also run it by hand (Admin → Buy-backs → Run expiry now).

### 8.4 Buy-back pricing

Luba should calculate an indicative buy-back price using configurable pricing rules. An authorised administrator may approve or negotiate a different price.

The investor must see and accept the final price and settlement terms before the arrangement begins. The accepted price and terms are locked for that arrangement.

**How this is implemented (buy-back, wallet-funded only — `20261211242100_buyback`).**

- ⚠️ *Open question.* §8.6 lists wallet balance alongside Mobile Money and bank. Only
  the wallet is wired up: a buy-back pays straight from Luba's trading account into
  the investor's wallet, so there is no external provider in the path. Luba therefore
  has to hold real cash on that account before it can fund anything, and a conditional
  arrangement is how it buys time to get some. The other two methods wait on the
  provider decision in §5.
- A funded offer is capped by `platform_trading` cash **less everything already
  promised to arrangements in progress**, so two admins cannot promise the same money.
  The cap is checked when the offer is made and again at settlement, because other
  payments can happen in between.
- The conditional deadline is a *date*, not a promise of payment. When it passes the
  arrangement expires, the reservation is released and the produce is the investor's
  again — and nothing is owed to them. That is §8.2's "must not create an unfunded
  purchase obligation", made mechanical rather than aspirational.
- Interest was considered and rejected: Luba does not pay anything for an arrangement,
  so treating the period as a loan would invent an obligation §8.2 forbids.
- An investor asks at their own price; only an admin can quote, and only the investor
  can accept. So no client can create an obligation for Luba in a single call.
- The fee is `buyback_fee_bps`, a percentage, defaulting to 0. It is deliberately not
  `trade_fee_ugx`: that flat UGX 1,000 is fine on the trade screen's sizes but on a
  smallholding it is ruinous — buying 1 kg of maize at UGX 1,050 costs UGX 2,050, a 95%
  charge. Charging the investor for being bought from is also a commercial decision
  nobody has made yet, so the default is nothing.

### 8.5 Investor-to-investor secondary marketplace

Investors may sell commodities they own to other investors through an open marketplace.

- The seller sets the asking price.
- Luba may display an indicative market price.
- A buyer may accept the asking price or submit a counteroffer.
- The seller may accept or reject a counteroffer.
- An accepted offer locks the agreed price and quantity.
- The trade does not change Luba's general published price.
- Luba earns its configured transaction fee on completed trades.

Detailed marketplace moderation rules are deliberately left open for now. The market is intended to remain open rather than having Luba control or negotiate the commercial price between investors.

Essential platform safeguards remain necessary: verify ownership and available quantity, prevent double-selling, reserve stock appropriately, confirm payment before transfer and keep accurate transaction records.

**How this is implemented (`20261211242200_marketplace`).**

- ⚠️ *Scope decision.* Wallet balance only, the same as the buy-back. §8.6 allows
  Mobile Money and bank, but those wait on the provider decision in §5; a wallet-to-
  wallet transfer needs no provider and no clearing account, so it ships now.
- **The buyer must already hold the commodity at the same hub.** Both parties owning
  stock at one hub means a trade is a change of ownership over the *same physical
  grams* — no grain moves, no collection, no transfer. A buyer with no holding there
  is told to buy from Luba at that hub first. This is a deliberate limit: letting a
  sale create a holding where the buyer has none would silently invent stock.
- **Counteroffers are offers, not messages.** A buyer names a price at or below the
  asking price; the seller accepts or rejects it. A seller cannot counter a buyer's
  counter in this round — they reject it and the buyer may offer again. Two-sided
  haggling needs a thread, and a thread needs a decision about how long a listing is
  held while it runs.
- **Only one offer can be live per buyer per listing**, but several buyers may hold
  competing offers. Accepting one supersedes the rest. The competing-offer case is
  where a marketplace usually loses money: the seller can only accept once, and the
  acceptance re-checks that the reserved grams are still there.
- **Payment is confirmed before transfer, as §8.6 requires.** The buyer's wallet is
  checked when the offer is made and *again* when the seller accepts, because money
  can leave a wallet in between; a buyer who can no longer pay blocks the sale rather
  than going overdrawn (`_account_balance` has no floor of its own).
- **Luba chooses who pays the fee (agreed 21 December 2026).** Admin → Platform → Settings →
  *Who pays the marketplace fee*: **the buyer** (on top of the price, so the seller receives
  the price in full; the default and the earlier behaviour) or **the seller** (taken from the
  price, so the buyer pays exactly the price). 1% by default (`marketplace_fee_bps`), the same
  amount either way, and Luba's fee revenue is the same entry. The setting is copied onto each
  offer when it is made (`listing_offers.fee_payer`), so changing it never alters an offer
  already waiting, and every completed trade keeps the arrangement it ran under (section 6.6).
  Buyer and seller each see the fee and who bears it before they commit. Built in
  `20261221100000_marketplace_fee_payer`, test `56`. Section 6.6's third option, *both share
  it*, is not built: it needs a split nobody has agreed.
- **Both sides are costed.** The buyer's cost basis rises by what they paid; the
  seller's cost is released for the grams that left. Without the second half the
  seller's realised profit would be the whole sale price.
- ⚠️ *Open question.* Storage charges follow the grain, not the owner, so a buyer
  inherits whatever storage cost accrues on grams they buy. Nobody has decided
  whether that is fair when the buyer did not choose the lot. Left as is for now —
  the alternative (re-costing the lot on transfer) invents a cost the platform never
  incurred.
- **Agreed (18 December 2026): a partial sale returns the rest.** A buyer may offer for
  part of a listing. When the seller accepts, the listing is closed and the part that was
  not bought goes back to the seller's available holdings in the same transaction. The
  alternative, keeping the remainder listed for other buyers, was considered and not
  chosen. It would need a resized listing, offers re-checked against the new size and a
  decision about the expiry clock. Built in `20261218130000_marketplace_remainder_alerts_closure`,
  which also releases produce stranded by the earlier behaviour.
- The seller is messaged about a new offer; the buyer about an acceptance, a refusal or an
  offer that closed. A buyer withdrawing sends nothing. The buyer-must-hold-at-the-hub rule
  is unchanged; the screens now say so before the buyer tries.
- A listing stays waiting on the seller while any offer on it is pending. Withdrawing or
  declining one offer puts it back on the market only when none is left
  (`20261218140000_listing_status_with_pending_offers`).
- ⚠️ *Gap found on review (13 December 2026).* `expire_listings()` returns the
  reserved grams when a listing lapses (14 days by default, `marketplace_listing_days`); it
  has run every five minutes since 15 December 2026 (`20261215130300`). A buyer can withdraw their own offer from the Marketplace screen (added 18 December 2026);
  otherwise it stays open until the seller decides, the listing ends or another offer is accepted.

### 8.6 Secondary-market payment and ownership transfer

A trade is completed only after the buyer's payment is confirmed. Supported payment methods include Mobile Money, bank transfer and Luba wallet balance.

After confirmed payment:

- Ownership transfers according to the agreed trade.
- The seller's holdings reduce and the buyer's holdings increase.
- Luba's configured transaction fee is recorded.

If payment fails or the payment window expires, the reservation is released and the commodity becomes available to the seller again.

## 9. Investor payments, wallets and withdrawals

### 9.1 Payment methods

The payment engine should support:

- Mobile Money.
- Bank transfers.
- Luba wallet balances.
- Split payments using wallet funds and an external payment method.

The payment process must handle confirmation, partial and failed payments, refunds and reconciliation. Ownership transfers only after the required payment is confirmed.

### 9.2 Investor withdrawals

Investors may withdraw wallet funds to their registered bank accounts or Mobile Money numbers.

Withdrawals are limited to cleared and available wallet balances. The following are not withdrawable:

- Pending deposits.
- Funds reserved for purchases or other transactions.
- Unrealised commodity gains.
- Other restricted or unsettled balances.

Withdrawal controls should include limits and fees, destination verification, approvals, high-value safeguards, status tracking, failed-withdrawal handling, reconciliation and an audit trail. A failed withdrawal must not leave an unexplained or permanently incorrect wallet deduction.

### 9.3 Withdrawal processing times

Withdrawal processing times should be configurable by payment method and approval requirements. Luba should not promise universal instant withdrawals.

For example, Mobile Money and bank transfers may have different processing expectations, and higher-value withdrawals may require additional approval. Investors should see the expected processing time before submitting a withdrawal.

### 9.4 Deposit matching and the exception queue

A deposit starts as an *intent*: the investor states an amount and the Mobile Money number
they will pay from, and Luba gives them a short reference (`LB` plus the date plus a
sequence) to quote in the payment note. The money is credited only when the provider reports
a payment that matches an open intent.

Matching is deliberately conservative:

- A quoted reference is the strongest signal and is tried first.
- The paying number is used only when exactly one intent is waiting from that number. Two
  open deposits from one number are never guessed between.
- An amount that differs from the intent is not credited. It joins the exception queue with
  the amount it actually carried.
- Money that matches nothing — unknown reference, unknown number, expired reference, no
  reference at all — is recorded in the exception queue with a written reason. It is never
  dropped, and never credited to a plausible guess.
- A repeated provider callback returns the original ledger entry rather than paying twice.

An admin places queued money by either crediting the investor it belongs to — through the
same credit path the callback uses — or parking it in suspense pending a refund to the payer.
Either way the decision, the person and the note are recorded on the row.

References carry the Kampala date, and every date a person is shown is Kampala time, so a
deposit started at 00:30 EAT is dated that day rather than the previous UTC one.

⚠️ *Open question.* The reference is only useful if the payer can put it in the payment note.
Whether MTN and Airtel in Uganda let a payer add a free-text reference, and whether the
aggregator returns it in the callback, has to be confirmed with the chosen provider (§5). If
the reference cannot travel, matching falls back to the paying number and the amount, and
the one-open-deposit-per-investor rule becomes the main protection against miscrediting.

⚠️ *Open question.* Queued money sits in the `suspense` account while it is refunded. Who
signs off a refund, and whether refunds go back through the aggregator or out as a normal
withdrawal, is to be decided with the provider.

### 9.5 Multi-provider payment architecture

The payment engine should support multiple Mobile Money providers, banks and payment gateways rather than being tied to one provider.

Providers should be addable, replaceable or disableable without redesigning the internal wallet and transaction process. Provider-specific integrations should use a consistent internal payment workflow.

### 9.6 Payment reconciliation

Reconciliation should be automated wherever providers expose transaction records, supplemented by manual reconciliation for bank transfers and exceptional cases.

Unmatched, duplicated or inconsistent payments must enter an exception queue for investigation rather than being silently accepted or discarded. Reconciliation actions must be auditable. Duplicate provider notifications or callbacks must not result in duplicate credits.

### 9.7 Refunds and payment reversals

Luba should support controlled refund and reversal workflows for cases such as:

- Failed or cancelled purchases.
- Duplicate payments.
- Investor-to-investor trades that cannot be completed.
- Other legitimate, approved refund cases.

Every refund or reversal must have a recorded reason, appropriate approval, a traceable link to the original payment, correct wallet/payment updates and a complete audit trail. It must be reconciled against the provider or bank where applicable.

Original transactions must not be deleted to effect a reversal. The original and reversing entries must remain traceable.

**Built so far (27 December 2026).** Marketplace and buy-back fee refunds, and marketplace trade reversals, each approved by a second admin. Not built: buy-back reversals, storage-fee refunds and refunds of external payments.

## 10. Physical collection, delivery and logistics

### 10.1 Investor collection

Investors may collect all or part of their holdings physically.

The workflow should include:

1. Verify ownership and available quantity.
2. Select commodity, quantity and warehouse.
3. Submit a collection request.
4. Obtain any required approval.
5. Prepare and weigh the produce.
6. Record investor or authorised representative receipt.
7. Update investor holdings and physical stock.

Partial collection must leave the remaining holdings intact. Only eligible, non-quarantined stock may be collected. The system should support applicable charges, batch traceability and configurable reservation expiry or cancellation.

### 10.2 Delivery

Delivery to an investor's address should be supported in addition to warehouse collection.

The workflow should cover address capture, delivery coverage, disclosed charges, preparation and dispatch, tracking, receipt confirmation, proof of delivery, discrepancies, and partial or failed delivery.

Delivery costs may be charged to the investor or subsidised by Luba. Luba may use its own fleet or third-party transport providers.

### 10.3 Future logistics capabilities

The platform should be capable of supporting transporter registration and verification, vehicles and drivers, assignment and scheduling, charges and payment, dispatch and delivery confirmation, proof of delivery, discrepancy reports, performance history and per-delivery cost/profitability.

A formal delivery claim and dispute process should cover lost, damaged, delayed, incomplete or incorrect deliveries. It should support evidence, investigation, responsibility assessment, transporter claims and decisions on compensation, replacement or refund.

## 11. Financial governance and operational permissions

### 11.1 Maker-checker and authorisation

Financial operations should use maker-checker controls:

- **Maker:** Initiates a transaction or request.
- **Checker:** Independently reviews and approves or rejects it.
- **Additional authoriser:** Provides further approval for transactions above configured thresholds.

Approval thresholds should be configurable by transaction type and amount. The person initiating a transaction must not approve their own transaction.

These controls apply particularly to withdrawals, refunds, payment reversals, stock adjustments, financial corrections and other sensitive operations.

**Built so far.** A second person is required for: reviewing a bank deposit (an admin cannot review their own), withdrawals (a second admin above `withdrawal_second_approval_ugx`, default UGX 1,000,000, and the approver cannot record the payout), farmer payouts, role grants and revocations, writing off stock that never arrived in a hub transfer, stock losses (the requester cannot approve), stocktake approval, bulk offer decisions (an admin cannot decide their own), the buyer's agreement to negotiated bulk-offer terms, staff account invites, farmer advances and obligation payments, and outright credit. Since 27 December 2026 also: advance recovery, obligation cancellation, settlement adjustments, fee refunds and marketplace trade reversals. Still one admin: buy-back price quotes, consignment buy-outs, manual commercial sales, assigning unmatched deposits and platform settings. Buy-back reversals and storage-fee refunds are not built. The thresholds are edited under Admin → Platform → Settings.

### 11.2 Role-based operational permissions

Luba should separate operational responsibilities into distinct roles, including:

- Platform administration.
- Finance.
- Warehouse operations.
- Farmer procurement.
- Investor support.
- Compliance.

Permissions should be configurable by role and responsibility. Multiple roles may be assigned where authorised, but sensitive financial and stock operations must remain appropriately separated. Broad unrestricted administrator access should be avoided. Sensitive actions must be auditable.

### 11.3 Staff do not trade

Platform administrators, hub managers and auditors run, hold or watch the platform. They set prices, approve deposits and withdrawals, quote buy-backs, release produce and see every investor's holdings, so none of them may also be a customer of the platform.

- Staff cannot buy, sell, list produce for sale, make offers, ask for a buy-back or deposit money. Staff do not hold the investor, corporate investor or bulk buyer roles.
- Making someone staff removes those roles. A person who later leaves staff is not an investor again until the role is granted as a separate decision.
- Nobody can be made staff while they still have money in a wallet, produce, a withdrawal in progress or a deposit waiting. The approving administrator is told what is left. They must withdraw, collect or sell it first.
- Withdrawals and collections stay open to staff, so anyone who held money or produce before this rule can still get it out.
- Marketing agents are not staff for this purpose. Their conflict is covered by the rule that they cannot earn from their own referrals.
- Open question: whether staff may also be farmers. A hub manager who delivers produce to the hub they run has the same conflict, but it needs a decision about real people.

The rule is enforced in the database, so it holds however a role is granted, and the screens follow it.

## 12. Investor verification and account controls

### 12.1 Know Your Customer (KYC)

Luba should support investor identity verification before investors perform sensitive activities such as purchasing commodities, withdrawing funds or trading with other investors.

Verification requirements should be configurable by investor category and applicable regulatory requirements.

The KYC process should support identity-document uploads, verification status tracking, authorised review and approval, rejection with reasons, document expiry and renewal, and a complete review history.

### 12.2 Investor account statuses

Investor accounts should support the following statuses:

- Pending verification.
- Active.
- Restricted.
- Suspended.
- Closed.

Restrictions should be granular and activity-specific. For example, an investor may retain read-only access to their holdings while being blocked from purchases, withdrawals or trading.

The system must record reasons for restrictions, allow authorised staff to apply and lift them, and maintain a history of who made each decision and when.

## 13. Deferred features

The following capabilities are intentionally deferred and are not initial-release commitments:

- **Corporate and institutional investor accounts:** Initial release focuses on individual investors. The architecture should remain extensible for companies, schools, SACCOs, investment clubs and similar organisations.
  ⚠️ *Partly built anyway.* A `corporate_investor` role exists, and the KYC screens have a corporate path: an approved corporate applicant is given the role, and corporate investors receive price alerts like individuals. There is no separate corporate account lifecycle. Confirm whether to keep this or hold it back until the deferral lifts.
- **Referral programme:** Referral codes, commissions and rewards are not required at this stage.
  ⚠️ *Built ahead of this decision* (`20261212140000`, `20261213100000`). A marketing agent has a shareable code (`/register?ref=CODE`); a new investor's sign-up is attributed once; the agent sees who they referred and whether KYC was approved, never another investor's holdings or documents. A code can be claimed only by an account under 48 hours old whose KYC is not yet approved, and an agent cannot refer themselves. "Earnings" are the number of KYC-approved referrals times `referral_bonus_ugx`, calculated for display only: the bonus defaults to 0, no ledger entry is made and nothing is paid. This stays deferred as a business matter until the commission, who pays it and when are agreed (section 14, item 11); the code does not move money.
- **Commodity insurance:** To be considered in a later phase. Future cover may include warehouse stock, goods in transit, Luba-owned and third-party-owned stock, and investor holdings.

## 14. Open matters and topics to revisit

These matters have not yet been decided or fully specified:

1. **Investor complaints and dispute management:** Whether to include a dedicated module at initial release, covering payment disputes, quality disputes, ownership/transaction disputes, delivery or collection problems, withdrawal delays, and account/KYC disputes. A proposed workflow would include reference numbers, assignment, status, evidence, resolution and communication history.
2. **Detailed commercial terms:** Actual commission rates, marketplace fees, transaction fees, storage/handling rates and delivery charges.
3. **Farmer settlement details:** The software now supports paying a consignment farmer (request → approval by a second admin → recorded transfer), the farmer is told by SMS when the money is sent or the payment is cancelled, and a farmer with a login can see their own deliveries and payments. Still open:
   - **When** a farmer is paid: after every sale, on a fixed cycle, or on request. `request_farmer_payout()` deliberately takes an explicit amount so the policy lives in the operation, not in the code.
   - Whether the platform charges for paying out, and any settlement deadline (there is no due date on a payable today).
   - **How to reach a farmer who has no working phone number.** An SMS to the number registered at the hub is the only channel; if that number is wrong there is no fallback and the message is simply not sent.
   - Whether farmers should be able to sign up themselves rather than being registered by hub staff.
4. **Buy-back operating parameters:** Detailed eligibility, pricing inputs, settlement deadlines, capacity controls and operational limits.
5. **Payment integrations:** Provider selection, technical integrations and detailed reconciliation procedures.
6. **Delivery operations:** Coverage, pricing, service levels and transporter agreements.
7. **Governance configuration:** Exact roles, approval limits, thresholds and segregation-of-duties rules. *Roles themselves are now maker-checker* — a second admin must approve every grant or revocation (`20261211241900`). Still open: who holds each role, and whether any role should be split further (for example finance versus investor support).
8. **Regulatory and compliance requirements:** Applicable legal, tax, commodity-trading, investor-protection and financial-services obligations.
9. **Reporting requirements:** Detailed operational, financial, inventory and investor reporting.
10. **Implementation priorities:** To be agreed after the business model has been explored sufficiently.
11. **Referral programme:** Whether to launch it, the bonus per activated referral, who pays it and when, and whether a referred investor must trade, not only pass KYC, before the agent earns. The code calculates a figure and pays nothing (section 13).
12. **Bulk buyer offers:** What an accepted offer should lead to: a stock reservation, a negotiated sale with a margin check, or only a record (section 6.2).
13. **Price alerts and the public price board:** Message volume and who pays for SMS (a message per commodity to every investor today, which each investor can now switch off), and whether showing buy and sell prices to visitors who are not signed in is intended (section 6.1).
14. **Scheduled expiry:** Buy-back and marketplace expiry run every five minutes (`20261215130300`). Still open: confirmation that this is what the business wants (sections 8.3 and 8.5).
15. **Settings:** Any platform admin can change fees, limits and switches under Admin → Platform → Settings, with a reason. Still open: whether that should be limited to particular people or need a second approval.
16. **Contact enquiries:** The public Contact page stores what visitors write (name, email, phone, message). Not yet decided: who is responsible for answering and how quickly (the page promises no time), how long personal details are kept and how a person asks for theirs to be erased (the table cannot be deleted from and the audit log holds a copy), whether auditors should see enquiries (today only platform admins do), who should be emailed when one arrives (every active platform admin today, capped at 20 alerts an hour), and whether replies to a phone number should go by SMS once an aggregator is chosen. The form is open to signed-out visitors by design, with rate limits (runbook section 7).

## 15. Guiding principles

The following principles should guide future product and technical decisions:

- Ownership must always be clear and traceable.
- Physical stock and investor holdings must reconcile.
- Luba must not sell, allocate or promise stock it does not control.
- Third-party-owned stock must never be treated as Luba-owned.
- Financial transactions must be traceable and auditable.
- Changes to prices and configuration must not rewrite historical transactions.
- Stock and financial adjustments require appropriate approvals.
- Investors must be able to understand the status and value of their holdings.
- Unrealised gains must not be presented as withdrawable cash.
- Luba must not guarantee liquidity unless the necessary funds and capacity are committed.
- Conditional buy-back arrangements must not create unfunded obligations.
- Payment confirmation must precede ownership transfer where payment is required.
- Capabilities should be introduced in phases without unnecessarily limiting future expansion.

---

**Document note:** This document captures decisions made in discussion to date. It is intentionally a working draft. Agreement on a business principle does not mean every operational rule, accounting treatment, regulatory requirement or technical implementation detail has been finalised.
