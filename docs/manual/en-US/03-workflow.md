---
title: Workflow Center
order: 3
---

# Workflow Center

The Workflow Center ("Work → Workflow Center") manages everything related to approvals: to-dos, completed items, requests, items to read, unfinished drafts and approval delegation. Starting new business processes is under "Work → Start a Process"; system notifications are under the top-bar bell → View all.

## Workflow Lists

| List | Content |
|---|---|
| My To-Dos | Documents that need my approval |
| My Done | Documents I have already processed |
| My Requests | Documents I initiated, with the current approval step and current handler |
| My To-Read | Documents copied (CC) to me, for reading only with no approval needed |

Click any row to open the document. You can filter by document number, reason, or other keywords at the top.

## Starting a Business Process

On the "Initiate Business" page you can start various business processes.

1. Open "Work → Start a Process".
2. Process cards are grouped by space and section, the same as the left navigation (e.g. "Finance · Claims", "Admin · HR"). Find the business you want, for example "General Expense Claim" under "Finance · Claims", or use the search box at the top right.
3. Click the card to open the new document page.

Gray cards marked "Planned" are processes that have not been released and cannot be started yet.

## Approval Actions

As an approver, handle a to-do document as follows:

1. Click the document in "My To-Dos" to open the document page.
2. Review the header, expense details, attachments, and other content.
3. Enter your comment in the "Approval" box at the top of the page.
4. Click "Approve" or "Reject".

Note: a comment is required when rejecting and optional when approving. The comment is recorded in the approval history and is visible to the applicant.

### AI Approval Assistant

Click "AI Approval Assistant" in the approval box and the AI large language model produces a summary and risk alerts for the document, helping you grasp the key points faster. AI output is for reference only. The final judgment and approval decision remain the approver's responsibility.

## Withdrawing and Resubmitting

- While a document is "In Approval", the applicant can click "Withdraw" to take it back.
- After a document is withdrawn or rejected, its status becomes "Withdrawn" or "Rejected", and the applicant can edit it and submit again.
- A document whose approval has been completed cannot be withdrawn.

## Document Page Layout

Each document is a single page, from top to bottom:

1. **My task** (only when it is your turn): approval comments, or the results and attachments required at a handling stage;
2. **Form**: basic information, business details and lines. Below the lines is **Line details** — when the lines only show major items, attach the detailed list (Excel / scanned PDF) here;
3. **Attachments**, by category, each labelled with when to upload: "Required before submit" (submission is blocked without it), "Upload at <stage>" (only the handler of that stage can upload; read-only otherwise), or any time;
4. **Approval record**: the first line shows the current step, who has it and how long it has waited, followed by the flow chart, milestones and the full approval timeline;
5. At the bottom: change log, discussion and related documents.

**Summary** (formerly Remark) is the last field of the form: three lines by default, wrapping automatically, with grey hint text showing what to cover for that document (for contracts: background, main terms, risks). Other key fields also show hints; hints are never saved.

**Automatic amounts**: while editing, derived amounts are recalculated live with the same formulas used on save — line amount = qty × price, totals, base-currency amount, tax and gross amounts, retention and net receivable / payable, amount payable (claim total − loan offset), and the expected gross profit and margin on project initiation (contract value × rate − target cost).

The printed approval form lists the line-detail file names under the lines and the attachments by category before the approval record.

## Signed Copy

Under Settings → Workflows, select a document type and choose a **Signed copy** option:

- **Not required** (default);
- **Already signed — upload when submitting**: a "Signed copy" category appears, marked "Required before submit";
- **After approval, return to the applicant to upload the signed copy**: once the last approval step passes, a step "Applicant uploads signed copy" is added; the applicant must upload it before confirming. A later filing step can return it for re-upload.

Changes only affect documents submitted afterwards.

## Viewing the Flow

On the document page, click "View Flow" to see the approval timeline:

- Processed steps: show the handler, time, and comment.
- Current step: shows who is handling it now.
- Steps not yet reached: show the stages still ahead.

The default expense approval flow is: Department Head approval, then Finance review. The department head is determined by the organization structure settings. If no approver can be found, contact an administrator.
