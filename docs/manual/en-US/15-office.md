---
title: Office, HR & Legal Requests
order: 15
---

# Office, HR & Legal Requests

Open them from the "General Affairs" group of "Business" in the left icon bar (HR, Payroll and Office sections), or from "Business → New Document". Contract Approval and Power of Attorney have moved to the "Contracts & Legal" group; see the "Contracts & Legal" chapter. They work like every other document: add → save → submit → approve, with print, export, attachments and discussion.

| Document | Purpose | Key checks | Default approval |
|---|---|---|---|
| Seal Usage Request | Company, contract, finance, legal-representative or project seal | A return date is required when the seal is taken out | Department head; company seal also General Manager |
| Office Supplies Request | Lines with item, spec, unit, quantity, estimated price | At least one line | Department head |
| Fixed Asset Request | Purchase / transfer / return / disposal | Asset number required except for purchases; receiving department required for transfers | Department head → Finance; above 50,000 also General Manager |
| Leave Request | Annual, personal, sick, marriage, maternity, bereavement, time off in lieu, home leave | Half-day steps, not more than the days between start and end; handover person cannot be yourself | Department head; more than 3 days also General Manager |
| Overseas Business Trip | Countries, dates, purpose, companions; amount = budget | Return not before departure; days abroad calculated automatically | Department head → Finance → General Manager |
| Hiring Request | Position, headcount, employment type, nationality, salary range, project | — | Department head → General Manager |

Approval conditions (e.g. "leave days > 3", "seal type = company") can be changed under Settings → System → Approval Workflows.

## Finance requests

Menu "Business → Claims":

- **Payment Request**: payments without a contract, typed as expense / prepayment / taxes. Expenses need an expense account (a reimbursable GL account). On approval a voucher is generated (expense: the selected account, or contract cost for engineering projects; prepayment: Prepayments; taxes: Taxes payable; credit Bank).
- **Deposit Payment**: bid, performance and quality bonds. Voucher: Dr Deposits paid / Cr Bank. When a deposit comes back, use "Generate → Record Refund (Receipt)" on the original; partial refunds accumulate in "Refunded" and the refund voucher credits Deposits paid. Deposits cannot be paid out again through a payment.

## Purchase Requisition

Menu "Business → Supply Chain → Purchase Requisition": the requesting department enters items, quantities and estimated prices per project. After department-head approval, generate an RFQ or a purchase order directly. Engineering material plans can also generate requisitions.
