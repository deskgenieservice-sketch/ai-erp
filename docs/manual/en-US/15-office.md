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

## Attendance

**Where**: Business → HR → Attendance (visible to companies with the Attendance module, recommended for every industry): My Attendance & Punch, Punch Correction, Overtime Request and Attendance Report. Attendance groups and holidays live in Settings → Attendance (needs the Attendance settings permission, included in the HR & Admin settings package).

- **Attendance group**: one shift = start / end time, lunch break minutes, late / early-leave grace minutes, how many minutes late or early counts as a half-day absence, and work days (Mon–Sun). Then choose the **departments** (sub-departments included) and **named staff** (named people override departments; a person can be named in only one active group), and the punch method: allow web / mobile punch, and whether location is required (punch point latitude / longitude and radius in metres). People who are in no group are not tracked.
- **Holidays & working days**: register by date under Settings → Attendance → Holidays & Working Days: a public holiday (rest) or a make-up working day (a weekend counts as a work day), for one company or all (blank). Nigerian Islamic holidays are announced year by year, so keep the list by hand; no calendar is built in.
- **Punching**: press the big round button in My Attendance & Punch. Groups that require location ask the browser for your position and reject punches outside the radius; repeated clicks within 1 minute are recorded once. Time-clock exports (ZKTeco recommended) as CSV / Excel are imported by HR from Attendance Report → Import punches: the number column (AC-No. / No. / EmpNo) matches the employee profile number first, then the login name; the time column (Time / DateTime, or separate Date + Time) is read in the business time zone. The result shows rows added, duplicates, and unmatched numbers.
- **Punch Correction** (BK): when you forgot to punch, give the date (not after today), time, clock in / out and a reason; once the department head approves, a correction punch is added. Closed months cannot take new requests.
- **Overtime Request** (JB): give the date, start / end time, hours (steps of 0.5, not more than the actual duration) and compensation. The system works out weekday / rest day / public holiday overtime from the group's work days and the holiday list. "Overtime pay" flows into payroll; "time off in lieu" only keeps the document (no balance).
- **Daily judgement**: rest days and holidays are not judged; approved leave and trips cover the morning / afternoon (split at 12:00); for the rest of the day, no punch at all = absent, one punch = missing punch (counted only, no pay deduction, ask the person to correct it), first punch after start + grace = late, last punch before end − grace = early leave; late or early beyond the threshold counts as a half-day absence. No lateness is judged on a half-day leave. Personal leave is unpaid, other leave types are paid. Days before the join date / after the leave date are ignored, and so are today and later days.
- **Attendance Report** (needs the Attendance report permission): pick a month to see each person's due days, attended days, late, early, missing, absent, leave, trip and the three overtime hours; click a name for daily details. **Close period** freezes the month as a snapshot (no more correction / overtime requests for it; payroll drafts take absences and overtime from it); **Reopen** deletes the snapshot and is refused when an approved payroll exists for that month. A period can be closed only after it has ended. Closing and reopening need the Attendance administration permission.
- **To payroll**: Settings → Payroll Settings → "Attendance to payroll" sets the basis: pay days = the month's due days (from the attendance close) or a fixed number, hours per day, weekday / rest-day / holiday overtime rates, and whether to deduct unpaid days. When the month is closed, the payroll draft brings each person's due days, unpaid days (absence + personal leave) and the three overtime hours (editable); otherwise a notice above the draft says "Attendance for this month is not closed". On save the system works out: daily pay = (basic + housing + transport + other allowance) ÷ pay days, **absence deduction** = daily pay × unpaid days (capped at fixed pay); hourly pay = basic ÷ pay days ÷ hours per day, **overtime pay** = hourly pay × Σ(hours × rate). The absence deduction reduces the pension / NHF base proportionally; overtime pay goes into gross pay, is taxed like a one-off bonus, and is outside the pension base.
- **Permissions**: everyone can punch and file corrections and overtime requests; the HR Officer also has the attendance report and administration; the HR & Admin settings package maintains groups and holidays.

## Approval Delegation

To let someone approve for you while on leave or travelling: add a delegation under "Personal Settings → Approval Delegation" (or in the Flow Center), choosing the delegate and the period; you can limit it to some document types (blank = all). While it is in effect, your new tasks go to the delegate. Leave and business trip requests with a handover person create the delegation automatically once approved.

## Finance requests

Menu "Business → Claims":

- **Payment Request**: payments without a contract, typed as expense / prepayment / taxes. Expenses need an expense account (a reimbursable GL account). On approval a voucher is generated (expense: the selected account, or contract cost for engineering projects; prepayment: Prepayments; taxes: Taxes payable; credit Bank).
- **Deposit Payment**: bid, performance and quality bonds. Voucher: Dr Deposits paid / Cr Bank. When a deposit comes back, use "Generate → Record Refund (Receipt)" on the original; partial refunds accumulate in "Refunded" and the refund voucher credits Deposits paid. Deposits cannot be paid out again through a payment.

## Purchase Requisition

Menu "Business → Purchasing → Purchase Requisition": the requesting department enters items, quantities and estimated prices per project. After department-head approval, generate an RFQ or a purchase order directly. Engineering material plans can also generate requisitions.
