---
title: Engineering Projects
order: 13
---

# Engineering Projects

The engineering module covers "Project Initiation → Bid → Main Contract → Owner Measurement → Receipt" and "Subcontract → Subcontractor Settlement → Payment", plus a project dashboard that summarises revenue, cost and gross profit. Open it from the "Business" space in the left icon bar, under the Engineering section, grouped as: Contract & Measurement (Project Initiation, Main Contract, Variation Order, Owner Measurement, Final Settlement, Retention Collection, Retention Ledger), Subcontracting (Subcontract, Subcontract Variation, Subcontractor Settlement, Subcontract Final Settlement, Retention Release), Business Plan (Project Business Plan, Plan Execution, Cost Budget), Schedule (Schedule, Progress Report, Schedule Gantt, Construction Log), Materials (Material Plan, Material Receipt, Material Issue, Material Return, Stock), Quality & Safety (Quality Inspection, Safety Inspection), Labour & Equipment (Labour Timesheet, Equipment Usage, Equipment Ledger; Labour Teams and Equipment are under "Data Entry → Engineering") and Analysis (Project Dashboard, Project Overview, Cost Budget Execution; Projects are under "Data Entry → Marketing"); Bid Quotation is under "Business → Marketing". All engineering documents work like trading documents: add, save, submit, generate, print, export, attachments, discussion and related documents.

## Document chain and "Generate"

```
Project Initiation ─approved→ Project Record (Data Entry → Marketing → Projects)
Bid Quotation ─generate "Won → Main Contract"→ Main Contract ─generate→ Owner Measurement ─generate→ Receipt
                                                 └generate→ Variation Order (on approval, updates the contract BOQ and value)
Subcontract ─generate→ Subcontractor Settlement ─generate→ Payment
```

1. When a project initiation is approved, the system creates a "Project Record" automatically, visible under "Data Entry → Marketing → Projects";
2. After winning a bid, click "Generate" on the bid quotation and choose "Won → Main Contract";
3. After the main contract is approved, generate an owner measurement; after the measurement is approved, Finance generates a receipt from it;
4. After a subcontract is approved, generate a subcontractor settlement; after the settlement is approved, generate a payment;
5. Use the "Related Docs" tab on any document to trace sources and follow-up documents.

## Project Initiation

| Field | Description |
|---|---|
| Project Code | Unique |
| Project Name (CN/EN) | Chinese and English names |
| Owner | A partner of type customer |
| Country, Location | Where the project is |
| Contract Mode | EPC / General Construction Contracting / Specialist Subcontracting / Design-Build |
| Proposed Project Manager | Select from staff |
| Planned Start, Planned Completion | Dates |
| Target Cost | Amount in base currency; the dashboard compares actual cost to it |
| Estimated Contract Value | Amount field |

Approval: Department Head → General Manager. Once approved, the project record is created and can be referenced by bids, contracts, expense claims and so on.

## Bid Quotation

| Field | Description |
|---|---|
| Bid Project | Name of the project being bid |
| Tenderer (Owner) | A partner |
| Related Project | An initiated project |
| Bid Deadline | Date |
| Bid Bond | Amount |
| Bid Result | Pending / Won / Lost |
| Bid Price | Amount |

Approval: Department Head → General Manager. When the bid is won, click "Generate" and choose "Won → Main Contract"; the project and owner are copied, so just complete the rest and save.

## Main Contract and Bill of Quantities

| Field | Description |
|---|---|
| Project, Owner | The project refers to a project record |
| Contract No. | The owner's contract number |
| Start Date, Completion Date | Dates |
| Retention (%) | Default 5; withheld on each measurement |
| Advance Payment (%) | As agreed in the contract |

The lines are the Bill of Quantities (BOQ): item code, item name, unit, quantity, composite unit price, amount and cumulative measured. "Cumulative measured" is updated when owner measurements are approved and cannot be edited.

Approval: Department Head → Finance → General Manager. The contract header shows "Output progress (measured amount)".

### Contract Nature and Pricing

Main contracts, subcontracts and sales contracts start with a **Contract nature**:

| Nature | Lines | Amount | Push to measurement / settlement / payments | Counted in contract value |
|---|---|---|---|---|
| Commercial · re-measurement | BOQ, required | = BOQ total | Yes | Yes |
| Commercial · lump sum / cost plus | Payment milestones or major items, required; attach the detailed BOQ as line details | = milestones total | Yes, by milestone | Yes |
| Framework agreement | None | Ceiling (optional) | No | No |
| LOI / MOU, general agreement | None | None | No | No |

### Importing a BOQ

While editing, click **Import BOQ** above the lines. Choose **Chinese BOQ** or **International BOQ** and optionally download the template, then drop an .xlsx or .csv file. Template files are read directly; other layouts are recognised by their header (the header may be below title rows, and each sheet becomes a section). If the header still cannot be recognised and AI is configured, AI only maps the columns — **all numbers are read by the system, never by AI**. Review the preview (mode, line count, section subtotals, issues such as amount mismatches or missing units, and the column mapping), choose Replace or Append, then save the contract.

Rows with only an item code and description are headings (01 / 01.01 levels); Sub-total, Total and Carried to Summary rows are skipped; lump-sum items with only an amount become quantity 1; where Amount differs, Qty × Rate is used. Up to 5,000 lines per contract.

### Gantt Chart

Business → Engineering → Gantt Chart. Any plan version (draft, under approval or approved) can be opened, previewed and exported, so a draft schedule can be shared before approval and re-issued after revisions. Create a version by copying the current plan, starting blank, or importing an MS Project XML file (Save As → XML in MS Project). In edit mode (your own drafts or returned versions) drag bars to change dates, drag the right end to change duration, drag between bar ends to link tasks, and use the toolbar to add / delete / indent / outdent / move tasks and assign weights by duration. WBS codes define the hierarchy; summary tasks have weight 0 and roll up dates, weights and progress; predecessors use WBS codes with optional type and lag (`1.2`, `1.2FS+2`, `1.3SS-1`). On the current plan, **Report progress** lists leaf tasks with planned and previous progress and creates a progress report for approval. Export to PDF (A3 / A4 landscape via the print dialog), Excel (task table with weekly bars) or MS Project XML.

### Custom Columns

Use **Custom column** to add columns such as drawing number or location, or let the import bring unrecognised header columns in as custom columns. They are saved and printed with the lines and do not affect amounts.

## Subcontract Variation

Quantity changes and new work items for a subcontractor are made with a "Subcontract Variation", which works like the main-contract Variation Order:

1. On an approved subcontract, click "Generate" → "Create Subcontract Variation";
2. Fill in the type, confirmation reference and reason; enter change quantities per line (negative to omit) and add new lines for new work;
3. Approval follows the main-contract variation flow (Department Head → Finance → General Manager above 200,000 base currency);
4. On approval the subcontract BOQ and value are updated; later settlements are capped by the revised quantities.

A reduced quantity cannot fall below the quantity already settled. Subcontract variations (SV) are listed and numbered separately from main-contract variations (VO).

## Variation Order

Design changes, site instructions and quantity adjustments all change the main contract through a variation order. **Do not edit an approved main contract directly.**

1. On an approved main contract, click "Generate" → "Create Variation Order". All BOQ lines are brought in with their "Contract Qty"; the change quantity defaults to 0.
2. Fill in the type, the client approval reference and the reason.
3. To change an existing BOQ item, enter the change quantity on its line: positive to add, negative to omit. The rate must stay the same as in the contract.
4. To add a new BOQ item (new work or a new rate), click "Add line" and enter the BOQ code, description, unit, quantity and rate.
5. Lines with a zero change are removed on save. The variation amount = Σ change quantity × rate (negative for omissions).
6. Approval: Department Head → Finance → General Manager (when the base-currency amount exceeds 200,000).
7. On approval the main contract is updated automatically: quantities and amounts of existing lines change, new items are appended to the BOQ, and the contract value is recalculated. Later owner measurements are checked against the revised quantities.

The system blocks: a revised quantity below the measured quantity; a quantity change that also changes the rate (add a new item for a new rate); a currency different from the main contract.

## Owner Measurement

Generated from a main contract.

1. The system copies all BOQ lines with the "Previous cumulative";
2. Enter the quantity for this period in "This period"; the period format is YYYY-MM;
3. Lines with a quantity of 0 are removed automatically on save;
4. The system calculates "Retention" and "Net receivable" from the contract's retention percentage;
5. Submit. **This period + cumulative cannot exceed the contract quantity**, otherwise submission is blocked.

Approval: Department Head → Finance. On approval the contract's "Cumulative measured" is updated. The page shows collection progress.

## Subcontract and Subcontractor Settlement

On a subcontract, the subcontractor can only be a partner of type "Subcontractor". Its lines are the same as a main contract BOQ, plus "Cumulative settled". Approval: Department Head → Finance; **amounts above CNY 1,000,000 (base currency) add General Manager approval**.

A settlement is generated from a subcontract and works like an owner measurement: BOQ lines and previous cumulative are copied, you enter this period's quantity, zero lines are removed, retention and net payable are calculated from the subcontract's retention percentage, and this period + cumulative cannot exceed the subcontracted quantity. On approval "Cumulative settled" on the subcontract is updated.

## Receipts and Payments

- A receipt is generated from an owner measurement by Finance, with the owner and net receivable filled in;
- A payment is generated from a subcontractor settlement, with the subcontractor and net payable filled in;
- The amount may be reduced (instalments) but cannot exceed the outstanding net amount, and the currency must match the source;
- On approval the measurement's "Received" or the settlement's "Paid" is updated;
- The Finance node excludes the initiator, so another finance user must confirm.

## Approval and data permissions

- **Escalation**: when a department head initiates a document, the "Department Head" approval step moves up automatically to the parent department head (e.g. the General Manager), so nobody approves their own document.
- **Data scope**: the "Project Staff" role shares engineering documents by "My projects": project members see all engineering documents of their projects regardless of department; non-members do not. Expense claims and other documents remain visible only to their owner.

### Project members

Open "Business → Engineering → Analysis → Project Overview", select a project and click "Project Members".

- When a project initiation is approved, the initiator and the proposed project manager are added automatically;
- The project manager, or users with the member-management permission (department managers by default), can add or remove members and change roles; the project manager on file is always kept;
- Changes are written to the audit log.

## Material Issue

Issues materials from a warehouse to a project. Choose the project, warehouse and usage; lines only need item and quantity — **no unit price**.

1. Stock is checked on submit; issuing more than the balance is blocked;
2. Approval: Department Head → Warehouse Keeper confirms the issue;
3. On approval the stock is issued at moving-average cost, the unit cost and cost (base currency) are written back, and a voucher is generated: Dr Contract cost - materials (project) / Cr Inventory;
4. The cost shows as "Materials issued" on the project dashboard. Warehouse keepers see the document but not its cost.

## Schedule Plan and Progress Report

**Schedule Plan**: enter tasks (WBS) with planned start, finish and weight; weights must total 100%. Once approved it becomes the project's current plan. Approving a new version deactivates the old one and carries reported progress over by WBS code (or task name).

**Progress Report**: on the current plan, click "Generate → Report Progress". All tasks come with their previous cumulative %; enter the new cumulative % (not lower than before). The document date is the cut-off date.

- Planned % = Σ weight × linear progress of each task's planned duration up to the cut-off date; Actual % = Σ weight × cumulative %; both are shown after saving;
- On approval the task %, actual start (first date above 0) and actual finish (date reaching 100%) are written back to the plan;
- The dashboard column "Schedule (plan / actual)" shows planned % to date and actual %; more than 5 points behind is flagged red.

## Project Dashboard

Menu "Business → Engineering → Analysis → Project Dashboard". Access: department managers, Finance and company leaders; project staff do not have it by default. One row per project:

| Column | Meaning |
|---|---|
| Contract Value, Output (measured), Output Progress | Main contract amount, measured amount and its ratio |
| Owner Received | Cumulative receipts |
| Subcontract Settled, Subcontract Paid | Cumulative settlements and payments |
| Materials issued, Expenses | Cost of material issues; expense claims by line project |
| Schedule (plan / actual) | Planned % to date and actual % of the current plan |
| POs placed (ref.) | Purchase orders by project, for reference only, not counted as cost |
| Total Cost, Target Cost | Actual cost and the target set at initiation |
| Gross Profit, Margin | Revenue minus cost, and its ratio |

Click a project to see the monthly output and cost trend chart.

Basis: revenue = owner-measured output; cost = subcontractor settlements + materials issued + expenses (by line project); all amounts are in base currency (CNY). Purchases go to inventory first and become project cost when issued, consistent with the vouchers and without double counting.

## Material plans and returns

**Material Plan** (quota issuing): planned quantity and budget price per item for a project; approval Department Head → Finance. Once a project has approved plans:

- Cumulative issues of an item (net of returns) cannot exceed the planned total; the remaining quantity is shown when exceeded;
- Items not in any plan cannot be issued;
- Projects without plans are not limited;
- A plan can generate a purchase requisition.

**Material Return**: on an approved material issue, "Generate → Create Material Return" brings the unreturned quantities and the original issue cost. Returns cannot exceed the unreturned quantity; approval Department Head → Warehouse Keeper. On approval stock comes back at the original cost, the issue's "Returned" accumulates, and the voucher is Dr Inventory / Cr Contract cost - materials. Dashboard material cost = issues − returns.

## Schedule Gantt

Menu "Business → Engineering → Site Management → Schedule Gantt": select a project to see its current plan. Grey bars are planned durations, green is actual progress, the red line is today; tasks more than 10 points behind the planned progress to date turn red. Hover a bar for dates.

## Construction Log

One log per project per day (only one log for the same project and date may be under approval or approved). Record the weather, temperature and work area, and list each trade or subcontractor crew with its headcount and the work done; the header headcount is totalled automatically. There are also fields for equipment, materials received, quality and safety, issues or stoppages, and the plan for tomorrow. Site photos can be attached. The project lead reviews the log after submission. Project members can see each other's logs.

## Quality and Safety Inspections

Both documents work the same way. Enter the inspection type, location and inspectors, then list each finding with its description, severity (hazard level for safety), responsible party and deadline (not earlier than the inspection date). The header counts the findings and shows the highest level. The findings table may be empty when nothing is found.

Flow: project lead review → (safety inspections with a critical hazard) general manager approval → the initiator rectifies on site when there are findings → the department head re-inspects. Rectification requires the completion date, a description and rectification photos. If the re-inspection fails, click Return and the initiator rectifies again; when it passes, enter the re-inspection date to close it. Inspections with no findings close after the lead's review. The flow can be changed under Settings → Workflows (condition fields: findings, highest level).


## Material Receipts and Batch Tracing

**Material Receipt** (Materials group) is the goods receipt used for project materials, with the project and the material plan filled in. When pushed from a purchase order, both are traced automatically (purchase order ← RFQ / requisition ← material plan); otherwise select an approved plan of the same project. An approved material plan shows a **material overview**: planned, received (this plan), issued, returned and balance per line, plus links to all related requisitions, orders, receipts, issues and returns.

Each line of an approved receipt is a **batch**. A material issue draws from batches FIFO by default; after saving the draft you can **pick batches** manually (quantities must total the issue quantity). Receipts show where each batch went. Returns go back to the most recent batches first. Cost stays moving weighted average — batches trace quantities only.

## Business Plan and Plan vs Actual

**Project Business Plan**: monthly planned output, revenue, receipts and payments; once approved it becomes the project's current plan. **Plan vs Actual** compares it month by month with actuals (output = owner measurements, revenue = sales invoices, receipts / payments = fund bills linked to the project), flags deviations over 10% and shows cumulative curves.

## Final Settlement

**Final Settlement** (client side, prefix JS) and **Subcontract Final Settlement** (prefix FJ) close a contract once the final account is agreed. Push it from an approved main contract (subcontract) with "Create Final Settlement".

- Header: contract, project and client (subcontractor) come from the contract and are read-only. Enter the **Final Settlement Amount** and the **warranty end date** (both required). The system works out the contract value (incl. approved variations), measured (for subcontracts: settled) to date — confirmed amounts for client-confirmed measurements, the **adjustment = final − measured** (may be negative), the retention due on the final amount at the contract rate, the retention held to date (scaled to the confirmed amount where confirmed) and the **retention adjustment** (may be negative).
- Checks before submitting: the contract must be approved; only one live (pending / approved) final settlement per contract; no pending measurements / settlements; if measurements or settlements change after saving you must save the document again to refresh the figures.
- Approval: department head → finance → general manager. On approval the contract records the final settlement time, amount and warranty end date and is **locked**: no further owner measurements, subcontract settlements or variation orders.
- Voucher (by the difference, direction follows the sign): client side — positive: Dr Accounts receivable (adjustment − retention adjustment), Dr Contract asset - retention (retention adjustment), Cr Revenue - construction (adjustment); reversed when negative. Subcontract side — Dr Contract cost - subcontract (adjustment), Cr Accounts payable and AP - retention; reversed when negative. If the adjustment and the retention adjustment have different signs, the negative line moves to the opposite side so every line is positive and the voucher balances. Project, contract code and counterparty are carried on the lines. No voucher when both are zero.
- Review checks: deviation of the final amount from the contract value (yellow beyond ±10%, red beyond ±20%), difference from the measured total, retention adjustment, outstanding receivables / payables from measurements; subcontractor risk.

## Retention Release and Ledger

**Retention Recovery** (client, prefix ZB) and **Retention Release** (subcontractor, prefix ZF): push from the contract with "Recover Retention" / "Release Retention" once the warranty period has ended.

- **Retention balance = retention held to date + final-settlement retention adjustment − already released.** Enter the **Amount Released** (must be positive and not exceed the balance; it is checked again on approval against the latest balance). Releasing before the warranty ends is allowed but the review shows a yellow note "warranty ends on YYYY-MM-DD — early release".
- Approval: department head → finance. On approval the contract's released total increases and a voucher is posted: client side Dr Accounts receivable / Cr Contract asset - retention; subcontract side Dr AP - retention / Cr Accounts payable.
- Cash: push "Create Receipt" (client) or "Create Payment" (subcontractor) from the approved release, or pick the release as the source of a receipt / payment. The amount cannot exceed the release amount; settled amounts are written back on approval.
- **Retention Ledger** (Business → Engineering → Contracts & Measurement): per contract — client / subcontractor, project, contract, counterparty, retention rate, held, final adjustment, released, balance, warranty end date and status (not due, due within 30 days, overdue, cleared, warranty not fixed). Filter by side, show only contracts with a balance; overdue in red, due within 30 days in orange; only contracts you may view are listed.
- **Due reminder**: for contracts whose warranty ends within 30 days or has ended and still have a balance, the contract handler is reminded once a day (rule "Retention due", configurable in Reminder Rules).

## Cost Budget

**Cost Budget** (prefix YS) sets the project budget by cost item — subcontract, other direct costs, materials, depreciation & plant, labour (accounts 5401.01–5401.05, no duplicates in one document); the document amount is the sum. Approval: department head → finance → general manager.

- On approval the version becomes the project's **current cost budget** (other versions are deactivated) and the **project target cost** is set to its base-currency total, so the project dashboard uses the same figure.
- **Cost Budget vs Actual** (Business → Engineering → Analysis): pick a project to see budget, actual, variance and utilisation per cost item. Actual = debits minus credits of the project on that cost account in approved / posted vouchers (base currency). "Committed, not incurred" (subcontract only) = approved subcontract value − approved settlements, for reference. Over-budget items are in red.
- Review checks: budget total against contract value — expected gross margin below 5% yellow, below 0 red; subcontract settlements and material issues show "incurred (incl. this) vs current budget" for their cost item (above 90% yellow, above 100% red), omitted when the project has no current budget.

## Labour Teams and Timesheets

**Labour Teams** (Data Entry → Engineering → Labour Teams, master data): code (blank = auto LT…), name, team leader, phone, current project, **labour subcontractor** (a business partner, optional), pay mode (daily / piece / monthly), default day rate and currency, headcount on the roll. Only teams and headcounts are kept — there is no worker register.

**Labour Timesheet** (prefix LG, permission eng:lg) settles one team on one project for one month (YYYY-MM).

- Header: project, labour team, period; the labour subcontractor comes from the team record (read-only); "Paid" is written back by payments.
- Lines (one per day): date, headcount, man-days (blank = headcount), day rate (blank = the team default; the team currency must equal the document currency, otherwise enter the rate), amount = man-days × rate, work done.
- Checks on submit: every date must fall in the period; **only one live (pending / approved) timesheet per project, team and period**; the amount must be greater than 0.
- Approval: department head → finance. On approval a voucher is posted: Dr Contract cost - labour (5401.05, with project) / Cr Accounts payable (counterparty = the team's labour subcontractor). With no subcontractor on the team it credits Other payables - third parties instead and the summary names the team (that account needs a counterparty, so Finance adds one when auditing the voucher). The contract analysis code on the AP line is the timesheet number (labour settlements have no contract but that account requires one); payments offset against the same number.
- Payment: generate a payment from the approved timesheet, or choose it as the payment source; the amount cannot exceed the unpaid balance and the paid amount is written back on approval. The payment debits Accounts payable (Other payables when the team has no subcontractor).
- Review checks: (1) per date, compare with the team's attendance in the project's site logs (pending / approved; a log line whose trade / subcontractor contains the team name counts, case and spaces ignored) — dates where the timesheet headcount exceeds the log are yellow; (2) dates without a site log are yellow; (3) incurred labour cost (5401.05) plus this document against the current cost budget (omitted without a budget); (4) a day rate more than 20% above the team default is yellow; plus subcontractor risk.

## Equipment and Usage Records

**Equipment** (Data Entry → Engineering → Equipment, master data): code (blank = auto EQ…), name, model, **own / rented**, linked fixed asset card (own equipment, optional), lessor (rented equipment, a business partner), rate unit (hour / shift / day / month), rate (rental price or internal cost rate for own equipment) and currency, current project, status (idle / in use / under repair / exited).

**Equipment Usage** (prefix TB, permission eng:tb) records equipment use by project and month.

- Lines: date, equipment, usage (hours / shifts / days / months), rate (blank = the equipment record rate), amount, work done; own / rented comes from the equipment record. "Rental payable" in the header is the sum of rented-equipment lines; when all rented lines share one lessor the lessor is filled in. Rented equipment must have a lessor on its record.
- Checks on submit: dates fall in the period; **one piece of equipment can appear on one live usage record per day, across projects**; exception — hourly equipment may have several lines per day as long as the day's total (including other live records) is at most 24 hours; duplicate lines in the same document are rejected.
- Approval: department head → finance. On approval: (1) the equipment's current project becomes this project and its status "in use"; (2) **a voucher is posted for rented lines only**: Dr Contract cost - depreciation & plant (5401.04, with project) / Cr Accounts payable (counterparty = lessor, one line per lessor; the contract analysis code is the usage record number). Own equipment only records usage and posts nothing.
- Payment: generate or choose the usage record as the payment source; the amount cannot exceed the rental payable. With several lessors make one payment per lessor.
- Review checks: rate differs from the equipment record (yellow); equipment already taken on those dates by another record, or over 24 hours (red); incurred plant cost (5401.04) plus this rental payable against the current cost budget; lessor risk.

**Equipment Ledger** (Business → Engineering → Labour & Equipment → Equipment Ledger): pick a month; one row per piece of equipment — own / rented, current project, status, usage in the period (in its rate unit), cost in base currency (own equipment at the internal rate), days used (dates with a usage record) and idle days (days in the period − days used). Approved records only; on a phone the table scrolls sideways.
