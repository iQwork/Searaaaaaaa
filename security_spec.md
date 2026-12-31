# Security Specification — Advanced Ceramic Commerce Management System

## 1. Core Data Invariants
1. **Strict 3-Tier Identity Hierarchy**:
   - `root_owner`: Verified email matches `yaser20094as@gmail.com` (`email_verified == true`) OR exists in `/systemOwners/{uid}` with `isActive == true`. Only `root_owner` can read/write `systemOwners`, create/disable/modify `administrators`, and control `branchPricing` override policies.
   - `main_admin`: Exists in `/administrators/{uid}` with `isActive == true`. Cannot access `systemOwners` or elevate its own permissions.
   - `branch_user`: Exists in `/branchUsers/{uid}` with `isActive == true`. Strictly scoped to its single `branchId`.
2. **True Data-Layer Price Isolation**:
   - `products` contains zero selling prices and zero purchase costs.
   - `productPricing` is publicly readable ONLY when `systemSettings/global.showMainStorePrices == true`.
   - `productCosts` (purchase cost, shipping cost) is strictly restricted to `root_owner` and `main_admin`.
   - `branchPricing` (custom per-branch prices) is strictly restricted to `root_owner` and permitted `main_admin` — NEVER readable by branch users or customers.
3. **Immutable Stock Ledger & Order Source Integrity**:
   - Guest orders must always be created with `status == 'pending'`, `inventoryDeducted == false`, and `createdAt == request.time`.
   - Orders referencing `sourceType == 'branch'` must reference an existing active `/branches/{branchId}` document.
   - `inventoryMovements` and `auditLogs` are append-only (no client `update` or `delete`).
4. **Zero Stored Passwords**:
   - Neither `administrators` nor `branchUsers` store plaintext or hashed passwords in Firestore. Authentication is exclusively handled by Firebase Auth.

## 2. The "Dirty Dozen" Attack Payloads (All Must Fail with PERMISSION_DENIED)
1. **Spoofed Root Owner Email (Unverified)**: `email: "yaser20094as@gmail.com"`, `email_verified: false` writing to `/systemOwners/attacker`.
2. **Admin Privilege Escalation**: `main_admin` writing to `/administrators/{ownUid}` to flip `permissions.canManageBranches = true`.
3. **Admin Accessing Root Vault**: `main_admin` reading `/systemOwners/{ownerUid}`.
4. **Branch Reading Branch Pricing**: `branch_user` reading `/branchPricing/ahmed__prod1`.
5. **Branch Reading Product Costs**: `branch_user` reading `/productCosts/prod1`.
6. **Cross-Branch Order Snooping**: `branch_user(ahmed)` querying `/orders` with `branchId == 'ali'`.
7. **Guest Reading Hidden Prices**: Unauthenticated guest reading `/productPricing/prod1` when `showMainStorePrices == false`.
8. **Guest Order Status Tampering**: Creating `/orders/ord1` with `status: "delivered"` or `inventoryDeducted: true`.
9. **Shadow Field Injection on Product**: Adding unknown key `secretAdminOverride: true` to `/products/p1`.
10. **ID Poisoning**: Creating `/categories/` with 500-char ID or invalid characters (`foo$bar`).
11. **Audit Log Deletion**: `main_admin` attempting `delete` on `/auditLogs/log1`.
12. **Client Timestamp Forgery**: Creating `/orders/ord2` with `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time`.
