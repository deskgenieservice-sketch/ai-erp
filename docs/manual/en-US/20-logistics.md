---
title: Transport
order: 20
---

# Transport

Entry: the **Transport** board in the **Business** space (for companies with the Logistics industry): Waybill, Dispatch / Trip, Proof of Delivery, Trip Expenses, Vehicle Service, Fleet Board and Trip Profit; the Freight Rates master is under "Data Entry → Transport" (for users who maintain it); the Vehicle and Vehicle & Driver Licence masters now live in the core Vehicles & Car Use module (see 10-administration.md, "Vehicles and Car Use").

The main flow is **Waybill → Trip → Proof of Delivery (POD)**. A waybill is one customer consignment. It can be split across several vehicles and trips. Each trip recognises freight revenue on the signed quantity when it returns.

| Document / master | Purpose | Key checks | Default flow |
|---|---|---|---|
| Vehicle (core Vehicles & Car Use) | Plate, category, type, capacity, own / hired, default driver, fleet department, operating project, odometer, next service | Hired vehicles need an owner. A blank name defaults to the plate. Transport documents require the vehicle to have an operating project | — |
| Vehicle & driver licence (core) | Registration, insurance, roadworthiness, operating permit, driver's licence, with an expiry date | Belongs to either a vehicle or a driver | — |
| Freight rate | Customer + origin + destination (+ vehicle type) + charge unit → rate, with a validity period | — | — |
| Waybill | Customer, route, charge unit (ton / trip / piece / CBM), cargo and quantity. A price of 0 takes the rate table | Cannot be submitted without a rate. Deliver-by cannot be before pickup | Fleet manager |
| Trip | One run: vehicle, driver, departure, loading lines (pushed from the waybill) | A vehicle cannot be dispatched again before its last trip's POD. Cannot exceed the undispatched quantity. Hire fee only (and required) for hired vehicles | Fleet manager |
| Proof of delivery | Freight revenue on the signed quantity (incl. tax), loss / shortage, return odometer | One POD per trip. Signed + loss ≤ loaded. End odometer ≥ start | Fleet manager → Finance |
| Trip expenses | Fuel (litres), tolls, road levies, loading, driver allowance, parking, roadside repair. Can be flagged as "no receipt" | Offsetting a driver advance needs enough advance balance | Fleet manager → Finance |
| Vehicle service | Maintenance, repair, tyres, inspection, with work and parts lines | Payable to a workshop needs the workshop | Fleet manager → Finance |

**Rate lookup**: when a waybill price is 0, the system looks up a rate valid on the date for the origin + destination + charge unit + currency:
- A customer-specific rate beats the standard rate.
- A rate for a specific vehicle type beats an any-type rate.
- Among the rest, the latest effective date wins.

Place names ignore case but must be spelled consistently. Each waybill line records the table rate. Manual prices below it are flagged with the shortfall.

**Dispatch**: after approval, use *Push → Dispatch* on the waybill.
- The trip draft carries the undispatched quantity (one trip per draft for per-trip pricing). Reduce the quantity to fit the vehicle's capacity.
- Cargo and rates come from the waybill and cannot be changed.
- A blank driver uses the vehicle's default driver. A blank start odometer uses the vehicle's current reading.
- Approval means departure. The vehicle becomes *On Trip*.
- The approval panel checks for overloading, expired or soon-expiring licences, and service due.
- Deadhead and own-use trips can be created without a waybill. They carry no revenue.

**Proof of delivery**: when the vehicle returns, use *Push → Proof of Delivery* on the trip. Enter the signed quantity, loss / shortage, return date and odometer, and the output tax code. On approval:
- The trip records the return date and odometer.
- The waybill records the delivered quantity.
- The vehicle's odometer is updated and the vehicle is set back to *Idle*.

The approval panel shows an estimated trip profit: revenue − hire fee − recorded trip expenses.

**Trip expenses**: push them from a trip, or record them against a vehicle without a trip. A pushed draft contains blank fuel / toll / levy / allowance lines; lines with a price of 0 are dropped on save. Paid by:
- **Offset driver advance**: settles the driver's loan bills, oldest first.
- **Reimburse driver**: posts to employee reimbursements payable.
- **Paid by company**: posts to the bank.

Untick *Receipt* for costs without receipts. They are shown separately in the approval panel and the profit report.

**Vouchers** (each can be switched off per document type in finance settings):
- POD: Dr AR (customer, waybill no. as contract) / Cr Revenue - transport + output VAT. For hired vehicles, also Dr transport cost / Cr AP (owner).
- Trip expenses: Dr transport cost / Cr employee advances, reimbursements payable, or bank.
- Vehicle service: Dr transport cost / Cr AP (workshop) or bank.

Transport cost defaults to cost of sales. Finance can remap it in account settings.

**Fleet board**: each vehicle's status, current trip (red when past the planned return), odometer and next service. Below it, licences expiring within N days, including expired ones.

**Trip profit**:
- **By trip**: revenue (POD net), hire fee, fuel, tolls, levies, other costs, profit, km, L/100 km and costs without receipts.
- **By vehicle**: also adds vehicle expenses not tied to a trip, and service costs.

Amounts are in base currency. Driver wages and depreciation are not included. Only active vehicles are shown by default.

**Reminders**: the *Vehicle licences & service due* rule in Reminder Rules:
- Defaults: 30 days ahead, every 7 days, at most 5 times.
- Recipients: the default driver and the fleet manager. A driver's licence goes to the driver and their department head.
- Service-date due is included.
- After renewing, update the expiry date; the reminder count restarts.

**Possible later additions**: multiple waybills per trip (LTL consolidation), GPS / fuel-card imports, per-trip driver pay, allocating depreciation and insurance to vehicles, customer statements and monthly invoicing.
