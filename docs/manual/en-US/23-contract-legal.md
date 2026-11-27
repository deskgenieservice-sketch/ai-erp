---
title: Contracts & Legal
order: 23
---

# Contracts & Legal

Contracts are where business starts, in every industry. Open "Business" in the left icon bar → the "Contracts & Legal" group → "Contract Management": My Contracts, Contract Approval, Contract Ledger, Contract Templates, Contract Types and Power of Attorney.

## Contract Approval: choose the type first

The first section of a Contract Approval is "Contract Type & Template". Classify the contract first, then fill in the rest:

1. **Contract type**: grouped as Income / Expense / No amount, e.g. main construction contract, sales, purchase, construction subcontract, property lease (as lessee), service / consulting, NDA, framework agreement. Only types for the business modules your company has enabled are listed; common types (leases, services, employment, NDA, framework, etc.) are always available.
2. **Involves payment**: filled in from the type, and you can change it. Choose "Yes" when there is a payment obligation, then pick the direction (income / expense) and enter the contract amount; choose "No" for pure agreements, MOUs and NDAs.
3. **Template usage**: standard / modified / non-standard.
4. **Template**: only "Current" templates of the chosen type are listed, with a "Download" button next to the selection. Changing the type clears a template that does not belong to the new type.

**Contract amount**: when "Involves payment" is Yes, the currency and contract amount are shown and the amount must be greater than 0; when No, the section is hidden, the amount is recorded as 0 and the contract does not go to Finance after approval.

**Contract terms**: once a type is chosen, its terms appear below "Contract Information" (* = required on submit):

| Type | Contract terms |
|---|---|
| Main construction, construction subcontract | Contract mode* (lump sum / unit price / cost plus), planned start*, planned completion*, duration (calculated), advance %, progress payment %, retention %, defects period, scope of work, delay damages |
| Sales, export, purchase | Incoterm, delivery place, delivery date, payment method* (T/T, L/C, …), payment terms*, warranty, inspection standard |
| Leases (lessor / equipment / property) | Leased property*, lease start*, lease end*, rent cycle*, deposit, maintenance, rent escalation |
| Service / consulting, transport | Scope of services*, period, fee basis, acceptance criteria, payment terms* |
| Labour subcontract, employment | Scope of work*, period, position / trade, headcount*, pay basis*, probation, payment terms* |
| Framework, cooperation, NDA, MOU, other | No type-specific terms |

Guarantees, compliance and signing & filing work as before. On submit the system checks that the type is valid, the template belongs to that type, a contract involving payment has a direction and an amount above 0, the required terms of the type are filled, and end dates are not before start dates.

## My Contracts

"Business → Contract Management → My Contracts" lists the contracts you started or handle; switch to "All" to see other people's contracts within your data permissions. Tabs and actions:

| Tab | Shows | Actions |
|---|---|---|
| Drafts / To revise | Not yet submitted, withdrawn by you, or rejected | Continue editing, submit, **delete** |
| In approval | Current step, handler, days waiting (orange from 3 days, red from 7) | View, **withdraw** (no need to ask the approver to send it back) |
| Completed | Approved contracts with approval, signing and expiry dates | View |
| Sent to Finance | Completed contracts that involve payment (payment plans in Finance come in a later step) | View |
| Stopped | Stopped contracts ("Stop contract" comes in a later step) | View |

Deletion: only the creator can delete, and only contracts that were **never approved** (drafts, withdrawn, rejected); the approval comments stay in the audit log. **An approved contract can never be deleted**; use "Stop contract" to end it.

## Contract Templates

"Business → Contract Management → Contract Templates". Everyone can search templates by type and status and download them.

- Status: **Pending legal review** (default for new templates), **Current** (can be chosen for new contracts), **Obsolete** (no longer offered). Drafts prepared by the system stay pending until a local lawyer confirms them.
- People with the "Maintain contract templates & types" permission can add templates, edit details, upload files (Word / PDF, etc.), mark them obsolete and delete them.
- A template used by a contract cannot be deleted, so the contract can always show which template it used; mark it obsolete instead.

## Contract Types

"Business → Contract Management → Contract Types" (requires "Maintain contract templates & types"). Add, edit or deactivate types:

- **Category**: Income / Expense / No amount. **Has amount by default**: the default for "Involves payment" on new contracts.
- **Module**: leave blank for a common type shown to every company; with a module (e.g. engineering projects, supply chain), the type is shown only when the company has enabled that module.
- **Field profile**: which set of contract terms the type shows (construction / sales / purchase / lease / service / labour / common fields only).
- **Business document after approval** is reserved for the next step (pushing approved contracts to Finance and creating main contracts, subcontracts, sales contracts or purchase orders).
