---
title: System Administration
order: 10
---

# System Administration (for Administrators)

This chapter is for administrators; regular employees do not need to read it. Each function requires the corresponding administrative permission.

## Data Entry and Settings

Two spaces in the left icon bar hold system data. **Data Entry** is where original data (master data) is created, edited and deleted. It is organised by board, just like "Business": **General Affairs** (Payroll, Office), **Finance** (Finance Data), **Contracts & Legal** (Contract Management), **Marketing** (Customers), **Supply Chain** (Purchasing) and **Industry** (Engineering, Store Operations, Retail, Catering, Hotel, Transport; shown for the industries the company has enabled) - for example the chart of accounts, business partners, items, warehouses, projects, labour teams, room types, vehicles and freight rates, payroll profiles and contract types. Only supervisors holding the matching module maintenance permission see it. Everyone else can still pick this data when filling in documents; they just cannot change it. **Settings** is pinned at the bottom and holds parameters (Finance Settings & Integration, Country Pack Parameters, Payroll Settings) and system administration (Organization & Access, Approval Workflows, Numbering Rules, Print Templates, Theme, AI, Integrations, Data Maintenance). Data query, Data Center and Analytics for managers are under a separate "Data" icon (see the Analytics chapter). Day-to-day documents, ledgers and dashboards stay in "Business".

- **Shown by permission**: you see a board only if you can maintain it; users with no maintenance permission at all (regular employees) do not see the Data Entry or Settings icons. Personal settings (password, signature, delegation, etc.) are in the avatar menu at the top right and available to everyone.
- **Shown by enabled industry**: industry boards in "Data Entry" follow the industry boards in "Business" - an industry the company has not enabled appears in neither; once enabled it appears in both.
- Member records are registered by store staff day to day and stay under "Business → Store Operations".
- Drop-down selections when filling in documents (choosing a warehouse, an account, etc.) are unaffected and need no settings permission.

## Organization Structure

The organization structure maintains companies and departments as a tree.

1. Go to "Settings → Organization & Access → Organization".
2. Select a parent node and click "New" to create a company or department.
3. Set a department head for each department.

The department head acts as the approver in the first step of the expense flow, so maintain it accurately. Update it promptly when people leave or transfer, otherwise approvers cannot be found.

## Multiple Companies and Industries

- When adding a company, tick the industries it runs (Engineering, Trading, Manufacturing, Retail). The left navigation and All apps only show features of the current company's industries; if none is ticked, everything is shown.
- A new company gets its own default ledger automatically; vouchers from its documents are posted to that ledger.
- **Each person belongs to one company** (the company of their main department): they see only that company's data and the features of its industries, with no company switcher; a secondary position in another company does not give access to it.
- **Administrators see everything**: the top bar defaults to "All companies", showing every company's data and all industries' features; they can pick one company to see only that one (document lists, ledgers, vouchers, cash journals, AR/AP aging and the Data Center follow).
- Documents you submitted or took part in can still be opened from another company.
- Partners, items, projects and accounts are shared across the group; document numbers run group-wide.

## User Management

| Operation | Description |
|---|---|
| Create | Creates an account and sets an initial password; the employee must change it on first login |
| Disable | Disables the account of someone who has left or no longer needs access |
| Reset Password | Resets the password for someone who forgot it; old sessions become invalid immediately |
| Unlock | Removes a lock caused by repeated incorrect passwords |
| Assign Roles | Assigns roles to a user; requires security administrator permission |

## Roles & Permissions

1. Open "Settings → Organization & Access → Roles" and create a role or select an existing one.
2. In the permission tree, tick the menus and buttons available to the role.
3. Set the data scope (self, own department, own department and subordinates, entire company, all, specified departments).

Built-in system roles cannot be deleted. Defining and assigning roles is the security administrator's responsibility.

**Settings packages go to heads / supervisors only**: module settings are not part of everyday business roles; they come as separate "settings package" roles - Finance Settings, HR & Admin Settings (payroll, dormitory, contract types and templates, knowledge base), Supply Chain Settings, Engineering Settings, Store Settings (stores, retail, catering, hotel) and Transport Settings. "Settings → Role recommendations" recommends a package only for positions at **head or supervisor** level in that module's departments; regular staff handle business, not settings.

**Cross-module guard**: business roles and settings packages can only be given to positions in departments of the matching function - e.g. Finance Staff, Cashier and Finance Settings only in Finance departments; HR Officer and HR & Admin Settings only in HR & Admin departments. Creating or editing a position, assigning roles to a person and applying recommendations are all checked, and a mismatch is rejected. For a genuine double role (say, an HR officer temporarily covering the cashier), add a **part-time position** in the Finance department (optionally with an end date = temporary authorisation); the role comes with it and is removed automatically when it ends. Departments without a function are not checked - classify them on the recommendations page first. Employee, Department Manager, Executive, the three admin roles and custom roles are not restricted.

## Theme Customization

The appearance of the system can be adjusted for everyone:

- 6 preset themes to choose from;
- brand name, top-left Logo text (up to 4 characters; uploading a logo image is not supported yet), colors, and corner radius;
- compact mode;
- watermark toggle.

A live preview appears as you adjust settings. After you click Save, the changes take effect for all users.

## AI Configuration

In "AI Configuration", set up the AI large language model interface:

1. Choose a provider (local Ollama or a common cloud vendor); the endpoint and a recommended model are filled in, or click "Fetch models".
2. For cloud models enter the API key (stored encrypted, only partially shown; re-enter it when switching vendors).
3. Click "Test Connection" to confirm it works.

**Fallback model**: optionally set a fallback (suggested: local Ollama as primary, a cloud vendor as fallback). When the primary is unreachable or fails, the fallback is used automatically; streamed answers switch only before any text is shown.

**AI usage**: the right side shows, for the last 30 days, calls, success rate, average time, fallback count and adoptions per purpose (assistant, AI review, AI fill, invoice OCR, contract review…), plus reviews and fills per document type. "Adopted" means an approver used the AI suggestion as the comment, or a user confirmed AI-filled values. Only purpose, timing and outcome are logged — no conversation content.

When AI is not configured, employees see a "Not Configured" message; the "System checks" in the approval box do not depend on AI and are always shown.

## Master Data Maintenance

Master data includes currencies and exchange rates, expense items, project records, business partners (customers, suppliers, subcontractors), and materials (including HS codes). They now live in their own sections: Chart of Accounts, Bank & Cash Accounts, Currencies, Daily FX Rates and Tax Codes under "Data Entry → Finance Data"; Business Partners and Projects under "Data Entry → Customers"; Items and Warehouses under "Data Entry → Purchasing" (Country Pack Parameters and Finance Settings & Integration stay under "Settings → Finance Data").

**Who maintains what**: each module has one settings permission; holding it lets you maintain that module's data (create, edit, deactivate, Excel import and delete) and nothing else:

| Settings permission | Data maintained |
|---|---|
| Finance settings | Chart of accounts, bank & cash accounts, currencies & FX, daily FX rates, tax codes, local account mapping, country parameters, books & integration |
| Supply chain settings | Warehouses, opening stock import |
| Engineering settings | Labour teams, equipment |
| Store settings / Retail settings | Stores, payment channels / store stock levels |
| Catering / Hotel / Transport / Dormitory settings | Group meal rates / room types / vehicles, licences, freight rates / dorm rooms |
| Payroll settings | Payroll parameters, salary profiles (drafting, paying and bank files are "Run payroll") |
| Contract settings | Contract types, contract templates |
| Shared master data | Business partners, items, projects (used by every area, maintained in "Data Entry") |

Members are maintained day to day by store staff with "Maintain members". Grant these permissions per module in "Settings → Roles"; give them only to senior positions in that module.

- Exchange rates have two layers: "Daily FX Rates" are maintained per effective date (by Finance; Excel import is supported, and importing the same currency and date updates the existing rate). The "Default rate" under Currencies is used only when no daily rate is found.
- Documents take the rate by **document date**: the latest rate whose effective date is on or before the document date. For example, with USD 7.10 effective 1 Nov and 7.15 effective 15 Nov, a document dated 10 Nov uses 7.10 and one dated 15 Nov or later uses 7.15.
- A saved document keeps the rate it was saved with; later rate changes do not affect it. Saving a draft again recalculates with the current rate.
- Maintain both Chinese and English names for every record. Click "AI Translate" to generate the name in the other language in one step, and review the result.

## Vehicles and Car Use

**Entry**: **Vehicles & Car Use** in the Office board (visible to companies with the Vehicles & Car Use module, recommended for every industry): Vehicle Request, Dispatch Board and usage report. The Vehicle and Vehicle & Driver Licence masters are under Settings → Vehicles & Car Use (needs the vehicle settings permission).

- **Vehicle register**: plate, **category** (passenger car / transport vehicle / special vehicle), type (sedan, SUV, MPV, truck…), own / hired, default driver, department / fleet, odometer and next service; own vehicles can link a fixed-asset card. The operating project is only needed for transport-pack voucher accounting and may be blank for passenger cars (transport documents require the vehicle to have one). The engineering equipment ledger can link a vehicle; licences and service stay in the vehicle register, machine-shift cost is still calculated on the equipment.
- **Vehicle Request** (YC): the applicant picks the category, start / end time, origin / destination, whether a driver is needed and the purpose. Passenger cars need the number of passengers; transport vehicles need the cargo (weight and project optional). Flow: department head approval → **Dispatch** (default handler: the Vehicle Administrator role) → **Return** (the applicant).
- **Dispatch**: choose the vehicle and driver (required when a driver was requested); the start odometer may be left blank (= current vehicle odometer). Checks: the vehicle is in service, the category matches (special vehicles may serve transport requests) and the same vehicle is not booked for an overlapping period. If a check fails the task stays open; fix and retry.
- **Return**: enter the end odometer (not below the start), fuel, tolls and other costs. The system computes mileage, sets the document amount to the sum of the three costs and writes the vehicle odometer back (maximum). Costs are recorded for statistics only and **no voucher is posted**; actual payment goes through expense claims.
- **Dispatch Board**: active vehicles by category with bookings now and over the next 7 days, in-use status and licences expiring within 30 days. **Usage**: pick a month; totals by vehicle and by project for trips, mileage, fuel, tolls and other costs. Requires the dispatch board and usage report permission.
- **Permissions**: every employee can file a vehicle request; the Vehicle Administrator role = board + vehicle settings + dispatch; the HR & Admin Settings package also includes vehicle settings. Licence and service due reminders are configured under Reminder Rules (formerly part of the transport pack).

## Data Maintenance Console

| Function | Description |
|---|---|
| Usage statistics | View database and attachment space usage and the row count of each table |
| Backup list | View existing backups |
| Back Up Now | Run a backup manually |
| Download Backup | Download a backup file |
| Rebuild Search Index | Use when search results are abnormal |
| Rebuild Knowledge Base Index | Use when knowledge base answers cite outdated content |

The system backs up automatically every day at 02:00 and keeps backups for 14 days. Data cannot be restored from the page; operations staff must run the restore script on the server.

## Audit Log

The audit log is viewed by the audit administrator. It can be filtered by person, action, and time range, and is used to trace who did what and when. Log entries cannot be modified.


## Approval Workflows

"Settings → System → Approval Workflows" maintains approval steps per document type:

1. Select a document type on the left;
2. For each step set a name and the approver: department head, a role, or a specific user;
3. For role steps choose "Any one" or "All must approve";
4. Turn on "Condition" to add an amount threshold, e.g. only when the base amount > 500,000;
5. Changes apply to documents submitted afterwards; documents already in approval continue with the snapshot taken at submission.

Approvers can "Transfer" a task to a colleague from the approval panel; the transfer is kept in the approval history.

## Excel Import and Export

Master data pages offer "Export", "Download template" and "Import". Import matches columns by the template headers: records whose code already exists are updated, others are created; failed rows are listed with row numbers and reasons while the rest are imported.

## Print templates

"Settings → System → Print Templates" adjusts the print layout per document type for everyone: print title, A4 portrait / landscape, whether to print approval records and the amount in words, header fields and line columns not printed (e.g. hide cost and margin on external quotations), signature boxes (up to 8; empty = default Prepared / Reviewed / Approved / Date), and header / footer notes. "Reset to default" restores the system layout. Content hidden by field permissions is never printed.

### Group and Subsidiaries

A company can sit under another company in the organization tree, forming "group → subsidiary → department". The demo data is:

- Demo Group: general manager, Finance Dept. and General Office (shared services for all subsidiaries)
- Demo International Engineering Co., Ltd. (Engineering): Overseas Engineering Dept. → Abuja Project Office
- Demo International Trading Co., Ltd. (Trading): International Trade Dept.
- Demo Manufacturing Co., Ltd. (Manufacturing): Production Dept.

Rules:

- Each company has its own default ledger; vouchers go to the ledger of the document's company.
- Subsidiary staff see only their own company; people in group-level departments see the group and all its subsidiaries' data and ledgers, with all industries' features.
- When a workflow step picks handlers by role, only people in the document's company or its parent group are chosen (e.g. a trading-company document never goes to another subsidiary's finance staff).

## Custom fields

Open "Settings → System → Custom Fields" (requires the "Custom fields" permission; System Administrators have it by default). Add header fields to a document without code, e.g. "Vessel name" on purchase orders or "Emergency contact" on leave requests.

1. Pick a document type and click "Add Field";
2. Enter the Chinese and English labels and choose a type: text, long text, number, money, date, select (enter the options) or yes / no;
3. Choose the position: **section** (one of the document's own sections such as "Basic Info", or a separate "Custom Fields" section), **place after** which field (blank = end of the section) and **width** (quarter, half or full row);
4. Tick "Required" / "Show in List" as needed and save.

The field then appears on the document's form, print-out, Excel export, global search, the AI assistant's view of the document and the change log; "Show in List" adds a list column. Number, money, select and yes / no fields can be used as conditions in Approval Workflows (e.g. "pages > 50 also needs the General Manager").

Notes:

- The type cannot be changed after saving; deactivate fields you no longer need — existing data is kept and shows again if reactivated;
- A field placed in a section that is hidden by a condition (e.g. the amount section of a contract "without amount") is not required while hidden;
- Up to 30 active custom fields per document type;
- Field-level permissions (hide / read-only for some users) and filtering the document list by custom fields are not supported yet (global search does find them).
