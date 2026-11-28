---
title: Hotel & Staff Dormitory
order: 22
---

# Hotel & Staff Dormitory

## Hotel

Entry: the **Hotel** board in the **Business** space (for companies with Hospitality): Night Audit Report, Daily Sales Settlement and Hotel KPIs; Room Types are under "Data Entry → Hotel".

A hotel is a store of type *Hotel*, created under Data Entry → Store Operations → Stores with stock deduction set to *No stock deduction*. Reservations, room assignment and check-in / out stay in the front-desk system (PMS). The ERP handles two things: money and operating statistics.

| Document / master | Purpose | Key checks | Default flow |
|---|---|---|---|
| Room type | Hotel + code + number of rooms + room revenue item (a service item such as "Standard Room Charge") + rack rate | Unique code per hotel | — |
| Daily settlement | The day's revenue and payments: rooms, laundry, meeting rooms etc. as service items, and payments by channel (card, transfer, company accounts…). Excel import from the PMS supported | As in Store Operations | Manager → Finance |
| Night audit report | Per room type per day: available, out of order, sold, complimentary, house use, room revenue. Excel import from the PMS night audit supported | Room types must belong to the hotel. Sold + comp + house use ≤ available. One per hotel per day | Manager |

**Filling in the night audit**: pick the hotel and date. Saving with no lines lists all room types, with available = rooms − out of order. Then enter sold, comp, house use and revenue. On save the system calculates:
- Occupancy = sold ÷ available (comp and house-use rooms are not sold)
- ADR = room revenue ÷ sold
- RevPAR = room revenue ÷ available

The approval panel compares the audit's room revenue with the day's daily settlements, using the room types' revenue items:
- Green: they match.
- Red: they differ; the panel shows the difference.
- Yellow: there is no settlement for the day yet.

The night audit has no voucher; the settlement posts the money.

**Hotel KPIs**:
- Per hotel for the period: available, sold, occupancy, ADR, RevPAR, room revenue and total revenue.
- By day: the same figures, with the settled room revenue in red when it differs from the audit.

## Staff Dormitory

Entry: "Business → Office → Staff Dormitory", **available to every company** (construction camps, factory dorms, hotel staff quarters; shown once the company enables the Staff Dormitory module): Dorm Check-in, Dorm Check-out and Beds & Charges; Dorm Rooms are under "Data Entry → Office → Dorm Rooms". HR handles it by default, and the department head approves.

| Document / master | Purpose | Key checks | Default flow |
|---|---|---|---|
| Dorm room | Building / camp + room no. + beds + gender + monthly rate per bed + managing department | Unique room no. per building | — |
| Dorm check-in | Employee (or a name for non-staff), room, bed, date, deposit. Monthly charge defaults to the room rate. Cost department defaults to the employee's; a project can be set | One person per bed. No check-in to a full room. One active stay per person | Dept head |
| Dorm check-out | Push from the check-in: date, inspection, damage charge. Deposit refund = deposit − damage | One check-out per stay. Date not before check-in | Dept head |

**Bed board**: rooms, beds, occupied and vacant beds, and each room's occupants (bed, name, since).

**Monthly charges**: for a month, everyone who stayed. Each row shows the stay dates, days, monthly charge, the month's charge (monthly charge × days ÷ days in month; the check-out day is not counted), cost department and project. Use it for payroll deductions or to allocate dorm costs to departments and projects.

Charges, deposits and damages are listed only; no vouchers are generated.

**Possible later additions**: automatic import of night audits and settlements from the PMS, deposits / pre-authorisations and company account details, banquets and meeting rooms; metered utilities for dorms, charges flowing into payroll deductions, dorm asset checks.
