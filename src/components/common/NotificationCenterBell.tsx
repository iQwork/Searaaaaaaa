import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  BellRing,
  CheckCheck,
  Clock,
  Database,
  HandCoins,
  Settings,
  ShoppingCart,
  Trash2,
  Warehouse,
  X,
} from 'lucide-react';
import {
  clearAllNotifications,
  deleteNotification,
  getBrowserNotificationPermission,
  getNotificationItems,
  getNotificationPreferences,
  markAllNotificationsRead,
  markNotificationRead,
  NOTIFICATION_CATEGORY_LABELS,
  requestBrowserNotificationPermission,
  subscribeNotifications,
  type BrowserPermissionState,
  type NotificationCategory,
  type NotificationItem,
} from '../../services/notificationEngine';

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'الآن';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `منذ ${diffMin} د`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `منذ ${diffHr} س`;
  const diffDays = Math.floor(diffHr / 24);
  return `منذ ${diffDays} ي`;
}

function categoryIcon(cat: NotificationCategory) {
  switch (cat) {
    case 'orders':
      return ShoppingCart;
    case 'installments':
      return HandCoins;
    case 'inventory':
      return Warehouse;
    case 'quota':
      return Database;
    case 'reminders':
      return Clock;
    default:
      return Bell;
  }
}

interface NotificationCenterBellProps {
  theme?: 'light' | 'dark';
  onNavigateSection?: (section: string) => void;
  onOpenSettings?: () => void;
}

export function NotificationCenterBell({
  theme = 'light',
  onNavigateSection,
  onOpenSettings,
}: NotificationCenterBellProps) {
  const dark = theme === 'dark';
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<'all' | NotificationCategory>('all');
  const [items, setItems] = useState<NotificationItem[]>(() => getNotificationItems());
  const [perm, setPerm] = useState<BrowserPermissionState>(() => getBrowserNotificationPermission());
  const [prefs, setPrefs] = useState(() => getNotificationPreferences());
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const sync = () => {
      setItems(getNotificationItems());
      setPerm(getBrowserNotificationPermission());
      setPrefs(getNotificationPreferences());
    };
    const unsub = subscribeNotifications(sync);
    return unsub;
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  const unreadCount = useMemo(() => items.reduce((s, i) => s + (i.read ? 0 : 1), 0), [items]);

  const filteredItems = useMemo(() => {
    if (filter === 'all') return items;
    return items.filter((i) => i.category === filter);
  }, [items, filter]);

  const severityStyle = (severity: NotificationItem['severity']) => {
    if (severity === 'urgent') {
      return dark
        ? 'border-rose-700/60 bg-rose-950/35 text-rose-200'
        : 'border-rose-200 bg-rose-50 text-rose-800';
    }
    if (severity === 'warning') {
      return dark
        ? 'border-amber-700/60 bg-amber-950/35 text-amber-200'
        : 'border-amber-200 bg-amber-50 text-amber-800';
    }
    if (severity === 'success') {
      return dark
        ? 'border-emerald-700/60 bg-emerald-950/35 text-emerald-200'
        : 'border-emerald-200 bg-emerald-50 text-emerald-800';
    }
    return dark
      ? 'border-[#3E3B35] bg-[#22201C] text-[#D8CBB8]'
      : 'border-zinc-200 bg-zinc-50 text-zinc-700';
  };

  return (
    <div ref={boxRef} className="relative" dir="rtl">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="الإشعارات والتذكيرات"
        aria-label="الإشعارات والتذكيرات"
        className={`relative flex h-9 w-9 items-center justify-center rounded-lg border transition ${
          dark
            ? open
              ? 'border-[#D8CBB8] bg-[#2A2824] text-white'
              : 'border-[#3E3B35] bg-[#141311] text-[#D8CBB8] hover:border-[#D8CBB8]'
            : open
            ? 'border-[#18181B] bg-[#18181B] text-white'
            : 'border-[#E4E4E7] bg-white text-[#3F3F46] hover:bg-[#F4F4F5]'
        }`}
      >
        {unreadCount > 0 ? (
          <BellRing className="h-4 w-4 animate-[pulse_2.2s_ease-in-out_infinite]" />
        ) : (
          <Bell className="h-4 w-4" />
        )}
        {unreadCount > 0 && (
          <span className="absolute -left-1.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-600 px-1 font-mono text-[9px] font-bold text-white shadow-sm">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          className={`fixed left-3 right-3 top-16 z-50 flex max-h-[80vh] flex-col overflow-hidden rounded-2xl border shadow-2xl sm:absolute sm:left-0 sm:right-auto sm:top-11 sm:w-[380px] ${
            dark
              ? 'border-[#3E3B35] bg-[#1C1A17] text-[#F7F6F3]'
              : 'border-zinc-200 bg-white text-zinc-900'
          }`}
        >
          {/* Header */}
          <div
            className={`flex items-center justify-between gap-2 border-b px-4 py-3 ${
              dark ? 'border-[#2E2C28]' : 'border-zinc-200'
            }`}
          >
            <div className="flex items-center gap-2">
              <BellRing className={`h-4 w-4 ${dark ? 'text-[#D8CBB8]' : 'text-zinc-900'}`} />
              <span className="text-sm font-bold">الإشعارات والتذكيرات</span>
              {unreadCount > 0 && (
                <span
                  className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-bold ${
                    dark ? 'bg-rose-900/60 text-rose-100' : 'bg-rose-100 text-rose-700'
                  }`}
                >
                  {unreadCount} غير مقروء
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={() => markAllNotificationsRead()}
                  title="تحديد الكل كمقروء"
                  className={`rounded-lg p-1.5 transition ${
                    dark ? 'text-[#A39E93] hover:bg-[#2A2824] hover:text-white' : 'text-zinc-500 hover:bg-zinc-100'
                  }`}
                >
                  <CheckCheck className="h-4 w-4" />
                </button>
              )}
              {onOpenSettings && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenSettings();
                  }}
                  title="إعدادات الإشعارات والتذكيرات"
                  className={`rounded-lg p-1.5 transition ${
                    dark ? 'text-[#A39E93] hover:bg-[#2A2824] hover:text-white' : 'text-zinc-500 hover:bg-zinc-100'
                  }`}
                >
                  <Settings className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className={`rounded-lg p-1.5 transition ${
                  dark ? 'text-[#A39E93] hover:bg-[#2A2824] hover:text-white' : 'text-zinc-500 hover:bg-zinc-100'
                }`}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Browser push quick-enable strip */}
          {perm !== 'unsupported' && (perm !== 'granted' || !prefs.browserPushEnabled) && (
            <div
              className={`flex items-center justify-between gap-2 border-b px-4 py-2.5 text-[11px] ${
                dark
                  ? 'border-[#2E2C28] bg-[#22201C] text-[#E8DFD1]'
                  : 'border-amber-200/70 bg-amber-50 text-amber-900'
              }`}
            >
              <div className="flex items-center gap-1.5">
                <BellOff className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {perm === 'denied'
                    ? 'إشعارات المتصفح محظورة من إعدادات المتصفح.'
                    : 'فعّل إشعارات المتصفح والهاتف المباشرة (مجاني وبدون بريد).'}
                </span>
              </div>
              {perm !== 'denied' && (
                <button
                  type="button"
                  onClick={() => void requestBrowserNotificationPermission()}
                  className={`shrink-0 rounded-lg px-2.5 py-1 text-[10px] font-bold transition ${
                    dark ? 'bg-[#D8CBB8] text-[#171717] hover:bg-white' : 'bg-zinc-900 text-white hover:bg-zinc-800'
                  }`}
                >
                  تفعيل الآن
                </button>
              )}
            </div>
          )}

          {/* Filter pills */}
          <div
            className={`flex gap-1.5 overflow-x-auto border-b px-3 py-2 ${
              dark ? 'border-[#2E2C28]' : 'border-zinc-100'
            }`}
          >
            {(['all', 'orders', 'installments', 'inventory', 'reminders', 'quota'] as const).map((cat) => {
              const active = filter === cat;
              const label = cat === 'all' ? 'الكل' : NOTIFICATION_CATEGORY_LABELS[cat];
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setFilter(cat)}
                  className={`shrink-0 rounded-lg px-2.5 py-1 text-[10px] font-semibold transition ${
                    active
                      ? dark
                        ? 'bg-[#F7F6F3] text-[#171717]'
                        : 'bg-zinc-900 text-white'
                      : dark
                      ? 'bg-[#141311] text-[#A39E93] hover:text-white'
                      : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {/* Notification list */}
          <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
            {filteredItems.length === 0 ? (
              <div className={`py-10 text-center text-xs ${dark ? 'text-[#8E8A82]' : 'text-zinc-500'}`}>
                لا توجد إشعارات في هذا التصنيف حالياً.
              </div>
            ) : (
              filteredItems.map((item) => {
                const Icon = categoryIcon(item.category);
                return (
                  <div
                    key={item.id}
                    onClick={() => {
                      markNotificationRead(item.id);
                      if (item.targetSection && onNavigateSection) {
                        onNavigateSection(item.targetSection);
                        setOpen(false);
                      }
                    }}
                    className={`group cursor-pointer rounded-xl border p-3 transition ${
                      item.read
                        ? dark
                          ? 'border-[#2E2C28] bg-[#141311]/70 opacity-75 hover:opacity-100'
                          : 'border-zinc-100 bg-zinc-50/70 opacity-80 hover:opacity-100'
                        : severityStyle(item.severity)
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <div
                        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                          dark ? 'bg-black/25' : 'bg-white/80 shadow-xs'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-xs font-bold leading-snug">{item.title}</p>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteNotification(item.id);
                            }}
                            className="shrink-0 rounded p-0.5 opacity-60 hover:opacity-100"
                            aria-label="حذف الإشعار"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                        <p className={`mt-1 text-[11px] leading-relaxed ${dark ? 'text-[#C4BFB5]' : 'text-zinc-600'}`}>
                          {item.body}
                        </p>
                        <div className="mt-1.5 flex items-center justify-between text-[10px] opacity-75">
                          <span>{NOTIFICATION_CATEGORY_LABELS[item.category]}</span>
                          <span>{formatRelativeTime(item.createdAt)}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Footer actions */}
          <div
            className={`flex items-center justify-between border-t px-3.5 py-2.5 text-[11px] ${
              dark ? 'border-[#2E2C28] bg-[#141311]' : 'border-zinc-100 bg-zinc-50'
            }`}
          >
            {onOpenSettings ? (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenSettings();
                }}
                className="font-bold underline-offset-4 hover:underline"
              >
                إدارة التذكيرات المتعددة
              </button>
            ) : (
              <span />
            )}
            {items.length > 0 && (
              <button
                type="button"
                onClick={() => clearAllNotifications()}
                className={dark ? 'text-[#A39E93] hover:text-rose-300' : 'text-zinc-500 hover:text-rose-700'}
              >
                مسح الكل
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
