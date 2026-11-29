---
title: General Expense Claim
order: 4
---

# General Expense Claim

The General Expense Claim is used by employees to claim everyday expenses such as entertainment, office supplies, local transport, phone, meetings and training. **Hotel, transport and allowances for a business trip go on the "Travel Expense Claim"** (Business → Claims → Travel Expense Claim, or push down from an approved Business Trip Request), not on the General Expense Claim.

## Where to Create One

There are three entry points for creating an expense claim:

1. Workbench: click the "General Expense Claim" application tile.
2. "Business → New Document": click the "General Expense Claim" card in the "Claims" group.
3. "Business → Claims → General Expense Claim": open the claim list, then create a new one.

## Toolbar Buttons

| Button | Function |
|---|---|
| New | Creates a blank expense claim |
| Edit | Enters edit mode to modify the current document |
| Cancel | Discards the current edit and restores the last saved content |
| Save | Saves the current content without submitting for approval |
| Delete | Deletes the document; available only in "Draft" status |
| Submit | Submits the document for approval |
| Withdraw | Takes back the document while it is in approval |
| Print | Prints the document |
| View Flow | Shows the approval timeline |
| AI Fill | Uses AI to turn text into expense details |
| Close | Closes the current tab |

## Header Fields

| Field | Description |
|---|---|
| Document No. | Generated automatically on save; cannot be changed |
| Company | The company the claim belongs to |
| Department | The claimant's department |
| Claimant | The person who actually incurred the expense |
| Document Date | The date the document is filled in |
| Status | Draft, In Approval, Completed, Rejected, Withdrawn |
| Handler | The person who actually fills in the document |
| Source System | Where the document originated; filled in automatically |
| Base Currency | Fixed as CNY (Chinese yuan) |
| Claim Amount | Calculated automatically from the details |
| Loan Offset | Calculated automatically |
| Actual Payment | Calculated automatically |
| Attachment Count | Number of paper receipts |
| Reason | Required, up to 100 characters |
| Remarks | Optional, up to 400 characters |

## Expense Details

Fill in each expense on its own detail line:

- Expense account (a GL account such as "6602.04 Entertainment"; describe the spend in the description), project, cost-bearing department, and date incurred.
- Original currency: after you select a currency, the exchange rate for the claim date is filled in automatically.
- Original amount: entered manually.
- Base currency amount: calculated automatically as original amount multiplied by the exchange rate.
- A total row at the bottom sums everything automatically.

Line operations: add, copy, delete, move up, and move down. Select a line first, then click the corresponding button.

## Payment Information and Attachments

**Payment information**: the payee defaults to the claimant, with the bank details from their employee record. To change it, click the search button beside the payee box and pick from Employees or Partners; the bank and account number are filled in too (still editable). Click × to clear. Employee bank details are sensitive: only the employee, finance and user administrators get them filled in; others get the name only and must type the bank details. Finance pays according to this information, so check it carefully.

**Attachments tab**: upload supporting materials such as electronic invoices and itineraries. Each file must not exceed 20 MB. After uploading, you can preview or delete the file. For paper receipts, enter the number of pages in the "Attachment Count" header field.

## Communication, Related Documents, and Approval History

- Communication: leave comments, or @mention colleagues. See the Messages and Collaboration guide.
- Related documents: shows other documents related to this one.
- Approval history: shows the handler, time, and comment for each step.

## Submitting and Document Status

To submit:

1. Complete the header and details and upload attachments.
2. Click "Save".
3. Click "Submit". In the dialog you can choose people to copy (CC); they will receive the document under To-Read.
4. Confirm the submission.

| Status | Meaning |
|---|---|
| Draft | Not yet submitted; can be edited and deleted |
| In Approval | Submitted and moving through the flow |
| Completed | Approved |
| Rejected | Rejected by an approver; can be edited and resubmitted |
| Withdrawn | Withdrawn by the applicant; can be edited and resubmitted |

## AI Fill

AI Fill quickly turns unstructured text into detail lines.

1. Click "AI Fill" on the toolbar.
2. Paste itinerary or invoice text, or dictate your expenses by voice.
3. AI splits the content into several expense detail lines and shows a preview.
4. Check the item, amount, and date on each line; you can edit them directly.
5. When everything is correct, click "Append to Details" and the lines are added to the details table.

AI results require human confirmation. The amounts and items you have verified are what count, so never submit without reviewing them.

## Scan invoice

Click "Scan invoice" on the toolbar or above the lines and upload an invoice photo / screenshot (JPG, PNG, WEBP) or an e-invoice PDF (max 10 MB).

1. The invoice number, date, seller, amount, tax, total and items are recognized, and an expense account is suggested;
2. If amount + tax does not match the total, the amount is corrected to total − tax;
3. After checking, click "Append to lines": the claim amount is the total and the invoice number goes to the "Invoice No." column;
4. If the invoice is already used in another claim (in approval or approved), its document number is shown.

**Duplicate claims are blocked**: on submit, an invoice number used twice in the claim, or already used in another claim in approval or approved, stops the submission and names the original claim. Manually typed invoice numbers are checked too.

Scanned PDFs have no text layer; upload a photo or screenshot instead. Requires an AI model (Settings → System → AI Settings).
