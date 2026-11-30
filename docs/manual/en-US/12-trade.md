---
title: Trading
order: 12
---

# Trading

The trading module covers the full chain "Quotation → Sales Contract → Purchasing → Goods Receipt → Delivery & Customs → Receipts & Payments". Open it from the "Business" space in the left icon bar: Sales Quotation is under "Business → Customers"; Sales Contract, Delivery Note and Sales Return under "Business → Marketing → Sales"; Commission Settlement and Export VAT Refund under "Business → Industry → Export Trade"; Purchase Requisition, RFQ, Purchase Order, Goods Receipt and Inventory under "Business → Purchasing"; Receipt and Payment under "Business → Treasury". All trading documents work the same way.

## Document chain and "Generate"

```
Sales Quotation ─generate→ Sales Contract
Sales Contract ─generate→ Purchase Order ─generate→ Goods Receipt
      │                          └─generate→ Payment
      ├─generate→ Delivery Note (incl. customs)
      └─generate→ Receipt
```

1. Once an upstream document is approved, the "Generate" button on its toolbar becomes available;
2. Choose the target document type; the system opens a new document pre-filled with the customer, items, remaining quantities and outstanding amounts;
3. Complete the required fields (supplier, unit price, warehouse, etc.) and click "Save"; the two documents are linked automatically;
4. Use the "Related Docs" tab on any document to trace sources and follow-up documents.

A contract can be used several times for partial shipments and partial receipts; pre-filled values always reflect what is still open.

## Sales Quotation

Quote the customer's inquiry first; once the customer accepts, convert it to a sales contract in one click.

| Field | Description |
|---|---|
| Customer, Inquiry Ref. | The inquiry reference becomes the customer contract no. on conversion |
| Valid Until | Required; defaults to 30 days and cannot be earlier than the quotation date |
| Incoterm, destination port, lead time, payment terms | Carried to the contract |
| Unit Cost (lines) | Estimated unit cost in the quotation currency |
| Estimated Cost, Est. Margin (%) | Calculated on save: (quoted amount − Σ qty × unit cost) ÷ quoted amount |
| Result | Pending; becomes "Won" when the converted sales contract is approved |

Approval: Department Head. Once approved, click "Generate" → "Convert to Sales Contract", choose the project (PJ) and save.

## Sales Contract

| Field | Description |
|---|---|
| Customer | Only partners of type "Customer" can be selected |
| Customer Contract No. | The counterparty's contract number; searchable globally |
| Incoterm | FOB, CIF, EXW, etc. |
| Payment Terms | e.g. "30% T/T in advance, 70% against copy of B/L" |
| Delivery Date, Destination Port | The port is copied to delivery notes |
| Received | Updated automatically when receipts are approved; not editable |

"Shipped" on each line is updated when delivery notes are approved. The contract header shows shipping and collection progress bars.

## Purchase RFQ (quote comparison)

Compare quotes from several suppliers before buying. Generate it from a sales contract ("Generate → Create Purchase RFQ") or create it directly.

1. Each line is one supplier's quote for one item: item, quantity, supplier, quoted price, lead days; add one line per supplier for the same item;
2. Switch on "Awarded" for the winning line; **each item must have exactly one awarded supplier**;
3. If the awarded price is not the lowest, a reason (lead time, quality, …) is required in the line remark;
4. The document amount counts awarded lines only; approval: Department Head → Finance;
5. Once approved, "Generate → Create PO for Awarded Supplier" creates one purchase order per awarded supplier, one supplier at a time, with the awarded items and prices.

## Purchase Order

Generate it from a sales contract (purchase-to-order) or create it directly. Select a supplier and enter unit prices. "Received" on lines and "Paid" on the header are updated by approved goods receipts and payments.

Default approval: Department Head → Finance; **orders above CNY 500,000 automatically add General Manager approval**.

## Goods Receipt

Generated from a purchase order. Select the warehouse and enter the quantities actually received (partial receipts are allowed). On approval:

- inventory increases;
- "Received" on the purchase order lines increases.

A receipt cannot be submitted if it exceeds the remaining quantity of the order.

## Delivery Note and Customs

Generated from a sales contract. Select the warehouse and fill in B/L number, vessel/voyage, customs declaration number and ETD.

- Stock is checked on submission and on approval; **it cannot be submitted if stock is insufficient** (the message shows the available quantity);
- On approval inventory decreases and "Shipped" on the contract lines increases.

## Receipts and Payments

- A receipt is generated from a sales contract with the outstanding amount; a payment from a purchase order with the unpaid amount;
- The amount may be reduced (instalments) but cannot exceed the outstanding amount, and the currency must match the source;
- On approval the contract's "Received" or the order's "Paid" is updated.

Default payment approval: Department Head → Finance, plus General Manager above CNY 200,000. Receipts are confirmed by Finance.

## Inventory

"Business → Purchasing → Inventory" shows the on-hand quantity, average cost and stock value per item and warehouse. Click "Moves" to see every stock movement (with unit cost and amount) and jump to its document. Inventory is only changed by approved goods receipts, delivery notes, returns, stock counts, transfers and landed cost allocations; it cannot be edited manually.

**Costing (moving weighted average)**, calculated separately for each item and warehouse:

- Receipt cost = goods receipt line amount × document rate (foreign-currency receipts are converted at the rate for the document date).
- Issue cost = quantity issued × current average cost. When the remaining stock is issued in full, the cost is the entire remaining value, so no rounding residue is left.
- Example: receive 10 t @100, then 10 t @130 → average 115; deliver 4 t → cost 460, and the remaining 16 t stay at 115.
- The voucher generated on delivery approval also transfers the cost (Dr Cost of sales, Cr Inventory).
- Warehouse keepers see quantities only, not costs or values (adjustable under the role's field permissions, "Stock Ledger").

## Returns, stock counts, transfers and landed costs

These documents close the loop between inventory, receivables and payables. They are approved like goods receipts and delivery notes and post on approval. Sales Return sits under "Business → Marketing → Sales"; the others are under "Supply Chain".

**Sales Return** (prefix SR, trading only)
- Create it only from an approved delivery note ("Create Sales Return"); customer, items, prices and tax codes come from the source and cannot be changed; a reason is required;
- Quantity cannot exceed "shipped − already returned"; the return warehouse defaults to the shipping warehouse and can be changed;
- Approval: department head → warehouse keeper receipt confirmation. On approval the goods go back into stock at **the cost they left at**, the delivery line's "Returned" and the sales contract line's "Shipped" are rolled back, and the original batches are restored;
- Voucher: Dr Revenue - trading + output tax, Cr Accounts receivable (customer and contract CT); also Dr Inventory, Cr Cost of sales to reverse the cost.

**Purchase Return** (prefix PT)
- Create it only from an approved goods receipt ("Create Purchase Return"); goods leave from the original receiving warehouse, quantity cannot exceed "received − already returned", and the warehouse must have enough stock;
- Approval: department head → warehouse keeper issue confirmation. On approval stock leaves at the **original receipt cost** (so the moving average of the remaining stock is unaffected), the receipt line's "Returned" is updated, the purchase order's "Received" is rolled back and the original batch is reduced;
- Voucher: Dr Accounts payable (gross, supplier), Cr Inventory + input tax.

**Stock Count** (prefix PD)
- Pick a warehouse and enter the counted quantity per item (may be 0); on save the system fills book quantity, difference, unit cost and difference amount from current stock;
- Approval: department head → finance review. **Differences are recalculated against the book quantity at the moment of approval** and written back to the lines, so movements during the count are not wiped out; gains are received at the unit cost (or the latest receipt price if there is no balance), shortages are issued at moving-average cost;
- Voucher: gain Dr Inventory, Cr 1901 Pending asset gains and losses; shortage Dr 1901, Cr Inventory. Finance clears 1901 manually once the cause is known;
- An item can appear only once per count; a shortage above 5% of book value is flagged red during review.

**Stock Transfer** (prefix DB)
- Choose the source and destination warehouses (must differ) and quantities; the source warehouse must have enough stock; the unit cost shown is for reference;
- Approval: department head → warehouse keeper confirmation. On approval the source issues at moving-average cost and the destination receives the same amount. It is an internal move within one company, so **no voucher** is generated.

**Landed Cost Allocation** (prefix LC)
- Spreads freight, duty, clearance charges, insurance etc. over goods already received: create it from an approved goods receipt ("Create Landed Cost Allocation"), which brings in all its lines; enter the payee (forwarder / broker), cost type, allocation basis (by value / by quantity) and the cost amount (document currency, converted at the document rate; rounding goes to the last line);
- Approval: department head → finance review. Where the item still has stock in the warehouse, the cost is added to inventory and the moving-average unit cost rises; where the **goods are already sold**, the line does not touch stock and goes straight to cost of sales ("To COGS" ticked);
- Voucher: Dr Inventory / Cost of sales, Cr Accounts payable (payee). Input VAT on freight is not split out yet.

## Customer credit limit

- Enter a "Credit limit (base currency)" on the customer record (blank = no control; 0 = no credit sales allowed) together with credit days;
- **Outstanding receivable = approved delivery notes − approved sales returns − approved receipts** (base currency). When a delivery note is submitted and "outstanding + this document" exceeds the limit, submission is rejected with the limit, outstanding and document amounts; the check runs again on final approval;
- Sales contract and delivery note review panels show the credit usage. Collect payment first, or have finance raise the limit, then submit again.

## Logistics Tracking

- Import shipments are tracked on the **purchase order**, export shipments on the **delivery note**. Fill B/L number, vessel / voyage, destination port, ETD and ETA in the "Logistics & Customs" section; actual departure (ATD) and arrival (ATA) are written back from the nodes and are read-only. These fields are business information only and do not affect approval or posting;
- Once the document is **approved**, a "Logistics Tracking" panel appears below it. Click "Record node" and pick the node (Booked → Loaded → Departed → Arrived → Customs cleared → Delivered), date, location and note. The same node can be recorded repeatedly (e.g. split arrivals). Anyone who can create the document, or a warehouse keeper, can record; you can only delete your own entries (managers with master-data permission can delete any);
- Recording "Departed" / "Arrived" writes the earliest date back to ATD / ATA; deleting a node recalculates them. If the B/L, vessel, ETD / ETA change after approval, use "Edit shipping info" (on delivery notes you can also add the customs declaration number needed for export refund; it cannot be changed once an active declaration uses it);
- **Logistics page** (Supply Chain → Logistics Tracking) lists approved purchase orders (import) and delivery notes (export) that have a B/L number or any node, filterable by direction and status. "In transit" excludes imports already arrived and cleared and exports already delivered; rows past ETA with no "Arrived" node are marked red as overdue; click the number to open the document. On mobile the table scrolls horizontally;
- Reminder: if a document is still without an "Arrived" node one day after ETA, its handler is reminded once a day (rule "Shipment overdue", adjustable under reminder rules);
- Review hint: when a payment linked to a purchase order takes the cumulative paid amount above 50% of the order and the order has no "Departed" node yet, the review shows a yellow "Paid over half but goods not shipped".

## Sales Commission

- Create a business partner of type **Agent**. On the **sales contract**, choose the agent, enter the commission rate (0–100%) and the basis: **by collections** (amount received on the contract) or **by contract value**. A commission rate requires an agent. "Commission settled" is written back when settlements are approved;
- **Commission Settlement** (prefix YJ, under "Business → Industry → Export Trade"): choose the agent and period; **save with empty lines** and the system pulls all approved contracts of that agent in the same currency with unsettled commission. Each line shows basis, rate, commission due and settled before; "This settlement" defaults to the amount left and **can be reduced but not exceeded**. Duplicate, non-agent or unapproved contracts are rejected. Everything is re-checked on submit and approval so two settlements cannot settle the same commission twice;
- Approval: department head → finance review. On approval each contract's "Commission settled" increases; voucher: Dr Selling expenses - commissions & agency fees (6601.07), Cr Accounts payable (agent), one line per contract with the sales contract's CT code;
- Payment: "Create payment" from an approved settlement (payee = agent). Payment cannot exceed the settlement amount and is written back on approval; the payment voucher splits the AP debit by contract;
- Review hints: agent risk (blacklist / high risk / expired qualification); commission rate above 10% is yellow; settling a collection-based contract with nothing collected is red.

## Export VAT Refund

- Enter the **export refund rate (%)** on the **item** master data (0 = no refund). The item's input VAT rate is taken from the latest approved goods receipt line, falling back to the item's default input tax code;
- **Export Refund Declaration** (prefix TS, under "Business → Industry → Export Trade", base currency): enter the declaration period (YYYY-MM). Create it either ① from an approved delivery note with "Export VAT refund declaration" (pushes that delivery's item lines) or ② by saving with empty lines, which pulls **all** approved, customs-declared, not-yet-declared delivery lines delivered in the period (including 0%-rate items — delete the lines you do not declare before submitting);
- Per line (delivery note + item): export cost from the delivery's stock movements (returned goods deducted proportionally), **refund = cost × refund rate**, **input tax transferred out = cost × (input VAT rate − refund rate), not below 0**. The document amount is the total refund;
- Blocked on submit: delivery not approved, no customs declaration number, item refund rate is 0 (maintain it on the item), or the same delivery + item already in another active (pending / approved) declaration;
- Approval: department head → finance review. Voucher: Dr Other receivables - export VAT refund (1221.04) / Cr VAT - export refund (2221.05); Dr Cost of sales (6401) / Cr VAT - input tax transferred out (2221.03);
- Receiving the refund: "Create receipt" from the approved declaration (payer defaults to "State Taxation Administration (export VAT refund)"). The receipt cannot exceed the refund due and is written back on approval; voucher Dr Bank / Cr export refund receivable;
- Review hints: a 0% refund rate is red; goods receipts whose input invoices are incomplete give a yellow "the tax bureau will not refund"; refund above 17% of export cost is yellow (refund rate may be wrong).

## Print and Export

- "Print" on a document produces an A4 layout with letterhead, document details, lines, amount in words, approval history and signature boxes;
- "Export Excel" on a list exports the current filter (up to 500 rows).

## Field permissions

Some roles (e.g. warehouse keepers) cannot see unit prices and amounts; the screen shows "Hidden". This is a field permission set by the administrator for the role and does not affect warehouse operations.
