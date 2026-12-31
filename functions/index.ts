import * as admin from 'firebase-admin';
import { HttpsError, onCall } from 'firebase-functions/v2/https';

admin.initializeApp();
const db = admin.firestore();
const ROOT_OWNER_EMAIL = 'yaser20094as@gmail.com';

async function assertRootOwner(uid: string | undefined, email: string | undefined, verified: boolean | undefined) {
  if (!uid || !verified) {
    throw new HttpsError('unauthenticated', 'Authenticated verified user required.');
  }
  if (email?.toLowerCase() === ROOT_OWNER_EMAIL) return;
  const doc = await db.collection('systemOwners').doc(uid).get();
  if (!doc.exists || doc.data()?.isActive !== true) {
    throw new HttpsError('permission-denied', 'Root Owner privileges required.');
  }
}

/**
 * Deployable Cloud Function for creating Main Admin or Branch User Auth accounts
 * on a user-owned Firebase project (Blaze plan).
 */
export const provisionManagedUser = onCall(async (request) => {
  await assertRootOwner(
    request.auth?.uid,
    request.auth?.token.email,
    request.auth?.token.email_verified
  );

  const { email, password, displayName, role, branchId, permissions } = request.data as {
    email: string;
    password: string;
    displayName: string;
    role: 'main_admin' | 'branch_user';
    branchId?: string;
    permissions?: Record<string, boolean>;
  };

  if (!email || !password || password.length < 8 || !displayName) {
    throw new HttpsError('invalid-argument', 'Valid email, displayName, and password (8+ chars) required.');
  }

  const userRecord = await admin.auth().createUser({
    email,
    password,
    displayName,
    emailVerified: true,
  });

  const now = admin.firestore.FieldValue.serverTimestamp();
  if (role === 'main_admin') {
    await db.collection('administrators').doc(userRecord.uid).set({
      uid: userRecord.uid,
      email,
      displayName,
      isActive: true,
      permissions: permissions ?? {
        canTogglePrices: true,
        canManageBranches: true,
        canManageBranchPricing: false,
        canManageAccounting: true,
        canManageInventory: true,
      },
      createdBy: request.auth!.uid,
      createdAt: now,
      updatedAt: now,
    });
  } else if (role === 'branch_user' && branchId) {
    await db.collection('branchUsers').doc(userRecord.uid).set({
      uid: userRecord.uid,
      email,
      displayName,
      branchId,
      isActive: true,
      createdBy: request.auth!.uid,
      createdAt: now,
      updatedAt: now,
    });
  } else {
    throw new HttpsError('invalid-argument', 'branchId is required for branch_user.');
  }

  return { uid: userRecord.uid, email, role };
});
