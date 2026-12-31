/**
 * Security Rules Verification Suite (Dirty Dozen Scenarios)
 * Execute with Firebase Local Emulator Suite when testing locally:
 *   firebase emulators:exec --only firestore "npx tsx firestore.rules.test.ts"
 */
export const dirtyDozenCases = [
  { id: 1, name: 'Spoofed unverified Root Owner email', path: '/systemOwners/attacker', expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Main Admin self-escalation on permissions', path: '/administrators/admin1', expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Main Admin reading Root Owner vault', path: '/systemOwners/owner1', expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'Branch user reading branchPricing matrix', path: '/branchPricing/ahmed__prod1', expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Branch user reading internal productCosts', path: '/productCosts/prod1', expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'Cross-branch order list snooping', path: '/orders (branchId != myBranchId)', expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Guest reading hidden main store pricing', path: '/productPricing/prod1', expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'Guest creating order with delivered status', path: '/orders/ord1', expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Shadow field injection on products', path: '/products/p1', expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'ID poisoning on categories', path: '/categories/invalid$id', expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Main Admin deleting immutable auditLog', path: '/auditLogs/log1', expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Client timestamp forgery on orders', path: '/orders/ord2', expected: 'PERMISSION_DENIED' },
] as const;
