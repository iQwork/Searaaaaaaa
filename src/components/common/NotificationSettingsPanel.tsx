import React, { useEffect, useState } from 'react';
import {
  Bell,
  BellRing,
  CheckCircle2,
  Clock,
  Pencil,
  Plus,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  buildPresetDueDateTime,
  deleteCustomReminder,
  getBrowserNotificationPermission,
  getCustomReminders,
  getNotificationPreferences,
  NOTIFICATION_CATEGORY_LABELS,
  pushNotification,
  REMINDER_PRESET_GROUP_LABELS,
  REMINDER_PRESET_TEMPLATES,
  REMINDER_REPEAT_LABELS,
  requestBrowserNotificationPermission,
  sendTestNotification,
  subscribeNotifications,
  toggleCustomReminder,
  updateNotificationPreferences,
  upsertCustomReminder,
  type BrowserPermissionState,
  type CustomReminderRule,
  type NotificationCategory,
  type NotificationPreferences,
  type ReminderPresetGroup,
  type ReminderPresetTemplate,
  type ReminderRepeat,
} from '../../services/notificationEngine';

function defaultDateTimeInput(offsetHours = 1): string {
  const d = new Date(Date.now() + offsetHours * 3600_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

interface NotificationSettingsPanelProps {
  theme?: 'light' | 'dark';
}

export function NotificationSettingsPanel({ theme = 'light' }: NotificationSettingsPanelProps) {
  const dark = theme === 'dark';
  const [prefs, setPrefs] = useState<NotificationPreferences>(() => getNotificationPreferences());
  const [reminders, setReminders] = useState<CustomReminderRule[]>(() => getCustomReminders());
  const [perm, setPerm] = useState<BrowserPermissionState>(() => getBrowserNotificationPermission());
  const [statusMsg, setStatusMsg] = useState('');

  // Form state for custom reminder
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [category, setCategory] = useState<NotificationCategory>('reminders');
  const [dueDateTime, setDueDateTime] = useState(() => defaultDateTimeInput(2));
  const [repeat, setRepeat] = useState<ReminderRepeat>('daily');
  const [sendInApp, setSendInApp] = useState(true);
  const [sendBrowser, setSendBrowser] = useState(true);
  const [presetGroup, setPresetGroup] = useState<ReminderPresetGroup>('all');

  useEffect(() => {
    const sync = () => {
      setPrefs(getNotificationPreferences());
      setReminders(getCustomReminders());
      setPerm(getBrowserNotificationPermission());
    };
    return subscribeNotifications(sync);
  }, []);

  const cardClass = dark
    ? 'rounded-2xl border border-[#2E2C28] bg-[#1C1A17] p-5 text-[#F7F6F3]'
    : 'rounded-2xl border border-zinc-200 bg-white p-5 text-zinc-900 shadow-sm';
  const subCardClass = dark
    ? 'rounded-xl border border-[#2E2C28] bg-[#141311] p-3.5'
    : 'rounded-xl border border-zinc-200 bg-zinc-50 p-3.5';
  const inputClass = dark
    ? 'h-10 w-full rounded-xl border border-[#3E3B35] bg-[#141311] px-3 text-xs text-white placeholder-[#7C776D] focus:border-[#D8CBB8] focus:outline-none'
    : 'h-10 w-full rounded-xl border border-zinc-300 bg-white px-3 text-xs text-zinc-900 placeholder-zinc-400 focus:border-zinc-900 focus:outline-none';
  const mutedClass = dark ? 'text-[#A39E93]' : 'text-zinc-500';

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setBody('');
    setCategory('reminders');
    setDueDateTime(defaultDateTimeInput(2));
    setRepeat('daily');
    setSendInApp(true);
    setSendBrowser(true);
  };

  const handleSaveReminder = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setStatusMsg('اكتب عنوان التذكير أولاً.');
      return;
    }
    upsertCustomReminder({
      id: editingId ?? undefined,
      title: title.trim(),
      body: body.trim(),
      category,
      dueDateTime,
      repeat,
      enabled: true,
      sendInApp,
      sendBrowser,
    });
    setStatusMsg(editingId ? 'تم تحديث التذكير بنجاح.' : 'تمت إضافة التذكير الجديد وتفعيله بنجاح.');
    resetForm();
  };

  const startEdit = (r: CustomReminderRule) => {
    setEditingId(r.id);
    setTitle(r.title);
    setBody(r.body);
    setCategory(r.category);
    setDueDateTime(r.dueDateTime || defaultDateTimeInput(1));
    setRepeat(r.repeat);
    setSendInApp(r.sendInApp);
    setSendBrowser(r.sendBrowser);
  };

  const applyPresetDirect = (preset: ReminderPresetTemplate) => {
    const existing = reminders.find((r) => r.title.trim() === preset.title.trim());
    if (existing) {
      if (!existing.enabled) {
        toggleCustomReminder(existing.id, true);
        setStatusMsg(`تم إعادة تفعيل التنبيه: «${preset.title}».`);
      } else {
        setStatusMsg(`هذا التنبيه مفعّل مسبقاً: «${preset.title}».`);
      }
      return;
    }
    upsertCustomReminder({
      title: preset.title,
      body: preset.body,
      category: preset.category,
      dueDateTime: buildPresetDueDateTime(preset),
      repeat: preset.repeat,
      enabled: true,
      sendInApp: preset.sendInApp,
      sendBrowser: preset.sendBrowser,
    });
    setStatusMsg(`تم تفعيل التنبيه الجاهز بنجاح: «${preset.title}».`);
  };

  const customizePreset = (preset: ReminderPresetTemplate) => {
    setEditingId(null);
    setTitle(preset.title);
    setBody(preset.body);
    setCategory(preset.category);
    setDueDateTime(buildPresetDueDateTime(preset));
    setRepeat(preset.repeat);
    setSendInApp(preset.sendInApp);
    setSendBrowser(preset.sendBrowser);
    setStatusMsg(`تم نسخ «${preset.title}» إلى نموذج الإضافة — عدّله واضغط حفظ.`);
  };

  const filteredPresets =
    presetGroup === 'all'
      ? REMINDER_PRESET_TEMPLATES
      : REMINDER_PRESET_TEMPLATES.filter((p) => p.group === presetGroup);

  const handleTest = async () => {
    const res = await sendTestNotification();
    if (res.browser) {
      setStatusMsg('تم إرسال إشعار تجريبي داخل اللوحة وعلى المتصفح/الهاتف بنجاح!');
    } else if (perm === 'granted') {
      setStatusMsg('تم إرسال الإشعار داخل اللوحة. فعّل خيار إشعارات المتصفح ليظهر خارج النافذة.');
    } else {
      setStatusMsg('تم إرسال الإشعار داخل الجرس! اضغط «تفعيل إشعارات المتصفح والهاتف» لاستلامه كتنبيه مباشر.');
    }
  };

  const handleEnableBrowser = async () => {
    const next = await requestBrowserNotificationPermission();
    setPerm(next);
    if (next === 'granted') {
      setStatusMsg('تم تفعيل إشعارات المتصفح والهاتف بنجاح (مجاني وبدون بريد إلكتروني).');
    } else if (next === 'denied') {
      setStatusMsg('تم حظر الإشعارات في المتصفح. اسمح بها من إعدادات الموقع بجانب رابط الصفحة.');
    } else {
      setStatusMsg('لم يتم منح إذن الإشعارات بعد.');
    }
  };

  return (
    <div className="space-y-5" dir="rtl">
      {statusMsg && (
        <div
          className={`flex items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-xs font-medium ${
            dark
              ? 'border-emerald-700/70 bg-emerald-950/40 text-emerald-100'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
            {statusMsg}
          </span>
          <button type="button" onClick={() => setStatusMsg('')} className="text-[11px] opacity-80 hover:opacity-100">
            إغلاق
          </button>
        </div>
      )}

      {/* Channel Control Card */}
      <div className={cardClass}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <BellRing className={`h-5 w-5 ${dark ? 'text-[#D8CBB8]' : 'text-zinc-900'}`} />
              <h2 className="text-lg font-bold">الإشعارات المباشرة والتذكيرات المتعددة</h2>
            </div>
            <p className={`max-w-2xl text-xs leading-relaxed ${mutedClass}`}>
              مجانية 100% وبدون بريد إلكتروني وبدون أي قراءات إضافية من قاعدة البيانات. تعمل داخل الجرس الفوري وعلى المتصفح/هاتف أندرويد مباشرة حتى عند تصغير الصفحة.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleTest()}
              className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-bold transition ${
                dark
                  ? 'border-[#3E3B35] bg-[#141311] text-[#D8CBB8] hover:border-[#D8CBB8]'
                  : 'border-zinc-300 bg-white text-zinc-900 hover:bg-zinc-50'
              }`}
            >
              <Send className="h-3.5 w-3.5" />
              إرسال إشعار تجريبي
            </button>
            {perm !== 'unsupported' && perm !== 'granted' && (
              <button
                type="button"
                onClick={() => void handleEnableBrowser()}
                className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-xs font-bold transition ${
                  dark ? 'bg-[#F7F6F3] text-[#171717] hover:bg-white' : 'bg-zinc-900 text-white hover:bg-zinc-800'
                }`}
              >
                <Bell className="h-3.5 w-3.5" />
                تفعيل إشعارات المتصفح والهاتف
              </button>
            )}
          </div>
        </div>

        {/* Status pills */}
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className={`${subCardClass} flex cursor-pointer items-center justify-between gap-2`}>
            <div>
              <p className="text-xs font-bold">جرس الإشعارات الفوري</p>
              <p className={`text-[11px] ${mutedClass}`}>إشعارات مباشرة داخل لوحة التحكم</p>
            </div>
            <input
              type="checkbox"
              checked={prefs.inAppEnabled}
              onChange={(e) => updateNotificationPreferences({ inAppEnabled: e.target.checked })}
              className="h-4 w-4 accent-emerald-600"
            />
          </label>

          <label className={`${subCardClass} flex cursor-pointer items-center justify-between gap-2`}>
            <div>
              <p className="text-xs font-bold">إشعارات المتصفح والهاتف</p>
              <p className={`text-[11px] ${mutedClass}`}>
                {perm === 'granted'
                  ? 'مسموح من المتصفح ✓'
                  : perm === 'denied'
                  ? 'محظور من إعدادات المتصفح'
                  : perm === 'unsupported'
                  ? 'غير مدعوم بهذا المتصفح'
                  : 'بانتظار موافقة المتصفح'}
              </p>
            </div>
            <input
              type="checkbox"
              checked={prefs.browserPushEnabled && perm === 'granted'}
              onChange={(e) => {
                if (e.target.checked && perm !== 'granted') {
                  void handleEnableBrowser();
                } else {
                  updateNotificationPreferences({ browserPushEnabled: e.target.checked });
                }
              }}
              className="h-4 w-4 accent-emerald-600"
            />
          </label>

          <label className={`${subCardClass} flex cursor-pointer items-center justify-between gap-2`}>
            <div className="flex items-center gap-2">
              {prefs.soundEnabled ? (
                <Volume2 className="h-4 w-4 text-emerald-500" />
              ) : (
                <VolumeX className="h-4 w-4 text-zinc-400" />
              )}
              <div>
                <p className="text-xs font-bold">نغمة تنبيه هادئة</p>
                <p className={`text-[11px] ${mutedClass}`}>توليد محلي بدون تحميل ملفات</p>
              </div>
            </div>
            <input
              type="checkbox"
              checked={prefs.soundEnabled}
              onChange={(e) => updateNotificationPreferences({ soundEnabled: e.target.checked })}
              className="h-4 w-4 accent-emerald-600"
            />
          </label>
        </div>

        {perm === 'denied' && (
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-amber-300/70 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>
              المتصفح يمنع الإشعارات حالياً. اضغط أيقونة القفل بجانب عنوان الموقع بالأعلى، واجعل «الإشعارات» مسموحة ثم أعد المحاولة.
            </span>
          </div>
        )}
      </div>

      {/* Automatic Smart Rules */}
      <div className={cardClass}>
        <h3 className="text-sm font-bold">التنبيهات التلقائية الذكية (بدون أي قراءات إضافية)</h3>
        <p className={`mt-1 text-xs ${mutedClass}`}>
          تعمل تلقائياً على البيانات المحمّلة في المتصفح وتُرسل إشعاراً فورياً عند تحقق أي شرط.
        </p>

        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
          <label className={`${subCardClass} flex cursor-pointer items-center justify-between gap-3`}>
            <div>
              <p className="text-xs font-bold">تنبيه الطلبات الجديدة</p>
              <p className={`text-[11px] ${mutedClass}`}>إشعار فوري عند وصول أي طلب جديد من المتجر أو الفروع</p>
            </div>
            <input
              type="checkbox"
              checked={prefs.notifyNewOrders}
              onChange={(e) => updateNotificationPreferences({ notifyNewOrders: e.target.checked })}
              className="h-4 w-4 accent-emerald-600"
            />
          </label>

          <label className={`${subCardClass} flex cursor-pointer items-center justify-between gap-3`}>
            <div>
              <p className="text-xs font-bold">تنبيه نقص المخزون</p>
              <p className={`text-[11px] ${mutedClass}`}>عند هبوط عدد الكارتونات تحت الحد الأدنى المحدد في الإعدادات</p>
            </div>
            <input
              type="checkbox"
              checked={prefs.notifyLowStock}
              onChange={(e) => updateNotificationPreferences({ notifyLowStock: e.target.checked })}
              className="h-4 w-4 accent-emerald-600"
            />
          </label>

          <div className={`${subCardClass} space-y-2.5`}>
            <label className="flex cursor-pointer items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold">تذكير مواعيد الأقساط والديون</p>
                <p className={`text-[11px] ${mutedClass}`}>ينبهك قبل موعد القسط أو عند تأخره</p>
              </div>
              <input
                type="checkbox"
                checked={prefs.notifyInstallments}
                onChange={(e) => updateNotificationPreferences({ notifyInstallments: e.target.checked })}
                className="h-4 w-4 accent-emerald-600"
              />
            </label>
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className={mutedClass}>التذكير قبل موعد القسط بـ:</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={0}
                  max={30}
                  value={prefs.installmentDaysBefore}
                  onChange={(e) =>
                    updateNotificationPreferences({
                      installmentDaysBefore: Math.max(0, Math.min(30, Number(e.target.value) || 0)),
                    })
                  }
                  className={`h-8 w-16 rounded-lg border px-2 text-center font-mono text-xs ${
                    dark ? 'border-[#3E3B35] bg-[#1C1A17] text-white' : 'border-zinc-300 bg-white'
                  }`}
                />
                <span>أيام</span>
              </div>
            </div>
          </div>

          <div className={`${subCardClass} space-y-2.5`}>
            <label className="flex cursor-pointer items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold">تحذير استهلاك الخطة المجانية</p>
                <p className={`text-[11px] ${mutedClass}`}>تنبيه مبكر قبل الوصول إلى الحد اليومي</p>
              </div>
              <input
                type="checkbox"
                checked={prefs.notifyQuotaWarning}
                onChange={(e) => updateNotificationPreferences({ notifyQuotaWarning: e.target.checked })}
                className="h-4 w-4 accent-emerald-600"
              />
            </label>
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className={mutedClass}>إطلاق التحذير عند نسبة:</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={20}
                  max={95}
                  value={prefs.quotaWarningPercent}
                  onChange={(e) =>
                    updateNotificationPreferences({
                      quotaWarningPercent: Math.max(20, Math.min(95, Number(e.target.value) || 70)),
                    })
                  }
                  className={`h-8 w-16 rounded-lg border px-2 text-center font-mono text-xs ${
                    dark ? 'border-[#3E3B35] bg-[#1C1A17] text-white' : 'border-zinc-300 bg-white'
                  }`}
                />
                <span>%</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Ready-to-activate Multi-Category Notification & Reminder Presets Library */}
      <div className={`${cardClass} space-y-4`}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold">
              <Sparkles className="h-4 w-4 text-amber-500" />
              مكتبة الإشعارات والتذكيرات الجاهزة ({REMINDER_PRESET_TEMPLATES.length})
            </h3>
            <p className={`mt-1 text-xs ${mutedClass}`}>
              اختر ما يناسب عملك (عملاء، أقساط، طلبات، فواتير شهرية، موردين، رواتب، مخزون، تقارير) وفعّله بضغطة واحدة أو خصّص وقته.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {(Object.keys(REMINDER_PRESET_GROUP_LABELS) as ReminderPresetGroup[]).map((groupKey) => {
            const active = presetGroup === groupKey;
            const count =
              groupKey === 'all'
                ? REMINDER_PRESET_TEMPLATES.length
                : REMINDER_PRESET_TEMPLATES.filter((p) => p.group === groupKey).length;
            return (
              <button
                key={groupKey}
                type="button"
                onClick={() => setPresetGroup(groupKey)}
                className={`rounded-lg border px-3 py-1.5 text-[11px] font-bold transition ${
                  active
                    ? dark
                      ? 'border-[#D8CBB8] bg-[#D8CBB8] text-[#141311]'
                      : 'border-zinc-900 bg-zinc-900 text-white'
                    : dark
                    ? 'border-[#2E2C28] bg-[#141311] text-[#D8CBB8] hover:border-[#4A463E]'
                    : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100'
                }`}
              >
                {REMINDER_PRESET_GROUP_LABELS[groupKey]} ({count})
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {filteredPresets.map((preset) => {
            const existing = reminders.find((r) => r.title.trim() === preset.title.trim());
            const isAlreadyActive = Boolean(existing?.enabled);
            return (
              <div
                key={preset.id}
                className={`${subCardClass} flex flex-col justify-between gap-3 transition ${
                  isAlreadyActive
                    ? dark
                      ? 'border-emerald-500/40 bg-emerald-500/5'
                      : 'border-emerald-300 bg-emerald-50/50'
                    : ''
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-bold leading-snug">{preset.title}</p>
                    <span
                      className={`shrink-0 rounded-md px-2 py-0.5 text-[10px] font-bold ${
                        dark ? 'bg-[#2E2C28] text-[#D8CBB8]' : 'bg-zinc-200/80 text-zinc-700'
                      }`}
                    >
                      {REMINDER_REPEAT_LABELS[preset.repeat]}
                    </span>
                  </div>
                  <p className={`text-[11px] leading-relaxed ${mutedClass}`}>{preset.body}</p>
                  <div className={`flex flex-wrap items-center gap-2 pt-0.5 text-[10px] ${mutedClass}`}>
                    <span>{NOTIFICATION_CATEGORY_LABELS[preset.category]}</span>
                    <span>•</span>
                    <span>
                      الساعة {String(preset.defaultHour).padStart(2, '0')}:
                      {String(preset.defaultMinute ?? 0).padStart(2, '0')}
                    </span>
                    {preset.defaultDayOfMonth && preset.repeat === 'monthly' && (
                      <>
                        <span>•</span>
                        <span>يوم {preset.defaultDayOfMonth} من كل شهر</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => applyPresetDirect(preset)}
                    disabled={isAlreadyActive}
                    className={`flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg text-[11px] font-bold transition ${
                      isAlreadyActive
                        ? dark
                          ? 'border border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                          : 'border border-emerald-200 bg-emerald-100 text-emerald-800'
                        : dark
                        ? 'bg-[#D8CBB8] text-[#141311] hover:bg-white'
                        : 'bg-zinc-900 text-white hover:bg-zinc-800'
                    }`}
                  >
                    {isAlreadyActive ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        مفعّل
                      </>
                    ) : (
                      <>
                        <Plus className="h-3.5 w-3.5" />
                        تفعيل مباشر
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => customizePreset(preset)}
                    className={`flex h-8 items-center justify-center gap-1 rounded-lg border px-2.5 text-[11px] font-bold transition ${
                      dark
                        ? 'border-[#3E3B35] text-[#D8CBB8] hover:border-[#D8CBB8]'
                        : 'border-zinc-300 text-zinc-700 hover:bg-zinc-100'
                    }`}
                  >
                    <Pencil className="h-3 w-3" />
                    تخصيص
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Custom Multiple Reminders Builder */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <form onSubmit={handleSaveReminder} className={`${cardClass} space-y-3.5 lg:col-span-5`}>
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-bold">
              <Clock className="h-4 w-4 text-amber-500" />
              {editingId ? 'تعديل التذكير' : 'إضافة تذكير جديد مخصص'}
            </h3>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className={`text-[11px] underline-offset-4 hover:underline ${mutedClass}`}
              >
                إلغاء التعديل
              </button>
            )}
          </div>

          <div>
            <label className={`mb-1 block text-[11px] font-semibold ${mutedClass}`}>عنوان التذكير</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="مثال: متابعة تسديد قسط الزبون أحمد"
              className={inputClass}
              required
            />
          </div>

          <div>
            <label className={`mb-1 block text-[11px] font-semibold ${mutedClass}`}>التفاصيل / الملاحظة</label>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={2}
              placeholder="اكتب رقم الهاتف أو رقم الطلب أو أي ملاحظة..."
              className={`w-full rounded-xl border p-3 text-xs focus:outline-none ${
                dark
                  ? 'border-[#3E3B35] bg-[#141311] text-white placeholder-[#7C776D] focus:border-[#D8CBB8]'
                  : 'border-zinc-300 bg-white text-zinc-900 placeholder-zinc-400 focus:border-zinc-900'
              }`}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={`mb-1 block text-[11px] font-semibold ${mutedClass}`}>التصنيف</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as NotificationCategory)}
                className={inputClass}
              >
                {Object.entries(NOTIFICATION_CATEGORY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={`mb-1 block text-[11px] font-semibold ${mutedClass}`}>التكرار</label>
              <select
                value={repeat}
                onChange={(e) => setRepeat(e.target.value as ReminderRepeat)}
                className={inputClass}
              >
                {Object.entries(REMINDER_REPEAT_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className={`mb-1 block text-[11px] font-semibold ${mutedClass}`}>تاريخ ووقت التنبيه</label>
            <input
              type="datetime-local"
              value={dueDateTime}
              onChange={(e) => setDueDateTime(e.target.value)}
              dir="ltr"
              className={inputClass}
              required
            />
          </div>

          <div className="flex flex-wrap gap-4 pt-1 text-xs">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={sendInApp}
                onChange={(e) => setSendInApp(e.target.checked)}
                className="h-4 w-4 accent-emerald-600"
              />
              <span>إشعار داخل اللوحة</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={sendBrowser}
                onChange={(e) => setSendBrowser(e.target.checked)}
                className="h-4 w-4 accent-emerald-600"
              />
              <span>إشعار المتصفح والهاتف</span>
            </label>
          </div>

          <button
            type="submit"
            className={`flex h-10 w-full items-center justify-center gap-2 rounded-xl text-xs font-bold transition ${
              dark ? 'bg-[#F7F6F3] text-[#171717] hover:bg-white' : 'bg-zinc-900 text-white hover:bg-zinc-800'
            }`}
          >
            <Plus className="h-4 w-4" />
            {editingId ? 'حفظ التعديلات' : 'إضافة وتفعيل التذكير'}
          </button>
        </form>

        <div className={`${cardClass} lg:col-span-7`}>
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold">التذكيرات المجدولة ({reminders.length})</h3>
            <span className={`text-[11px] ${mutedClass}`}>تعمل تلقائياً بدون بريد إلكتروني</span>
          </div>

          {reminders.length === 0 ? (
            <div className={`${subCardClass} py-12 text-center text-xs ${mutedClass}`}>
              لا توجد تذكيرات مخصصة بعد. يمكنك إضافة تذكيرات متعددة للعملاء، الأقساط، الموردين أو متابعة الطلبيات.
            </div>
          ) : (
            <div className="space-y-2.5">
              {reminders.map((rem) => (
                <div
                  key={rem.id}
                  className={`${subCardClass} flex flex-wrap items-start justify-between gap-3 transition ${
                    rem.enabled ? '' : 'opacity-60'
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-xs font-bold">{rem.title}</p>
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                          dark ? 'bg-[#2A2824] text-[#D8CBB8]' : 'bg-white text-zinc-700 border border-zinc-200'
                        }`}
                      >
                        {NOTIFICATION_CATEGORY_LABELS[rem.category]}
                      </span>
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                          dark ? 'bg-amber-950/60 text-amber-200' : 'bg-amber-50 text-amber-800 border border-amber-200'
                        }`}
                      >
                        {REMINDER_REPEAT_LABELS[rem.repeat]}
                      </span>
                    </div>
                    {rem.body && <p className={`text-[11px] leading-relaxed ${mutedClass}`}>{rem.body}</p>}
                    <p className={`font-mono text-[10px] ${mutedClass}`} dir="ltr">
                      {rem.dueDateTime?.replace('T', ' ')}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        pushNotification({
                          title: rem.title,
                          body: rem.body || 'تذكير فوري تم إطلاقه يدوياً.',
                          category: rem.category,
                          severity: 'warning',
                          forceInApp: true,
                          forceBrowser: rem.sendBrowser,
                        });
                        setStatusMsg(`تم إرسال التذكير «${rem.title}» فوراً.`);
                      }}
                      title="تشغيل تجريبي الآن"
                      className={`rounded-lg border px-2 py-1 text-[10px] font-bold transition ${
                        dark
                          ? 'border-[#3E3B35] text-[#D8CBB8] hover:border-[#D8CBB8]'
                          : 'border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-100'
                      }`}
                    >
                      جرّب الآن
                    </button>
                    <label className="flex cursor-pointer items-center" title={rem.enabled ? 'إيقاف مؤقت' : 'تفعيل'}>
                      <input
                        type="checkbox"
                        checked={rem.enabled}
                        onChange={(e) => toggleCustomReminder(rem.id, e.target.checked)}
                        className="h-4 w-4 accent-emerald-600"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => startEdit(rem)}
                      className={`rounded-lg p-1.5 transition ${
                        dark ? 'hover:bg-[#2A2824] text-[#A39E93]' : 'hover:bg-zinc-200 text-zinc-600'
                      }`}
                      aria-label="تعديل التذكير"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteCustomReminder(rem.id)}
                      className={`rounded-lg p-1.5 transition ${
                        dark ? 'hover:bg-rose-950/60 text-rose-300' : 'hover:bg-rose-100 text-rose-700'
                      }`}
                      aria-label="حذف التذكير"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
