import React, { useEffect, useMemo, useState } from 'react';
import { deleteApp, initializeApp } from 'firebase/app';
import { createUserWithEmailAndPassword, getAuth, signOut as fbSignOut, updateProfile } from 'firebase/auth';
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { Copy, Edit3, KeyRound, QrCode, Search, Trash2, ChevronDown, ChevronUp } from 'lucide-react';
import firebaseConfig from '../../../firebase-applet-config.json';
import { db, writeAuditLog } from '../../firebase';
import {
  rebuildAllCaches,
  schedulePublicCatalogRebuild,
} from '../../services/catalogCacheService';
import type {
  AdPlacement,
  AdvertisementRecord,
  AuditLogRecord,
  BranchCustomLink,
  BranchPricingRecord,
  BranchRecord,
  CustomerRecord,
  DiscountRecord,
  OrderRecord,
  ProductPricingRecord,
  ProductRecord,
  SystemSettingsRecord,
} from '../../types/commerce';
import {
  buildAppUrl,
  formatDateTime,
  formatIQD,
  numInputValue,
  ORDER_STATUS_LABELS,
  parseNumInput,
  sanitizeDocId,
  sanitizeHexColor,
  sanitizeImageUrl,
} from '../../utils/ceramic';
import { BranchQrCard } from '../common/CodeWidgets';
import { SafeImage } from '../common/SafeImage';
import { BranchPricingEditor } from '../common/BranchPricingEditor';
import { GovernorateDeliveryEditor } from '../common/GovernorateDeliveryEditor';

interface Props {
  activeSection: 'branches' | 'customers' | 'ads' | 'audit' | 'settings';
  settings: SystemSettingsRecord;
  branches: BranchRecord[];
  products: ProductRecord[];
  mainPricingMap?: Record<string, ProductPricingRecord>;
  branchPricingMap: Record<string, BranchPricingRecord>;
  orders: OrderRecord[];
  branchVisits: Record<string, number>;
  customers: CustomerRecord[];
  discounts: DiscountRecord[];
  ads: AdvertisementRecord[];
  auditLogs: AuditLogRecord[];
  actorRole: 'root_owner' | 'main_admin';
  actorUid: string;
  canManageBranches: boolean;
  canManageBranchPricing: boolean;
  canTogglePrices: boolean;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

const ACCENT_PRESETS = [
  { label: 'فحمي معماري', hex: '#1E1D1B' },
  { label: 'برونز داكن', hex: '#5C4B3B' },
  { label: 'زيتوني حجري', hex: '#3D483F' },
  { label: 'كحلي رخامي', hex: '#1E2D3B' },
  { label: 'طيني عميق', hex: '#6B3E31' },
];

const AD_PLACEMENT_LABELS: Record<AdPlacement, string> = {
  home_hero: 'الصفحة الرئيسية (Hero)',
  top_products: 'أعلى المنتجات',
  between_products: 'بين المنتجات',
  inside_categories: 'داخل الأقسام',
  footer_banner: 'أسفل الصفحة',
};

export function AdminOperationsTab({
  activeSection,
  settings,
  branches,
  products,
  mainPricingMap,
  branchPricingMap,
  orders,
  branchVisits,
  customers,
  discounts,
  ads,
  auditLogs,
  actorRole,
  actorUid,
  canManageBranches,
  canManageBranchPricing,
  canTogglePrices,
  onRefresh,
  onNotify,
}: Props) {
  const [custSearch, setCustSearch] = useState('');
  const [auditSearch, setAuditSearch] = useState('');
  const [qrBranch, setQrBranch] = useState<BranchRecord | null>(null);
  const [pricingBranchSlug, setPricingBranchSlug] = useState<string | null>(null);

  // Branch create / edit
  const [editingBranchSlug, setEditingBranchSlug] = useState<string | null>(null);
  const [bSlug, setBSlug] = useState('');
  const [bName, setBName] = useState('');
  const [bOwner, setBOwner] = useState('');
  const [bCity, setBCity] = useState('بغداد');
  const [bPhone, setBPhone] = useState('');
  const [bAddress, setBAddress] = useState('');
  const [bMapUrl, setBMapUrl] = useState('');
  const [bAllowPriceToggle, setBAllowPriceToggle] = useState(false);
  const [bDisplayLabel, setBDisplayLabel] = useState('واجهة مبيعات');
  const [bStorefrontTitle, setBStorefrontTitle] = useState('');
  const [bStorefrontSubtitle, setBStorefrontSubtitle] = useState('');
  const [bHeroImageUrl, setBHeroImageUrl] = useState('');
  const [bWorkingHours, setBWorkingHours] = useState('');
  const [bInstagramUrl, setBInstagramUrl] = useState('');
  const [bFacebookUrl, setBFacebookUrl] = useState('');
  const [bCustomLinks, setBCustomLinks] = useState<BranchCustomLink[]>([]);
  const [bDeliveryPolicy, setBDeliveryPolicy] = useState('');
  const [bExchangePolicy, setBExchangePolicy] = useState('');
  const [bReturnPolicy, setBReturnPolicy] = useState('');

  // Branch user account creation (authorized main_admin / root_owner)
  const [buBranchId, setBuBranchId] = useState('');
  const [buName, setBuName] = useState('');
  const [buEmail, setBuEmail] = useState('');
  const [buPassword, setBuPassword] = useState('');
  const [buBusy, setBuBusy] = useState(false);
  const [buError, setBuError] = useState('');
  const [createdBranchCreds, setCreatedBranchCreds] = useState<{
    branchId: string;
    email: string;
    password: string;
  } | null>(null);

  // Customer notes / expand orders (list is automatically derived from all orders)
  const [expandedCustomerId, setExpandedCustomerId] = useState<string | null>(null);
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});

  // Ad create / edit
  const [editingAdId, setEditingAdId] = useState<string | null>(null);
  const [adTitle, setAdTitle] = useState('');
  const [adDesc, setAdDesc] = useState('');
  const [adImg, setAdImg] = useState('');
  const [adLink, setAdLink] = useState('');
  const [adPlace, setAdPlace] = useState<AdPlacement>('top_products');
  const [adStartDate, setAdStartDate] = useState('');
  const [adEndDate, setAdEndDate] = useState('');
  const [adSortOrder, setAdSortOrder] = useState(0);
  const [adShowBranches, setAdShowBranches] = useState(true);

  // Discount create
  const [discCode, setDiscCode] = useState('');
  const [discType, setDiscType] = useState<'percent' | 'fixed'>('percent');
  const [discVal, setDiscVal] = useState(0);

  // Settings draft with dirty protection so live onSnapshot never wipes unsaved edits
  const [sDraft, setSDraft] = useState<SystemSettingsRecord>(settings);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [liveToggleBusy, setLiveToggleBusy] = useState<string | null>(null);
  const [cacheBusy, setCacheBusy] = useState(false);

  useEffect(() => {
    if (!settingsDirty) {
      setSDraft(settings);
    }
  }, [settings, settingsDirty]);

  const updateDraft = (updater: (d: SystemSettingsRecord) => SystemSettingsRecord) => {
    setSettingsDirty(true);
    setSDraft(updater);
  };

  const handleInstantToggle = async (
    key:
      | 'showMainStorePrices'
      | 'showProducts'
      | 'adsEnabled'
      | 'ordersEnabled'
      | 'allowWhatsAppWhenPricesShown',
    nextVal: boolean,
    label: string
  ) => {
    if (actorRole !== 'root_owner') {
      onNotify('تعديل إعدادات المتجر الرئيسية محصور بالمبرمج الأعلى فقط.');
      return;
    }
    setLiveToggleBusy(key);
    try {
      setSDraft((d) => ({ ...d, [key]: nextVal }));
      await setDoc(
        doc(db, 'systemSettings', 'global'),
        { [key]: nextVal, updatedAt: serverTimestamp() },
        { merge: true }
      );
      await writeAuditLog({
        actorRole,
        action: 'instant_toggle_setting',
        targetCollection: 'systemSettings',
        targetId: 'global',
        summary: `تغيير فوري لإعداد «${label}» إلى: ${nextVal ? 'مفعّل' : 'معطّل'}`,
        previousValue: `${key}=${String(settings[key])}`,
        newValue: `${key}=${String(nextVal)}`,
      });
      onNotify(`تم تحديث «${label}» فوراً بدون إعادة تحميل (${nextVal ? 'مفعّل' : 'معطّل'}).`);
    } catch (err) {
      setSDraft((d) => ({ ...d, [key]: settings[key] }));
      onNotify(err instanceof Error ? err.message : 'تعذر حفظ التغيير الفوري.');
    } finally {
      setLiveToggleBusy(null);
    }
  };

  // Auto-derive customers from ALL orders (pending, accepted, cancelled, rejected, delivered) + existing notes
  const derivedCustomers = useMemo<CustomerRecord[]>(() => {
    const byPhone = new Map<string, CustomerRecord>();

    for (const c of customers) {
      const digits = (c.phone || '').replace(/\D/g, '');
      const key = digits.length >= 6 ? digits : c.id;
      byPhone.set(key, {
        ...c,
        totalOrders: 0,
        totalSpent: 0,
      });
    }

    for (const o of orders) {
      const digits = (o.phone || '').replace(/\D/g, '');
      const key = digits.length >= 6 ? digits : `ord_${o.id}`;
      const existing = byPhone.get(key);
      const isCountedSpend = o.status !== 'rejected' && o.status !== 'cancelled';
      if (existing) {
        existing.totalOrders += 1;
        if (isCountedSpend) existing.totalSpent += Number(o.finalTotal || 0);
        if (!existing.name && o.customerName) existing.name = o.customerName;
        if (!existing.governorate && o.governorate) existing.governorate = o.governorate;
        if (!existing.address && o.address) existing.address = o.address;
      } else {
        byPhone.set(key, {
          id: digits.length >= 6 ? `cust_${digits}` : `cust_${o.id}`,
          customerCode: digits.length >= 6 ? `C-${digits.slice(-6)}` : o.orderNumber.slice(-6),
          name: o.customerName || 'عميل',
          phone: o.phone || '—',
          governorate: o.governorate || '—',
          address: [o.district, o.area, o.address].filter(Boolean).join(' - '),
          mapLocation: o.mapLocation || '',
          totalOrders: 1,
          totalSpent: isCountedSpend ? Number(o.finalTotal || 0) : 0,
          notes: '',
        });
      }
    }

    return Array.from(byPhone.values()).sort((a, b) => b.totalOrders - a.totalOrders);
  }, [customers, orders]);

  const filteredCustomers = useMemo(() => {
    const q = custSearch.trim().toLowerCase();
    if (!q) return derivedCustomers;
    return derivedCustomers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.governorate.toLowerCase().includes(q) ||
        (c.customerCode || '').toLowerCase().includes(q)
    );
  }, [derivedCustomers, custSearch]);

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    if (!q) return auditLogs;
    return auditLogs.filter(
      (l) =>
        l.actorEmail.toLowerCase().includes(q) ||
        l.action.toLowerCase().includes(q) ||
        l.targetCollection.toLowerCase().includes(q) ||
        l.targetId.toLowerCase().includes(q) ||
        l.summary.toLowerCase().includes(q)
    );
  }, [auditLogs, auditSearch]);

  const resetBranchForm = () => {
    setEditingBranchSlug(null);
    setBSlug('');
    setBName('');
    setBOwner('');
    setBCity('بغداد');
    setBPhone('');
    setBAddress('');
    setBMapUrl('');
    setBAllowPriceToggle(false);
    setBDisplayLabel('واجهة مبيعات');
    setBStorefrontTitle('');
    setBStorefrontSubtitle('');
    setBHeroImageUrl('');
    setBWorkingHours('');
    setBInstagramUrl('');
    setBFacebookUrl('');
    setBCustomLinks([]);
    setBDeliveryPolicy('');
    setBExchangePolicy('');
    setBReturnPolicy('');
  };

  const handleSaveBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageBranches) {
      onNotify('ليس لديك صلاحية إدارة الفروع. راجع المبرمج الأعلى.');
      return;
    }
    try {
      const cleanMap = sanitizeImageUrl(bMapUrl);
      if (bMapUrl.trim() && !cleanMap) {
        onNotify('رابط الخريطة غير صالح. استخدم رابط http/https مباشر.');
        return;
      }
      const cleanHero = sanitizeImageUrl(bHeroImageUrl);
      if (bHeroImageUrl.trim() && !cleanHero) {
        onNotify('رابط صورة واجهة المبيعات غير صالح. استخدم رابط http/https مباشر.');
        return;
      }
      const cleanIg = sanitizeImageUrl(bInstagramUrl);
      const cleanFb = sanitizeImageUrl(bFacebookUrl);
      const cleanCustomLinks = bCustomLinks
        .map((lnk) => ({ label: lnk.label.trim().slice(0, 60), url: sanitizeImageUrl(lnk.url) }))
        .filter((lnk) => lnk.label && lnk.url)
        .slice(0, 8);

      const brandingFields = {
        displayLabel: bDisplayLabel.trim().slice(0, 60) || 'واجهة مبيعات',
        storefrontTitle: bStorefrontTitle.trim().slice(0, 120),
        storefrontSubtitle: bStorefrontSubtitle.trim().slice(0, 320),
        heroImageUrl: cleanHero,
        workingHours: bWorkingHours.trim().slice(0, 160),
        instagramUrl: cleanIg,
        facebookUrl: cleanFb,
        customLinks: cleanCustomLinks,
        deliveryPolicy: bDeliveryPolicy.trim().slice(0, 600),
        exchangePolicy: bExchangePolicy.trim().slice(0, 600),
        returnPolicy: bReturnPolicy.trim().slice(0, 600),
      };

      if (editingBranchSlug) {
        await updateDoc(doc(db, 'branches', editingBranchSlug), {
          name: bName.trim(),
          ownerName: bOwner.trim(),
          city: bCity.trim(),
          phone: bPhone.trim(),
          address: bAddress.trim(),
          mapUrl: cleanMap,
          allowBranchPriceToggle: bAllowPriceToggle,
          ...brandingFields,
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog({
          actorRole,
          action: 'update_branch',
          targetCollection: 'branches',
          targetId: editingBranchSlug,
          summary: `تعديل بيانات ${brandingFields.displayLabel}: ${bName}`,
        });
        onNotify(`تم تحديث بيانات ${brandingFields.displayLabel} /branch/${editingBranchSlug}`);
      } else {
        if (!canManageBranches) {
          onNotify('ليس لديك صلاحية إنشاء الفروع. راجع المبرمج الأعلى.');
          return;
        }
        const maxAllowed = Math.max(1, Number(settings.maxBranches ?? 20));
        if (branches.length >= maxAllowed) {
          onNotify(`تم الوصول للحد الأقصى للفروع (${maxAllowed}). عدّل الحد من بوابة المبرمج.`);
          return;
        }
        const slug = sanitizeDocId(bSlug, 'branch');
        await setDoc(doc(db, 'branches', slug), {
          slug,
          name: bName.trim(),
          ownerName: bOwner.trim(),
          city: bCity.trim(),
          phone: bPhone.trim(),
          address: bAddress.trim(),
          mapUrl: cleanMap,
          ...brandingFields,
          isActive: true,
          hideAllPrices: true,
          allowBranchPriceToggle: bAllowPriceToggle,
          assignedProductIds: [],
          createdBy: actorUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog({
          actorRole,
          action: 'create_branch',
          targetCollection: 'branches',
          targetId: slug,
          summary: `إنشاء ${brandingFields.displayLabel}: ${bName}`,
        });
        onNotify(`تم إنشاء ${brandingFields.displayLabel}: /branch/${slug}`);
      }
      resetBranchForm();
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'فشل حفظ بيانات الواجهة.');
    }
  };

  const handleToggleBranch = async (b: BranchRecord) => {
    if (!canManageBranches) {
      onNotify('ليس لديك صلاحية تعديل حالة الفروع.');
      return;
    }
    await updateDoc(doc(db, 'branches', b.slug), {
      isActive: !b.isActive,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      actorRole,
      action: b.isActive ? 'disable_branch' : 'enable_branch',
      targetCollection: 'branches',
      targetId: b.slug,
      summary: `${b.isActive ? 'تعطيل' : 'تفعيل'} الفرع: ${b.name}`,
    });
    await onRefresh();
  };

  const handleToggleBranchPricePermission = async (b: BranchRecord) => {
    if (!canManageBranches) {
      onNotify('ليس لديك صلاحية تعديل صلاحيات الفروع.');
      return;
    }
    const nextAllow = b.allowBranchPriceToggle !== true;
    await updateDoc(doc(db, 'branches', b.slug), {
      allowBranchPriceToggle: nextAllow,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      actorRole,
      action: nextAllow ? 'grant_branch_price_toggle' : 'revoke_branch_price_toggle',
      targetCollection: 'branches',
      targetId: b.slug,
      summary: `${nextAllow ? 'منح' : 'سحب'} صلاحية إظهار/إخفاء الأسعار لصاحب فرع: ${b.name}`,
      previousValue: String(b.allowBranchPriceToggle === true),
      newValue: String(nextAllow),
    });
    onNotify(
      nextAllow
        ? `تم منح صاحب فرع "${b.name}" صلاحية إظهار وإخفاء الأسعار وتعديلها من بوابته.`
        : `تم سحب صلاحية التحكم بالأسعار من صاحب فرع "${b.name}" — أصبحت للإدارة فقط.`
    );
    await onRefresh();
  };

  const handleDeleteBranch = async (b: BranchRecord) => {
    if (actorRole !== 'root_owner') {
      onNotify('حذف الفروع من صلاحية المبرمج فقط.');
      return;
    }
    if (!window.confirm(`حذف "${b.name}" نهائياً؟`)) return;
    await deleteDoc(doc(db, 'branches', b.slug));
    await writeAuditLog({
      actorRole,
      action: 'delete_branch',
      targetCollection: 'branches',
      targetId: b.slug,
      summary: `حذف ${b.displayLabel || 'واجهة مبيعات'}: ${b.name}`,
    });
    onNotify('تم حذف الواجهة بنجاح.');
    await onRefresh();
  };

  const handleCreateBranchAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setBuError('');
    if (!canManageBranches) {
      setBuError('ليس لديك صلاحية إنشاء حسابات الفروع.');
      return;
    }
    const targetBranch = buBranchId || branches[0]?.slug || '';
    const cleanEmail = buEmail.trim().toLowerCase();
    const cleanName = buName.trim() || `مدير فرع ${targetBranch}`;
    const cleanPass = buPassword.trim();
    if (!targetBranch) {
      setBuError('يرجى اختيار الفرع أولاً.');
      return;
    }
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setBuError('أدخل بريداً إلكترونياً / اسم مستخدم صحيحاً بصيغة email.');
      return;
    }
    if (cleanPass.length < 6) {
      setBuError('كلمة المرور يجب أن لا تقل عن 6 أحرف أو أرقام.');
      return;
    }
    setBuBusy(true);
    const tempAppName = `branch-creator-${Date.now()}`;
    const secondaryApp = initializeApp(firebaseConfig, tempAppName);
    const secondaryAuth = getAuth(secondaryApp);
    try {
      const cred = await createUserWithEmailAndPassword(secondaryAuth, cleanEmail, cleanPass);
      await updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
      const newUid = cred.user.uid;
      await setDoc(doc(db, 'branchUsers', newUid), {
        uid: newUid,
        email: cleanEmail,
        displayName: cleanName,
        branchId: targetBranch,
        isActive: true,
        createdAt: serverTimestamp(),
      });
      await writeAuditLog({
        actorRole,
        action: 'create_branch_user',
        targetCollection: 'branchUsers',
        targetId: newUid,
        summary: `إنشاء حساب مدير فرع (${targetBranch}): ${cleanEmail}`,
      });
      setCreatedBranchCreds({ branchId: targetBranch, email: cleanEmail, password: cleanPass });
      setBuEmail('');
      setBuName('');
      setBuPassword('');
      onNotify(`تم إنشاء حساب الفرع (${cleanEmail}) وربطه بالفرع /branch/${targetBranch}.`);
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (code === 'auth/operation-not-allowed' || code.includes('PASSWORD_LOGIN_DISABLED')) {
        setBuError(
          'تسجيل الدخول بالبريد وكلمة المرور غير مفعّل حالياً في Firebase Authentication. فعّله من لوحة Firebase أولاً.'
        );
      } else if (code === 'auth/email-already-in-use') {
        setBuError('هذا البريد الإلكتروني مستخدم مسبقاً. اختر بريداً آخر.');
      } else {
        setBuError(err instanceof Error ? err.message : 'تعذر إنشاء حساب الفرع.');
      }
    } finally {
      await fbSignOut(secondaryAuth).catch(() => {});
      await deleteApp(secondaryApp).catch(() => {});
      setBuBusy(false);
    }
  };

  const handleSaveCustomerNote = async (c: CustomerRecord) => {
    const nextNote = noteDrafts[c.id] ?? c.notes ?? '';
    await setDoc(
      doc(db, 'customers', c.id),
      {
        customerCode: c.customerCode || c.id.replace('cust_', 'C-').slice(0, 12),
        name: c.name,
        phone: c.phone,
        governorate: c.governorate || '—',
        address: c.address || '',
        mapLocation: c.mapLocation || '',
        totalOrders: c.totalOrders || 0,
        totalSpent: c.totalSpent || 0,
        notes: nextNote.trim(),
      },
      { merge: true }
    );
    await writeAuditLog({
      actorRole,
      action: 'update_customer_notes',
      targetCollection: 'customers',
      targetId: c.id,
      summary: `تحديث ملاحظات العميل: ${c.name}`,
    });
    onNotify('تم حفظ ملاحظات العميل.');
    await onRefresh();
  };

  const resetAdForm = () => {
    setEditingAdId(null);
    setAdTitle('');
    setAdDesc('');
    setAdImg('');
    setAdLink('');
    setAdPlace('top_products');
    setAdStartDate('');
    setAdEndDate('');
    setAdSortOrder(ads.length + 1);
    setAdShowBranches(true);
  };

  const handleSaveAd = async (e: React.FormEvent) => {
    e.preventDefault();
    const imgUrl = sanitizeImageUrl(adImg);
    if (!imgUrl) {
      onNotify('أدخل رابط صورة إعلان صحيح (https://...).');
      return;
    }
    const cleanLink = sanitizeImageUrl(adLink);
    if (adLink.trim() && !cleanLink) {
      onNotify('رابط الوجهة غير صالح (يجب أن يبدأ بـ https:// أو http://).');
      return;
    }
    try {
      if (editingAdId) {
        await updateDoc(doc(db, 'advertisements', editingAdId), {
          title: adTitle.trim(),
          description: adDesc.trim(),
          imageUrl: imgUrl,
          linkUrl: cleanLink,
          placement: adPlace,
          startDate: adStartDate,
          endDate: adEndDate,
          showInBranches: adShowBranches,
          sortOrder: Math.max(0, Number(adSortOrder) || 0),
        });
        await writeAuditLog({
          actorRole,
          action: 'update_ad',
          targetCollection: 'advertisements',
          targetId: editingAdId,
          summary: `تعديل إعلان: ${adTitle}`,
        });
        onNotify('تم تحديث الإعلان.');
      } else {
        const id = `ad_${Date.now()}`;
        await setDoc(doc(db, 'advertisements', id), {
          title: adTitle.trim(),
          description: adDesc.trim(),
          imageUrl: imgUrl,
          linkUrl: cleanLink,
          placement: adPlace,
          startDate: adStartDate,
          endDate: adEndDate,
          isActive: true,
          showInBranches: adShowBranches,
          sortOrder: Math.max(0, Number(adSortOrder) || ads.length + 1),
          createdAt: serverTimestamp(),
        });
        await writeAuditLog({
          actorRole,
          action: 'create_ad',
          targetCollection: 'advertisements',
          targetId: id,
          summary: `نشر إعلان: ${adTitle}`,
        });
        onNotify('تم نشر الإعلان.');
      }
      resetAdForm();
      schedulePublicCatalogRebuild();
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'فشل حفظ الإعلان.');
    }
  };

  const handleAddDiscount = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = sanitizeDocId(discCode, 'PROMO').toUpperCase();
    await setDoc(doc(db, 'discounts', code), {
      code,
      type: discType,
      value: Math.max(0, Number(discVal) || 0),
      isActive: true,
      createdAt: serverTimestamp(),
    });
    await writeAuditLog({
      actorRole,
      action: 'create_discount',
      targetCollection: 'discounts',
      targetId: code,
      summary: `إنشاء رمز خصم: ${code} (${discType === 'percent' ? `${discVal}%` : formatIQD(discVal)})`,
    });
    setDiscCode('');
    onNotify(`تم حفظ رمز الخصم: ${code}`);
    await onRefresh();
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();

    // Main store settings are strictly root_owner only; main_admin can ONLY update the 7 allowed keys
    const cleanGovFees: Record<string, number> = {};
    for (const [k, v] of Object.entries(sDraft.deliveryFeesByGovernorate || {})) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        cleanGovFees[k] = Math.round(v);
      }
    }

    const allowedManagerPayload: Record<string, unknown> = {
      deliveryFee: Math.max(0, Number(sDraft.deliveryFee) || 0),
      deliveryFeesByGovernorate: cleanGovFees,
      lowStockThreshold: Math.max(0, Math.round(Number(sDraft.lowStockThreshold) || 0)),
      invoiceFooterNote: (sDraft.invoiceFooterNote || '').trim().slice(0, 400),
      description: (sDraft.description || '').trim(),
      deliveryPolicy: (sDraft.deliveryPolicy || '').trim(),
      returnPolicy: (sDraft.returnPolicy || '').trim(),
      exchangePolicy: (sDraft.exchangePolicy || '').trim(),
      updatedAt: serverTimestamp(),
    };

    if (actorRole !== 'root_owner') {
      try {
        await updateDoc(doc(db, 'systemSettings', 'global'), allowedManagerPayload);
        setSettingsDirty(false);
        await writeAuditLog({
          actorRole,
          action: 'update_operational_settings',
          targetCollection: 'systemSettings',
          targetId: 'global',
          summary: 'تحديث إعدادات التوصيل والفواتير والمخزون والسياسات',
        });
        onNotify('تم حفظ إعدادات التوصيل والفواتير والمخزن والسياسات وتطبيقها فوراً.');
        await onRefresh();
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'فشل حفظ الإعدادات.');
      }
      return;
    }

    const cleanLogo = sanitizeImageUrl(sDraft.logoUrl);
    if (sDraft.logoUrl?.trim() && !cleanLogo) {
      onNotify('رابط الشعار غير صالح. استخدم رابط http/https مباشر.');
      return;
    }
    const cleanHeroImg = sanitizeImageUrl(sDraft.heroImageUrl);
    if (sDraft.heroImageUrl?.trim() && !cleanHeroImg) {
      onNotify('رابط صورة الواجهة الرئيسية غير صالح. استخدم رابط http/https مباشر.');
      return;
    }
    const cleanMap = sanitizeImageUrl(sDraft.mapUrl);
    const cleanIg = sanitizeImageUrl(sDraft.instagramUrl);
    const cleanFb = sanitizeImageUrl(sDraft.facebookUrl);
    const cleanTiktok = sanitizeImageUrl(sDraft.tiktokUrl);
    const cleanYoutube = sanitizeImageUrl(sDraft.youtubeUrl);
    const cleanTelegram = sanitizeImageUrl(sDraft.telegramUrl);
    const cleanSnapchat = sanitizeImageUrl(sDraft.snapchatUrl);
    const cleanCustomLinks = (sDraft.customLinks || [])
      .map((lnk) => ({ label: lnk.label.trim().slice(0, 60), url: sanitizeImageUrl(lnk.url) }))
      .filter((lnk) => lnk.label && lnk.url)
      .slice(0, 8);

    const payload: Record<string, unknown> = {
      storeName: sDraft.storeName.trim() || 'قصر السيراميك',
      storeTagline: (sDraft.storeTagline || '').trim(),
      logoUrl: cleanLogo,
      accentColor: sanitizeHexColor(sDraft.accentColor, '#1E1D1B'),
      whatsappNumber: sDraft.whatsappNumber.trim() || '07737734961',
      phone: (sDraft.phone || '').trim(),
      address: (sDraft.address || '').trim(),
      workingHours: (sDraft.workingHours || '').trim().slice(0, 160),
      mapUrl: cleanMap,
      instagramUrl: cleanIg,
      facebookUrl: cleanFb,
      tiktokUrl: cleanTiktok,
      youtubeUrl: cleanYoutube,
      telegramUrl: cleanTelegram,
      snapchatUrl: cleanSnapchat,
      customLinks: cleanCustomLinks,
      currency: (sDraft.currency || 'IQD').trim().slice(0, 10),
      heroTitle: (sDraft.heroTitle || '').trim().slice(0, 160),
      heroSubtitle: (sDraft.heroSubtitle || '').trim().slice(0, 320),
      heroImageUrl: cleanHeroImg,
      heroCtaText: (sDraft.heroCtaText || '').trim().slice(0, 60),
      showMainStorePrices: sDraft.showMainStorePrices,
      showProducts: sDraft.showProducts,
      adsEnabled: sDraft.adsEnabled !== false,
      ordersEnabled: sDraft.ordersEnabled,
      allowWhatsAppWhenPricesShown: sDraft.allowWhatsAppWhenPricesShown !== false,
      ...allowedManagerPayload,
    };

    try {
      await setDoc(doc(db, 'systemSettings', 'global'), payload, { merge: true });
      setSettingsDirty(false);
      await writeAuditLog({
        actorRole,
        action: 'update_settings',
        targetCollection: 'systemSettings',
        targetId: 'global',
        summary: 'تحديث إعدادات المتجر الشاملة (صلاحية المبرمج)',
      });
      onNotify('تم حفظ جميع الإعدادات وتطبيقها فوراً على المتجر والفواتير بدون إعادة تحميل.');
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'فشل حفظ إعدادات المتجر.');
    }
  };

  if (activeSection === 'branches') {
    const portalUrl = buildAppUrl('/branch-portal');
    return (
      <div className="space-y-6">
        {/* Branch Portal Access & Copy Link Card */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E4E4E7] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="space-y-0.5 text-xs">
            <p className="font-semibold text-[#09090B]">
              بوابة دخول أصحاب الفروع (إدارة الأسعار والطلبات الخاصة بكل فرع)
            </p>
            <p className="text-[#71717A]">
              العدد المسموح به:{' '}
              <strong className="font-mono text-[#09090B]">
                {branches.length} / {Math.max(1, Number(settings.maxBranches ?? 20))}
              </strong>{' '}
              — يشارك صاحب الفرع الرابط التالي لتسجيل الدخول بالبريد وكلمة المرور:
            </p>
            <p className="font-mono text-[11px] font-medium text-[#18181B]" dir="ltr">
              {portalUrl}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(portalUrl);
              onNotify('تم نسخ رابط بوابة أصحاب الفروع.');
            }}
            className="flex shrink-0 items-center gap-1.5 rounded-lg bg-[#18181B] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#27272A]"
          >
            <Copy className="h-3.5 w-3.5" />
            نسخ رابط بوابة الفروع
          </button>
        </div>

        {canManageBranches && (
          <form onSubmit={handleSaveBranch} className="space-y-3 border border-[#E4E4E7] bg-white p-5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">
                {editingBranchSlug ? `تعديل واجهة المبيعات: /branch/${editingBranchSlug}` : 'إضافة فرع جديد'}
              </h3>
              {editingBranchSlug && (
                <button type="button" onClick={resetBranchForm} className="text-xs underline">
                  إلغاء التعديل
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
              <input
                required
                disabled={Boolean(editingBranchSlug)}
                placeholder="الرابط (مثال: ali)"
                value={bSlug}
                onChange={(e) => setBSlug(e.target.value)}
                dir="ltr"
                className="border border-[#E4E4E7] px-3 py-2 text-sm disabled:bg-[#F7F6F3]"
              />
              <input required placeholder="اسم الفرع" value={bName} onChange={(e) => setBName(e.target.value)} className="border border-[#E4E4E7] px-3 py-2 text-sm" />
              <input required placeholder="اسم صاحب الفرع" value={bOwner} onChange={(e) => setBOwner(e.target.value)} className="border border-[#E4E4E7] px-3 py-2 text-sm" />
              <input placeholder="المدينة" value={bCity} onChange={(e) => setBCity(e.target.value)} className="border border-[#E4E4E7] px-3 py-2 text-sm" />
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
              <input placeholder="رقم الهاتف" value={bPhone} onChange={(e) => setBPhone(e.target.value)} dir="ltr" className="border border-[#E4E4E7] px-3 py-2 text-sm" />
              <input placeholder="العنوان النصي" value={bAddress} onChange={(e) => setBAddress(e.target.value)} className="border border-[#E4E4E7] px-3 py-2 text-sm" />
              <input placeholder="رابط الخريطة (URL)" value={bMapUrl} onChange={(e) => setBMapUrl(e.target.value)} dir="ltr" className="border border-[#E4E4E7] px-3 py-2 text-sm" />
              <input placeholder="أوقات العمل (اختياري)" value={bWorkingHours} onChange={(e) => setBWorkingHours(e.target.value)} className="border border-[#E4E4E7] px-3 py-2 text-sm" />
            </div>

            {/* Custom Sales Interface Branding, Links & Policies */}
            <div className="space-y-3 border border-[#E4E4E7] bg-[#FAFAFA] p-4">
              <p className="text-xs font-semibold text-[#171717]">
                تخصيص واجهة المبيعات العامة (لا تظهر كلمة «فرع» للعملاء)
              </p>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11px] text-[#71717A]">مسمى الواجهة للعملاء</label>
                  <input
                    placeholder="مثال: واجهة مبيعات"
                    value={bDisplayLabel}
                    onChange={(e) => setBDisplayLabel(e.target.value)}
                    className="w-full border border-[#E4E4E7] bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[#71717A]">عنوان الواجهة الرئيسي</label>
                  <input
                    placeholder="مثال: مبيعات بغداد – المنصور"
                    value={bStorefrontTitle}
                    onChange={(e) => setBStorefrontTitle(e.target.value)}
                    className="w-full border border-[#E4E4E7] bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[#71717A]">رابط صورة الغلاف (URL اختياري)</label>
                  <input
                    placeholder="https://..."
                    value={bHeroImageUrl}
                    onChange={(e) => setBHeroImageUrl(e.target.value)}
                    dir="ltr"
                    className="w-full border border-[#E4E4E7] bg-white px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-[#71717A]">وصف الواجهة المخصص</label>
                <input
                  placeholder="وصف مختصر يظهر أعلى الواجهة وفي التذييل..."
                  value={bStorefrontSubtitle}
                  onChange={(e) => setBStorefrontSubtitle(e.target.value)}
                  className="w-full border border-[#E4E4E7] bg-white px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <input placeholder="رابط إنستغرام (URL)" value={bInstagramUrl} onChange={(e) => setBInstagramUrl(e.target.value)} dir="ltr" className="border border-[#E4E4E7] bg-white px-3 py-2 text-xs" />
                <input placeholder="رابط فيسبوك (URL)" value={bFacebookUrl} onChange={(e) => setBFacebookUrl(e.target.value)} dir="ltr" className="border border-[#E4E4E7] bg-white px-3 py-2 text-xs" />
              </div>

              {/* Dynamic Custom Links */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[#4A4741]">روابط إضافية مخصصة ({bCustomLinks.length}/8)</span>
                  {bCustomLinks.length < 8 && (
                    <button
                      type="button"
                      onClick={() => setBCustomLinks((prev) => [...prev, { label: '', url: '' }])}
                      className="border border-[#18181B] bg-white px-2.5 py-1 text-[11px] font-medium"
                    >
                      + إضافة رابط
                    </button>
                  )}
                </div>
                {bCustomLinks.map((lnk, idx) => (
                  <div key={idx} className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                    <input
                      placeholder="اسم الرابط (مثال: تيك توك)"
                      value={lnk.label}
                      onChange={(e) =>
                        setBCustomLinks((prev) => prev.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)))
                      }
                      className="border border-[#E4E4E7] bg-white px-2.5 py-1.5 text-xs sm:col-span-4"
                    />
                    <input
                      placeholder="https://..."
                      value={lnk.url}
                      onChange={(e) =>
                        setBCustomLinks((prev) => prev.map((x, i) => (i === idx ? { ...x, url: e.target.value } : x)))
                      }
                      dir="ltr"
                      className="border border-[#E4E4E7] bg-white px-2.5 py-1.5 text-xs sm:col-span-7"
                    />
                    <button
                      type="button"
                      onClick={() => setBCustomLinks((prev) => prev.filter((_, i) => i !== idx))}
                      className="border border-red-200 bg-white px-2 py-1 text-xs text-red-700 sm:col-span-1"
                    >
                      حذف
                    </button>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                <textarea rows={2} placeholder="سياسة توصيل مخصصة (اختياري)" value={bDeliveryPolicy} onChange={(e) => setBDeliveryPolicy(e.target.value)} className="border border-[#E4E4E7] bg-white px-2.5 py-1.5 text-xs" />
                <textarea rows={2} placeholder="سياسة استبدال مخصصة (اختياري)" value={bExchangePolicy} onChange={(e) => setBExchangePolicy(e.target.value)} className="border border-[#E4E4E7] bg-white px-2.5 py-1.5 text-xs" />
                <textarea rows={2} placeholder="سياسة إرجاع مخصصة (اختياري)" value={bReturnPolicy} onChange={(e) => setBReturnPolicy(e.target.value)} className="border border-[#E4E4E7] bg-white px-2.5 py-1.5 text-xs" />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex cursor-pointer items-center gap-2 pt-1 text-xs text-[#4A4741]">
                <input
                  type="checkbox"
                  checked={bAllowPriceToggle}
                  onChange={(e) => setBAllowPriceToggle(e.target.checked)}
                  className="h-4 w-4 accent-[#18181B]"
                />
                السماح لصاحب هذه الواجهة بإظهار/إخفاء الأسعار وتعديل أسعارها من بوابته الخاصة
              </label>
              <button type="submit" className="bg-[#18181B] px-7 py-2.5 text-sm font-medium text-white hover:bg-[#27272A]">
                {editingBranchSlug ? 'حفظ التعديلات' : 'إضافة واجهة مبيعات'}
              </button>
            </div>
          </form>
        )}

        {canManageBranches && branches.length > 0 && (
          <form onSubmit={handleCreateBranchAccount} className="space-y-3 rounded-xl border border-[#E4E4E7] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-[#18181B]" />
              <h3 className="text-sm font-semibold text-[#09090B]">
                إنشاء حساب دخول لفرع (اسم المستخدم/البريد + كلمة المرور)
              </h3>
            </div>
            <p className="text-[11px] text-[#71717A]">
              يدخل صاحب الفرع عبر <span className="font-mono" dir="ltr">/branch-portal</span> لتعديل أسعار المنتجات المنشورة في فرعه ومتابعة طلباته فقط (ولا يمكنه النشر أو التسعير أقل من السعر الرئيسي).
            </p>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
              <select
                value={buBranchId || branches[0]?.slug || ''}
                onChange={(e) => setBuBranchId(e.target.value)}
                className="rounded-lg border border-[#E4E4E7] bg-white px-3 py-2 text-xs"
              >
                {branches.map((b) => (
                  <option key={b.slug} value={b.slug}>
                    {b.name} (/branch/{b.slug})
                  </option>
                ))}
              </select>
              <input
                placeholder="اسم مدير الفرع"
                value={buName}
                onChange={(e) => setBuName(e.target.value)}
                className="rounded-lg border border-[#E4E4E7] px-3 py-2 text-xs"
              />
              <input
                required
                type="email"
                placeholder="البريد الإلكتروني للدخول"
                value={buEmail}
                onChange={(e) => setBuEmail(e.target.value)}
                dir="ltr"
                className="rounded-lg border border-[#E4E4E7] px-3 py-2 text-xs"
              />
              <input
                required
                type="text"
                minLength={6}
                placeholder="كلمة المرور (6 أحرف على الأقل)"
                value={buPassword}
                onChange={(e) => setBuPassword(e.target.value)}
                dir="ltr"
                className="rounded-lg border border-[#E4E4E7] px-3 py-2 font-mono text-xs"
              />
            </div>
            {buError && <p className="text-xs font-medium text-rose-700">{buError}</p>}
            {createdBranchCreds && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                <span>
                  تم إنشاء الحساب بنجاح للفرع <strong className="font-mono" dir="ltr">/branch/{createdBranchCreds.branchId}</strong> — البريد:{' '}
                  <strong className="font-mono" dir="ltr">{createdBranchCreds.email}</strong> — كلمة المرور:{' '}
                  <strong className="font-mono" dir="ltr">{createdBranchCreds.password}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(
                      `رابط الدخول: ${portalUrl}\nالبريد: ${createdBranchCreds.email}\nكلمة المرور: ${createdBranchCreds.password}`
                    );
                    onNotify('تم نسخ بيانات دخول الفرع.');
                  }}
                  className="rounded border border-emerald-600 bg-white px-2.5 py-1 text-[11px] font-medium text-emerald-800"
                >
                  نسخ البيانات
                </button>
              </div>
            )}
            <button
              type="submit"
              disabled={buBusy}
              className="rounded-lg bg-[#18181B] px-5 py-2 text-xs font-medium text-white hover:bg-[#27272A] disabled:opacity-50"
            >
              {buBusy ? 'جارٍ إنشاء الحساب...' : 'إنشاء حساب الفرع وربطه'}
            </button>
          </form>
        )}

        {qrBranch && (
          <div className="flex flex-col items-center">
            <BranchQrCard branchName={qrBranch.name} url={buildAppUrl(`/branch/${qrBranch.slug}`)} />
            <button type="button" onClick={() => setQrBranch(null)} className="mt-2 text-xs underline">
              إغلاق
            </button>
          </div>
        )}

        <div className="overflow-x-auto border border-[#E4E4E7] bg-white">
          <table className="w-full text-right text-xs">
            <thead className="border-b border-[#E4E4E7] bg-[#FAFAFA] text-[#71717A]">
              <tr>
                <th className="p-3">الفرع</th>
                <th className="p-3">الرابط والحالة</th>
                <th className="p-3">الزيارات</th>
                <th className="p-3">الطلبات</th>
                <th className="p-3">مكتمل / مرفوض</th>
                <th className="p-3">إجمالي المبيعات</th>
                <th className="p-3">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F4F4F5]">
              {branches.map((b) => {
                const bOrders = orders.filter((o) => o.branchId === b.slug);
                const delivered = bOrders.filter((o) => o.status === 'delivered').length;
                const rejected = bOrders.filter((o) => o.status === 'rejected' || o.status === 'cancelled').length;
                const sales = bOrders.reduce((s, o) => s + Number(o.finalTotal || 0), 0);
                return (
                  <tr key={b.slug} className={!b.isActive ? 'bg-[#FAFAFA] opacity-70' : ''}>
                    <td className="p-3">
                      <p className="font-medium">{b.name}</p>
                      <p className="text-[11px] text-[#71717A]">{b.ownerName}{b.city ? ` · ${b.city}` : ''}{b.phone ? ` · ${b.phone}` : ''}</p>
                    </td>
                    <td className="p-3">
                      <p className="font-mono" dir="ltr">/branch/{b.slug}</p>
                      <p className="text-[11px] text-[#71717A]">
                        {b.isActive ? 'نشط' : 'معطّل'} · {b.hideAllPrices ? 'أسعار مخفية' : 'أسعار ظاهرة'} ·{' '}
                        {b.allowBranchPriceToggle === true ? 'يحق للفرع تعديل العرض' : 'التحكم للإدارة فقط'}
                      </p>
                    </td>
                    <td className="p-3 font-mono tabular-nums">{branchVisits[b.slug] || 0}</td>
                    <td className="p-3 font-mono tabular-nums">{bOrders.length}</td>
                    <td className="p-3 font-mono tabular-nums">{delivered} / {rejected}</td>
                    <td className="p-3 font-mono tabular-nums">{formatIQD(sales)}</td>
                    <td className="p-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {canManageBranchPricing && (
                          <button
                            type="button"
                            onClick={() => setPricingBranchSlug(pricingBranchSlug === b.slug ? null : b.slug)}
                            className={`border px-2.5 py-1 text-[11px] font-medium ${
                              pricingBranchSlug === b.slug
                                ? 'border-[#18181B] bg-[#18181B] text-white'
                                : 'border-[#18181B] text-[#171717] hover:bg-[#FAFAFA]'
                            }`}
                          >
                            الأسعار
                          </button>
                        )}
                        <button type="button" onClick={() => setQrBranch(b)} className="flex items-center gap-1 border border-[#E4E4E7] px-2 py-1">
                          <QrCode className="h-3.5 w-3.5" /> QR
                        </button>
                        {canManageBranches && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingBranchSlug(b.slug);
                                setBSlug(b.slug);
                                setBName(b.name);
                                setBOwner(b.ownerName);
                                setBCity(b.city || '');
                                setBPhone(b.phone || '');
                                setBAddress(b.address || '');
                                setBMapUrl(b.mapUrl || '');
                                setBAllowPriceToggle(b.allowBranchPriceToggle === true);
                                setBDisplayLabel(b.displayLabel || 'واجهة مبيعات');
                                setBStorefrontTitle(b.storefrontTitle || '');
                                setBStorefrontSubtitle(b.storefrontSubtitle || '');
                                setBHeroImageUrl(b.heroImageUrl || '');
                                setBWorkingHours(b.workingHours || '');
                                setBInstagramUrl(b.instagramUrl || '');
                                setBFacebookUrl(b.facebookUrl || '');
                                setBCustomLinks(b.customLinks || []);
                                setBDeliveryPolicy(b.deliveryPolicy || '');
                                setBExchangePolicy(b.exchangePolicy || '');
                                setBReturnPolicy(b.returnPolicy || '');
                                window.scrollTo({ top: 0, behavior: 'smooth' });
                              }}
                              className="border border-[#E4E4E7] p-1 hover:bg-[#F7F6F3]"
                              title="تعديل"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleBranchPricePermission(b)}
                              className={`border px-2 py-1 text-[11px] ${
                                b.allowBranchPriceToggle === true
                                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                                  : 'border-[#E4E4E7] text-[#4A4741] hover:bg-[#F7F6F3]'
                              }`}
                            >
                              {b.allowBranchPriceToggle === true ? 'سحب صلاحية الأسعار' : 'منح صلاحية الأسعار'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleBranch(b)}
                              className="border border-[#E4E4E7] px-2 py-1 hover:bg-[#F7F6F3]"
                            >
                              {b.isActive ? 'تعطيل' : 'تفعيل'}
                            </button>
                            {actorRole === 'root_owner' && (
                              <button
                                type="button"
                                onClick={() => handleDeleteBranch(b)}
                                className="border border-red-200 p-1 text-red-700 hover:bg-red-50"
                                title="حذف نهائي"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {branches.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-[#71717A]">
                    لا توجد فروع مضافة حتى الآن.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {canManageBranchPricing && pricingBranchSlug && (() => {
          const targetBranch = branches.find((b) => b.slug === pricingBranchSlug);
          if (!targetBranch) return null;
          return (
            <div className="space-y-3 border-t-2 border-[#18181B] pt-5">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold">تعديل أسعار فرع: {targetBranch.name}</h4>
                <button type="button" onClick={() => setPricingBranchSlug(null)} className="text-xs underline">
                  إغلاق محرر الأسعار
                </button>
              </div>
              <BranchPricingEditor
                branch={targetBranch}
                products={products}
                mainPricingMap={mainPricingMap}
                branchPricingMap={branchPricingMap}
                currency={settings.currency}
                actorRole={actorRole}
                onSaved={onRefresh}
                onNotify={onNotify}
              />
            </div>
          );
        })()}
      </div>
    );
  }

  if (activeSection === 'customers') {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E4E4E7] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div>
            <h3 className="text-sm font-semibold text-[#09090B]">
              سجل العملاء التلقائي ({derivedCustomers.length})
            </h3>
            <p className="text-[11px] text-[#71717A]">
              يتم تجميع جميع العملاء تلقائياً من كافة الطلبات (المعلقة، المقبولة، المكتملة، المرفوضة والملغية) — يمكنك تعديل ملاحظات العميل فقط.
            </p>
          </div>
          <div className="relative w-full sm:w-80">
            <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71717A]" />
            <input
              value={custSearch}
              onChange={(e) => setCustSearch(e.target.value)}
              placeholder="بحث برقم الهاتف، الرمز أو اسم العميل..."
              className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] py-2 pl-3 pr-9 text-xs focus:border-[#18181B] focus:bg-white focus:outline-none"
            />
          </div>
        </div>

        <div className="overflow-x-auto border border-[#E4E4E7] bg-white">
          <table className="w-full text-right text-xs">
            <thead className="border-b border-[#E4E4E7] bg-[#FAFAFA] text-[#71717A]">
              <tr>
                <th className="p-3">الرمز</th>
                <th className="p-3">الاسم</th>
                <th className="p-3">الهاتف</th>
                <th className="p-3">المحافظة</th>
                <th className="p-3">عدد الطلبات</th>
                <th className="p-3">إجمالي المشتريات</th>
                <th className="p-3">التفاصيل</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F4F4F5]">
              {filteredCustomers.map((c) => {
                const isOpen = expandedCustomerId === c.id;
                const cleanPhone = c.phone.replace(/\D/g, '');
                const customerOrders = orders.filter((o) => o.phone.replace(/\D/g, '') === cleanPhone);
                return (
                  <React.Fragment key={c.id}>
                    <tr className="hover:bg-[#FAFAFA]">
                      <td className="p-3 font-mono">{c.customerCode || c.id}</td>
                      <td className="p-3 font-medium">{c.name}</td>
                      <td className="p-3 font-mono" dir="ltr">{c.phone}</td>
                      <td className="p-3">{c.governorate}</td>
                      <td className="p-3 font-mono tabular-nums">{customerOrders.length || c.totalOrders}</td>
                      <td className="p-3 font-mono tabular-nums">{formatIQD(c.totalSpent)}</td>
                      <td className="p-3">
                        <button
                          type="button"
                          onClick={() => setExpandedCustomerId(isOpen ? null : c.id)}
                          className="flex items-center gap-1 border border-[#E4E4E7] px-2.5 py-1 hover:bg-[#ECEAE4]"
                        >
                          {isOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                          السجل والملاحظات
                        </button>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="bg-[#FAFAFA]">
                        <td colSpan={7} className="p-4">
                          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                            <div>
                              <p className="mb-2 text-xs font-semibold">ملاحظات العميل</p>
                              <div className="flex gap-2">
                                <input
                                  value={noteDrafts[c.id] ?? c.notes ?? ''}
                                  onChange={(e) =>
                                    setNoteDrafts((prev) => ({ ...prev, [c.id]: e.target.value }))
                                  }
                                  placeholder="أضف ملاحظة حول العميل أو التوصيل..."
                                  className="flex-1 border border-[#E4E4E7] bg-white px-3 py-1.5 text-xs"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleSaveCustomerNote(c)}
                                  className="bg-[#18181B] px-3 py-1.5 text-xs text-white"
                                >
                                  حفظ
                                </button>
                              </div>
                              {c.address && (
                                <p className="mt-2 text-[11px] text-[#71717A]">العنوان: {c.address}</p>
                              )}
                            </div>
                            <div>
                              <p className="mb-2 text-xs font-semibold">الطلبات السابقة ({customerOrders.length})</p>
                              {customerOrders.length === 0 ? (
                                <p className="text-[11px] text-[#71717A]">لا توجد طلبات مسجلة بهذا الرقم حتى الآن.</p>
                              ) : (
                                <ul className="space-y-1.5 text-[11px]">
                                  {customerOrders.map((o) => (
                                    <li key={o.id} className="flex items-center justify-between border border-[#E4E4E7] bg-white px-3 py-1.5">
                                      <span className="font-mono">{o.orderNumber}</span>
                                      <span>{ORDER_STATUS_LABELS[o.status]}</span>
                                      <span className="font-mono tabular-nums">{o.finalTotal > 0 ? formatIQD(o.finalTotal) : '—'}</span>
                                      <span className="text-[#71717A]">{formatDateTime(o.createdAt)}</span>
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
              {filteredCustomers.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-[#71717A]">
                    لا يوجد عملاء مطابقون للبحث.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (activeSection === 'ads') {
    const previewAdUrl = sanitizeImageUrl(adImg);
    return (
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-5">
          <form onSubmit={handleSaveAd} className="space-y-3 border border-[#E4E4E7] bg-white p-5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">{editingAdId ? 'تعديل الإعلان' : 'إضافة إعلان / عرض'}</h3>
              {editingAdId && (
                <button type="button" onClick={resetAdForm} className="text-xs underline">
                  إلغاء التعديل
                </button>
              )}
            </div>
            <input required placeholder="عنوان الإعلان" value={adTitle} onChange={(e) => setAdTitle(e.target.value)} className="w-full border border-[#E4E4E7] px-3 py-2 text-sm" />
            <input placeholder="وصف مختصر" value={adDesc} onChange={(e) => setAdDesc(e.target.value)} className="w-full border border-[#E4E4E7] px-3 py-2 text-sm" />
            <input required placeholder="رابط صورة الإعلان (URL فقط)" value={adImg} onChange={(e) => setAdImg(e.target.value)} dir="ltr" className="w-full border border-[#E4E4E7] px-3 py-2 text-sm" />
            {previewAdUrl && (
              <div className="overflow-hidden border border-[#E4E4E7] bg-[#FAFAFA]">
                <SafeImage src={previewAdUrl} alt={adTitle || 'معاينة الإعلان'} className="h-28 w-full object-cover" />
              </div>
            )}
            <input placeholder="رابط عند الضغط (اختياري)" value={adLink} onChange={(e) => setAdLink(e.target.value)} dir="ltr" className="w-full border border-[#E4E4E7] px-3 py-2 text-sm" />
            <div className="grid grid-cols-3 gap-2">
              <select value={adPlace} onChange={(e) => setAdPlace(e.target.value as AdPlacement)} className="col-span-2 border border-[#E4E4E7] px-3 py-2 text-sm">
                {Object.entries(AD_PLACEMENT_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>{label}</option>
                ))}
              </select>
              <input
                type="number"
                min={0}
                value={numInputValue(adSortOrder)}
                onChange={(e) => setAdSortOrder(parseNumInput(e.target.value))}
                placeholder="ترتيب العرض"
                title="ترتيب العرض"
                className="border border-[#E4E4E7] px-3 py-2 font-mono text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-[11px] text-[#71717A]">تاريخ البدء (اختياري)</label>
                <input type="date" value={adStartDate} onChange={(e) => setAdStartDate(e.target.value)} className="w-full border border-[#E4E4E7] px-2.5 py-1.5 font-mono text-xs" />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-[#71717A]">تاريخ الانتهاء (اختياري)</label>
                <input type="date" value={adEndDate} onChange={(e) => setAdEndDate(e.target.value)} className="w-full border border-[#E4E4E7] px-2.5 py-1.5 font-mono text-xs" />
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={adShowBranches} onChange={(e) => setAdShowBranches(e.target.checked)} />
              إظهار الإعلان داخل روابط الفروع أيضاً
            </label>
            <button type="submit" className="w-full bg-[#18181B] py-2 text-sm font-medium text-white">
              {editingAdId ? 'حفظ تعديلات الإعلان' : 'نشر الإعلان'}
            </button>
          </form>

          <form onSubmit={handleAddDiscount} className="space-y-3 border border-[#E4E4E7] bg-white p-5">
            <h3 className="text-sm font-semibold">إضافة رمز خصم</h3>
            <input required placeholder="مثال: WELCOME10" value={discCode} onChange={(e) => setDiscCode(e.target.value)} dir="ltr" className="w-full border border-[#E4E4E7] px-3 py-2 font-mono text-sm uppercase" />
            <div className="grid grid-cols-2 gap-2">
              <select value={discType} onChange={(e) => setDiscType(e.target.value as 'percent' | 'fixed')} className="border border-[#E4E4E7] px-3 py-2 text-sm">
                <option value="percent">نسبة مئوية (%)</option>
                <option value="fixed">مبلغ ثابت (IQD)</option>
              </select>
              <input type="number" min={1} placeholder={discType === 'percent' ? 'النسبة %' : 'المبلغ IQD'} value={numInputValue(discVal)} onChange={(e) => setDiscVal(parseNumInput(e.target.value))} className="border border-[#E4E4E7] px-3 py-2 font-mono text-sm" />
            </div>
            <button type="submit" className="w-full border border-[#18181B] py-2 text-sm">حفظ رمز الخصم</button>
          </form>
        </div>

        <div className="space-y-4 lg:col-span-7">
          <div className="divide-y divide-[#F4F4F5] border border-[#E4E4E7] bg-white">
            <div className="flex items-center justify-between px-4 py-3">
              <span className="text-sm font-semibold">الإعلانات والعروض ({ads.length})</span>
              <span className="text-[11px] text-[#71717A]">
                الحالة العامة: {settings.adsEnabled !== false ? 'مفعّلة' : 'موقوفة من الإعدادات'}
              </span>
            </div>
            {ads.map((a) => (
              <div key={a.id} className="flex items-center justify-between gap-3 p-4 text-xs">
                <div className="flex items-center gap-3 min-w-0">
                  <SafeImage src={a.imageUrl} alt={a.title} className="h-14 w-20 shrink-0 object-cover bg-[#ECEAE4]" />
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{a.title}</p>
                    <p className="text-[#71717A]">
                      {AD_PLACEMENT_LABELS[a.placement]} · ترتيب: {a.sortOrder} · {a.isActive ? 'فعال' : 'مخفي'}
                    </p>
                    {(a.startDate || a.endDate) && (
                      <p className="font-mono text-[11px] text-[#71717A]" dir="ltr">
                        {a.startDate || '...'} → {a.endDate || '...'}
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingAdId(a.id);
                      setAdTitle(a.title);
                      setAdDesc(a.description || '');
                      setAdImg(a.imageUrl);
                      setAdLink(a.linkUrl || '');
                      setAdPlace(a.placement);
                      setAdStartDate(a.startDate || '');
                      setAdEndDate(a.endDate || '');
                      setAdSortOrder(a.sortOrder);
                      setAdShowBranches(a.showInBranches);
                    }}
                    className="border border-[#E4E4E7] p-1.5"
                    title="تعديل"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await updateDoc(doc(db, 'advertisements', a.id), { isActive: !a.isActive });
                      schedulePublicCatalogRebuild();
                      await onRefresh();
                    }}
                    className="border border-[#E4E4E7] px-2.5 py-1"
                  >
                    {a.isActive ? 'إخفاء' : 'إظهار'}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await deleteDoc(doc(db, 'advertisements', a.id));
                      schedulePublicCatalogRebuild();
                      await onRefresh();
                    }}
                    className="border border-red-200 p-1.5 text-red-700"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
            {ads.length === 0 && (
              <p className="p-8 text-center text-xs text-[#71717A]">لا توجد إعلانات مسجلة بعد.</p>
            )}
          </div>

          <div className="divide-y divide-[#F4F4F5] border border-[#E4E4E7] bg-white">
            <div className="px-4 py-3 text-sm font-semibold">رموز الخصم ({discounts.length})</div>
            {discounts.map((d) => (
              <div key={d.id} className="flex items-center justify-between px-4 py-3 text-xs">
                <span className="font-mono font-semibold">{d.code}</span>
                <span>{d.type === 'percent' ? `${d.value}%` : formatIQD(d.value)}</span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={async () => {
                      await updateDoc(doc(db, 'discounts', d.id), { isActive: !d.isActive });
                      await onRefresh();
                    }}
                    className="underline"
                  >
                    {d.isActive ? 'تعطيل' : 'تفعيل'}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await deleteDoc(doc(db, 'discounts', d.id));
                      await onRefresh();
                    }}
                    className="text-red-700 underline"
                  >
                    حذف
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (activeSection === 'audit') {
    return (
      <div className="space-y-4">
        <div className="relative max-w-md">
          <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71717A]" />
          <input
            value={auditSearch}
            onChange={(e) => setAuditSearch(e.target.value)}
            placeholder="بحث في السجل (المستخدم، العملية، المجموعة، المعرّف)..."
            className="w-full border border-[#E4E4E7] bg-white py-2 pl-3 pr-9 text-sm"
          />
        </div>
        <div className="overflow-x-auto border border-[#E4E4E7] bg-white">
          <table className="w-full text-right text-xs">
            <thead className="border-b border-[#E4E4E7] bg-[#FAFAFA] text-[#71717A]">
              <tr>
                <th className="p-3">التاريخ والوقت</th>
                <th className="p-3">المستخدم</th>
                <th className="p-3">الصلاحية</th>
                <th className="p-3">العملية</th>
                <th className="p-3">الهدف</th>
                <th className="p-3">الوصف</th>
                <th className="p-3">التغيير (قبل ← بعد)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F4F4F5]">
              {filteredAuditLogs.map((l) => (
                <tr key={l.id}>
                  <td className="p-3 font-mono text-[11px] whitespace-nowrap">{formatDateTime(l.createdAt)}</td>
                  <td className="p-3 font-mono text-[11px]" dir="ltr">{l.actorEmail}</td>
                  <td className="p-3">{l.actorRole}</td>
                  <td className="p-3 font-mono text-[11px]" dir="ltr">{l.action}</td>
                  <td className="p-3 font-mono text-[11px] text-[#71717A]" dir="ltr">{l.targetCollection}/{l.targetId}</td>
                  <td className="p-3">{l.summary}</td>
                  <td className="p-3 font-mono text-[10px] text-[#71717A]" dir="ltr">
                    {l.previousValue || l.newValue ? `${l.previousValue || '—'} → ${l.newValue || '—'}` : '—'}
                  </td>
                </tr>
              ))}
              {filteredAuditLogs.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-[#71717A]">
                    لا توجد سجلات مطابقة.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // Global Store Settings (Live Instant Switches + Full Storefront/Invoice/Stock Config)
  const previewLogoUrl = sanitizeImageUrl(sDraft.logoUrl);
  const previewHeroUrl = sanitizeImageUrl(sDraft.heroImageUrl);
  const safeAccent = sanitizeHexColor(sDraft.accentColor, '#1E1D1B');

  return (
    <form onSubmit={handleSaveSettings} className="max-w-5xl space-y-6">
      {actorRole !== 'root_owner' ? (
        <div className="rounded-xl border border-[#E4E4E7] bg-[#FAFAFA] p-5 text-xs leading-relaxed text-[#4A4741]">
          <p className="text-sm font-semibold text-[#171717]">إعدادات المتجر الرئيسية — صلاحية المبرمج فقط</p>
          <p className="mt-1">
            التحكم بالأسعار والمنتجات والطلبات والإعلانات والهوية والشعار والألوان وروابط التواصل محصور بحساب المبرمج الأعلى فقط.
            يمكنك تعديل <strong>إعدادات التوصيل والفواتير والمخزن</strong> و<strong>الوصف والسياسات</strong> أدناه.
          </p>
        </div>
      ) : (
        <>
      {/* Live Instant Operational Switches */}
      <div className="rounded-xl border border-[#18181B]/15 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ECEAE4] pb-4">
          <div>
            <h3 className="font-display text-2xl font-bold">إعدادات المتجر الرئيسية</h3>
            <p className="mt-1 text-xs text-[#71717A]">
              المفاتيح التالية تُحفظ وتُطبّق فوراً على جميع شاشات العملاء بدون إعادة تحميل (Refresh).
            </p>
          </div>
          {settingsDirty && (
            <span className="rounded-lg bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800">
              تعديلات نصية غير محفوظة — اضغط حفظ بالأسفل
            </span>
          )}
        </div>

        <div className="mt-5 space-y-3">
          <div className="flex items-center justify-between gap-4 rounded-xl border border-[#E4E4E7] bg-[#FAFAFA] p-4">
            <div>
              <p className="text-sm font-semibold">إظهار الأسعار في المتجر الرئيسي</p>
              <p className="mt-0.5 text-xs text-[#71717A]">
                عند الإيقاف تختفي الأسعار والسلة فوراً من المتجر الرئيسي وتُقطع اشتراكات الأسعار أمنياً، ويتحوّل كل منتج للاستفسار عبر واتساب ({sDraft.whatsappNumber || '07737734961'}).
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.showMainStorePrices}
              disabled={!canTogglePrices || liveToggleBusy === 'showMainStorePrices'}
              onClick={() =>
                void handleInstantToggle(
                  'showMainStorePrices',
                  !settings.showMainStorePrices,
                  'إظهار الأسعار في المتجر الرئيسي'
                )
              }
              className={`relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-50 ${
                settings.showMainStorePrices ? 'bg-emerald-600' : 'bg-[#C9C4BB]'
              }`}
            >
              <span
                className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                  settings.showMainStorePrices ? 'right-6' : 'right-1'
                }`}
              />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { key: 'showProducts' as const, label: 'إظهار المنتجات', value: settings.showProducts },
              { key: 'ordersEnabled' as const, label: 'استقبال الطلبات', value: settings.ordersEnabled },
              { key: 'adsEnabled' as const, label: 'عرض الإعلانات', value: settings.adsEnabled !== false },
              {
                key: 'allowWhatsAppWhenPricesShown' as const,
                label: 'زر واتساب بجانب السلة',
                value: settings.allowWhatsAppWhenPricesShown !== false,
              },
            ].map((sw) => (
              <div
                key={sw.key}
                className="flex items-center justify-between gap-2 rounded-xl border border-[#E4E4E7] bg-[#FAFAFA] p-3.5"
              >
                <span className="text-xs font-medium text-[#171717]">{sw.label}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={sw.value}
                  disabled={liveToggleBusy === sw.key}
                  onClick={() => void handleInstantToggle(sw.key, !sw.value, sw.label)}
                  className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${
                    sw.value ? 'bg-[#18181B]' : 'bg-[#C9C4BB]'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                      sw.value ? 'right-5' : 'right-0.5'
                    }`}
                  />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Hero Banner Live Settings */}
      <div className="space-y-4 rounded-xl border border-[#E4E4E7] bg-white p-6 shadow-sm">
        <h4 className="text-sm font-semibold text-[#171717]">إعدادات الواجهة الأمامية (Hero Banner)</h4>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium">العنوان الرئيسي الكبير</label>
            <input
              value={sDraft.heroTitle || ''}
              onChange={(e) => updateDraft((d) => ({ ...d, heroTitle: e.target.value }))}
              placeholder="فخامة الحجر والبورسلان في مساحة معمارية واحدة"
              className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">نص الزر الرئيسي (CTA)</label>
            <input
              value={sDraft.heroCtaText || ''}
              onChange={(e) => updateDraft((d) => ({ ...d, heroCtaText: e.target.value }))}
              placeholder="تصفح المجموعات"
              className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium">الوصف التعريفي أسفل العنوان</label>
            <input
              value={sDraft.heroSubtitle || ''}
              onChange={(e) => updateDraft((d) => ({ ...d, heroSubtitle: e.target.value }))}
              placeholder="نخبة السيراميك والبورسلان الإيطالي والإسباني للمشاريع السكنية والتجارية."
              className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium">رابط صورة الواجهة الرئيسية (URL اختياري)</label>
            <input
              value={sDraft.heroImageUrl || ''}
              onChange={(e) => updateDraft((d) => ({ ...d, heroImageUrl: e.target.value }))}
              dir="ltr"
              placeholder="https://example.com/showroom-hero.jpg"
              className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm"
            />
            {previewHeroUrl && (
              <div className="mt-2 overflow-hidden rounded-lg border border-[#E4E4E7]">
                <SafeImage src={previewHeroUrl} alt="معاينة الواجهة" className="h-28 w-full object-cover" />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Brand Identity & Logo */}
      <div className="space-y-4 rounded-xl border border-[#E4E4E7] bg-white p-6 shadow-sm">
        <h4 className="text-sm font-semibold text-[#171717]">الهوية والتواصل</h4>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium">اسم المعرض</label>
            <input value={sDraft.storeName} onChange={(e) => updateDraft((d) => ({ ...d, storeName: e.target.value }))} className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">الشعار الفرعي (Tagline)</label>
            <input value={sDraft.storeTagline || ''} onChange={(e) => updateDraft((d) => ({ ...d, storeTagline: e.target.value }))} className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">رابط الشعار (URL فقط)</label>
            <input value={sDraft.logoUrl || ''} onChange={(e) => updateDraft((d) => ({ ...d, logoUrl: e.target.value }))} dir="ltr" placeholder="https://example.com/logo.png" className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm" />
            {previewLogoUrl && (
              <div className="mt-2 inline-flex items-center gap-2 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-2">
                <SafeImage src={previewLogoUrl} alt="معاينة الشعار" className="h-10 w-10 object-contain" />
                <span className="text-[11px] text-[#71717A]">معاينة الشعار</span>
              </div>
            )}
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">لون الهوية الأساسي (Accent Color)</label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="color"
                value={safeAccent}
                onChange={(e) => updateDraft((d) => ({ ...d, accentColor: e.target.value }))}
                className="h-9 w-12 cursor-pointer rounded border border-[#E4E4E7] bg-white p-0.5"
              />
              <input
                value={sDraft.accentColor || '#1E1D1B'}
                onChange={(e) => updateDraft((d) => ({ ...d, accentColor: e.target.value }))}
                dir="ltr"
                className="w-28 rounded-lg border border-[#E4E4E7] px-2.5 py-2 font-mono text-xs"
              />
              <div className="flex flex-wrap gap-1">
                {ACCENT_PRESETS.map((preset) => (
                  <button
                    key={preset.hex}
                    type="button"
                    title={preset.label}
                    onClick={() => updateDraft((d) => ({ ...d, accentColor: preset.hex }))}
                    className="rounded border border-[#E4E4E7] px-2 py-1 text-[10px] hover:bg-[#FAFAFA]"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium">رقم واتساب الاستفسار</label>
            <input value={sDraft.whatsappNumber} onChange={(e) => updateDraft((d) => ({ ...d, whatsappNumber: e.target.value }))} dir="ltr" className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 font-mono text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">رقم الهاتف</label>
            <input value={sDraft.phone || ''} onChange={(e) => updateDraft((d) => ({ ...d, phone: e.target.value }))} dir="ltr" className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 font-mono text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">العملة</label>
            <select
              value={sDraft.currency || 'IQD'}
              onChange={(e) => updateDraft((d) => ({ ...d, currency: e.target.value }))}
              className="w-full rounded-lg border border-[#E4E4E7] bg-white px-3 py-2 text-sm"
            >
              <option value="IQD">دينار عراقي (IQD)</option>
              <option value="USD">دولار أمريكي (USD)</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium">العنوان النصي</label>
            <input value={sDraft.address || ''} onChange={(e) => updateDraft((d) => ({ ...d, address: e.target.value }))} className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">أوقات العمل</label>
            <input
              value={sDraft.workingHours || ''}
              onChange={(e) => updateDraft((d) => ({ ...d, workingHours: e.target.value }))}
              placeholder="السبت – الخميس · 9:00 صباحاً – 8:00 مساءً"
              className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">رابط الموقع الجغرافي (Google Maps URL)</label>
            <input value={sDraft.mapUrl || ''} onChange={(e) => updateDraft((d) => ({ ...d, mapUrl: e.target.value }))} dir="ltr" placeholder="https://maps.google.com/..." className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-xs font-medium">إنستغرام</label>
              <input value={sDraft.instagramUrl || ''} onChange={(e) => updateDraft((d) => ({ ...d, instagramUrl: e.target.value }))} dir="ltr" placeholder="https://instagram.com/..." className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">فيسبوك</label>
              <input value={sDraft.facebookUrl || ''} onChange={(e) => updateDraft((d) => ({ ...d, facebookUrl: e.target.value }))} dir="ltr" placeholder="https://facebook.com/..." className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm" />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">تيك توك (TikTok)</label>
            <input value={sDraft.tiktokUrl || ''} onChange={(e) => updateDraft((d) => ({ ...d, tiktokUrl: e.target.value }))} dir="ltr" placeholder="https://tiktok.com/@..." className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">يوتيوب (YouTube)</label>
            <input value={sDraft.youtubeUrl || ''} onChange={(e) => updateDraft((d) => ({ ...d, youtubeUrl: e.target.value }))} dir="ltr" placeholder="https://youtube.com/@..." className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">تليجرام (Telegram)</label>
            <input value={sDraft.telegramUrl || ''} onChange={(e) => updateDraft((d) => ({ ...d, telegramUrl: e.target.value }))} dir="ltr" placeholder="https://t.me/..." className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">سناب شات (Snapchat)</label>
            <input value={sDraft.snapchatUrl || ''} onChange={(e) => updateDraft((d) => ({ ...d, snapchatUrl: e.target.value }))} dir="ltr" placeholder="https://snapchat.com/add/..." className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm" />
          </div>
        </div>

        {/* Custom Extra Social/Store Links */}
        <div className="space-y-2 rounded-xl border border-[#E4E4E7] bg-[#FAFAFA] p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#171717]">
              روابط مخصصة إضافية للمتجر ({(sDraft.customLinks || []).length}/8)
            </span>
            {(sDraft.customLinks || []).length < 8 && (
              <button
                type="button"
                onClick={() =>
                  updateDraft((d) => ({
                    ...d,
                    customLinks: [...(d.customLinks || []), { label: '', url: '' }],
                  }))
                }
                className="rounded-lg border border-[#18181B] bg-white px-2.5 py-1 text-[11px] font-medium"
              >
                + إضافة رابط
              </button>
            )}
          </div>
          {(sDraft.customLinks || []).map((lnk, idx) => (
            <div key={idx} className="grid grid-cols-1 gap-2 sm:grid-cols-12">
              <input
                placeholder="اسم الرابط (مثال: الكتالوج)"
                value={lnk.label}
                onChange={(e) =>
                  updateDraft((d) => ({
                    ...d,
                    customLinks: (d.customLinks || []).map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)),
                  }))
                }
                className="rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 text-xs sm:col-span-4"
              />
              <input
                placeholder="https://..."
                value={lnk.url}
                onChange={(e) =>
                  updateDraft((d) => ({
                    ...d,
                    customLinks: (d.customLinks || []).map((x, i) => (i === idx ? { ...x, url: e.target.value } : x)),
                  }))
                }
                dir="ltr"
                className="rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 text-xs sm:col-span-7"
              />
              <button
                type="button"
                onClick={() =>
                  updateDraft((d) => ({
                    ...d,
                    customLinks: (d.customLinks || []).filter((_, i) => i !== idx),
                  }))
                }
                className="rounded-lg border border-red-200 bg-white px-2 py-1 text-xs text-red-700 sm:col-span-1"
              >
                حذف
              </button>
            </div>
          ))}
        </div>
      </div>
        </>
      )}

      {/* Delivery, Accounting, Stock Threshold & Invoices (Allowed for main_admin & root_owner) */}
      <div className="space-y-4 rounded-xl border border-[#E4E4E7] bg-white p-6 shadow-sm">
        <h4 className="text-sm font-semibold text-[#171717]">إعدادات التوصيل والفواتير والمخزن</h4>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium">أجور التوصيل ({sDraft.currency})</label>
            <input
              type="number"
              min={0}
              placeholder="مثال: 15000 (اتركه فارغاً للمجاني)"
              value={numInputValue(sDraft.deliveryFee ?? 0)}
              onChange={(e) => updateDraft((d) => ({ ...d, deliveryFee: Math.max(0, parseNumInput(e.target.value)) }))}
              className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 font-mono text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">تنبيه انخفاض المخزن (كارتون)</label>
            <input
              type="number"
              min={0}
              placeholder="مثال: 20"
              value={numInputValue(sDraft.lowStockThreshold ?? 0)}
              onChange={(e) => updateDraft((d) => ({ ...d, lowStockThreshold: Math.max(0, Math.round(parseNumInput(e.target.value))) }))}
              className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 font-mono text-sm"
            />
          </div>
        </div>

        <GovernorateDeliveryEditor
          fees={sDraft.deliveryFeesByGovernorate}
          defaultFee={Number(sDraft.deliveryFee || 0)}
          currency={sDraft.currency || 'IQD'}
          theme="light"
          onChange={(nextFees) => updateDraft((d) => ({ ...d, deliveryFeesByGovernorate: nextFees }))}
        />

        <div>
          <label className="mb-1 block text-xs font-medium">ملاحظة تذييل الفاتورة المطبوعة</label>
          <input
            value={sDraft.invoiceFooterNote || ''}
            onChange={(e) => updateDraft((d) => ({ ...d, invoiceFooterNote: e.target.value }))}
            placeholder="شكراً لتعاملكم معنا — يرجى مراجعة البضاعة عند الاستلام."
            className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm"
          />
        </div>
      </div>

      {/* Descriptions & Policies */}
      <div className="space-y-4 rounded-xl border border-[#E4E4E7] bg-white p-6 shadow-sm">
        <h4 className="text-sm font-semibold text-[#171717]">الوصف والسياسات</h4>
        <div>
          <label className="mb-1 block text-xs font-medium">وصف المعرض</label>
          <textarea rows={2} value={sDraft.description || ''} onChange={(e) => updateDraft((d) => ({ ...d, description: e.target.value }))} className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm" />
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium">سياسة التوصيل</label>
            <textarea rows={3} value={sDraft.deliveryPolicy || ''} onChange={(e) => updateDraft((d) => ({ ...d, deliveryPolicy: e.target.value }))} className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 text-xs" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">سياسة الاستبدال</label>
            <textarea rows={3} value={sDraft.exchangePolicy || ''} onChange={(e) => updateDraft((d) => ({ ...d, exchangePolicy: e.target.value }))} className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 text-xs" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">سياسة الإرجاع</label>
            <textarea rows={3} value={sDraft.returnPolicy || ''} onChange={(e) => updateDraft((d) => ({ ...d, returnPolicy: e.target.value }))} className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 text-xs" />
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="rounded-xl bg-[#18181B] px-8 py-3 text-sm font-medium text-white shadow-sm transition hover:bg-[#27272A]">
          حفظ جميع الإعدادات
        </button>
        <button
          type="button"
          disabled={cacheBusy}
          onClick={async () => {
            setCacheBusy(true);
            try {
              const res = await rebuildAllCaches();
              onNotify(
                `تم تسريع الكاش بنجاح: ${res.productsCount} منتج (${res.publicKb} KB)، ${res.mainPricesCount} سعر رئيسي (${res.mainPricesKb} KB)، و${res.branchesUpdated} واجهة مبيعات.`
              );
            } catch (err) {
              onNotify(err instanceof Error ? err.message : 'تعذر تحديث الكاش.');
            } finally {
              setCacheBusy(false);
            }
          }}
          className="rounded-xl border border-emerald-700 bg-emerald-50 px-5 py-3 text-xs font-semibold text-emerald-900 transition hover:bg-emerald-100 disabled:opacity-50"
        >
          {cacheBusy ? 'جارٍ ضغط وتسريع الكاش...' : 'تحديث وتسريع الكاش (تقليل القراءات)'}
        </button>
        {settingsDirty && (
          <button
            type="button"
            onClick={() => {
              setSDraft(settings);
              setSettingsDirty(false);
            }}
            className="rounded-xl border border-[#E4E4E7] bg-white px-5 py-3 text-xs font-medium hover:bg-[#F7F6F3]"
          >
            إلغاء التعديلات غير المحفوظة
          </button>
        )}
      </div>
    </form>
  );
}
