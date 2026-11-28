---
title: Retail
order: 19
---

# Retail

Entry: the **Retail** board in the **Business** space (for companies with Retail or Catering): Price Change, Promotion, Store Requisition, Stock Transfer and Item Margin; Store Stock Levels are under "Data Entry → Retail". It builds on the Store Operations base: the price book drives prices on daily settlements, and stock moves from the distribution warehouse to stores by transfer.

| Document / master | Purpose | Key checks | Default flow |
|---|---|---|---|
| Price change | New list prices (and member prices) from an effective date; blank store = all stores | No duplicate items; changes above 30% flagged | Store manager → Finance |
| Promotion | Promo prices for a date range, or a discount %; promo price 0 = free gift | Not above the list price; end not before start; overlaps flagged | Store manager |
| Store stock levels | Minimum and maximum stock per store and item | Minimum ≤ maximum | — |
| Store requisition | A store asks the distribution warehouse for goods; pushed to a stock transfer | Supplying warehouse ≠ store warehouse; something must be needed | Store manager |
| Stock transfer | Moves stock from the DC to the store; updates the requisition when pushed from it | Within the undelivered quantity; enough stock at the DC | Store manager → Warehouse keeper |

**Price resolution** for a store and date: promotions in their date range beat list prices; store-specific beats all-store; then the latest effective date and latest approval win.

**Daily settlements**: picking an item pre-fills its price; a price of 0 is filled from the price book on save. Each line records the list price of the day; lines sold below it without a promotion are flagged with the discount given.

**Requisitions**: set min / max levels, then save a requisition with no lines to generate items whose stock + in transit is below the minimum, refilled to the maximum. Push it to stock transfers, possibly in several deliveries; delivered quantities and progress are updated on approval.

**Item margin**: approved settlements by store and item: quantity, sales, net revenue, cost, margin, margin %, discount given and quantity sold on promotion. Item margin and the store daily report show active stores by default; turn on *Include closed stores* for history.

**To be tuned to actual business later**: threshold / bundle / buy-X-get-Y promotions (with the POS), automatic member prices, forecast-based replenishment, supplier direct-to-store deliveries.
