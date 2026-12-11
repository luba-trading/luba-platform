# Luba Platform
## Working Business Model Decisions

**Document status:** Working draft — decisions recorded to date  
**Last updated:** 11 December 2026  
**Purpose:** Record the business model decisions agreed so far, identify deferred features and preserve unresolved questions for future discussion.

> **Important:** This is not a complete or final specification of the Luba platform. Further business decisions, operational requirements and controls will be discussed before implementation priorities are finalised. Only explicitly agreed decisions are treated as confirmed; recommendations and unresolved matters remain open.

---

## 1. Core business model

### 1.1 Luba's role

**Agreed:** Luba will operate both as:

1. An agricultural commodity trader that purchases produce from farmers, takes ownership, stores it and resells it.
2. A marketplace that facilitates transactions involving commodities owned by farmers or other third parties.

The platform must distinguish clearly between Luba-owned inventory, farmer/third-party-owned inventory, investor holdings, reserved stock, stock in transit and quarantined or otherwise unavailable stock.

### 1.2 Investor participation

Investors will be able to:

- Purchase agricultural commodities and hold them in their portfolios.
- Sell holdings back to Luba.
- Sell holdings to other investors through a secondary marketplace.
- Sell through the wider marketplace where permitted.
- Collect commodities physically from a warehouse.
- Request delivery to a physical address.

The platform must maintain clear records of commodity ownership and the physical stock supporting investor holdings.

## 2. Farmer procurement and marketplace arrangements

### 2.1 Farmer supply arrangements

**Agreed:** Luba will support two arrangements.

**A. Outright purchase**

Luba purchases produce from a farmer and takes ownership. Both immediate payment and purchase on credit are supported. For credit purchases, Luba receives and owns the produce while recording an outstanding amount payable to the farmer, agreed price, payment terms, due dates, payments and approvals.

**B. Consignment**

The farmer retains ownership until the produce is sold. Luba facilitates the sale and settles the farmer's proceeds according to the agreed commercial arrangement. Consignment produce may be sold to platform investors or external bulk buyers.

### 2.2 Consignment advances

**Agreed:** Luba may provide an advance to a farmer before a consignment is sold.

The advance must be recorded separately from an outright purchase, linked to the farmer and consignment, and recovered from eventual sale proceeds. After recovery of the advance and application of agreed commissions and charges, the remaining amount is payable to the farmer.

### 2.3 Storage and handling charges

**Agreed:** Storage and handling may be free or chargeable. Charges should be configurable by farmer, agreement, commodity or delivery arrangement. The system should eventually support fixed, weight-based, time-based and percentage-based charging methods.

### 2.4 Farmer registration

**Agreed:** For the initial release, hub managers register farmers. Farmers do not sign in to the platform; they are records that deliveries and consignments name. Whether farmers will later get their own login is not decided.

## 3. Commodity quality and acceptance

**Agreed:** Quality assessment applies to both outright purchases and consignments.

The system should support:

- Delivered, accepted and rejected quantities.
- Commodity-specific quality measurements, grades and grade-specific prices.
- Inspection evidence and photographs.
- Rejection reasons and farmer acknowledgement.
- Re-inspection and dispute handling.

Disputed quantities must be quarantined and excluded from sale or allocation until an authorised decision is made. Original and subsequent inspections, evidence and the final decision must remain traceable.

Rejected stock must have a recorded disposition, such as return, continued holding pending dispute or authorised disposal.

## 4. Warehousing and physical stock management

### 4.1 Warehouses

**Agreed:** Luba will support multiple warehouses or storage hubs, each maintaining its own stock records. The system must distinguish physical stock from legal ownership and commercial availability.

### 4.2 Inter-warehouse transfers

**Agreed:** Transfers between warehouses will be supported, including requests, approvals, dispatch, stock-in-transit records, receipt confirmation, actual received quantity and condition, partial receipts and discrepancy investigations.

A transfer must not automatically change ownership. Stock in transit must not be available for sale.

### 4.3 Storage losses

**Agreed:** The platform will support configurable normal storage-loss allowances, which may vary by commodity, warehouse, storage arrangement and applicable agreement.

Normal expected loss must be distinguished from exceptional loss, including theft, fire, water damage, mishandling and unexplained shortages. Loss allocation depends on ownership and contractual arrangements; it must not automatically be assumed to be Luba's responsibility.

### 4.4 Stock reconciliation

**Agreed:** Physical stock reconciliation is mandatory. The system should support scheduled and surprise stock counts, investigation of differences, approval of adjustments and complete adjustment histories.

A warehouse manager must not approve their own stock adjustments. Financial adjustments must also receive appropriate accounting approval.

### 4.5 Batch and lot traceability

**Agreed:** Every delivery must be traceable through its stock lifecycle, including origin, farmer, delivery, commodity, grade, quantity, ownership, warehouse movements, losses, allocations and eventual sales or disposition.

Batch splitting and merging should be supported without losing relationships to the original batches.

### 4.6 Units and packaging

**Agreed:** Kilograms will be the standard internal measurement unit. The platform should also support tonnes, bags, bulk weights and commodity-specific packaging, including partial bags and loose quantities.

Actual measured weight takes precedence over nominal bag weight. Packaging tare and historical conversion rules must be retained.

## 5. Commodity catalogue and configuration

**Agreed:** Commodity definitions and operational settings should be configurable by authorised administrators without requiring software changes.

The catalogue should accommodate commodity categories and subcategories, varieties, quality templates and grades, packaging and measurement units, storage requirements, storage and handling charges, seasonal availability, location-specific pricing, minimum quantities, and active, suspended or discontinued status.

Historical transactions must retain the settings applicable when they were created. Changes to future catalogue settings must not rewrite transaction history.

## 6. Pricing and commercial arrangements

### 6.1 Separate pricing channels

**Agreed:** Luba will maintain distinct prices for:

1. Farmer purchase prices.
2. Investor selling prices.
3. Investor buy-back prices.
4. Bulk buyer prices.
5. Marketplace prices for third-party-owned produce.

Pricing may vary by commodity, grade, location, quantity, currency and effective period.

### 6.2 Pricing controls

**Agreed:** Prices should have controlled publication and approval workflows. Published prices must be locked into confirmed transactions; subsequent price changes must not alter previously confirmed transactions.

The standard publication schedule will be 9:00 AM and 9:00 PM. Authorised emergency changes may be made outside those times through appropriate approvals and audit records.

### 6.3 Negotiated prices

**Agreed:** Negotiated prices will be supported for bulk buyers and special commercial agreements. Negotiated prices apply only to the relevant customer, commodity, quantity and agreement.

The workflow should include price requests, margin assessment, approval, offer validity and acceptance.

### 6.4 Profitability

**Agreed:** Luba must distinguish gross trading spread from net profitability after applicable storage, handling, financing, losses, fees and other costs.

### 6.5 Historical price information

**Agreed:** The platform should preserve historical published and actual transaction prices, with analytics over daily, weekly, monthly and yearly periods.

## 7. Investor portfolios and holdings

**Agreed:** Investors should have visibility into their commodity investments and portfolio performance.

The portfolio should eventually display total invested, current commodity holdings and quantities, current market value, unrealised gains and losses, realised gains and losses, storage charges and transaction fees, and overall portfolio performance over time.

Realised and unrealised returns must be clearly separated. Unrealised gains must not be presented as withdrawable cash. Cost basis must be based on actual purchases and historical valuations must be preserved.

Investors should also be able to see the actual batches and warehouses supporting their holdings, rather than seeing only a financial balance.

## 8. Investor sales and liquidity

### 8.1 Selling back to Luba

**Agreed:** Investors may request that Luba repurchase their holdings even when Luba does not have an immediate onward buyer.

Buy-back acceptance depends on Luba's liquidity, stock capacity, demand and applicable buy-back pricing. Luba may accept, partially accept or decline a request.

Accepted stock becomes Luba-owned inventory, with the acquisition and settlement recorded appropriately. There is no unconditional promise of guaranteed or instant liquidity.

### 8.2 Investor-to-investor marketplace

**Agreed:** Investors will be able to sell holdings directly to other investors through a secondary marketplace.

The platform must verify ownership and available quantities before allowing a listing. It must prevent the same stock from being sold more than once or being listed while already reserved for another transaction.

### 8.3 Resale pricing

**Agreed:** Sellers may set their own asking prices. Luba will display indicative market prices to help buyers and sellers make informed decisions.

Buyers may accept the asking price or submit a counteroffer. Sellers may accept or reject counteroffers. Accepted offers lock the agreed price and quantity without changing Luba's general published market prices.

### 8.4 Buyer stock reservations

**Agreed:** When a buyer accepts an asking price or negotiated offer, the relevant stock is temporarily reserved. The buyer must complete payment within a configurable period.

- Confirmed payment results in ownership transfer.
- Failed payment or expired reservations release the stock.
- Reserved stock cannot be sold, collected or listed elsewhere.

Both investors' portfolios and transaction histories must be updated accordingly.

## 9. Investor payments and withdrawals

### 9.1 Purchase payment methods

**Agreed:** Luba will support:

1. Mobile Money.
2. Bank transfers.
3. Luba wallet balances.
4. Split payments combining wallet balances with external payment methods.

Payment processing must support confirmation, failed payments, partial payments, refunds and reconciliation. Commodity ownership must only transfer when the required payment has been confirmed.

### 9.2 Wallet withdrawals

**Agreed:** Investors will be able to withdraw wallet funds to their registered bank accounts or Mobile Money numbers.

The withdrawal process must include withdrawal limits and applicable fees, destination verification, approval controls, high-value withdrawal safeguards, processing and completion statuses, failed withdrawal handling, bank and Mobile Money reconciliation, and complete audit records.

Failed withdrawals must not result in unexplained or permanently incorrect wallet deductions.

## 10. Physical collection and delivery

### 10.1 Warehouse collection

**Agreed:** Investors may collect all or part of their holdings physically.

The process should include ownership verification, quantity selection, stock reservation, approval, warehouse preparation, weighing and receipt confirmation. Partial collection leaves the uncollected balance in the investor's portfolio.

Only eligible, available and non-quarantined stock may be collected.

### 10.2 Physical delivery

**Agreed:** Investors may request delivery to a physical address in addition to collecting stock from a warehouse.

The delivery process should include a delivery address, coverage and availability checks, delivery charges disclosed before confirmation, warehouse preparation and dispatch, delivery tracking, receipt confirmation, proof of delivery, quantity and condition discrepancy handling, and support for partial and failed deliveries.

Delivery costs may be charged to the investor or subsidised by Luba.

### 10.3 Transport arrangements

**Agreed:** Luba will support both its own delivery fleet and external transport companies.

The system should eventually support transporter registration and verification, driver and vehicle records, delivery assignments, scheduling, transport charges and performance reporting.

### 10.4 Delivery disputes and claims

**Agreed:** A formal delivery claims process will be supported.

It will cover lost, damaged, delayed, incomplete or incorrect deliveries. The process should include evidence uploads, investigation, responsibility assessment, claims against transporters where applicable, and authorised compensation, replacement or refund decisions.

## 11. Features deferred to later phases

The following items are not part of the immediate agreed scope, but may be introduced as Luba grows.

### 11.1 Corporate and institutional investor accounts

**Deferred:** The initial release will focus on individual investors. Corporate accounts, investment clubs, SACCOs, schools and other institutional investors are not required for now.

The architecture should remain extensible enough to accommodate them later.

**Note (11 December 2026):** The KYC form keeps an option for companies to register, and approving a company's submission grants the corporate investor role. Wider corporate and institutional features (investment clubs, SACCOs, multi-user accounts) remain deferred.

### 11.2 Referral programme

**Deferred:** No investor referral codes, referral commissions or rewards will be introduced at this stage.

### 11.3 Commodity insurance

**Deferred:** Commodity insurance will be introduced over time. Future coverage may include warehouse stock, goods in transit, Luba-owned commodities, third-party-owned commodities and investor holdings.

Insurance must not become a dependency for the initial release.

## 12. Matters still open

The business model is not yet finalised. The following matters require further discussion:

1. **Investor financing:** Whether investors may purchase commodities on credit or through instalments. No decision has been made.
2. **Commercial terms:** Detailed commission, marketplace fee, transaction fee, storage and handling charge structures.
3. **Farmer settlement:** Detailed settlement timelines and contractual arrangements for different farmer relationships.
4. **Buy-back rules:** Detailed eligibility, pricing, settlement timelines and limits.
5. **Payment operations:** Detailed Mobile Money and bank integration arrangements, reconciliation procedures and payment-provider selection.
6. **Delivery operations:** Delivery coverage, pricing models, service levels and transporter agreements.
7. **Governance:** Detailed approval limits, financial controls, user responsibilities and segregation of duties.
8. **Regulatory and compliance requirements:** Applicable legal, tax, commodity trading, investor protection and financial services obligations.
9. **Reporting:** Final operational, financial, warehouse, farmer, investor and management reporting requirements.
10. **Implementation priorities:** Which capabilities must be ready for the initial launch and which can follow in subsequent releases.

This list is not exhaustive. Further matters may be added as the business model discussions continue.

## 13. Guiding principles

The following principles should guide subsequent business and technical decisions:

- Ownership must always be clear and traceable.
- Physical stock and investor financial balances must reconcile.
- Luba must not sell, allocate or promise stock it does not control.
- Third-party-owned stock must never be treated as Luba-owned stock.
- Financial transactions must be traceable and auditable.
- Changes to current prices or configuration must not rewrite historical transactions.
- Important financial and stock adjustments must have appropriate approval controls.
- Investors must be able to understand the actual status and value of their holdings.
- Liquidity must not be guaranteed where Luba has not committed the funds or capacity.
- New capabilities should be introduced in phases without unnecessarily limiting future expansion.

---

**Document status:** Working draft. Continue updating this document as additional decisions are made. Only explicitly agreed decisions should be treated as confirmed; recommendations and unresolved matters must remain clearly identified.
