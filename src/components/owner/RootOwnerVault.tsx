import React, { useCallback, useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { EmailAuthProvider, reauthenticateWithCredential } from 'firebase/auth';
import { Copy, Lock, LogOut, QrCode, ShieldCheck, Trash2, UserPlus, Check, RefreshCw } from 'lucide-react';
import { auth, db, ROOT_OWNER_EMAIL, writeAuditLog } from '../../firebase';
import { useAuth } from '../../contexts/AuthContext';
import { useStore } from '../../contexts/StoreContext';
import { initializeStorefrontCatalog } from '../../services/firestoreService';
import { rebuildAllCaches } from '../../services/catalogCacheService';
import type {
  AdminPermissions,
  AdministratorRecord,
  BranchPricingRecord,
  BranchRecord,
  BranchUserRecord,
  OrderRecord,
  PendingInviteRecord,
  SystemSettingsRecord,
} from '../../types/commerce';
import {
  buildAppUrl,
  emailToInviteId,
  numInputValue,
  parseNumInput,
  sanitizeDocId,
  sanitizeHexColor,
  sanitizeImageUrl,
} from '../../utils/ceramic';
import { BranchQrCard } from '../common/CodeWidgets';
import { BranchPricingEditor } from '../common/BranchPricingEditor';

const PERM_LABELS: { key: keyof AdminPermissions; label: string }[] = [
  { key: 'canTogglePrices', label: 'إظهار وإخفاء أسعار المتجر الرئيسي' },
  { key: 'canManageBranches', label: 'تعديل واجهات المبيعات الحالية فقط (دون إنشاء/حذف)' },
  { key: 'canManageBranchPricing', label: 'تعديل أسعار الفروع الخاصة' },
  { key: 'canManageCatalog', label: 'إدارة المنتجات والأقسام' },
  { key: 'canManageInventory', label: 'إدارة المخزون والحركات' },
  { key: 'canManageOrders', label: 'إدارة الطلبات والحالات' },
  { key: 'canManageAccounting', label: 'إدارة المحاسبة والمصروفات والفواتير' },
  { key: 'canManageAds', label: 'إدارة الإعلانات والعروض' },
  { key: 'canManageSettings', label: 'تعديل إعدادات المتجر' },
];

const DEFAULT_ADMIN_PERMS: AdminPermissions = {
  canTogglePrices: true,
  canManageBranches: true,
  canManageBranchPricing: false,
  canManageInventory: true,
  canManageAccounting: true,
  canManageCatalog: true,
  canManageOrders: true,
  canManageAds: true,
  canManageSettings: true,
};

export function RootOwnerVault({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { user, role, vaultToken, setVaultToken, signInWithEmail, sendPasswordReset, logout } = useAuth();
  const { products, settings, refreshCatalog } = useStore();

  const [vaultStatus, setVaultStatus] = useState<{
    envConfigured: boolean;
    bootstrapRequired: boolean;
  } | null>(null);
  const [accessCode, setAccessCode] = useState('');
  const [confirmCode, setConfirmCode] = useState('');
  const [gateError, setGateError] = useState('');
  const [gateLoading, setGateLoading] = useState(false);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginErr, setLoginErr] = useState('');

  const [tab, setTab] = useState<'admins' | 'branches' | 'pricing' | 'settings' | 'setup'>('admins');
  const [sDraft, setSDraft] = useState<SystemSettingsRecord>(settings);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [toggleBusy, setToggleBusy] = useState<string | null>(null);
  const [cacheBusy, setCacheBusy] = useState(false);

  useEffect(() => {
    if (!settingsDirty) setSDraft(settings);
  }, [settings, settingsDirty]);

  const updateSDraft = (fn: (d: SystemSettingsRecord) => SystemSettingsRecord) => {
    setSettingsDirty(true);
    setSDraft(fn);
  };
  const [admins, setAdmins] = useState<AdministratorRecord[]>([]);
  const [branches, setBranches] = useState<BranchRecord[]>([]);
  const [branchUsers, setBranchUsers] = useState<BranchUserRecord[]>([]);
  const [pendingInvites, setPendingInvites] = useState<PendingInviteRecord[]>([]);
  const [branchPricing, setBranchPricing] = useState<Record<string, BranchPricingRecord>>({});
  const [branchVisits, setBranchVisits] = useState<Record<string, number>>({});
  const [allOrders, setAllOrders] = useState<OrderRecord[]>([]);
  const [selectedQrBranch, setSelectedQrBranch] = useState<BranchRecord | null>(null);
  const [editingBranch, setEditingBranch] = useState<BranchRecord | null>(null);
  const [editBranchName, setEditBranchName] = useState('');
  const [editBranchOwner, setEditBranchOwner] = useState('');
  const [editBranchCity, setEditBranchCity] = useState('');
  const [editBranchPhone, setEditBranchPhone] = useState('');
  const [editBranchAddress, setEditBranchAddress] = useState('');
  const [editBranchMapUrl, setEditBranchMapUrl] = useState('');
  const [editBranchAllowedIds, setEditBranchAllowedIds] = useState<string[]>([]);
  const [editBranchAllowPriceToggle, setEditBranchAllowPriceToggle] = useState(false);
  const [notice, setNotice] = useState('');

  // Passcode rotation state
  const [curPasscode, setCurPasscode] = useState('');
  const [newPasscode, setNewPasscode] = useState('');
  const [confirmNewPasscode, setConfirmNewPasscode] = useState('');
  const [changingCode, setChangingCode] = useState(false);
  const [codeFeedback, setCodeFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [showGateRotate, setShowGateRotate] = useState(false);
  const [showGateRecovery, setShowGateRecovery] = useState(false);
  const [recoveryAccountPass, setRecoveryAccountPass] = useState('');
  const [recoveryNewCode, setRecoveryNewCode] = useState('');
  const [recoveryConfirmCode, setRecoveryConfirmCode] = useState('');
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoveryFeedback, setRecoveryFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetFeedback, setResetFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // New Admin invite form (zero UID needed!)
  const [adminEmail, setAdminEmail] = useState('');
  const [adminName, setAdminName] = useState('');
  const [adminPerms, setAdminPerms] = useState<AdminPermissions>(DEFAULT_ADMIN_PERMS);

  // New Branch form
  const [branchSlug, setBranchSlug] = useState('');
  const [branchName, setBranchName] = useState('');
  const [branchOwnerName, setBranchOwnerName] = useState('');
  const [branchCity, setBranchCity] = useState('بغداد');
  const [branchPhone, setBranchPhone] = useState('');
  const [branchAllowPriceToggle, setBranchAllowPriceToggle] = useState(false);

  // New Branch User invite form (zero UID needed!)
  const [buEmail, setBuEmail] = useState('');
  const [buName, setBuName] = useState('');
  const [buBranchId, setBuBranchId] = useState('');

  // Branch pricing editor
  const [pricingBranchId, setPricingBranchId] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const headers: Record<string, string> = {};
        if (user && role === 'root_owner') {
          const idToken = await user.getIdToken();
          headers.Authorization = `Bearer ${idToken}`;
        }
        const r = await fetch('/api/owner/status', { headers });
        const data = await r.json();
        if (!cancelled) setVaultStatus(data);
      } catch {
        if (!cancelled) setVaultStatus({ envConfigured: false, bootstrapRequired: false });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, role]);

  const loadVaultData = useCallback(async () => {
    if (role !== 'root_owner' || !vaultToken) return;
    try {
      const [aSnap, bSnap, buSnap, invSnap, bpSnap, oSnap] = await Promise.all([
        getDocs(query(collection(db, 'administrators'), limit(50))),
        getDocs(query(collection(db, 'branches'), limit(100))),
        getDocs(query(collection(db, 'branchUsers'), limit(100))),
        getDocs(query(collection(db, 'pendingInvites'), limit(150))),
        getDocs(query(collection(db, 'branchPricing'), limit(500))),
        getDocs(query(collection(db, 'orders'), limit(120))),
      ]);
      setAdmins(aSnap.docs.map((d) => d.data() as AdministratorRecord));
      const bList = bSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<BranchRecord, 'id'>) }));
      setBranches(bList);
      if (bList.length > 0 && !pricingBranchId) setPricingBranchId(bList[0].slug);
      if (bList.length > 0 && !buBranchId) setBuBranchId(bList[0].slug);
      setBranchUsers(buSnap.docs.map((d) => d.data() as BranchUserRecord));
      setPendingInvites(
        invSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<PendingInviteRecord, 'id'>) }))
          .filter((inv) => inv.isActive)
      );
      const map: Record<string, BranchPricingRecord> = {};
      for (const d of bpSnap.docs) {
        map[d.id] = { id: d.id, ...(d.data() as Omit<BranchPricingRecord, 'id'>) };
      }
      setBranchPricing(map);
      // Server-side counts (1 read per 1,000 docs instead of downloading 500 docs)
      const vc: Record<string, number> = {};
      await Promise.all(
        bList.map(async (b) => {
          try {
            const cnt = await getCountFromServer(
              query(collection(db, 'branchVisits'), where('branchId', '==', b.slug))
            );
            vc[b.slug] = cnt.data().count;
          } catch {
            vc[b.slug] = 0;
          }
        })
      );
      setBranchVisits(vc);
      setAllOrders(oSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<OrderRecord, 'id'>) })));
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'تعذر جلب بيانات الخزنة.');
    }
  }, [role, vaultToken, pricingBranchId, buBranchId]);

  useEffect(() => {
    void loadVaultData();
  }, [loadVaultData]);

  const handleVerifyOrBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setGateError('');
    if (!user) {
      setGateError('يجب تسجيل الدخول بحساب المبرمج الموثّق أولاً.');
      return;
    }
    if (vaultStatus?.bootstrapRequired && accessCode !== confirmCode) {
      setGateError('رمزا الدخول غير متطابقين.');
      return;
    }
    setGateLoading(true);
    try {
      const idToken = await user.getIdToken(true);
      const endpoint = vaultStatus?.bootstrapRequired ? '/api/owner/bootstrap' : '/api/owner/verify';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ accessCode }),
      });
      const data = await res.json();
      if (!res.ok || !data.vaultToken) {
        setGateError(data.error || 'فشل التحقق من رمز الدخول.');
        return;
      }
      setVaultToken(data.vaultToken);
      setAccessCode('');
      setConfirmCode('');
      setVaultStatus((s) => (s ? { ...s, bootstrapRequired: false } : s));

      // Ensure systemOwners record exists
      await setDoc(
        doc(db, 'systemOwners', user.uid),
        {
          uid: user.uid,
          email: user.email || ROOT_OWNER_EMAIL,
          displayName: user.displayName || 'Root Owner',
          isActive: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      ).catch(() => {});
    } catch {
      setGateError('تعذر الاتصال بخادم التحقق.');
    } finally {
      setGateLoading(false);
    }
  };

  const handleCreateAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const cleanEmail = adminEmail.trim().toLowerCase();
    const inviteId = emailToInviteId(cleanEmail);
    try {
      await setDoc(doc(db, 'pendingInvites', inviteId), {
        email: cleanEmail,
        displayName: adminName.trim(),
        targetRole: 'main_admin',
        permissions: adminPerms,
        isActive: true,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        actorRole: 'root_owner',
        action: 'invite_admin',
        targetCollection: 'pendingInvites',
        targetId: inviteId,
        summary: `إنشاء دعوة مدير رئيسي فورية: ${cleanEmail}`,
      });
      setAdminEmail('');
      setAdminName('');
      setNotice(`تم تفعيل حساب المدير (${cleanEmail})! بمجرد دخوله بالبريد وكلمة المرور عبر /admin ستُمنح له الصلاحيات تلقائياً.`);
      await loadVaultData();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'فشل إنشاء دعوة المدير.');
    }
  };

  const toggleAdminActive = async (a: AdministratorRecord) => {
    await updateDoc(doc(db, 'administrators', a.uid), {
      isActive: !a.isActive,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      actorRole: 'root_owner',
      action: a.isActive ? 'disable_admin' : 'enable_admin',
      targetCollection: 'administrators',
      targetId: a.uid,
      summary: `${a.isActive ? 'تعطيل' : 'إعادة تفعيل'} حساب المدير ${a.email}`,
    });
    await loadVaultData();
  };

  const toggleAdminPerm = async (a: AdministratorRecord, key: keyof AdminPermissions) => {
    const nextPerms = { ...a.permissions, [key]: !a.permissions[key] };
    await updateDoc(doc(db, 'administrators', a.uid), {
      permissions: nextPerms,
      updatedAt: serverTimestamp(),
    });
    await loadVaultData();
  };

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const maxAllowed = Math.max(1, Number(sDraft.maxBranches ?? settings.maxBranches ?? 20));
    if (branches.length >= maxAllowed) {
      setNotice(`بلغت الحد الأقصى للفروع (${maxAllowed}). ارفع الحد الأقصى أولاً من أعلى قسم الفروع.`);
      return;
    }
    const slug = sanitizeDocId(branchSlug, 'branch');
    try {
      await setDoc(doc(db, 'branches', slug), {
        slug,
        name: branchName.trim(),
        ownerName: branchOwnerName.trim(),
        phone: branchPhone.trim(),
        city: branchCity.trim(),
        address: '',
        mapUrl: '',
        displayLabel: 'واجهة مبيعات',
        isActive: true,
        hideAllPrices: true,
        allowBranchPriceToggle: branchAllowPriceToggle,
        assignedProductIds: [],
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        actorRole: 'root_owner',
        action: 'create_branch',
        targetCollection: 'branches',
        targetId: slug,
        summary: `إنشاء رابط فرع مستقل: /branch/${slug}`,
      });
      setBranchSlug('');
      setBranchName('');
      setBranchOwnerName('');
      setBranchPhone('');
      setBranchAllowPriceToggle(false);
      setNotice(`تم إنشاء الفرع بنجاح: /branch/${slug}`);
      await loadVaultData();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'فشل إنشاء الفرع.');
    }
  };

  const toggleBranchActive = async (b: BranchRecord) => {
    await updateDoc(doc(db, 'branches', b.slug), {
      isActive: !b.isActive,
      updatedAt: serverTimestamp(),
    });
    await loadVaultData();
  };

  const toggleBranchPricePermission = async (b: BranchRecord) => {
    const nextAllow = b.allowBranchPriceToggle !== true;
    await updateDoc(doc(db, 'branches', b.slug), {
      allowBranchPriceToggle: nextAllow,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      actorRole: 'root_owner',
      action: nextAllow ? 'grant_branch_price_toggle' : 'revoke_branch_price_toggle',
      targetCollection: 'branches',
      targetId: b.slug,
      summary: `${nextAllow ? 'منح' : 'سحب'} صلاحية التحكم بالأسعار لصاحب فرع: ${b.name}`,
      previousValue: String(b.allowBranchPriceToggle === true),
      newValue: String(nextAllow),
    });
    setNotice(
      nextAllow
        ? `تم منح صاحب فرع "${b.name}" صلاحية إظهار وإخفاء الأسعار وتعديلها.`
        : `تم سحب صلاحية التحكم بالأسعار من صاحب فرع "${b.name}".`
    );
    await loadVaultData();
  };

  const openEditBranch = (b: BranchRecord) => {
    setEditingBranch(b);
    setEditBranchName(b.name);
    setEditBranchOwner(b.ownerName);
    setEditBranchCity(b.city || '');
    setEditBranchPhone(b.phone || '');
    setEditBranchAddress(b.address || '');
    setEditBranchMapUrl(b.mapUrl || '');
    setEditBranchAllowedIds(b.assignedProductIds || []);
    setEditBranchAllowPriceToggle(b.allowBranchPriceToggle === true);
  };

  const handleSaveBranchEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBranch) return;
    const cleanMap = sanitizeImageUrl(editBranchMapUrl);
    if (editBranchMapUrl.trim() && !cleanMap) {
      setNotice('رابط الخريطة غير صالح (استخدم http/https).');
      return;
    }
    try {
      await updateDoc(doc(db, 'branches', editingBranch.slug), {
        name: editBranchName.trim(),
        ownerName: editBranchOwner.trim(),
        city: editBranchCity.trim(),
        phone: editBranchPhone.trim(),
        address: editBranchAddress.trim(),
        mapUrl: cleanMap,
        allowBranchPriceToggle: editBranchAllowPriceToggle,
        assignedProductIds: editBranchAllowedIds,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        actorRole: 'root_owner',
        action: 'update_branch_allowlist',
        targetCollection: 'branches',
        targetId: editingBranch.slug,
        summary: `تعديل الفرع وقائمة المنتجات (${editBranchAllowedIds.length === 0 ? 'جميع المنتجات' : `${editBranchAllowedIds.length} منتج`})`,
      });
      setEditingBranch(null);
      setNotice('تم تحديث بيانات الفرع وقائمة المنتجات المسموح بعرضها.');
      await loadVaultData();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'فشل تحديث بيانات الفرع.');
    }
  };

  const handleCreateBranchUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !buBranchId) return;
    const cleanEmail = buEmail.trim().toLowerCase();
    const inviteId = emailToInviteId(cleanEmail);
    try {
      await setDoc(doc(db, 'pendingInvites', inviteId), {
        email: cleanEmail,
        displayName: buName.trim(),
        targetRole: 'branch_user',
        branchId: buBranchId,
        isActive: true,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        actorRole: 'root_owner',
        action: 'invite_branch_user',
        targetCollection: 'pendingInvites',
        targetId: inviteId,
        summary: `دعوة صاحب فرع (${buBranchId}): ${cleanEmail}`,
      });
      setBuEmail('');
      setBuName('');
      setNotice(`تم تفعيل حساب صاحب الفرع (${cleanEmail})! بمجرد دخوله بالبريد وكلمة المرور عبر /branch-portal سيُربط بالفرع تلقائياً.`);
      await loadVaultData();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'فشل إنشاء دعوة صاحب الفرع.');
    }
  };

  const handleDeleteInvite = async (inv: PendingInviteRecord) => {
    try {
      await deleteDoc(doc(db, 'pendingInvites', inv.id));
      setNotice(`تم إلغاء الدعوة لـ ${inv.email}.`);
      await loadVaultData();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'تعذر إلغاء الدعوة.');
    }
  };

  const handleRotatePasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setCodeFeedback(null);
    if (newPasscode.trim().length < 6) {
      setCodeFeedback({ type: 'err', text: 'يجب أن لا يقل الرمز الجديد عن 6 أحرف.' });
      return;
    }
    if (newPasscode !== confirmNewPasscode) {
      const msg = 'الرمز الجديد وتأكيده غير متطابقين.';
      setCodeFeedback({ type: 'err', text: msg });
      setNotice(msg);
      return;
    }
    setChangingCode(true);
    try {
      const idToken = await user.getIdToken(true);
      const res = await fetch('/api/owner/change-code', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ currentCode: curPasscode, newCode: newPasscode }),
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = data.error || 'تعذر تغيير رمز الدخول.';
        setCodeFeedback({ type: 'err', text: msg });
        setNotice(msg);
        return;
      }
      setCurPasscode('');
      setNewPasscode('');
      setConfirmNewPasscode('');
      const okMsg = 'تم تحديث وحفظ رمز الدخول الدائم بنجاح.';
      setCodeFeedback({ type: 'ok', text: okMsg });
      setNotice(okMsg);
      setShowGateRotate(false);
    } catch {
      const msg = 'تعذر الاتصال بالخادم لتحديث الرمز.';
      setCodeFeedback({ type: 'err', text: msg });
      setNotice(msg);
    } finally {
      setChangingCode(false);
    }
  };

  const handleSendOwnerPasswordReset = async (targetEmail?: string) => {
    const email = (targetEmail || user?.email || loginEmail || ROOT_OWNER_EMAIL).trim();
    if (!email) {
      setResetFeedback({ type: 'err', text: 'أدخل البريد الإلكتروني أولاً لإرسال رابط إعادة التعيين.' });
      return;
    }
    setResetBusy(true);
    setResetFeedback(null);
    try {
      await sendPasswordReset(email);
      setResetFeedback({
        type: 'ok',
        text: `تم إرسال رابط تغيير كلمة المرور إلى البريد: ${email}. تفقد صندوق الوارد والرسائل غير المرغوب فيها.`,
      });
    } catch {
      setResetFeedback({
        type: 'err',
        text: 'تعذر إرسال رابط إعادة التعيين الآن. تأكد من صحة البريد الإلكتروني وحاول مجدداً.',
      });
    } finally {
      setResetBusy(false);
    }
  };

  const handleResetForgottenPasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !user.email) return;
    setRecoveryFeedback(null);
    if (recoveryNewCode.trim().length < 6) {
      setRecoveryFeedback({ type: 'err', text: 'يجب أن لا يقل الرمز الجديد عن 6 أحرف.' });
      return;
    }
    if (recoveryNewCode !== recoveryConfirmCode) {
      setRecoveryFeedback({ type: 'err', text: 'الرمز الجديد وتأكيده غير متطابقين.' });
      return;
    }
    setRecoveryBusy(true);
    try {
      const cred = EmailAuthProvider.credential(user.email, recoveryAccountPass);
      await reauthenticateWithCredential(user, cred);
      const idToken = await user.getIdToken(true);
      const res = await fetch('/api/owner/reset-code', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ newCode: recoveryNewCode }),
      });
      const data = await res.json();
      if (!res.ok || !data.vaultToken) {
        setRecoveryFeedback({ type: 'err', text: data.error || 'تعذر إعادة تعيين رمز الدخول الخاص.' });
        return;
      }
      setRecoveryAccountPass('');
      setRecoveryNewCode('');
      setRecoveryConfirmCode('');
      setShowGateRecovery(false);
      setVaultToken(data.vaultToken);
      setVaultStatus((s) => (s ? { ...s, bootstrapRequired: false } : s));
      await setDoc(
        doc(db, 'systemOwners', user.uid),
        {
          uid: user.uid,
          email: user.email || ROOT_OWNER_EMAIL,
          displayName: user.displayName || 'Root Owner',
          isActive: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      await writeAuditLog({
        actorRole: 'root_owner',
        action: 'reset_vault_passcode',
        targetCollection: 'rootVaultConfig',
        targetId: 'primary',
        summary: 'إعادة تعيين رمز الدخول الخاص لبوابة المبرمج بعد إعادة التحقق من كلمة مرور الحساب',
      });
      setNotice('تم إعادة تعيين رمز الدخول الخاص بنجاح وفتح بوابة المبرمج.');
    } catch {
      setRecoveryFeedback({
        type: 'err',
        text: 'كلمة مرور الحساب غير صحيحة أو تعذر التحقق منها. استخدم زر إعادة تعيين كلمة مرور الحساب أولاً.',
      });
    } finally {
      setRecoveryBusy(false);
    }
  };

  const copyPortalLink = async (path: string, label: string) => {
    const full = buildAppUrl(path);
    try {
      await navigator.clipboard.writeText(full);
      setNotice(`تم نسخ رابط ${label}: ${full}`);
    } catch {
      setNotice(`الرابط الجاهز: ${full}`);
    }
  };

  const handleVaultInstantToggle = async (
    key:
      | 'showMainStorePrices'
      | 'showProducts'
      | 'adsEnabled'
      | 'ordersEnabled'
      | 'allowWhatsAppWhenPricesShown',
    nextVal: boolean,
    label: string
  ) => {
    setToggleBusy(key);
    try {
      setSDraft((d) => ({ ...d, [key]: nextVal }));
      await setDoc(
        doc(db, 'systemSettings', 'global'),
        { [key]: nextVal, updatedAt: serverTimestamp() },
        { merge: true }
      );
      await writeAuditLog({
        actorRole: 'root_owner',
        action: 'instant_toggle_setting',
        targetCollection: 'systemSettings',
        targetId: 'global',
        summary: `تغيير فوري من خزنة المبرمج: ${label} = ${nextVal ? 'مفعّل' : 'معطّل'}`,
      });
      setNotice(`تم تحديث «${label}» فوراً بدون إعادة تحميل.`);
    } catch (err) {
      setSDraft((d) => ({ ...d, [key]: settings[key] }));
      setNotice(err instanceof Error ? err.message : 'تعذر حفظ التغيير.');
    } finally {
      setToggleBusy(null);
    }
  };

  const handleVaultSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanLogo = sanitizeImageUrl(sDraft.logoUrl);
    if (sDraft.logoUrl?.trim() && !cleanLogo) {
      setNotice('رابط الشعار غير صالح (استخدم http/https).');
      return;
    }
    const cleanHero = sanitizeImageUrl(sDraft.heroImageUrl);
    if (sDraft.heroImageUrl?.trim() && !cleanHero) {
      setNotice('رابط صورة الواجهة غير صالح (استخدم http/https).');
      return;
    }
    try {
      await setDoc(
        doc(db, 'systemSettings', 'global'),
        {
          storeName: sDraft.storeName.trim() || 'قصر السيراميك',
          storeTagline: (sDraft.storeTagline || '').trim(),
          description: (sDraft.description || '').trim(),
          logoUrl: cleanLogo,
          accentColor: sanitizeHexColor(sDraft.accentColor, '#1E1D1B'),
          whatsappNumber: sDraft.whatsappNumber.trim() || '07737734961',
          phone: (sDraft.phone || '').trim(),
          address: (sDraft.address || '').trim(),
          workingHours: (sDraft.workingHours || '').trim().slice(0, 160),
          mapUrl: sanitizeImageUrl(sDraft.mapUrl),
          instagramUrl: sanitizeImageUrl(sDraft.instagramUrl),
          facebookUrl: sanitizeImageUrl(sDraft.facebookUrl),
          currency: (sDraft.currency || 'IQD').trim().slice(0, 10),
          heroTitle: (sDraft.heroTitle || '').trim().slice(0, 160),
          heroSubtitle: (sDraft.heroSubtitle || '').trim().slice(0, 320),
          heroImageUrl: cleanHero,
          heroCtaText: (sDraft.heroCtaText || '').trim().slice(0, 60),
          deliveryFee: Math.max(0, Number(sDraft.deliveryFee) || 0),
          lowStockThreshold: Math.max(0, Math.round(Number(sDraft.lowStockThreshold) || 0)),
          invoiceFooterNote: (sDraft.invoiceFooterNote || '').trim().slice(0, 400),
          deliveryPolicy: (sDraft.deliveryPolicy || '').trim(),
          returnPolicy: (sDraft.returnPolicy || '').trim(),
          exchangePolicy: (sDraft.exchangePolicy || '').trim(),
          showMainStorePrices: sDraft.showMainStorePrices,
          showProducts: sDraft.showProducts,
          adsEnabled: sDraft.adsEnabled !== false,
          ordersEnabled: sDraft.ordersEnabled,
          maxBranches: Math.max(1, Math.min(500, Math.round(Number(sDraft.maxBranches ?? 20) || 20))),
          allowWhatsAppWhenPricesShown: sDraft.allowWhatsAppWhenPricesShown !== false,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      setSettingsDirty(false);
      await writeAuditLog({
        actorRole: 'root_owner',
        action: 'update_settings',
        targetCollection: 'systemSettings',
        targetId: 'global',
        summary: 'حفظ إعدادات المتجر الرئيسية من خزنة المبرمج',
      });
      setNotice('تم حفظ جميع إعدادات المتجر الرئيسية وتطبيقها فوراً.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'فشل حفظ الإعدادات.');
    }
  };

  const handleInitCatalog = async () => {
    try {
      setNotice('جارٍ تهيئة الأقسام والمنتجات الأساسية والمستودع...');
      await initializeStorefrontCatalog('root_owner');
      await refreshCatalog();
      setNotice('تمت تهيئة الكتالوج والمستودع الرئيسي بنجاح.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'فشل التهيئة.');
    }
  };

  // Gate View (Not Signed In / Not Root Owner / No Vault Session)
  if (!user || role !== 'root_owner' || !vaultToken) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#141311] px-4 text-[#F7F6F3]">
        <div className="w-full max-w-md border border-[#2E2C28] bg-[#1C1A17] p-8">
          <div className="flex items-center gap-3">
            <Lock className="h-6 w-6 text-[#D8CBB8]" strokeWidth={1.5} />
            <div>
              <h1 className="font-display text-2xl font-bold">بوابة المبرمج الأعلى</h1>
              <p className="text-xs text-[#A39E93]">دخول مزدوج التحقق ومقيّد من الخادم</p>
            </div>
          </div>

          {!user ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setLoginErr('');
                try {
                  await signInWithEmail(loginEmail, loginPassword);
                } catch {
                  setLoginErr('بيانات الدخول غير صحيحة.');
                }
              }}
              className="mt-7 space-y-3"
            >
              <input
                type="email"
                required
                placeholder="البريد الإلكتروني"
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                dir="ltr"
                className="w-full border border-[#3E3B35] bg-[#141311] px-3 py-2.5 text-sm text-white focus:border-[#D8CBB8] focus:outline-none"
              />
              <input
                type="password"
                required
                placeholder="كلمة المرور"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                dir="ltr"
                className="w-full border border-[#3E3B35] bg-[#141311] px-3 py-2.5 text-sm text-white focus:border-[#D8CBB8] focus:outline-none"
              />
              {loginErr && <p className="text-xs text-red-300">{loginErr}</p>}
              {resetFeedback && (
                <p
                  className={`border p-2.5 text-xs ${
                    resetFeedback.type === 'ok'
                      ? 'border-emerald-800/60 bg-emerald-950/30 text-emerald-200'
                      : 'border-red-900/50 bg-red-950/40 text-red-200'
                  }`}
                >
                  {resetFeedback.text}
                </p>
              )}
              <button
                type="submit"
                className="w-full bg-[#F7F6F3] py-3 text-sm font-medium text-[#171717] transition hover:bg-white"
              >
                دخول
              </button>
              <button
                type="button"
                disabled={resetBusy}
                onClick={() => void handleSendOwnerPasswordReset(loginEmail)}
                className="block w-full pt-1 text-center text-[11px] text-[#A39E93] underline-offset-4 hover:text-white hover:underline disabled:opacity-50"
              >
                {resetBusy ? 'جارٍ إرسال الرابط...' : 'نسيت كلمة مرور الحساب؟ إرسال رابط إعادة التعيين'}
              </button>
            </form>
          ) : role !== 'root_owner' ? (
            <div className="mt-8 space-y-4">
              <p className="border border-red-900/50 bg-red-950/40 p-3 text-xs text-red-200">
                الحساب الحالي ({user.email}) لا يملك صلاحية الوصول إلى هذه البوابة.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => logout()}
                  className="flex-1 border border-[#3E3B35] py-2.5 text-xs hover:bg-[#2A2824]"
                >
                  تسجيل الخروج
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('/')}
                  className="flex-1 bg-[#F7F6F3] py-2.5 text-xs text-[#171717]"
                >
                  العودة للمتجر
                </button>
              </div>
            </div>
          ) : showGateRotate && !vaultStatus?.bootstrapRequired && !vaultStatus?.envConfigured ? (
            <form onSubmit={handleRotatePasscode} className="mt-7 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-[#F7F6F3]">تعديل رمز الدخول الخاص</p>
                <button
                  type="button"
                  onClick={() => {
                    setShowGateRotate(false);
                    setCodeFeedback(null);
                  }}
                  className="text-[11px] text-[#A39E93] hover:text-white"
                >
                  رجوع للدخول
                </button>
              </div>
              <input
                type="password"
                required
                autoComplete="current-password"
                placeholder="رمز الدخول الحالي"
                value={curPasscode}
                onChange={(e) => setCurPasscode(e.target.value)}
                className="w-full border border-[#3E3B35] bg-[#141311] px-3 py-2.5 text-sm text-white focus:border-[#D8CBB8] focus:outline-none"
              />
              <input
                type="password"
                required
                minLength={6}
                autoComplete="new-password"
                placeholder="رمز الدخول الجديد (6 أحرف فأكثر)"
                value={newPasscode}
                onChange={(e) => setNewPasscode(e.target.value)}
                className="w-full border border-[#3E3B35] bg-[#141311] px-3 py-2.5 text-sm text-white focus:border-[#D8CBB8] focus:outline-none"
              />
              <input
                type="password"
                required
                minLength={6}
                autoComplete="new-password"
                placeholder="تأكيد الرمز الجديد"
                value={confirmNewPasscode}
                onChange={(e) => setConfirmNewPasscode(e.target.value)}
                className="w-full border border-[#3E3B35] bg-[#141311] px-3 py-2.5 text-sm text-white focus:border-[#D8CBB8] focus:outline-none"
              />
              {codeFeedback && (
                <p
                  className={`border p-2.5 text-xs ${
                    codeFeedback.type === 'ok'
                      ? 'border-emerald-800/60 bg-emerald-950/30 text-emerald-200'
                      : 'border-red-900/50 bg-red-950/40 text-red-200'
                  }`}
                >
                  {codeFeedback.text}
                </p>
              )}
              <button
                type="submit"
                disabled={changingCode}
                className="w-full bg-[#F7F6F3] py-3 text-sm font-medium text-[#171717] transition hover:bg-white disabled:opacity-50"
              >
                {changingCode ? 'جارٍ التحديث...' : 'حفظ الرمز الجديد'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOrBootstrap} className="mt-7 space-y-4">
              <p className="text-xs text-[#C4BFB5]">
                تم التحقق من الهوية: <span className="font-mono text-white" dir="ltr">{user.email}</span>
              </p>
              {vaultStatus?.bootstrapRequired ? (
                <p className="border border-emerald-800/60 bg-emerald-950/30 p-3 text-xs leading-relaxed text-emerald-100">
                  الإعداد الأولي لمرة واحدة: عيّن رمز دخولك الخاص الآن وسيُحفظ مشفّراً بشكل دائم في قاعدة البيانات دون الحاجة لأي متغيرات بيئة.
                </p>
              ) : null}

              <div>
                <label className="mb-1.5 block text-xs text-[#C4BFB5]">
                  {vaultStatus?.bootstrapRequired ? 'إنشاء رمز الدخول الخاص (6 أحرف فأكثر)' : 'رمز الدخول الخاص الإضافي'}
                </label>
                <input
                  type="password"
                  required
                  autoComplete={vaultStatus?.bootstrapRequired ? 'new-password' : 'current-password'}
                  value={accessCode}
                  onChange={(e) => setAccessCode(e.target.value)}
                  className="w-full border border-[#3E3B35] bg-[#141311] px-3 py-2.5 text-sm text-white focus:border-[#D8CBB8] focus:outline-none"
                />
              </div>

              {vaultStatus?.bootstrapRequired && (
                <div>
                  <label className="mb-1.5 block text-xs text-[#C4BFB5]">تأكيد رمز الدخول</label>
                  <input
                    type="password"
                    required
                    autoComplete="new-password"
                    value={confirmCode}
                    onChange={(e) => setConfirmCode(e.target.value)}
                    className="w-full border border-[#3E3B35] bg-[#141311] px-3 py-2.5 text-sm text-white focus:border-[#D8CBB8] focus:outline-none"
                  />
                </div>
              )}

              {gateError && <p className="text-xs text-red-300">{gateError}</p>}
              {codeFeedback?.type === 'ok' && (
                <p className="border border-emerald-800/60 bg-emerald-950/30 p-2.5 text-xs text-emerald-200">
                  {codeFeedback.text}
                </p>
              )}

              <button
                type="submit"
                disabled={gateLoading}
                className="w-full bg-[#F7F6F3] py-3 text-sm font-medium text-[#171717] transition hover:bg-white disabled:opacity-50"
              >
                {gateLoading
                  ? 'جارٍ التحقق...'
                  : vaultStatus?.bootstrapRequired
                  ? 'تعيين الرمز والدخول'
                  : 'فتح بوابة المبرمج'}
              </button>

              {!vaultStatus?.bootstrapRequired && (
                <div className="space-y-2 border-t border-[#2E2C28] pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    {!vaultStatus?.envConfigured && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowGateRotate(true);
                          setCodeFeedback(null);
                        }}
                        className="text-[#D8CBB8] underline-offset-4 hover:text-white hover:underline"
                      >
                        تعديل رمز الدخول الخاص
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowGateRecovery((v) => !v)}
                      className="text-[#A39E93] underline-offset-4 hover:text-white hover:underline"
                    >
                      هل نسيت رمز الدخول الخاص؟
                    </button>
                  </div>
                  {showGateRecovery && (
                    <div className="space-y-2.5 border border-[#3E3B35] bg-[#141311] p-3 text-[11px] leading-relaxed text-[#C4BFB5]">
                      {vaultStatus?.envConfigured ? (
                        <p>
                          الرمز الحالي مُدار عبر متغير البيئة <span className="font-mono text-white" dir="ltr">ROOT_OWNER_ACCESS_CODE</span> في إعدادات Secrets بالمنصة. عدّله هناك ثم أعد تشغيل الخادم.
                        </p>
                      ) : (
                        <>
                          <p className="font-medium text-[#F7F6F3]">
                            أعد تعيين رمز الدخول الخاص مباشرة بتأكيد كلمة مرور حسابك:
                          </p>
                          <div className="space-y-2">
                            <input
                              type="password"
                              autoComplete="current-password"
                              placeholder="كلمة مرور حسابك (البريد)"
                              value={recoveryAccountPass}
                              onChange={(e) => setRecoveryAccountPass(e.target.value)}
                              className="w-full border border-[#3E3B35] bg-[#1C1A17] px-2.5 py-2 text-xs text-white focus:border-[#D8CBB8] focus:outline-none"
                            />
                            <input
                              type="password"
                              minLength={6}
                              autoComplete="new-password"
                              placeholder="رمز الدخول الخاص الجديد (6 أحرف فأكثر)"
                              value={recoveryNewCode}
                              onChange={(e) => setRecoveryNewCode(e.target.value)}
                              className="w-full border border-[#3E3B35] bg-[#1C1A17] px-2.5 py-2 text-xs text-white focus:border-[#D8CBB8] focus:outline-none"
                            />
                            <input
                              type="password"
                              minLength={6}
                              autoComplete="new-password"
                              placeholder="تأكيد الرمز الجديد"
                              value={recoveryConfirmCode}
                              onChange={(e) => setRecoveryConfirmCode(e.target.value)}
                              className="w-full border border-[#3E3B35] bg-[#1C1A17] px-2.5 py-2 text-xs text-white focus:border-[#D8CBB8] focus:outline-none"
                            />
                            {recoveryFeedback && (
                              <p
                                className={`border p-2 text-[11px] ${
                                  recoveryFeedback.type === 'ok'
                                    ? 'border-emerald-800/60 bg-emerald-950/30 text-emerald-200'
                                    : 'border-red-900/50 bg-red-950/40 text-red-200'
                                }`}
                              >
                                {recoveryFeedback.text}
                              </p>
                            )}
                            <button
                              type="button"
                              disabled={recoveryBusy || !recoveryAccountPass || !recoveryNewCode || !recoveryConfirmCode}
                              onClick={(e) => void handleResetForgottenPasscode(e)}
                              className="w-full bg-[#D8CBB8] py-2 text-xs font-semibold text-[#171717] transition hover:bg-white disabled:opacity-40"
                            >
                              {recoveryBusy ? 'جارٍ التحقق والتعيين...' : 'تعيين الرمز الجديد والدخول فوراً'}
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </form>
          )}

          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="mt-6 block w-full text-center text-xs text-[#8E8A82] hover:text-white"
          >
            العودة إلى الواجهة الرئيسية
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#141311] text-[#F7F6F3]">
      <header className="border-b border-[#2E2C28] bg-[#1C1A17]">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-6 px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <ShieldCheck className="h-5 w-5 text-[#D8CBB8]" />
            <span className="font-display text-xl font-bold whitespace-nowrap">خزنة المبرمج الأعلى</span>
          </div>
          <nav className="flex items-center gap-5 text-xs">
            <button
              type="button"
              onClick={() => onNavigate('/admin')}
              className="whitespace-nowrap text-[#C4BFB5] hover:text-white"
            >
              لوحة المدير
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="whitespace-nowrap text-[#C4BFB5] hover:text-white"
            >
              المتجر الرئيسي
            </button>
            <button
              type="button"
              onClick={() => logout()}
              className="flex items-center gap-1.5 whitespace-nowrap border border-[#3E3B35] px-3 py-1.5 hover:bg-[#2A2824]"
            >
              <LogOut className="h-3.5 w-3.5" />
              خروج
            </button>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="mb-6 flex flex-wrap gap-2 border-b border-[#2E2C28] pb-4">
          {[
            { id: 'admins', label: 'المديرون والصلاحيات' },
            { id: 'branches', label: 'واجهات المبيعات وQR' },
            { id: 'pricing', label: 'التسعير الخاص' },
            { id: 'settings', label: 'إعدادات المتجر الرئيسية' },
            { id: 'setup', label: 'تهيئة النظام' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`px-4 py-2 text-xs font-medium transition ${
                tab === t.id ? 'bg-[#F7F6F3] text-[#171717]' : 'border border-[#2E2C28] text-[#C4BFB5] hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {notice && (
          <div className="mb-6 border border-[#4A463D] bg-[#22201C] px-4 py-3 text-xs text-[#E8DFD1]">
            {notice}
          </div>
        )}

        {tab === 'admins' && (
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            <form onSubmit={handleCreateAdmin} className="space-y-4 border border-[#2E2C28] bg-[#1C1A17] p-6 lg:col-span-5">
              <h2 className="flex items-center gap-2 text-base font-semibold">
                <UserPlus className="h-4 w-4 text-[#D8CBB8]" />
                دعوة / إضافة مدير رئيسي (تفعيل فوري)
              </h2>
              <p className="text-xs leading-relaxed text-[#A39E93]">
                أدخل البريد الإلكتروني والاسم فقط (دون الحاجة لأي UID). بمجرد دخوله بالبريد وكلمة المرور في <span className="font-mono" dir="ltr">/admin</span> تُفعَّل صلاحياته تلقائياً.
              </p>
              <input
                required
                type="email"
                placeholder="البريد الإلكتروني"
                value={adminEmail}
                onChange={(e) => setAdminEmail(e.target.value)}
                dir="ltr"
                className="w-full border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white"
              />
              <input
                required
                placeholder="الاسم الكامل للمدير"
                value={adminName}
                onChange={(e) => setAdminName(e.target.value)}
                className="w-full border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white"
              />
              <div className="space-y-2 border-t border-[#2E2C28] pt-3">
                <p className="text-xs font-medium text-[#D8CBB8]">الصلاحيات الدقيقة:</p>
                {PERM_LABELS.map((p) => (
                  <label key={p.key} className="flex items-center gap-2 text-xs text-[#D8D4CC]">
                    <input
                      type="checkbox"
                      checked={adminPerms[p.key]}
                      onChange={(e) =>
                        setAdminPerms((prev) => ({ ...prev, [p.key]: e.target.checked }))
                      }
                    />
                    {p.label}
                  </label>
                ))}
              </div>
              <button
                type="submit"
                className="w-full bg-[#F7F6F3] py-2.5 text-sm font-medium text-[#171717] hover:bg-white"
              >
                إرسال وتفعيل دعوة المدير
              </button>
              <button
                type="button"
                onClick={() => copyPortalLink('/admin', 'لوحة المدير')}
                className="flex w-full items-center justify-center gap-1.5 border border-[#3E3B35] py-2 text-xs text-[#C4BFB5] hover:bg-[#2A2824]"
              >
                <Copy className="h-3.5 w-3.5" />
                نسخ رابط الدخول للمدير (/admin)
              </button>
            </form>

            <div className="space-y-4 lg:col-span-7">
              {pendingInvites.filter((i) => i.targetRole === 'main_admin').length > 0 && (
                <div className="space-y-2 border border-[#2E2C28] bg-[#1C1A17] p-4">
                  <h3 className="text-xs font-semibold text-[#D8CBB8]">دعوات مديرين بانتظار أول دخول:</h3>
                  {pendingInvites
                    .filter((i) => i.targetRole === 'main_admin')
                    .map((inv) => (
                      <div key={inv.id} className="flex items-center justify-between border border-[#2E2C28] bg-[#141311] px-3 py-2 text-xs">
                        <div>
                          <span className="font-medium text-white">{inv.displayName}</span>
                          <span className="mr-2 font-mono text-[#A39E93]" dir="ltr">{inv.email}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteInvite(inv)}
                          className="text-red-300 hover:text-red-200"
                          title="إلغاء الدعوة"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                </div>
              )}

              <h2 className="text-base font-semibold">حسابات المديرين النشطين ({admins.length})</h2>
              {admins.length === 0 ? (
                <p className="border border-[#2E2C28] bg-[#1C1A17] p-6 text-xs text-[#A39E93]">
                  لا توجد حسابات مديرين مضافة بعد. (حساب المبرمج يملك صلاحية الوصول للوحة الإدارة تلقائياً).
                </p>
              ) : (
                admins.map((a) => (
                  <div key={a.uid} className="border border-[#2E2C28] bg-[#1C1A17] p-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="font-semibold text-white">{a.displayName}</p>
                        <p className="font-mono text-xs text-[#A39E93]" dir="ltr">
                          {a.email} · {a.uid}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleAdminActive(a)}
                        className={`px-3 py-1.5 text-xs font-medium ${
                          a.isActive ? 'bg-red-900/50 text-red-200' : 'bg-emerald-900/50 text-emerald-200'
                        }`}
                      >
                        {a.isActive ? 'تعطيل الحساب' : 'إعادة التفعيل'}
                      </button>
                    </div>
                    <div className="mt-4 grid grid-cols-1 gap-2 border-t border-[#2E2C28] pt-3 sm:grid-cols-2">
                      {PERM_LABELS.map((p) => (
                        <button
                          key={p.key}
                          type="button"
                          onClick={() => toggleAdminPerm(a, p.key)}
                          className={`flex items-center justify-between border px-2.5 py-1.5 text-xs ${
                            a.permissions?.[p.key]
                              ? 'border-[#D8CBB8] text-[#F7F6F3]'
                              : 'border-[#2E2C28] text-[#7D7970]'
                          }`}
                        >
                          <span>{p.label}</span>
                          {a.permissions?.[p.key] && <Check className="h-3.5 w-3.5 text-[#D8CBB8]" />}
                        </button>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === 'branches' && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 border border-[#2E2C28] bg-[#1C1A17] p-5">
              <div>
                <h2 className="text-sm font-semibold text-[#D8CBB8]">التحكم الحصري بعدد الفروع وحساباتها (صلاحية المبرمج فقط)</h2>
                <p className="mt-1 text-xs text-[#A39E93]">
                  الفروع المستخدمة حالياً: <span className="font-mono font-semibold text-white">{branches.length}</span> من أصل{' '}
                  <span className="font-mono font-semibold text-white">{Math.max(1, Number(sDraft.maxBranches ?? settings.maxBranches ?? 20))}</span>
                </p>
              </div>
              <div className="flex items-center gap-2">
                <label className="text-xs text-[#C4BFB5]">الحد الأقصى:</label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={numInputValue(sDraft.maxBranches ?? settings.maxBranches ?? 20)}
                  onChange={(e) =>
                    updateSDraft((d) => ({
                      ...d,
                      maxBranches: Math.max(1, Math.min(500, Math.round(parseNumInput(e.target.value) || 1))),
                    }))
                  }
                  className="w-24 border border-[#3E3B35] bg-[#141311] px-3 py-1.5 font-mono text-sm text-white"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const nextMax = Math.max(1, Math.min(500, Math.round(Number(sDraft.maxBranches ?? settings.maxBranches ?? 20) || 20)));
                    await updateDoc(doc(db, 'systemSettings', 'global'), {
                      maxBranches: nextMax,
                      updatedAt: serverTimestamp(),
                    });
                    setSettingsDirty(false);
                    setNotice(`تم تحديث الحد الأقصى لعدد الفروع إلى ${nextMax}.`);
                  }}
                  className="bg-[#F7F6F3] px-4 py-1.5 text-xs font-medium text-[#171717] hover:bg-white"
                >
                  حفظ الحد
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            <div className="space-y-6 lg:col-span-5">
              <form onSubmit={handleCreateBranch} className="space-y-3 border border-[#2E2C28] bg-[#1C1A17] p-6">
                <h2 className="text-base font-semibold">إنشاء رابط فرع مستقل</h2>
                <input
                  required
                  placeholder="الرابط الفرعي (مثال: ahmed)"
                  value={branchSlug}
                  onChange={(e) => setBranchSlug(e.target.value)}
                  dir="ltr"
                  className="w-full border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white"
                />
                <input
                  required
                  placeholder="اسم الفرع (مثال: فرع الكرادة - أحمد)"
                  value={branchName}
                  onChange={(e) => setBranchName(e.target.value)}
                  className="w-full border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white"
                />
                <input
                  required
                  placeholder="اسم صاحب الفرع / المندوب"
                  value={branchOwnerName}
                  onChange={(e) => setBranchOwnerName(e.target.value)}
                  className="w-full border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white"
                />
                <div className="grid grid-cols-2 gap-3">
                  <input
                    placeholder="المدينة / المحافظة"
                    value={branchCity}
                    onChange={(e) => setBranchCity(e.target.value)}
                    className="border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white"
                  />
                  <input
                    placeholder="رقم الهاتف"
                    value={branchPhone}
                    onChange={(e) => setBranchPhone(e.target.value)}
                    dir="ltr"
                    className="border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white"
                  />
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-xs text-[#D8D4CC]">
                  <input
                    type="checkbox"
                    checked={branchAllowPriceToggle}
                    onChange={(e) => setBranchAllowPriceToggle(e.target.checked)}
                  />
                  السماح لصاحب الفرع بإظهار/إخفاء الأسعار وتعديل أسعار فرعه
                </label>
                <button type="submit" className="w-full bg-[#F7F6F3] py-2.5 text-sm font-medium text-[#171717]">
                  إنشاء الفرع
                </button>
              </form>

              <form onSubmit={handleCreateBranchUser} className="space-y-3 border border-[#2E2C28] bg-[#1C1A17] p-6">
                <h2 className="text-base font-semibold">دعوة صاحب فرع (تفعيل فوري دون UID)</h2>
                <p className="text-[11px] leading-relaxed text-[#A39E93]">
                  أدخل بريد صاحب الفرع واختر فرعه فقط. بمجرد دخوله بالبريد وكلمة المرور عبر <span className="font-mono" dir="ltr">/branch-portal</span> يُربط تلقائياً.
                </p>
                <input
                  required
                  type="email"
                  placeholder="البريد الإلكتروني"
                  value={buEmail}
                  onChange={(e) => setBuEmail(e.target.value)}
                  dir="ltr"
                  className="w-full border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white"
                />
                <input
                  required
                  placeholder="اسم صاحب الفرع"
                  value={buName}
                  onChange={(e) => setBuName(e.target.value)}
                  className="w-full border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white"
                />
                <select
                  value={buBranchId}
                  onChange={(e) => setBuBranchId(e.target.value)}
                  className="w-full border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white"
                >
                  {branches.map((b) => (
                    <option key={b.slug} value={b.slug}>
                      {b.name} ({b.slug})
                    </option>
                  ))}
                </select>
                <button type="submit" className="w-full border border-[#D8CBB8] py-2.5 text-sm font-medium text-[#F7F6F3] hover:bg-[#2A2824]">
                  تفعيل دعوة صاحب الفرع
                </button>
                <button
                  type="button"
                  onClick={() => copyPortalLink('/branch-portal', 'بوابة أصحاب الفروع')}
                  className="flex w-full items-center justify-center gap-1.5 border border-[#3E3B35] py-2 text-xs text-[#C4BFB5] hover:bg-[#2A2824]"
                >
                  <Copy className="h-3.5 w-3.5" />
                  نسخ رابط بوابة الفروع (/branch-portal)
                </button>
              </form>
            </div>

            <div className="space-y-4 lg:col-span-7">
              <h2 className="text-base font-semibold">الفروع المسجلة ({branches.length})</h2>
              <div className="space-y-3">
                {branches.map((b) => {
                  const fullUrl = buildAppUrl(`/branch/${b.slug}`);
                  const bOrders = allOrders.filter((o) => o.branchId === b.slug);
                  const confirmedCount = bOrders.filter((o) =>
                    ['approved', 'confirmed', 'preparing', 'ready', 'shipped'].includes(o.status)
                  ).length;
                  const deliveredCount = bOrders.filter((o) => o.status === 'delivered').length;
                  const rejectedCount = bOrders.filter((o) => ['rejected', 'cancelled'].includes(o.status)).length;
                  const allowCount = b.assignedProductIds?.length || 0;

                  return (
                    <div key={b.slug} className="border border-[#2E2C28] bg-[#1C1A17] p-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <p className="font-semibold text-white">
                            {b.name} <span className="text-xs text-[#A39E93]">· {b.ownerName}</span>
                          </p>
                          <p className="mt-1 font-mono text-xs text-[#D8CBB8]" dir="ltr">
                            {fullUrl}
                          </p>
                          <p className="mt-1.5 text-[11px] text-[#A39E93]">
                            المنتجات المعروضة: {allowCount === 0 ? 'جميع المنتجات المنشورة' : `${allowCount} منتج محدد`} ·{' '}
                            {b.hideAllPrices ? 'الأسعار مخفية' : 'الأسعار ظاهرة'} ·{' '}
                            {b.allowBranchPriceToggle === true ? 'مسموح لصاحب الفرع بالتحكم بالأسعار' : 'التحكم بالأسعار للإدارة فقط'}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => toggleBranchPricePermission(b)}
                            className={`border px-3 py-1.5 text-xs ${
                              b.allowBranchPriceToggle === true
                                ? 'border-emerald-700 bg-emerald-950/60 text-emerald-200'
                                : 'border-[#3E3B35] text-[#C4BFB5] hover:bg-[#2A2824]'
                            }`}
                          >
                            {b.allowBranchPriceToggle === true ? 'سحب صلاحية الأسعار' : 'منح صلاحية الأسعار'}
                          </button>
                          <button
                            type="button"
                            onClick={() => editingBranch?.slug === b.slug ? setEditingBranch(null) : openEditBranch(b)}
                            className="border border-[#D8CBB8] px-3 py-1.5 text-xs text-[#F7F6F3] hover:bg-[#2A2824]"
                          >
                            تعديل والمنتجات
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedQrBranch(selectedQrBranch?.slug === b.slug ? null : b)}
                            className="flex items-center gap-1 border border-[#3E3B35] px-3 py-1.5 text-xs hover:bg-[#2A2824]"
                          >
                            <QrCode className="h-3.5 w-3.5" />
                            QR Code
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleBranchActive(b)}
                            className={`px-3 py-1.5 text-xs ${
                              b.isActive ? 'bg-red-900/50 text-red-200' : 'bg-emerald-900/50 text-emerald-200'
                            }`}
                          >
                            {b.isActive ? 'تعطيل' : 'تفعيل'}
                          </button>
                        </div>
                      </div>

                      <div className="mt-3 grid grid-cols-2 gap-2 border-t border-[#2E2C28] pt-3 text-center text-[11px] sm:grid-cols-5">
                        <div className="bg-[#141311] p-2">
                          <p className="text-[#8E8A82]">الزيارات</p>
                          <p className="font-mono font-semibold tabular-nums text-white">{branchVisits[b.slug] || 0}</p>
                        </div>
                        <div className="bg-[#141311] p-2">
                          <p className="text-[#8E8A82]">الطلبات</p>
                          <p className="font-mono font-semibold tabular-nums text-white">{bOrders.length}</p>
                        </div>
                        <div className="bg-[#141311] p-2">
                          <p className="text-[#8E8A82]">مؤكد</p>
                          <p className="font-mono font-semibold tabular-nums text-[#D8CBB8]">{confirmedCount}</p>
                        </div>
                        <div className="bg-[#141311] p-2">
                          <p className="text-[#8E8A82]">مكتمل</p>
                          <p className="font-mono font-semibold tabular-nums text-emerald-300">{deliveredCount}</p>
                        </div>
                        <div className="bg-[#141311] p-2">
                          <p className="text-[#8E8A82]">مرفوض</p>
                          <p className="font-mono font-semibold tabular-nums text-red-300">{rejectedCount}</p>
                        </div>
                      </div>

                      {editingBranch?.slug === b.slug && (
                        <form onSubmit={handleSaveBranchEdit} className="mt-4 space-y-3 border-t border-[#3E3B35] pt-4">
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <input required placeholder="اسم الفرع" value={editBranchName} onChange={(e) => setEditBranchName(e.target.value)} className="border border-[#3E3B35] bg-[#141311] px-3 py-2 text-xs text-white" />
                            <input required placeholder="صاحب الفرع" value={editBranchOwner} onChange={(e) => setEditBranchOwner(e.target.value)} className="border border-[#3E3B35] bg-[#141311] px-3 py-2 text-xs text-white" />
                            <input placeholder="المدينة" value={editBranchCity} onChange={(e) => setEditBranchCity(e.target.value)} className="border border-[#3E3B35] bg-[#141311] px-3 py-2 text-xs text-white" />
                            <input placeholder="الهاتف" value={editBranchPhone} onChange={(e) => setEditBranchPhone(e.target.value)} dir="ltr" className="border border-[#3E3B35] bg-[#141311] px-3 py-2 text-xs text-white" />
                            <input placeholder="العنوان" value={editBranchAddress} onChange={(e) => setEditBranchAddress(e.target.value)} className="border border-[#3E3B35] bg-[#141311] px-3 py-2 text-xs text-white" />
                            <input placeholder="رابط الخريطة URL" value={editBranchMapUrl} onChange={(e) => setEditBranchMapUrl(e.target.value)} dir="ltr" className="border border-[#3E3B35] bg-[#141311] px-3 py-2 text-xs text-white" />
                          </div>
                          <label className="flex cursor-pointer items-center gap-2 text-xs text-[#D8D4CC]">
                            <input
                              type="checkbox"
                              checked={editBranchAllowPriceToggle}
                              onChange={(e) => setEditBranchAllowPriceToggle(e.target.checked)}
                            />
                            السماح لصاحب الفرع بإظهار/إخفاء الأسعار وتعديل أسعار فرعه من بوابته
                          </label>
                          <div className="border border-[#2E2C28] bg-[#141311] p-3">
                            <div className="mb-2 flex items-center justify-between">
                              <p className="text-xs font-medium text-[#D8CBB8]">
                                المنتجات المسموح بعرضها في هذا الفرع (اتركها فارغة لعرض الكل):
                              </p>
                              <button
                                type="button"
                                onClick={() => setEditBranchAllowedIds([])}
                                className="text-[11px] text-[#A39E93] underline"
                              >
                                عرض جميع المنتجات
                              </button>
                            </div>
                            <div className="grid max-h-48 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
                              {products.map((p) => {
                                const checked = editBranchAllowedIds.includes(p.id);
                                return (
                                  <label key={p.id} className="flex items-center gap-2 text-[11px] text-[#D8D4CC]">
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() =>
                                        setEditBranchAllowedIds((prev) =>
                                          checked ? prev.filter((id) => id !== p.id) : [...prev, p.id]
                                        )
                                      }
                                    />
                                    <span className="truncate">{p.name} ({p.dimensions})</span>
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                          <div className="flex gap-2">
                            <button type="submit" className="bg-[#F7F6F3] px-5 py-2 text-xs font-medium text-[#171717]">
                              حفظ التعديلات
                            </button>
                            <button type="button" onClick={() => setEditingBranch(null)} className="border border-[#3E3B35] px-4 py-2 text-xs text-[#C4BFB5]">
                              إلغاء
                            </button>
                          </div>
                        </form>
                      )}

                      {selectedQrBranch?.slug === b.slug && (
                        <div className="mt-4 flex justify-center">
                          <BranchQrCard branchName={b.name} url={fullUrl} />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <h3 className="pt-4 text-sm font-semibold text-[#D8CBB8]">حسابات أصحاب الفروع النشطين ({branchUsers.length})</h3>
              <div className="divide-y divide-[#2E2C28] border border-[#2E2C28] bg-[#1C1A17]">
                {branchUsers.map((bu) => (
                  <div key={bu.uid} className="flex items-center justify-between px-4 py-3 text-xs">
                    <div>
                      <span className="font-medium text-white">{bu.displayName}</span>
                      <span className="mr-2 font-mono text-[#A39E93]" dir="ltr">
                        {bu.email}
                      </span>
                    </div>
                    <span className="font-mono text-[#D8CBB8]">{bu.branchId}</span>
                  </div>
                ))}
                {branchUsers.length === 0 && (
                  <p className="p-4 text-xs text-[#A39E93]">لا يوجد مشغلو فروع مرتبطون بعد.</p>
                )}
              </div>

              {pendingInvites.filter((i) => i.targetRole === 'branch_user').length > 0 && (
                <div className="space-y-2 border border-[#2E2C28] bg-[#1C1A17] p-4">
                  <h4 className="text-xs font-semibold text-[#D8CBB8]">دعوات فروع بانتظار أول دخول:</h4>
                  {pendingInvites
                    .filter((i) => i.targetRole === 'branch_user')
                    .map((inv) => (
                      <div key={inv.id} className="flex items-center justify-between border border-[#2E2C28] bg-[#141311] px-3 py-2 text-xs">
                        <div>
                          <span className="font-medium text-white">{inv.displayName}</span>
                          <span className="mr-2 font-mono text-[#A39E93]" dir="ltr">{inv.email}</span>
                          <span className="mr-2 font-mono text-[#D8CBB8]">({inv.branchId})</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteInvite(inv)}
                          className="text-red-300 hover:text-red-200"
                          title="إلغاء الدعوة"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                </div>
              )}
            </div>
          </div>
          </div>
        )}

        {tab === 'pricing' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-4 border border-[#2E2C28] bg-[#1C1A17] p-4">
              <label className="text-xs font-medium text-[#D8CBB8]">اختر الفرع لضبط أسعاره وإظهارها:</label>
              <select
                value={pricingBranchId}
                onChange={(e) => setPricingBranchId(e.target.value)}
                className="border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white"
              >
                {branches.map((b) => (
                  <option key={b.slug} value={b.slug}>
                    {b.name} ({b.slug}) — {b.hideAllPrices ? 'الأسعار مخفية' : 'الأسعار ظاهرة'}
                  </option>
                ))}
              </select>
              <p className="text-xs text-[#A39E93]">
                المنتجات مشتركة تلقائياً من الكتالوج الرئيسي. عدّل أسعار كل فرع فقط وفعّل إظهارها عند الحاجة.
              </p>
            </div>

            {branches.length === 0 ? (
              <p className="p-6 text-xs text-[#A39E93]">أنشئ فرعاً أولاً لتحديد أسعار خاصة به.</p>
            ) : (
              (() => {
                const selectedBranch = branches.find((b) => b.slug === pricingBranchId) || branches[0];
                return (
                  <BranchPricingEditor
                    branch={selectedBranch}
                    products={products}
                    branchPricingMap={branchPricing}
                    currency={settings.currency}
                    actorRole="root_owner"
                    dark
                    onSaved={loadVaultData}
                    onNotify={setNotice}
                  />
                );
              })()
            )}
          </div>
        )}

        {tab === 'settings' && (
          <form onSubmit={handleVaultSaveSettings} className="max-w-5xl space-y-6">
            <div className="space-y-4 border border-[#2E2C28] bg-[#1C1A17] p-6">
              <div>
                <h2 className="text-lg font-semibold text-white">إعدادات المتجر الرئيسية (حصراً للمبرمج)</h2>
                <p className="mt-1 text-xs text-[#A39E93]">
                  تُطبّق جميع المفاتيح فوراً على المتجر بدون إعادة تحميل. المديرون العاديون يرون فقط أجور التوصيل وتنبيه المخزون وتذييل الفاتورة والوصف والسياسات.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {[
                  { key: 'showMainStorePrices' as const, label: 'إظهار الأسعار في المتجر الرئيسي', value: settings.showMainStorePrices },
                  { key: 'showProducts' as const, label: 'إظهار المنتجات', value: settings.showProducts },
                  { key: 'ordersEnabled' as const, label: 'استقبال الطلبات', value: settings.ordersEnabled },
                  { key: 'adsEnabled' as const, label: 'عرض الإعلانات', value: settings.adsEnabled !== false },
                  { key: 'allowWhatsAppWhenPricesShown' as const, label: 'زر واتساب بجانب السلة', value: settings.allowWhatsAppWhenPricesShown !== false },
                ].map((sw) => (
                  <button
                    key={sw.key}
                    type="button"
                    disabled={toggleBusy === sw.key}
                    onClick={() => void handleVaultInstantToggle(sw.key, !sw.value, sw.label)}
                    className={`flex items-center justify-between border px-4 py-3 text-xs font-medium transition ${
                      sw.value
                        ? 'border-emerald-700 bg-emerald-950/50 text-emerald-100'
                        : 'border-[#3E3B35] bg-[#141311] text-[#A39E93]'
                    }`}
                  >
                    <span>{sw.label}</span>
                    <span>{sw.value ? 'مفعّل' : 'موقوف'}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 border border-[#2E2C28] bg-[#1C1A17] p-6 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <h3 className="text-sm font-semibold text-[#D8CBB8]">الهوية والواجهة الرئيسية (Hero)</h3>
              </div>
              <input placeholder="اسم المعرض" value={sDraft.storeName} onChange={(e) => updateSDraft((d) => ({ ...d, storeName: e.target.value }))} className="border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white" />
              <input placeholder="الشعار الفرعي (Tagline)" value={sDraft.storeTagline || ''} onChange={(e) => updateSDraft((d) => ({ ...d, storeTagline: e.target.value }))} className="border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white" />
              <input placeholder="العنوان الرئيسي للواجهة" value={sDraft.heroTitle || ''} onChange={(e) => updateSDraft((d) => ({ ...d, heroTitle: e.target.value }))} className="border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white" />
              <input placeholder="نص الزر الرئيسي (CTA)" value={sDraft.heroCtaText || ''} onChange={(e) => updateSDraft((d) => ({ ...d, heroCtaText: e.target.value }))} className="border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white" />
              <input placeholder="الوصف أسفل العنوان الرئيسي" value={sDraft.heroSubtitle || ''} onChange={(e) => updateSDraft((d) => ({ ...d, heroSubtitle: e.target.value }))} className="border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white sm:col-span-2" />
              <input placeholder="رابط صورة الواجهة (URL)" dir="ltr" value={sDraft.heroImageUrl || ''} onChange={(e) => updateSDraft((d) => ({ ...d, heroImageUrl: e.target.value }))} className="border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white" />
              <input placeholder="رابط الشعار (Logo URL)" dir="ltr" value={sDraft.logoUrl || ''} onChange={(e) => updateSDraft((d) => ({ ...d, logoUrl: e.target.value }))} className="border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white" />
              <input placeholder="رقم واتساب" dir="ltr" value={sDraft.whatsappNumber} onChange={(e) => updateSDraft((d) => ({ ...d, whatsappNumber: e.target.value }))} className="border border-[#3E3B35] bg-[#141311] px-3 py-2 font-mono text-sm text-white" />
              <input placeholder="رقم الهاتف" dir="ltr" value={sDraft.phone || ''} onChange={(e) => updateSDraft((d) => ({ ...d, phone: e.target.value }))} className="border border-[#3E3B35] bg-[#141311] px-3 py-2 font-mono text-sm text-white" />
              <input placeholder="العنوان" value={sDraft.address || ''} onChange={(e) => updateSDraft((d) => ({ ...d, address: e.target.value }))} className="border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white" />
              <input placeholder="أوقات العمل" value={sDraft.workingHours || ''} onChange={(e) => updateSDraft((d) => ({ ...d, workingHours: e.target.value }))} className="border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white" />
              <select value={sDraft.currency || 'IQD'} onChange={(e) => updateSDraft((d) => ({ ...d, currency: e.target.value }))} className="border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white">
                <option value="IQD">دينار عراقي (IQD)</option>
                <option value="USD">دولار أمريكي (USD)</option>
              </select>
              <div className="flex items-center gap-2">
                <input type="color" value={sanitizeHexColor(sDraft.accentColor, '#1E1D1B')} onChange={(e) => updateSDraft((d) => ({ ...d, accentColor: e.target.value }))} className="h-9 w-12 bg-transparent" />
                <input dir="ltr" value={sDraft.accentColor || '#1E1D1B'} onChange={(e) => updateSDraft((d) => ({ ...d, accentColor: e.target.value }))} className="flex-1 border border-[#3E3B35] bg-[#141311] px-3 py-2 font-mono text-xs text-white" />
              </div>
              <input placeholder="رابط الخريطة (Google Maps)" dir="ltr" value={sDraft.mapUrl || ''} onChange={(e) => updateSDraft((d) => ({ ...d, mapUrl: e.target.value }))} className="border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white sm:col-span-2" />
              <input placeholder="إنستغرام (URL)" dir="ltr" value={sDraft.instagramUrl || ''} onChange={(e) => updateSDraft((d) => ({ ...d, instagramUrl: e.target.value }))} className="border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white" />
              <input placeholder="فيسبوك (URL)" dir="ltr" value={sDraft.facebookUrl || ''} onChange={(e) => updateSDraft((d) => ({ ...d, facebookUrl: e.target.value }))} className="border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white" />
              <input type="number" min={0} placeholder="أجور التوصيل (IQD)" value={numInputValue(sDraft.deliveryFee ?? 0)} onChange={(e) => updateSDraft((d) => ({ ...d, deliveryFee: Math.max(0, parseNumInput(e.target.value)) }))} className="border border-[#3E3B35] bg-[#141311] px-3 py-2 font-mono text-sm text-white" />
              <input type="number" min={0} placeholder="تنبيه المخزون المنخفض (كارتون)" value={numInputValue(sDraft.lowStockThreshold ?? 0)} onChange={(e) => updateSDraft((d) => ({ ...d, lowStockThreshold: Math.max(0, Math.round(parseNumInput(e.target.value))) }))} className="border border-[#3E3B35] bg-[#141311] px-3 py-2 font-mono text-sm text-white" />
              <input placeholder="ملاحظة تذييل الفاتورة المطبوعة" value={sDraft.invoiceFooterNote || ''} onChange={(e) => updateSDraft((d) => ({ ...d, invoiceFooterNote: e.target.value }))} className="border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white sm:col-span-2" />
              <textarea rows={2} placeholder="وصف المعرض" value={sDraft.description || ''} onChange={(e) => updateSDraft((d) => ({ ...d, description: e.target.value }))} className="border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white sm:col-span-2" />
              <textarea rows={2} placeholder="سياسة التوصيل" value={sDraft.deliveryPolicy || ''} onChange={(e) => updateSDraft((d) => ({ ...d, deliveryPolicy: e.target.value }))} className="border border-[#3E3B35] bg-[#141311] px-3 py-2 text-xs text-white" />
              <textarea rows={2} placeholder="سياسة الاستبدال" value={sDraft.exchangePolicy || ''} onChange={(e) => updateSDraft((d) => ({ ...d, exchangePolicy: e.target.value }))} className="border border-[#3E3B35] bg-[#141311] px-3 py-2 text-xs text-white" />
              <textarea rows={2} placeholder="سياسة الإرجاع" value={sDraft.returnPolicy || ''} onChange={(e) => updateSDraft((d) => ({ ...d, returnPolicy: e.target.value }))} className="border border-[#3E3B35] bg-[#141311] px-3 py-2 text-xs text-white sm:col-span-2" />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button type="submit" className="bg-[#F7F6F3] px-8 py-3 text-sm font-medium text-[#171717] hover:bg-white">
                حفظ جميع إعدادات المتجر الرئيسية
              </button>
              <button
                type="button"
                disabled={cacheBusy}
                onClick={async () => {
                  setCacheBusy(true);
                  try {
                    const res = await rebuildAllCaches();
                    setNotice(
                      `تم بناء الكاش المضغوط بالكامل: ${res.productsCount} منتج (${res.publicKb} KB)، ${res.mainPricesCount} سعر (${res.mainPricesKb} KB)، و${res.branchesUpdated} واجهة مبيعات.`
                    );
                  } catch (err) {
                    setNotice(err instanceof Error ? err.message : 'تعذر بناء الكاش.');
                  } finally {
                    setCacheBusy(false);
                  }
                }}
                className="border border-emerald-700 bg-emerald-950/60 px-6 py-3 text-xs font-semibold text-emerald-100 hover:bg-emerald-900/70 disabled:opacity-50"
              >
                {cacheBusy ? 'جارٍ ضغط وبناء الكاش...' : 'تحديث وتسريع الكاش (تقليل القراءات)'}
              </button>
            </div>
          </form>
        )}

        {tab === 'setup' && (
          <div className="grid max-w-4xl grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="space-y-5 border border-[#2E2C28] bg-[#1C1A17] p-6">
              <h2 className="text-lg font-semibold">تهيئة بيانات المعرض الأساسية</h2>
              <p className="text-xs leading-relaxed text-[#A39E93]">
                يقوم هذا الزر بإنشاء الإعدادات الافتراضية (مع رقم واتساب 07737734961)، والمستودع الرئيسي، و4 أقسام رئيسية، و5 منتجات بورسلان عالية الجودة مع صورها والأرصدة الافتتاحية في Firestore.
              </p>
              <button
                type="button"
                onClick={handleInitCatalog}
                className="flex w-full items-center justify-center gap-2 bg-[#F7F6F3] px-6 py-3 text-sm font-medium text-[#171717] hover:bg-white"
              >
                <RefreshCw className="h-4 w-4" />
                تهيئة الكتالوج والمستودع الرئيسي الآن
              </button>
              <p className="border-t border-[#2E2C28] pt-4 text-[11px] text-[#8E8A82]">
                معرّف المبرمج النشط: <span className="font-mono text-[#D8D4CC]" dir="ltr">{auth.currentUser?.uid}</span>
              </p>
            </div>

            <form onSubmit={handleRotatePasscode} className="space-y-4 border border-[#2E2C28] bg-[#1C1A17] p-6">
              <h2 className="text-lg font-semibold">تغيير رمز الدخول الخاص وكلمة المرور</h2>
              {vaultStatus?.envConfigured ? (
                <p className="border border-amber-700/60 bg-amber-950/30 p-3 text-xs leading-relaxed text-amber-100">
                  رمز الدخول الخاص مُدار حالياً عبر متغير البيئة <span className="font-mono" dir="ltr">ROOT_OWNER_ACCESS_CODE</span> في إعدادات Secrets بالمنصة. لتغييره، حدّث القيمة هناك ثم أعد تشغيل الخادم.
                </p>
              ) : (
                <>
                  <p className="text-xs leading-relaxed text-[#A39E93]">
                    يُحفظ الرمز مشفّراً بخوارزمية <span className="font-mono" dir="ltr">scrypt</span> مباشرةً داخل قاعدة البيانات بشكل دائم ولا يحتاج إلى أي متغيرات بيئة.
                  </p>
                  <input
                    type="password"
                    required
                    autoComplete="current-password"
                    placeholder="رمز الدخول الحالي"
                    value={curPasscode}
                    onChange={(e) => setCurPasscode(e.target.value)}
                    className="w-full border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white focus:border-[#D8CBB8] focus:outline-none"
                  />
                  <input
                    type="password"
                    required
                    minLength={6}
                    autoComplete="new-password"
                    placeholder="رمز الدخول الجديد (6 أحرف فأكثر)"
                    value={newPasscode}
                    onChange={(e) => setNewPasscode(e.target.value)}
                    className="w-full border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white focus:border-[#D8CBB8] focus:outline-none"
                  />
                  <input
                    type="password"
                    required
                    minLength={6}
                    autoComplete="new-password"
                    placeholder="تأكيد الرمز الجديد"
                    value={confirmNewPasscode}
                    onChange={(e) => setConfirmNewPasscode(e.target.value)}
                    className="w-full border border-[#3E3B35] bg-[#141311] px-3 py-2 text-sm text-white focus:border-[#D8CBB8] focus:outline-none"
                  />
                  {codeFeedback && (
                    <p
                      className={`border p-2.5 text-xs ${
                        codeFeedback.type === 'ok'
                          ? 'border-emerald-800/60 bg-emerald-950/30 text-emerald-200'
                          : 'border-red-900/50 bg-red-950/40 text-red-200'
                      }`}
                    >
                      {codeFeedback.text}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={changingCode}
                    className="w-full border border-[#D8CBB8] py-2.5 text-sm font-medium text-[#F7F6F3] hover:bg-[#2A2824] disabled:opacity-50"
                  >
                    {changingCode ? 'جارٍ التحديث...' : 'حفظ رمز الدخول الجديد'}
                  </button>
                </>
              )}

              <div className="space-y-2 border-t border-[#2E2C28] pt-4">
                <p className="text-xs font-medium text-[#D8D4CC]">كلمة مرور حساب المبرمج ({user?.email || ROOT_OWNER_EMAIL})</p>
                {resetFeedback && (
                  <p
                    className={`border p-2.5 text-xs ${
                      resetFeedback.type === 'ok'
                        ? 'border-emerald-800/60 bg-emerald-950/30 text-emerald-200'
                        : 'border-red-900/50 bg-red-950/40 text-red-200'
                    }`}
                  >
                    {resetFeedback.text}
                  </p>
                )}
                <button
                  type="button"
                  disabled={resetBusy}
                  onClick={() => void handleSendOwnerPasswordReset(user?.email || ROOT_OWNER_EMAIL)}
                  className="w-full border border-[#3E3B35] py-2 text-xs text-[#D8D4CC] transition hover:bg-[#2A2824] hover:text-white disabled:opacity-50"
                >
                  {resetBusy ? 'جارٍ الإرسال...' : 'إرسال رابط تغيير كلمة مرور الحساب إلى البريد'}
                </button>
              </div>
            </form>
          </div>
        )}
      </main>
    </div>
  );
}
