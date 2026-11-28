---
title: Store Operations
order: 18
---

# Store Operations

Entry: the **Store Operations** board in the **Business** space (shown when a company has Retail, Catering, Hospitality or Transport enabled): Daily Sales Settlement, Member Top-up, Store Daily Report and Members; the Stores and Payment Channels masters are under "Data Entry → Store Operations" (for users who maintain them). It is the shared base for the four industries: when a POS, hotel front desk or dispatch system is connected later, it only needs to write daily settlements; stock, vouchers, reconciliation and reports stay the same.

| Document / master | Purpose | Key checks | Default flow |
|---|---|---|---|
| Store | Store / restaurant / hotel / fleet: department, stockroom, operating project, stock deduction mode | Department and project required; a warehouse if stock is deducted | — |
| Payment channel | Cash, card, transfer, mobile, on account, member balance; clearing account and fee rate | Cash / card / transfer / mobile need a leaf clearing account | — |
| Member | Member no., name, phone, store, currency; balance is read-only | Store staff can maintain members | — |
| Daily sales settlement | A store's sales for a day or shift plus payments by channel | Payments = total; customer for on-account; enough member balance; enough stock | Store manager → Finance |
| Member top-up | Member top-up with optional bonus | Cash / card / transfer / mobile only; member currency must match | Store manager |

**Stores**: department (revenue and approvals), operating project (create under Data Entry → Customers → Projects with type *Store Operations*), stock deduction: *items sold* (retail), *by recipe* (catering: dishes with an approved BOM deduct ingredients) or *none* (hotels, fleets). Items flagged *Service* (rooms, freight, service fees) never deduct stock.

**Daily sales settlement**: enter or import (Excel from the POS / front desk) sales lines (prices include tax by default), then payments by channel — on account needs a customer, member balance needs a member. On approval stock is deducted at moving average cost, member balances are reduced, and the voucher is Dr cash / card settlements in transit (net of fees) / bank charges / receivables / member contract liabilities, Cr store revenue (net) + output VAT, plus Dr cost of sales Cr inventory.

**Member top-up**: on approval the member balance increases by amount + bonus; voucher Dr clearing account (net of fees), bank charges and member bonus expense, Cr contract liabilities - member balances. Revenue is recognised when the balance is spent in a daily settlement.

**Store daily report**: approved settlements and top-ups by store and day (base currency): sales, net revenue, tax, cost, margin, margin %, amounts by channel, top-ups.

**To be tuned to actual business later**: automatic settlements from POS / front desk / dispatch systems, per-receipt detail, points, card refunds, negative stock, and industry-specific documents (store replenishment, catering contracts, dispatch) on top of this base.
