/* -------------------------------------------------------------------------- */
/*  Free In-App + Browser/Phone Web Notifications & Multi-Reminders Engine    */
/*  - Zero email cost, zero extra Firestore reads                             */
/*  - Service Worker + Notification API for desktop/Android OS alerts         */
/*  - Gentle Web Audio chime (zero downloaded audio files)                    */
/*  - Customizable automatic rules + unlimited custom scheduled reminders     */
/* -------------------------------------------------------------------------- */

export type NotificationCategory = 'orders' | 'installments' | 'inventory' | 'quota' | 'reminders' | 'system';

export type ReminderRepeat = 'once' | 'daily' | 'weekly' | 'monthly';

export interface NotificationItem {
  id: string;
  title: string;
  body: string;
  category: NotificationCategory;
  severity: 'info' | 'warning' | 'urgent' | 'success';
  createdAt: number;
  read: boolean;
  targetSection?: string; // admin/owner tab to open on click
  dedupeKey?: string;
}

export interface CustomReminderRule {
  id: string;
  title: string;
  body: string;
  category: NotificationCategory;
  dueDateTime: string; // ISO local datetime string YYYY-MM-DDTHH:mm
  repeat: ReminderRepeat;
  enabled: boolean;
  sendInApp: boolean;
  sendBrowser: boolean;
  lastFiredKey?: string;
  createdAt: number;
}

export interface NotificationPreferences {
  inAppEnabled: boolean;
  browserPushEnabled: boolean;
  soundEnabled: boolean;
  notifyNewOrders: boolean;
  notifyInstallments: boolean;
  installmentDaysBefore: number;
  notifyLowStock: boolean;
  notifyQuotaWarning: boolean;
  quotaWarningPercent: number;
}

export type BrowserPermissionState = 'granted' | 'denied' | 'default' | 'unsupported';

const ITEMS_KEY = 'ceramic_notifications_items_v1';
const PREFS_KEY = 'ceramic_notifications_prefs_v1';
const REMINDERS_KEY = 'ceramic_notifications_reminders_v1';
const FIRED_KEYS_KEY = 'ceramic_notifications_fired_v1';
const MAX_ITEMS = 80;

export const DEFAULT_NOTIFICATION_PREFS: NotificationPreferences = {
  inAppEnabled: true,
  browserPushEnabled: false,
  soundEnabled: true,
  notifyNewOrders: true,
  notifyInstallments: true,
  installmentDaysBefore: 3,
  notifyLowStock: true,
  notifyQuotaWarning: true,
  quotaWarningPercent: 70,
};

export const NOTIFICATION_CATEGORY_LABELS: Record<NotificationCategory, string> = {
  orders: 'الطلبات',
  installments: 'الأقساط والديون',
  inventory: 'المخزون',
  quota: 'استهلاك الخطة',
  reminders: 'تذكير مخصص',
  system: 'النظام',
};

export const REMINDER_REPEAT_LABELS: Record<ReminderRepeat, string> = {
  once: 'مرة واحدة',
  daily: 'يومياً',
  weekly: 'أسبوعياً',
  monthly: 'شهرياً',
};

type Listener = () => void;
const subscribers = new Set<Listener>();
let swRegistration: ServiceWorkerRegistration | null = null;
let swAttempted = false;

function emit() {
  subscribers.forEach((fn) => {
    try {
      fn();
    } catch {
      // ignore subscriber errors
    }
  });
}

function safeLoad<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeSave(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore quota/private-mode errors
  }
}

/* ----------------------------- In-Memory Cache ---------------------------- */
let itemsCache: NotificationItem[] | null = null;
let prefsCache: NotificationPreferences | null = null;
let remindersCache: CustomReminderRule[] | null = null;
let firedKeysCache: Record<string, number> | null = null;

function ensureItems(): NotificationItem[] {
  if (!itemsCache) {
    const loaded = safeLoad<NotificationItem[]>(ITEMS_KEY, []);
    itemsCache = Array.isArray(loaded) ? loaded.slice(0, MAX_ITEMS) : [];
  }
  return itemsCache;
}

function ensurePrefs(): NotificationPreferences {
  if (!prefsCache) {
    prefsCache = {
      ...DEFAULT_NOTIFICATION_PREFS,
      ...safeLoad<Partial<NotificationPreferences>>(PREFS_KEY, {}),
    };
  }
  return prefsCache;
}

function ensureReminders(): CustomReminderRule[] {
  if (!remindersCache) {
    const loaded = safeLoad<CustomReminderRule[]>(REMINDERS_KEY, []);
    remindersCache = Array.isArray(loaded) ? loaded : [];
  }
  return remindersCache;
}

function ensureFiredKeys(): Record<string, number> {
  if (!firedKeysCache) {
    const loaded = safeLoad<Record<string, number>>(FIRED_KEYS_KEY, {});
    firedKeysCache = loaded && typeof loaded === 'object' ? loaded : {};
    // Prune entries older than 14 days
    const cutoff = Date.now() - 14 * 86_400_000;
    let changed = false;
    for (const [k, ts] of Object.entries(firedKeysCache)) {
      if (ts < cutoff) {
        delete firedKeysCache[k];
        changed = true;
      }
    }
    if (changed) safeSave(FIRED_KEYS_KEY, firedKeysCache);
  }
  return firedKeysCache;
}

/* ------------------------- Audio Chime (0 KB Asset) ----------------------- */
let audioCtx: AudioContext | null = null;

export function playNotificationChime(severity: NotificationItem['severity'] = 'info'): void {
  if (typeof window === 'undefined') return;
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume().catch(() => {});
    }
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    const freqs =
      severity === 'urgent' ? [880, 1174] : severity === 'warning' ? [659, 784] : [587, 880];
    osc.frequency.setValueAtTime(freqs[0], now);
    osc.frequency.setValueAtTime(freqs[1], now + 0.09);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);

    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.36);
  } catch {
    // Autoplay blocked or audio unavailable — ignore silently
  }
}

/* -------------------- Service Worker & Browser Push API ------------------- */
export function getBrowserNotificationPermission(): BrowserPermissionState {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return window.Notification.permission as BrowserPermissionState;
}

export async function registerNotificationServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (swAttempted) return swRegistration;
  swAttempted = true;
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    swRegistration = reg;
    return reg;
  } catch {
    return null;
  }
}

export async function requestBrowserNotificationPermission(): Promise<BrowserPermissionState> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    const res = await window.Notification.requestPermission();
    if (res === 'granted') {
      void registerNotificationServiceWorker();
      updateNotificationPreferences({ browserPushEnabled: true });
    } else if (res === 'denied') {
      updateNotificationPreferences({ browserPushEnabled: false });
    }
    emit();
    return res as BrowserPermissionState;
  } catch {
    return getBrowserNotificationPermission();
  }
}

async function dispatchOsNotification(item: NotificationItem): Promise<boolean> {
  if (getBrowserNotificationPermission() !== 'granted') return false;
  const targetUrl =
    item.targetSection === 'quota' && typeof window !== 'undefined' && window.location.pathname.includes('owner')
      ? '/owner-vault'
      : '/admin';
  const options: NotificationOptions = {
    body: item.body,
    tag: item.dedupeKey || item.id,
    dir: 'rtl',
    lang: 'ar',
    renotify: false,
    data: {
      url: targetUrl,
      section: item.targetSection || 'overview',
      itemId: item.id,
    },
  } as NotificationOptions;

  try {
    const reg = swRegistration ?? (await registerNotificationServiceWorker());
    if (reg && typeof reg.showNotification === 'function') {
      await reg.showNotification(item.title, options);
      return true;
    }
  } catch {
    // Fallback to direct window Notification constructor below
  }

  try {
    const n = new window.Notification(item.title, options);
    n.onclick = () => {
      window.focus();
      n.close();
      window.dispatchEvent(
        new CustomEvent('ceramic-notification-navigate', {
          detail: { section: item.targetSection || 'overview' },
        })
      );
    };
    return true;
  } catch {
    return false;
  }
}

/* ---------------------------- Public Read/Write --------------------------- */
export function subscribeNotifications(listener: Listener): () => void {
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}

export function getNotificationItems(): NotificationItem[] {
  return [...ensureItems()];
}

export function getUnreadNotificationCount(): number {
  return ensureItems().reduce((s, i) => s + (i.read ? 0 : 1), 0);
}

export function getNotificationPreferences(): NotificationPreferences {
  return { ...ensurePrefs() };
}

export function updateNotificationPreferences(patch: Partial<NotificationPreferences>): void {
  prefsCache = { ...ensurePrefs(), ...patch };
  safeSave(PREFS_KEY, prefsCache);
  emit();
}

export function getCustomReminders(): CustomReminderRule[] {
  return [...ensureReminders()];
}

export function upsertCustomReminder(
  input: Omit<CustomReminderRule, 'id' | 'createdAt'> & { id?: string }
): CustomReminderRule {
  const list = ensureReminders();
  const existingIdx = input.id ? list.findIndex((r) => r.id === input.id) : -1;
  const record: CustomReminderRule = {
    ...input,
    id: input.id || `rem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    createdAt: existingIdx >= 0 ? list[existingIdx].createdAt : Date.now(),
  };
  if (existingIdx >= 0) {
    list[existingIdx] = record;
  } else {
    list.unshift(record);
  }
  remindersCache = [...list];
  safeSave(REMINDERS_KEY, remindersCache);
  emit();
  return record;
}

export function toggleCustomReminder(id: string, enabled: boolean): void {
  const list = ensureReminders().map((r) => (r.id === id ? { ...r, enabled } : r));
  remindersCache = list;
  safeSave(REMINDERS_KEY, remindersCache);
  emit();
}

export function deleteCustomReminder(id: string): void {
  const list = ensureReminders().filter((r) => r.id !== id);
  remindersCache = list;
  safeSave(REMINDERS_KEY, remindersCache);
  emit();
}

export function markNotificationRead(id: string): void {
  itemsCache = ensureItems().map((i) => (i.id === id ? { ...i, read: true } : i));
  safeSave(ITEMS_KEY, itemsCache);
  emit();
}

export function markAllNotificationsRead(): void {
  itemsCache = ensureItems().map((i) => (i.read ? i : { ...i, read: true }));
  safeSave(ITEMS_KEY, itemsCache);
  emit();
}

export function deleteNotification(id: string): void {
  itemsCache = ensureItems().filter((i) => i.id !== id);
  safeSave(ITEMS_KEY, itemsCache);
  emit();
}

export function clearAllNotifications(): void {
  itemsCache = [];
  safeSave(ITEMS_KEY, itemsCache);
  emit();
}

export function pushNotification(params: {
  title: string;
  body: string;
  category: NotificationCategory;
  severity?: NotificationItem['severity'];
  targetSection?: string;
  dedupeKey?: string;
  forceBrowser?: boolean;
  forceInApp?: boolean;
  forceSound?: boolean;
  cooldownMs?: number;
}): NotificationItem | null {
  const prefs = ensurePrefs();
  const fired = ensureFiredKeys();
  const now = Date.now();
  const cooldown = params.cooldownMs ?? 6 * 3600_000;

  if (params.dedupeKey) {
    const last = fired[params.dedupeKey];
    if (last && now - last < cooldown) return null;
    fired[params.dedupeKey] = now;
    safeSave(FIRED_KEYS_KEY, fired);
  }

  const item: NotificationItem = {
    id: `ntf_${now}_${Math.random().toString(36).slice(2, 6)}`,
    title: params.title,
    body: params.body,
    category: params.category,
    severity: params.severity ?? 'info',
    createdAt: now,
    read: false,
    targetSection: params.targetSection,
    dedupeKey: params.dedupeKey,
  };

  if (params.forceInApp ?? prefs.inAppEnabled) {
    itemsCache = [item, ...ensureItems()].slice(0, MAX_ITEMS);
    safeSave(ITEMS_KEY, itemsCache);
    emit();
  }

  if (params.forceSound ?? prefs.soundEnabled) {
    playNotificationChime(item.severity);
  }

  if (params.forceBrowser ?? prefs.browserPushEnabled) {
    void dispatchOsNotification(item);
  }

  return item;
}

export async function sendTestNotification(): Promise<{ inApp: boolean; browser: boolean }> {
  const prefs = ensurePrefs();
  const item = pushNotification({
    title: 'إشعار تجريبي — قصر السيراميك',
    body: 'تم تفعيل الإشعارات بنجاح! ستصلك تنبيهات الطلبات والأقساط والتذكيرات هنا مباشرة وبدون بريد.',
    category: 'system',
    severity: 'success',
    targetSection: 'settings',
    forceInApp: true,
    forceBrowser: false,
    forceSound: prefs.soundEnabled,
  });

  let browserOk = false;
  if (getBrowserNotificationPermission() === 'granted' && item) {
    browserOk = await dispatchOsNotification(item);
  }
  return { inApp: Boolean(item), browser: browserOk };
}

/* --------------------- Reminder Schedule Evaluator ------------------------ */
export function evaluateDueCustomReminders(nowMs = Date.now()): number {
  const reminders = ensureReminders();
  if (reminders.length === 0) return 0;

  const nowDate = new Date(nowMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const todayStr = `${nowDate.getFullYear()}-${pad(nowDate.getMonth() + 1)}-${pad(nowDate.getDate())}`;
  const nowHm = nowDate.getHours() * 60 + nowDate.getMinutes();

  let triggered = 0;
  let dirty = false;

  const updated = reminders.map((rem) => {
    if (!rem.enabled || !rem.dueDateTime) return rem;
    const due = new Date(rem.dueDateTime);
    if (Number.isNaN(due.getTime())) return rem;

    const dueHm = due.getHours() * 60 + due.getMinutes();
    let shouldFire = false;
    let fireKey = '';

    if (rem.repeat === 'once') {
      if (nowMs >= due.getTime() && rem.lastFiredKey !== 'once_done') {
        shouldFire = true;
        fireKey = 'once_done';
      }
    } else if (rem.repeat === 'daily') {
      if (nowMs >= due.getTime() - 86_400_000 && nowHm >= dueHm && rem.lastFiredKey !== todayStr) {
        shouldFire = true;
        fireKey = todayStr;
      }
    } else if (rem.repeat === 'weekly') {
      if (nowDate.getDay() === due.getDay() && nowHm >= dueHm && rem.lastFiredKey !== todayStr) {
        shouldFire = true;
        fireKey = todayStr;
      }
    } else if (rem.repeat === 'monthly') {
      if (nowDate.getDate() === due.getDate() && nowHm >= dueHm && rem.lastFiredKey !== todayStr) {
        shouldFire = true;
        fireKey = todayStr;
      }
    }

    if (shouldFire) {
      dirty = true;
      triggered += 1;
      pushNotification({
        title: rem.title || 'تذكير مجدول',
        body: rem.body || 'حان موعد التذكير الذي قمت بضبطه.',
        category: rem.category || 'reminders',
        severity: 'warning',
        targetSection:
          rem.category === 'orders'
            ? 'orders'
            : rem.category === 'installments'
            ? 'debts'
            : rem.category === 'inventory'
            ? 'inventory'
            : rem.category === 'quota'
            ? 'quota'
            : 'settings',
        forceInApp: rem.sendInApp,
        forceBrowser: rem.sendBrowser,
        dedupeKey: `rem_${rem.id}_${fireKey}`,
        cooldownMs: 8 * 3600_000,
      });
      return {
        ...rem,
        lastFiredKey: fireKey,
        enabled: rem.repeat === 'once' ? false : rem.enabled,
      };
    }
    return rem;
  });

  if (dirty) {
    remindersCache = updated;
    safeSave(REMINDERS_KEY, updated);
    emit();
  }
  return triggered;
}

export type ReminderPresetGroup =
  | 'all'
  | 'customers_installments'
  | 'orders_sales'
  | 'invoices_accounts'
  | 'inventory_showroom'
  | 'system_reports';

export const REMINDER_PRESET_GROUP_LABELS: Record<ReminderPresetGroup, string> = {
  all: 'الكل',
  customers_installments: 'العملاء والأقساط',
  orders_sales: 'الطلبات والمبيعات',
  invoices_accounts: 'الفواتير والحسابات',
  inventory_showroom: 'المخزون والمعرض',
  system_reports: 'النظام والتقارير',
};

export interface ReminderPresetTemplate {
  id: string;
  group: Exclude<ReminderPresetGroup, 'all'>;
  category: NotificationCategory;
  title: string;
  body: string;
  repeat: ReminderRepeat;
  defaultHour: number;
  defaultMinute?: number;
  defaultDayOfMonth?: number;
  sendInApp: boolean;
  sendBrowser: boolean;
}

export const REMINDER_PRESET_TEMPLATES: ReminderPresetTemplate[] = [
  // العملاء والأقساط
  {
    id: 'preset_inst_due_soon',
    group: 'customers_installments',
    category: 'installments',
    title: 'متابعة أقساط العملاء قريبة الاستحقاق',
    body: 'راجع قائمة العملاء المستحق عليهم قسط خلال الأيام القادمة وتواصل معهم للتذكير الودي.',
    repeat: 'daily',
    defaultHour: 10,
    sendInApp: true,
    sendBrowser: true,
  },
  {
    id: 'preset_inst_overdue',
    group: 'customers_installments',
    category: 'installments',
    title: 'مطالبة بالأقساط المتأخرة',
    body: 'افحص ملفات الديون والأقساط المتجاوزة لتاريخ الاستحقاق وأرسل رسالة متابعة رسمية.',
    repeat: 'weekly',
    defaultHour: 11,
    sendInApp: true,
    sendBrowser: true,
  },
  {
    id: 'preset_customer_followup',
    group: 'customers_installments',
    category: 'installments',
    title: 'اتصال متابعة بعملاء العروض',
    body: 'تواصل مع العملاء الذين استفسروا عن أسعار السيراميك أو حجزوا عينات خلال الأسبوع.',
    repeat: 'weekly',
    defaultHour: 13,
    sendInApp: true,
    sendBrowser: false,
  },
  {
    id: 'preset_guarantor_check',
    group: 'customers_installments',
    category: 'installments',
    title: 'التحقق من وثائق الكفلاء والعقود',
    body: 'راجع ملفات عقود البيع بالتقسيط الجديدة وتأكد من اكتمال بيانات الكفيل والكمبيالات.',
    repeat: 'monthly',
    defaultHour: 12,
    defaultDayOfMonth: 5,
    sendInApp: true,
    sendBrowser: true,
  },
  // الطلبات والمبيعات
  {
    id: 'preset_orders_review',
    group: 'orders_sales',
    category: 'orders',
    title: 'مراجعة الطلبات الجديدة الواردة',
    body: 'تأكد من فحص جميع الطلبات قيد الانتظار وتحديث حالتها وتأكيد أجور التوصيل للمحافظة.',
    repeat: 'daily',
    defaultHour: 9,
    sendInApp: true,
    sendBrowser: true,
  },
  {
    id: 'preset_orders_dispatch',
    group: 'orders_sales',
    category: 'orders',
    title: 'تجهيز الطلبات المعتمدة للشحن',
    body: 'نسّق مع المخزن وأصحاب سيارات التوصيل لتحميل الطلبات المؤكدة قبل انتهاء الدوام.',
    repeat: 'daily',
    defaultHour: 14,
    sendInApp: true,
    sendBrowser: true,
  },
  {
    id: 'preset_delivery_followup',
    group: 'orders_sales',
    category: 'orders',
    title: 'تأكيد وصول الشحنات للمحافظات',
    body: 'تأكد من تسليم الطلبات المرسلة إلى أصحابها واستلام واصل المبلغ الكامل دون نواقص.',
    repeat: 'daily',
    defaultHour: 18,
    sendInApp: true,
    sendBrowser: false,
  },
  {
    id: 'preset_daily_sales_summary',
    group: 'orders_sales',
    category: 'orders',
    title: 'ملخص المبيعات وإغلاق اليوم',
    body: 'راجع إجمالي مبيعات اليوم، عدد الكراتين والأمتار المباعة، والمبالغ المستلمة.',
    repeat: 'daily',
    defaultHour: 21,
    sendInApp: true,
    sendBrowser: true,
  },
  // الفواتير والحسابات
  {
    id: 'preset_monthly_invoices',
    group: 'invoices_accounts',
    category: 'reminders',
    title: 'إصدار ومراجعة الفواتير الشهرية',
    body: 'اجمع فواتير البيع والشراء لهذا الشهر، وتأكد من مطابقة الواصل والباقي لجميع العملاء.',
    repeat: 'monthly',
    defaultHour: 10,
    defaultDayOfMonth: 1,
    sendInApp: true,
    sendBrowser: true,
  },
  {
    id: 'preset_suppliers_settlement',
    group: 'invoices_accounts',
    category: 'reminders',
    title: 'تسوية حسابات الموردين والمستوردين',
    body: 'راجع كشوفات الموردين، الدفعات المستحقة للشحنات الجديدة، ومواعيد التسليم القادمة.',
    repeat: 'monthly',
    defaultHour: 11,
    defaultDayOfMonth: 15,
    sendInApp: true,
    sendBrowser: true,
  },
  {
    id: 'preset_staff_salaries',
    group: 'invoices_accounts',
    category: 'reminders',
    title: 'صرف رواتب الموظفين والعمولات',
    body: 'جهّز كشف رواتب فريق المعرض والمخزن واحتسب مكافآت المبيعات الشهرية.',
    repeat: 'monthly',
    defaultHour: 12,
    defaultDayOfMonth: 28,
    sendInApp: true,
    sendBrowser: true,
  },
  {
    id: 'preset_weekly_cashbox',
    group: 'invoices_accounts',
    category: 'reminders',
    title: 'مطابقة الصندوق والمصاريف الأسبوعية',
    body: 'جرد النقد الداخل والخارج ومقارنته بسجل الفواتير والمصاريف التشغيلية للمعرض.',
    repeat: 'weekly',
    defaultHour: 19,
    sendInApp: true,
    sendBrowser: true,
  },
  // المخزون والمعرض
  {
    id: 'preset_monthly_inventory',
    group: 'inventory_showroom',
    category: 'inventory',
    title: 'جرد المخزن الشهري للسيراميك والبورسلين',
    body: 'طابق أرصدة الكراتين والقطع الفعلية في المخزن مع الأرقام المسجلة في النظام.',
    repeat: 'monthly',
    defaultHour: 9,
    defaultDayOfMonth: 25,
    sendInApp: true,
    sendBrowser: true,
  },
  {
    id: 'preset_reorder_low_stock',
    group: 'inventory_showroom',
    category: 'inventory',
    title: 'إعادة طلب الأصناف القريبة من النفاد',
    body: 'راجع قائمة الموديلات الأكثر طلباً التي وصل رصيدها للحد الأدنى لطلب وجبة جديدة.',
    repeat: 'weekly',
    defaultHour: 10,
    sendInApp: true,
    sendBrowser: true,
  },
  {
    id: 'preset_seasonal_prices',
    group: 'inventory_showroom',
    category: 'inventory',
    title: 'تحديث أسعار العروض الموسمية والفروع',
    body: 'راجع أسعار البيع وتكلفة الشراء وتأكد من تناسب الأسعار في المعرض الرئيسي والأفرع.',
    repeat: 'monthly',
    defaultHour: 13,
    defaultDayOfMonth: 10,
    sendInApp: true,
    sendBrowser: false,
  },
  {
    id: 'preset_showroom_samples',
    group: 'inventory_showroom',
    category: 'inventory',
    title: 'فحص عينات وصور منتجات المعرض',
    body: 'تأكد من وضوح صور المنتجات المنشورة وتطابق المقاسات الحقيقية وتعبئة الكارتون.',
    repeat: 'monthly',
    defaultHour: 15,
    defaultDayOfMonth: 20,
    sendInApp: true,
    sendBrowser: false,
  },
  // النظام والتقارير
  {
    id: 'preset_quota_review',
    group: 'system_reports',
    category: 'quota',
    title: 'مراجعة استهلاك خطة Firestore اليومية',
    body: 'تحقق من لوحة الاستهلاك للتأكد من بقاء القراءات والكتابات ضمن الحد المجاني بأمان.',
    repeat: 'weekly',
    defaultHour: 16,
    sendInApp: true,
    sendBrowser: true,
  },
  {
    id: 'preset_pdf_backup',
    group: 'system_reports',
    category: 'system',
    title: 'أخذ نسخة تقارير PDF شهرية للأرشيف',
    body: 'قم بتصدير تقارير الجرد والمبيعات والديون بصيغة PDF وحفظها في أرشيفك المحلي.',
    repeat: 'monthly',
    defaultHour: 20,
    defaultDayOfMonth: 29,
    sendInApp: true,
    sendBrowser: true,
  },
];

export function buildPresetDueDateTime(preset: ReminderPresetTemplate): string {
  const now = new Date();
  const target = new Date(now);
  target.setSeconds(0, 0);
  target.setHours(preset.defaultHour, preset.defaultMinute ?? 0, 0, 0);
  if (preset.repeat === 'monthly' && preset.defaultDayOfMonth) {
    target.setDate(Math.min(28, Math.max(1, preset.defaultDayOfMonth)));
    if (target.getTime() <= now.getTime()) {
      target.setMonth(target.getMonth() + 1);
    }
  } else if (target.getTime() <= now.getTime()) {
    target.setDate(target.getDate() + 1);
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}T${pad(target.getHours())}:${pad(target.getMinutes())}`;
}

