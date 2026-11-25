---
title: Manufacturing
order: 17
---

# Manufacturing

Entry: the **Manufacturing** board in the **Business** space (shown only for companies with the Manufacturing industry enabled): Bill of Materials, Production Order, Production Issue, Production Receipt and Material Shortage. Sales documents (quotation, sales contract, delivery, returns, commissions, export refunds) are on the **Trading** board and shared with trading companies; purchasing and inventory are on the **Supply Chain** board.

| Document | Purpose | Key checks | Default flow |
|---|---|---|---|
| Bill of Materials (BOM) | Components of a product: quantity per base quantity, loss rate, reference price | A product cannot be its own component; no duplicate components; no duplicate version for the same product | Department head |
| Production Order | Production task: project, product, planned quantity, planned dates, finished-goods warehouse | Project required; the product needs an approved BOM; planned finish not before start | Department head |
| Production Issue | Issue materials to an order; the cost goes into the order's work in progress | Created from an order only; cumulative issues within the requirement; stock must be available; no issues after the order is fully completed | Department head |
| Production Receipt | Receive finished goods and transfer their cost | Created from an order only; one line for the order's product; within the open quantity | Department head → Finance |

**BOM**: pick the product, enter a version and base quantity (e.g. 2 means the quantities below make 2 units), then list components with quantity, loss rate and reference price. It takes effect on approval; the most recently approved version of a product is used, older versions are kept and orders already opened are not affected.

**Production order**: must belong to a project (costs are tracked by project; create manufacturing projects under Master Data → Projects with type *Manufacturing*). On save, materials are expanded from the product's current BOM: per-unit qty = qty ÷ base quantity × (1 + loss rate), required = per-unit qty × planned quantity; they cannot be edited by hand. The review panel flags materials that are short in stock. After approval use **Push** to create issues and receipts; the order shows issued and completed quantities, cumulative material cost and cost transferred.

**Production issue**: pushed from the order with the quantities not yet issued; choose the warehouse and reduce quantities if needed. On approval stock is issued at moving average cost; voucher Dr Production cost - direct materials (5001.01, by project) Cr Inventory.

**Production receipt**: pushed from the order with the open quantity; reduce it to receive in batches. The cost accountant may enter *Direct labour transferred* and *Overhead applied*. On approval:
- Materials = remaining WIP (issued − transferred) × this quantity ÷ open quantity; the last batch takes all remaining WIP
- Finished goods cost = materials + labour + overhead; goods are received at this amount
- Voucher: overhead Dr Production cost - overhead applied (5001.03) Cr Manufacturing overhead (5101, by department); receipt Dr Inventory Cr Production cost - direct materials / direct labour / overhead applied

**Where labour and overhead come from**: payroll lines whose cost project is a manufacturing project are booked to *Production cost - direct labour*; workshop utilities, consumables and repairs are claimed directly to the account *Manufacturing overhead*; depreciation of assets on manufacturing projects goes to *Manufacturing overhead*. Enter the actual amounts on the production receipt to transfer them (no automatic allocation by hours yet).

**Material shortage**: covers approved, unfinished orders. Open requirement = required − issued; supply = on hand in all warehouses + open approved purchase orders + requisitions not yet ordered. Supply is allocated by planned start date; what remains uncovered is the shortage. Shortages are listed by project; **Create Purchase Requisition** opens a pre-filled requisition (project, shortage quantities, BOM reference prices, need date = earliest planned start). Once saved it counts as *requested* so it will not be requested twice.

**Not yet supported**: production returns, over-issue requests, subcontracted processing, automatic allocation of labour and overhead, multi-level BOM explosion (open separate orders for sub-assemblies).
