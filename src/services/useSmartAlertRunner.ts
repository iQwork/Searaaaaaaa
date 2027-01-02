import { useEffect, useRef } from 'react';
import type { InventoryRecord, InvoiceRecord, OrderRecord } from '../types/commerce';
import { onVisibilityResume } from './browserComputeEngine';
import { getQuotaSnapshot, subscribeQuotaMeter } from './firestoreQuotaTracker';
import {
  evaluateDueCustomReminders,
  getNotificationPreferences,
  pushNotification,
  registerNotificationServiceWorker,
} from './notificationEngine';

interface SmartAlertInputs {
  enabled: boolean;
  orders?: OrderRecord[];
  invoices?: InvoiceRecord[];
  inventory?: InventoryRecord[];
  lowStockThreshold?: number;
  onNavigateSection?: (section: string) => void;
}

/**
 * Zero-read smart alert evaluator.
 * Watches already-loaded React state + local quota meter + scheduled custom reminders.
 */
export function useSmartAlertRunner({
  enabled,
  orders = [],
  invoices = [],
  inventory = [],
  lowStockThreshold = 20,
  onNavigateSection,
}: SmartAlertInputs): void {
  const seenOrderIdsRef = useRef<Set<string>>(new Set());
  const ordersPrimedRef = useRef(false);
  const navRef = useRef(onNavigateSection);
  navRef.current = onNavigateSection;

  // Register Service Worker & wire notification click routing
  useEffect(() => {
    if (!enabled) return;
    void registerNotificationServiceWorker();

    const onSwMsg = (event: MessageEvent) => {
      const data = event.data as { type?: string; section?: string } | undefined;
      if (data?.type === 'CERAMIC_NOTIFICATION_CLICK' && data.section && navRef.current) {
        navRef.current(data.section);
      }
    };
    const onCustomNav = (event: Event) => {
      const detail = (event as CustomEvent<{ section?: string }>).detail;
      if (detail?.section && navRef.current) {
        navRef.current(detail.section);
      }
    };
    navigator.serviceWorker?.addEventListener('message', onSwMsg);
    window.addEventListener('ceramic-notification-navigate', onCustomNav);
    return () => {
      navigator.serviceWorker?.removeEventListener('message', onSwMsg);
      window.removeEventListener('ceramic-notification-navigate', onCustomNav);
    };
  }, [enabled]);

  // Scheduled custom reminders evaluator (30s gentle tick + instant catch-up on tab resume)
  useEffect(() => {
    if (!enabled) return;
    evaluateDueCustomReminders();
    const id = window.setInterval(() => {
      evaluateDueCustomReminders();
    }, 30_000);
    const unsubVis = onVisibilityResume(() => {
      evaluateDueCustomReminders();
    });
    return () => {
      window.clearInterval(id);
      unsubVis();
    };
  }, [enabled]);

  // 1) New Orders detection (0 extra reads)
  useEffect(() => {
    if (!enabled) return;
    const prefs = getNotificationPreferences();
    if (!prefs.notifyNewOrders) return;

    if (!ordersPrimedRef.current) {
      if (orders.length > 0) {
        ordersPrimedRef.current = true;
        orders.forEach((o) => seenOrderIdsRef.current.add(o.id));
        const pendingCount = orders.filter(
          (o) => o.status === 'pending' || o.status === 'under_review'
        ).length;
        if (pendingCount > 0) {
          pushNotification({
            title: `لديك ${pendingCount} طلبات بانتظار المراجعة`,
            body: 'افتح قسم الطلبات لمراجعة واعتماد الطلبات الجديدة.',
            category: 'orders',
            severity: 'info',
            targetSection: 'orders',
            dedupeKey: `orders_pending_summary_${pendingCount}`,
            cooldownMs: 6 * 3600_000,
          });
        }
      }
      return;
    }

    for (const o of orders) {
      if (!seenOrderIdsRef.current.has(o.id)) {
        seenOrderIdsRef.current.add(o.id);
        if (o.status === 'pending' || o.status === 'under_review') {
          pushNotification({
            title: `طلب جديد: ${o.orderNumber}`,
            body: `العميل: ${o.customerName} — ${o.sourceType === 'branch' ? `فرع ${o.branchId}` : 'المتجر الرئيسي'}`,
            category: 'orders',
            severity: 'urgent',
            targetSection: 'orders',
            dedupeKey: `order_new_${o.id}`,
            cooldownMs: 24 * 3600_000,
          });
        }
      }
    }
  }, [enabled, orders]);

  // 2) Installments & Debts due alerts (0 extra reads)
  useEffect(() => {
    if (!enabled || invoices.length === 0) return;
    const prefs = getNotificationPreferences();
    if (!prefs.notifyInstallments) return;

    const now = Date.now();
    const dayMs = 86_400_000;
    const leadMs = Math.max(0, prefs.installmentDaysBefore) * dayMs;
    const todayKey = new Date(now).toISOString().slice(0, 10);

    for (const inv of invoices) {
      const rem = Number(inv.remainingAmount || 0);
      if (rem <= 0 || !inv.firstDueDate) continue;
      const dueDate = new Date(inv.firstDueDate);
      if (Number.isNaN(dueDate.getTime())) continue;

      const diff = dueDate.getTime() - now;
      if (diff <= leadMs) {
        const overdue = diff < -dayMs;
        pushNotification({
          title: overdue
            ? `قسط متأخر: ${inv.customerName}`
            : `موعد قسط قريب: ${inv.customerName}`,
          body: `فاتورة ${inv.invoiceNumber} — المتبقي: ${rem.toLocaleString('en-US')} — الاستحقاق: ${inv.firstDueDate}`,
          category: 'installments',
          severity: overdue ? 'urgent' : 'warning',
          targetSection: 'debts',
          dedupeKey: `inst_${inv.id}_${todayKey}`,
          cooldownMs: 18 * 3600_000,
        });
      }
    }
  }, [enabled, invoices]);

  // 3) Low Stock alerts (0 extra reads)
  useEffect(() => {
    if (!enabled || inventory.length === 0) return;
    const prefs = getNotificationPreferences();
    if (!prefs.notifyLowStock) return;

    const lowCount = inventory.filter((i) => Number(i.cartonsAvailable || 0) <= lowStockThreshold).length;
    if (lowCount > 0) {
      const todayKey = new Date().toISOString().slice(0, 10);
      pushNotification({
        title: `تنبيه مخزون: ${lowCount} أصناف قاربت على النفاد`,
        body: `يوجد ${lowCount} صنف برصيد أقل أو يساوي ${lowStockThreshold} كارتون.`,
        category: 'inventory',
        severity: 'warning',
        targetSection: 'inventory',
        dedupeKey: `low_stock_${todayKey}_${lowCount}`,
        cooldownMs: 12 * 3600_000,
      });
    }
  }, [enabled, inventory, lowStockThreshold]);

  // 4) Daily Firestore Free-Tier Quota warning (0 extra reads)
  useEffect(() => {
    if (!enabled) return;
    const checkQuota = () => {
      const prefs = getNotificationPreferences();
      if (!prefs.notifyQuotaWarning) return;
      const snap = getQuotaSnapshot();
      const maxPct = Math.max(
        (snap.today.reads / snap.limits.reads) * 100,
        (snap.today.writes / snap.limits.writes) * 100,
        (snap.today.deletes / snap.limits.deletes) * 100
      );
      if (maxPct >= prefs.quotaWarningPercent) {
        const rounded = Math.floor(maxPct);
        pushNotification({
          title: `تحذير خطة Firestore: وصلت إلى ${rounded}%`,
          body: `القراءات اليوم: ${snap.today.reads.toLocaleString('en-US')} / ${snap.limits.reads.toLocaleString('en-US')}. راجع قسم استهلاك الخطة.`,
          category: 'quota',
          severity: maxPct >= 85 ? 'urgent' : 'warning',
          targetSection: 'quota',
          dedupeKey: `quota_${snap.today.dateKey}_${Math.floor(maxPct / 10) * 10}`,
          cooldownMs: 6 * 3600_000,
        });
      }
    };
    checkQuota();
    return subscribeQuotaMeter(checkQuota);
  }, [enabled]);
}
