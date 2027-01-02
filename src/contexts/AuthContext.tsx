import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { auth, db, googleProvider, ROOT_OWNER_EMAIL } from '../firebase';
import type {
  AdminPermissions,
  AdministratorRecord,
  BranchUserRecord,
  PendingInviteRecord,
  UserRole,
} from '../types/commerce';
import { emailToInviteId } from '../utils/ceramic';

const DEFAULT_ROOT_PERMS: AdminPermissions = {
  canTogglePrices: true,
  canManageBranches: true,
  canManageBranchPricing: true,
  canManageInventory: true,
  canManageAccounting: true,
  canManageCatalog: true,
  canManageOrders: true,
  canManageAds: true,
  canManageSettings: true,
  canManageDebts: true,
  canUseRoomVisualizer: true,
  canViewQuotaStats: true,
};

const VAULT_SESSION_KEY = 'root_vault_session_token';

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  role: UserRole;
  adminProfile: AdministratorRecord | null;
  branchUserProfile: BranchUserRecord | null;
  permissions: AdminPermissions;
  vaultToken: string | null;
  setVaultToken: (token: string | null) => void;
  signInWithGoogle: () => Promise<User>;
  signInWithEmail: (email: string, pass: string) => Promise<User>;
  sendPasswordReset: (email: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshRole: () => Promise<void>;
}

const EMPTY_PERMS: AdminPermissions = {
  canTogglePrices: false,
  canManageBranches: false,
  canManageBranchPricing: false,
  canManageInventory: false,
  canManageAccounting: false,
  canManageCatalog: false,
  canManageOrders: false,
  canManageAds: false,
  canManageSettings: false,
  canManageDebts: false,
  canUseRoomVisualizer: false,
  canViewQuotaStats: false,
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [role, setRole] = useState<UserRole>('guest');
  const [adminProfile, setAdminProfile] = useState<AdministratorRecord | null>(null);
  const [branchUserProfile, setBranchUserProfile] = useState<BranchUserRecord | null>(null);
  const [permissions, setPermissions] = useState<AdminPermissions>(EMPTY_PERMS);
  const [vaultToken, setVaultTokenState] = useState<string | null>(() => {
    try {
      return window.sessionStorage.getItem(VAULT_SESSION_KEY);
    } catch {
      return null;
    }
  });

  const setVaultToken = useCallback((token: string | null) => {
    setVaultTokenState(token);
    try {
      if (token) {
        window.sessionStorage.setItem(VAULT_SESSION_KEY, token);
      } else {
        window.sessionStorage.removeItem(VAULT_SESSION_KEY);
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const tryClaimPendingInvite = useCallback(async (u: User): Promise<boolean> => {
    const email = (u.email || '').trim().toLowerCase();
    if (!email || !u.emailVerified) return false;
    const inviteId = emailToInviteId(email);
    try {
      const invSnap = await getDoc(doc(db, 'pendingInvites', inviteId));
      if (!invSnap.exists()) return false;
      const inv = invSnap.data() as Omit<PendingInviteRecord, 'id'>;
      if (!inv.isActive || inv.email !== email) return false;

      if (inv.targetRole === 'main_admin' && inv.permissions) {
        await setDoc(doc(db, 'administrators', u.uid), {
          uid: u.uid,
          email,
          displayName: inv.displayName || u.displayName || email,
          isActive: true,
          permissions: inv.permissions,
          inviteId,
          createdBy: inv.createdBy,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await updateDoc(doc(db, 'pendingInvites', inviteId), {
          isActive: false,
          claimedUid: u.uid,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
        return true;
      }

      if (inv.targetRole === 'branch_user' && inv.branchId) {
        await setDoc(doc(db, 'branchUsers', u.uid), {
          uid: u.uid,
          email,
          displayName: inv.displayName || u.displayName || email,
          branchId: inv.branchId,
          isActive: true,
          inviteId,
          createdBy: inv.createdBy,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await updateDoc(doc(db, 'pendingInvites', inviteId), {
          isActive: false,
          claimedUid: u.uid,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }, []);

  const resolveUserRole = useCallback(
    async (u: User | null, allowInviteClaim = true) => {
      if (!u) {
        setRole('guest');
        setAdminProfile(null);
        setBranchUserProfile(null);
        setPermissions(EMPTY_PERMS);
        setVaultToken(null);
        return;
      }

      const email = (u.email || '').toLowerCase();
      const verified = u.emailVerified;

      if (verified && email === ROOT_OWNER_EMAIL) {
        setRole('root_owner');
        setAdminProfile(null);
        setBranchUserProfile(null);
        setPermissions(DEFAULT_ROOT_PERMS);
        return;
      }

      if (verified) {
        try {
          const ownerSnap = await getDoc(doc(db, 'systemOwners', u.uid));
          if (ownerSnap.exists() && ownerSnap.data()?.isActive === true) {
            setRole('root_owner');
            setPermissions(DEFAULT_ROOT_PERMS);
            return;
          }
        } catch {
          // Expected permission-denied for non-owners
        }

        try {
          const adminSnap = await getDoc(doc(db, 'administrators', u.uid));
          if (adminSnap.exists() && adminSnap.data()?.isActive === true) {
            const data = adminSnap.data() as AdministratorRecord;
            setRole('main_admin');
            setAdminProfile(data);
            setPermissions({
              ...EMPTY_PERMS,
              ...(data.permissions || {}),
            });
            setBranchUserProfile(null);
            return;
          }
        } catch {
          // Not an admin
        }

        try {
          const branchSnap = await getDoc(doc(db, 'branchUsers', u.uid));
          if (branchSnap.exists() && branchSnap.data()?.isActive === true) {
            const data = branchSnap.data() as BranchUserRecord;
            setRole('branch_user');
            setBranchUserProfile(data);
            setAdminProfile(null);
            setPermissions(EMPTY_PERMS);
            return;
          }
        } catch {
          // Not a branch user
        }

        // Automatically claim a pending email invite (zero UID lookup, zero Cloud Functions!)
        if (allowInviteClaim) {
          const claimed = await tryClaimPendingInvite(u);
          if (claimed) {
            await resolveUserRole(u, false);
            return;
          }
        }
      }

      setRole('guest');
      setAdminProfile(null);
      setBranchUserProfile(null);
      setPermissions(EMPTY_PERMS);
    },
    [setVaultToken, tryClaimPendingInvite]
  );

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      await resolveUserRole(u);
      setAuthReady(true);
    });
    return unsub;
  }, [resolveUserRole]);

  const signInWithGoogle = useCallback(async () => {
    const res = await signInWithPopup(auth, googleProvider);
    await resolveUserRole(res.user);
    return res.user;
  }, [resolveUserRole]);

  const signInWithEmail = useCallback(
    async (email: string, pass: string) => {
      const res = await signInWithEmailAndPassword(auth, email.trim(), pass);
      await resolveUserRole(res.user);
      return res.user;
    },
    [resolveUserRole]
  );

  const sendPasswordReset = useCallback(async (email: string) => {
    await sendPasswordResetEmail(auth, email.trim());
  }, []);

  const logout = useCallback(async () => {
    setVaultToken(null);
    await signOut(auth);
  }, [setVaultToken]);

  const refreshRole = useCallback(async () => {
    await resolveUserRole(auth.currentUser);
  }, [resolveUserRole]);

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        role,
        adminProfile,
        branchUserProfile,
        permissions,
        vaultToken,
        setVaultToken,
        signInWithGoogle,
        signInWithEmail,
        sendPasswordReset,
        logout,
        refreshRole,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
