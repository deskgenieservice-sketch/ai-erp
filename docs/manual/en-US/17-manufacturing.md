---
title: Manufacturing
order: 17
---

# Manufacturing

Entry: the **Manufacturing** board in the **Business** space (shown only for companies with the Manufacturing industry enabled): Bill of Materials, Production Order, Production Issue, Production Return, Production Receipt, Work Report, Cost Allocation and Material Shortage. Sales documents (quotation, sales contract, delivery, returns, commissions, export refunds) are on the **Trading** board and shared with trading companies; purchasing and inventory are on the **Supply Chain** board.

| Document | Purpose | Key checks | Default flow |
|---|---|---|---|
| Bill of Materials (BOM) | Components of a product: quantity per base quantity, loss rate, reference price | A product cannot be its own component; no duplicate components; no duplicate version for the same product | Department head |
| Production Order | Production task: project, product, planned quantity, planned dates, finished-goods warehouse | Project required; the product needs an approved BOM; planned finish not before start | Department head |
| Production Issue | Issue materials to an order; the cost goes into the order's work in progress | Created from an order only; over-issues need a reason; stock must be available; no issues after the order is fully completed | Department head |
| Production Return | Return over-issued or unused materials, reducing WIP | Created from an issue only; within the unreturned quantity; at the original cost; not after the order is fully completed | Department head |
| Production Receipt | Receive finished goods and transfer their cost | Created from an order only; one line for the order's product; within the open quantity | Department head → Finance |

**BOM**: pick the product, enter a version and base quantity (e.g. 2 means the quantities below make 2 units), then list components with quantity, loss rate and reference price. It takes effect on approval; the most recently approved version of a product is used, older versions are kept and orders already opened are not affected.

**Production order**: choose *In-house* or *Subcontract*; a subcontracted order needs a subcontractor (supplier) and a processing price (excluding materials). It must belong to a project (costs are tracked by project; create manufacturing projects under Data Entry → Marketing → Projects with type *Manufacturing*). On save, materials are expanded from the product's current BOM: per-unit qty = qty ÷ base quantity × (1 + loss rate), required = per-unit qty × planned quantity; they cannot be edited by hand. The review panel flags materials that are short in stock. After approval use **Push** to create issues and receipts; the order shows issued and completed quantities, cumulative material cost and cost transferred.

**Production issue**: pushed from the order with all material lines (open quantity by default, 0 for lines already fully issued; zero lines are dropped on save). Issuing beyond the requirement is an **over-issue** and needs an *Over-issue reason*; the review panel flags it in red. On approval stock is issued at moving average cost; voucher Dr Production cost - direct materials (5001.01, by project) Cr Inventory.

**Production return**: push from an approved issue; lines come with the unreturned quantity and original cost. On approval goods go back to the warehouse at the original cost, the issue's *Returned* and the order's issued quantity and material cost are reduced; voucher Dr Inventory Cr Production cost - direct materials. The returned cost cannot exceed the remaining WIP, and returns are blocked once the order is fully completed.

**Production receipt**: pushed from the order with the open quantity; reduce it to receive in batches. All costs are calculated on approval:
- Materials, labour and overhead each = remaining WIP (accumulated − transferred) × this quantity ÷ open quantity; the last batch takes all
- Subcontracted orders add a processing fee = quantity × processing price (no labour or overhead)
- Vouchers: in-house Dr Inventory Cr Production cost - materials / labour / overhead; subcontract Dr Inventory Cr Materials at subcontractors (1408) and Accounts payable (subcontractor, contract = order number)

**Subcontracting**: materials sent to the subcontractor are issued with a production issue (Dr Materials at subcontractors, by partner) and returned with a production return; the receipt books the processing fee to the subcontractor's payable.

**Work report**: push from the order and enter operation, worker, hours and quantity done. Approved hours drive the monthly cost allocation.

**Cost allocation** (monthly, by workshop): on save the system allocates, by approved hours of the month, to unfinished in-house orders of active projects in the same company:
- Overhead: blank = the workshop's balance on *Manufacturing overhead 5101* (or enter an amount), split across all orders; voucher Dr 5001.03 (order project) Cr 5101 (workshop)
- Labour: each project's labour booked to 5001.02 in the month, split among that project's orders; memo only, no voucher
- Allocated amounts accumulate on the orders and are transferred with later receipts

**Where labour and overhead come from**: payroll lines whose cost project is a manufacturing project go to *Production cost - direct labour*; workshop utilities, consumables and repairs are claimed to *Manufacturing overhead* with the workshop department; depreciation of assets on manufacturing projects goes to *Manufacturing overhead*.

**Material shortage**: covers approved, unfinished orders of active projects. Open requirement = required − issued; supply = on hand in all warehouses + open approved purchase orders + requisitions not yet ordered + in production (open orders for the item). Supply is allocated by planned start date; what remains uncovered is the shortage, listed by project:
- Bought items: **Create Purchase Requisition** opens a pre-filled requisition; once saved it counts as *requested*.
- **Made items** (items with their own approved BOM, tagged *Made*): **Create Sub-order** opens a pre-filled production order (quantity = shortage, warehouse of the parent order, planned finish = day before the parent's start). Once saved it counts as *in production*; after approval its own materials enter the analysis, so multi-level BOMs are expanded level by level.

**To be tuned to actual business later**: hours are the only allocation driver (output, machine hours or standard hours can be added); no cross-project labour allocation; no secondary allocation of shared costs; subcontract invoices and payments are not linked to receipts yet.
