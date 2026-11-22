---
title: Permissions
order: 9
---

# Permissions

## Four Layers of Permissions

AI-ERP uses four layers of permissions to control what you can do and what you can see.

| Layer | Meaning |
|---|---|
| Function permission | Which menus you can enter and which buttons you can click |
| Data permission | Whose data you can see |
| Workflow permission | Approvers, people who are copied, and people who are @mentioned can view the related documents |
| Field permission | Sensitive fields can be read-only or hidden per role (e.g. prices for warehouse keepers) |

## Data Permission Scopes

Data permission determines whose data you can see. The available scopes are:

- Self: only your own data.
- Own department: data of people in your department.
- Own department and subordinates: includes child departments.
- Entire company: data of the whole company.
- All: data of all companies.
- Specified departments: only the departments assigned to you.
- My projects: all documents of projects where you are a member or the project manager (used for engineering documents; members are maintained under "Project Overview → Project Members").

## Rules for Multiple Roles

A person can hold several roles at once. The rules are:

- Function permissions are combined (union): any menu or button granted by any role is available to you.
- Data scope takes the widest: among the data scopes of all your roles, the broadest one applies.

## Separation of Three Administrators

To avoid concentrating power, system administration is split across three independent roles:

| Role | Responsibility |
|---|---|
| System Administrator | Maintains organization, users, master data, themes, and backups |
| Security Administrator | Defines roles and assigns roles |
| Audit Administrator | Views audit logs only |

The responsibilities do not overlap. For example, the system administrator cannot assign roles to users.

## Account Security

- Change your password regularly using "Change Password" in the user menu.
- Use at least 8 characters with letters and numbers, and never share your password.
- After 5 consecutive incorrect attempts, the account is locked for 15 minutes.
- After an administrator resets your password, old login sessions become invalid and you must sign in again with the new password.

## What to Do If You Cannot See a Menu or Data

1. Confirm that you are using the correct account.
2. Log out and sign in again to refresh your permissions.
3. If it is still missing, contact the security administrator, stating the menu or data scope you need and the business reason.
4. Once the security administrator assigns an appropriate role, sign in again and it takes effect.

Do not borrow another person's account; every operation is recorded in the audit log.


## Field Permissions

The security administrator configures them in "Settings → Organization & Access → Roles → Field permissions": choose a document or master data type and set each field to Visible (default), Read-only or Hidden. Hidden fields show "Hidden" on screen and are excluded from Excel exports; read-only fields can be seen but not changed.
