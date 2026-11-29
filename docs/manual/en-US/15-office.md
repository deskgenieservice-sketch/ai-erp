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

## Business Trip Request

Menu "Business → HR → Business Trip Request", or "Business → Launch". For domestic / local trips (e.g. Abuja to Lagos); trips abroad or home use "Overseas Business Trip".

- Fill in: from, destination, departure and return time (days are calculated in half-day steps), transport, project, companions, purpose; optionally a handover person.
- Once approved with a handover person, your new tasks during the trip go to that person automatically.
- Plan changed (extension, extra budget, filed after the fact): create a new trip request, tick "Supplementary" and pick the original request; the trip's budget = original + approved supplements.
- Claiming afterwards: on the trip request use "Push down → Travel Expense Claim"; hotel, transport and allowances all go on the Travel Expense Claim (not the general Expense Claim). One trip allows one Travel Expense Claim; once it is approved no more supplements can be added.

## Onboarding / Transfer / Resignation / Hiring

Menu "Business → HR", handled by HR:

| Document | When | What the system does once approved |
|---|---|---|
| Hiring Request | A department or project needs to hire (position, headcount, employment type, nationality, salary range) | Approval to recruit only; when the person arrives, file an Onboarding linked to it |
| Onboarding | A new employee starts | Creates the login account (leave blank to auto-generate; password must be changed at first login), employee record, assignment to the chosen department position (position roles come with it), and payroll profile |
| Transfer | An employee changes department or position (e.g. from site back to head office) | On the effective date, updates the assignment and roles; you can choose who takes over pending tasks |
| Resignation | Resignation, dismissal, contract end | Shows outstanding loans; after the last working day hands pending tasks to the handover person, removes assignments and delegations, disables the account and marks the employee record as resigned |

The position must belong to the chosen department and have open headcount; the handover person cannot be the employee.

## Employee Documents

Menu "Business → HR → Employee Documents": record passports, visas, work permits, CERPAC, residence permits, ID cards, driving licences, etc. with number, country, issue and expiry dates, plus attachments. The list shows days left and highlights documents expiring within 90 days or already expired, so renewals can start early. People with HR management permission see everyone's documents; others see only their own. You can also view yours under "Personal Settings → My Documents".

## Approval Delegation

To let someone approve for you while on leave or travelling: add a delegation under "Personal Settings → Approval Delegation" (or in the Flow Center), choosing the delegate and the period; you can limit it to some document types (blank = all). While it is in effect, your new tasks go to the delegate. Leave and business trip requests with a handover person create the delegation automatically once approved.

## Finance requests

Menu "Business → Claims":

- **Payment Request**: payments without a contract, typed as expense / prepayment / taxes. Expenses need an expense account (a reimbursable GL account). On approval a voucher is generated (expense: the selected account, or contract cost for engineering projects; prepayment: Prepayments; taxes: Taxes payable; credit Bank).
- **Deposit Payment**: bid, performance and quality bonds. Voucher: Dr Deposits paid / Cr Bank. When a deposit comes back, use "Generate → Record Refund (Receipt)" on the original; partial refunds accumulate in "Refunded" and the refund voucher credits Deposits paid. Deposits cannot be paid out again through a payment.

## Purchase Requisition

Menu "Business → Purchasing → Purchase Requisition": the requesting department enters items, quantities and estimated prices per project. After department-head approval, generate an RFQ or a purchase order directly. Engineering material plans can also generate requisitions.
