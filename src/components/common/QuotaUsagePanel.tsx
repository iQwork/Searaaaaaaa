import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Database,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  COLLECTION_LABELS,
  getQuotaSnapshot,
  resetQuotaMeter,
  subscribeQuotaMeter,
  type QuotaSnapshot,
} from '../../services/firestoreQuotaTracker';

const FIREBASE_DATA_URL =
  'https://console.firebase.google.com/project/gen-lang-client-0213907496/firestore/databases/ai-studio-4872685f-b419-4f41-a14e-99c554e7a7a8/data';

function formatCountdown(targetMs: number, nowMs: number): string {
  const diff = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  const h = Math.floor(diff / 3600);
  const m = Math.floor((diff % 3600) / 60);
  return `${h} س ${String(m).padStart(2, '0')} د`;
}

function getTone(pct: number, dark: boolean) {
  if (pct >= 85) {
    return {
      bar: 'bg-rose-500',
      badge: dark
        ? 'border-rose-700/70 bg-rose-950/60 text-rose-200'
        : 'border-rose-200 bg-rose-50 text-rose-800',
      label: 'خطر قريب من الحد',
    };
  }
  if (pct >= 60) {
    return {
      bar: 'bg-amber-500',
      badge: dark
        ? 'border-amber-700/70 bg-amber-950/60 text-amber-200'
        : 'border-amber-200 bg-amber-50 text-amber-800',
      label: 'استهلاك متوسط',
    };
  }
  return {
    bar: 'bg-emerald-500',
    badge: dark
      ? 'border-emerald-700/70 bg-emerald-950/50 text-emerald-200'
      : 'border-emerald-200 bg-emerald-50 text-emerald-800',
    label: 'آمن وممتاز',
  };
}

interface QuotaUsagePanelProps {
  theme?: 'dark' | 'light';
}

export function QuotaUsagePanel({ theme = 'light' }: QuotaUsagePanelProps) {
  const dark = theme === 'dark';
  const [snap, setSnap] = useState<QuotaSnapshot>(() => getQuotaSnapshot());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    const unsub = subscribeQuotaMeter(() => setSnap(getQuotaSnapshot()));
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => {
      unsub();
      window.clearInterval(timer);
    };
  }, []);

  const readPct = Math.min(100, (snap.today.reads / snap.limits.reads) * 100);
  const writePct = Math.min(100, (snap.today.writes / snap.limits.writes) * 100);
  const deletePct = Math.min(100, (snap.today.deletes / snap.limits.deletes) * 100);
  const maxPct = Math.max(readPct, writePct, deletePct);

  const chartData = useMemo(
    () =>
      snap.history.map((d) => ({
        day: d.dateKey.slice(5), // MM-DD
        reads: d.reads,
        writes: d.writes,
        deletes: d.deletes,
      })),
    [snap.history]
  );

  const breakdownRows = useMemo(() => {
    return Object.entries(snap.today.byCollection)
      .map(([col, b]) => ({
        col,
        label: COLLECTION_LABELS[col] || col,
        reads: b.reads,
        writes: b.writes,
        deletes: b.deletes,
        listeners: b.listeners,
        total: b.reads + b.writes + b.deletes,
      }))
      .filter((r) => r.total > 0 || r.listeners > 0)
      .sort((a, b) => b.total - a.total);
  }, [snap.today.byCollection]);

  const cardClass = dark
    ? 'border border-[#2E2C28] bg-[#1C1A17] text-[#F7F6F3]'
    : 'border border-zinc-200 bg-white text-zinc-900 shadow-sm';
  const mutedClass = dark ? 'text-[#A39E93]' : 'text-zinc-500';
  const subBoxClass = dark
    ? 'border border-[#2E2C28] bg-[#141311]'
    : 'border border-zinc-200 bg-zinc-50';

  return (
    <div className="space-y-5" dir="rtl">
      {/* Header Banner */}
      <div className={`rounded-2xl p-5 ${cardClass}`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Database className={dark ? 'h-5 w-5 text-[#D8CBB8]' : 'h-5 w-5 text-zinc-900'} />
              <h2 className="text-lg font-bold">مراقبة استهلاك خطة Firestore اليومي</h2>
            </div>
            <p className={`max-w-2xl text-xs leading-relaxed ${mutedClass}`}>
              عدّاد حرفي لحظي لكل عملية قراءة وكتابة وحذف تُنفّذ من هذا المتصفح بدون أي قراءات إضافية من القاعدة. يُصفّر تلقائياً يومياً مع إعادة التعيين الرسمية لـ Firebase (منتصف الليل بتوقيت المحيط الهادئ).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className={`flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium ${subBoxClass}`}>
              <Clock className="h-3.5 w-3.5 text-amber-500" />
              <span>التصفير بعد:</span>
              <span className="font-mono font-bold">{formatCountdown(snap.nextResetAtMs, nowMs)}</span>
            </div>
            <a
              href={FIREBASE_DATA_URL}
              target="_blank"
              rel="noreferrer"
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition ${
                dark
                  ? 'border border-[#3E3B35] bg-[#141311] text-[#D8CBB8] hover:border-[#D8CBB8]'
                  : 'bg-zinc-900 text-white hover:bg-zinc-800'
              }`}
            >
              <ExternalLink className="h-3.5 w-3.5" />
              الإحصائية الرسمية لكل الأجهزة
            </a>
          </div>
        </div>

        {/* Auto-Cache Live Status Strip */}
        {(() => {
          const savedReads = snap.today.savedReads || 0;
          const totalVirtual = snap.today.reads + savedReads;
          const savedPct = totalVirtual > 0 ? Math.round((savedReads / totalVirtual) * 100) : 0;
          return (
            <div
              className={`mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                dark
                  ? 'border-emerald-800/60 bg-emerald-950/35 text-emerald-100'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-900'
              }`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <Zap className="h-4 w-4 text-emerald-500" />
                <span className="font-bold">المحرك الهندسي لتوسيع الخطة المجانية: فعّال</span>
                <span className={dark ? 'text-emerald-200/80' : 'text-emerald-700'}>
                  — كاش IndexedDB + دمج الطلبات المتزامنة + فهرسة عربية محلية فورية لتقليل القراءات إلى الحد الأدنى.
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {savedReads > 0 && (
                  <span
                    className={`rounded-lg px-2 py-0.5 font-mono text-[11px] font-bold ${
                      dark ? 'bg-emerald-900/70 text-emerald-100' : 'bg-white text-emerald-800 shadow-xs'
                    }`}
                  >
                    تم توفير {savedReads.toLocaleString('en-US')} قراءة ({savedPct}%)
                  </span>
                )}
                <span className="inline-flex items-center gap-1 font-mono text-[11px] font-bold">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  تلقائي 100%
                </span>
              </div>
            </div>
          );
        })()}

        {maxPct >= 70 && (
          <div
            className={`mt-3 flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-semibold ${
              maxPct >= 85
                ? dark
                  ? 'border-rose-700 bg-rose-950/60 text-rose-100'
                  : 'border-rose-300 bg-rose-50 text-rose-900'
                : dark
                ? 'border-amber-700 bg-amber-950/60 text-amber-100'
                : 'border-amber-300 bg-amber-50 text-amber-900'
            }`}
          >
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              {maxPct >= 85
                ? 'تنبيه عاجل: اقتربت من الحد اليومي المجاني لهذا المتصفح! قلّل التحديثات المتكررة أو راقب وحدة تحكم Firebase.'
                : 'تنبيه: تجاوز استهلاك اليوم 70% من الحد اليومي لإحدى العمليات.'}
            </span>
          </div>
        )}
      </div>

      {/* 3 Primary Literal Gauges */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {[
          {
            title: 'القراءات اليومية (Reads)',
            used: snap.today.reads,
            limit: snap.limits.reads,
            pct: readPct,
            note: 'الحد المجاني الرسمي: 50,000 / يوم',
          },
          {
            title: 'الكتابات اليومية (Writes)',
            used: snap.today.writes,
            limit: snap.limits.writes,
            pct: writePct,
            note: 'Spark: 20,000 / يوم (Enterprise: 40,000)',
          },
          {
            title: 'الحذوفات اليومية (Deletes)',
            used: snap.today.deletes,
            limit: snap.limits.deletes,
            pct: deletePct,
            note: 'الحد المجاني الرسمي: 20,000 / يوم',
          },
        ].map((g) => {
          const tone = getTone(g.pct, dark);
          const remaining = Math.max(0, g.limit - g.used);
          return (
            <div key={g.title} className={`rounded-2xl p-5 ${cardClass}`}>
              <div className="flex items-start justify-between gap-2">
                <p className="text-xs font-bold">{g.title}</p>
                <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${tone.badge}`}>
                  {tone.label}
                </span>
              </div>
              <div className="mt-3 flex items-baseline gap-2" dir="ltr">
                <span className="font-mono text-2xl font-bold">{g.used.toLocaleString('en-US')}</span>
                <span className={`font-mono text-xs ${mutedClass}`}>/ {g.limit.toLocaleString('en-US')}</span>
              </div>
              <div className={`mt-3 h-2.5 w-full overflow-hidden rounded-full ${dark ? 'bg-[#2E2C28]' : 'bg-zinc-200'}`}>
                <div
                  className={`h-full rounded-full transition-all duration-500 ${tone.bar}`}
                  style={{ width: `${Math.max(g.used > 0 ? 2 : 0, g.pct)}%` }}
                />
              </div>
              <div className={`mt-2 flex items-center justify-between text-[11px] ${mutedClass}`}>
                <span>المتبقي: <strong className={dark ? 'text-white' : 'text-zinc-900'}>{remaining.toLocaleString('en-US')}</strong></span>
                <span className="font-mono">{g.pct.toFixed(2)}%</span>
              </div>
              <p className={`mt-1.5 text-[10px] ${mutedClass}`}>{g.note}</p>
            </div>
          );
        })}
      </div>

      {/* 7-Day History Chart + Reset */}
      <div className={`rounded-2xl p-5 ${cardClass}`}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-bold">
              <Activity className="h-4 w-4 text-emerald-500" />
              الاستهلاك خلال آخر 7 أيام
            </h3>
            <p className={`mt-0.5 text-[11px] ${mutedClass}`}>
              التاريخ النشط حالياً (توقيت Firebase): <span className="font-mono">{snap.today.dateKey}</span>
              {' · '}تحديثات المستمعات المباشرة اليوم: <strong className="font-mono">{snap.today.listeners}</strong>
            </p>
          </div>

          {confirmReset ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  resetQuotaMeter();
                  setSnap(getQuotaSnapshot());
                  setConfirmReset(false);
                }}
                className="rounded-lg bg-rose-600 px-3 py-1.5 text-[11px] font-bold text-white"
              >
                تأكيد التصفير
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className={`rounded-lg px-2.5 py-1.5 text-[11px] ${subBoxClass}`}
              >
                إلغاء
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-[11px] font-medium transition ${subBoxClass}`}
            >
              <RefreshCw className="h-3 w-3" />
              تصفير العدّاد المحلي
            </button>
          )}
        </div>

        <div className="h-56 w-full" dir="ltr">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={dark ? '#2E2C28' : '#E4E4E7'} />
              <XAxis dataKey="day" tick={{ fontSize: 11, fill: dark ? '#A39E93' : '#71717A' }} />
              <YAxis tick={{ fontSize: 11, fill: dark ? '#A39E93' : '#71717A' }} />
              <Tooltip
                contentStyle={{
                  backgroundColor: dark ? '#1C1A17' : '#FFFFFF',
                  borderColor: dark ? '#3E3B35' : '#E4E4E7',
                  color: dark ? '#F7F6F3' : '#18181B',
                  fontSize: 12,
                }}
              />
              <Bar dataKey="reads" name="قراءات" fill="#10B981" radius={[4, 4, 0, 0]} />
              <Bar dataKey="writes" name="كتابات" fill="#F59E0B" radius={[4, 4, 0, 0]} />
              <Bar dataKey="deletes" name="حذوفات" fill="#F43F5E" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Exact Per-Collection Literal Breakdown */}
      <div className={`rounded-2xl p-5 ${cardClass}`}>
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-bold">
            <ShieldCheck className="h-4 w-4 text-sky-500" />
            تفصيل الاستهلاك الحرفي حسب كل قسم اليوم
          </h3>
          <span className={`font-mono text-[11px] ${mutedClass}`}>{breakdownRows.length} قسم نشط</span>
        </div>

        {breakdownRows.length === 0 ? (
          <p className={`rounded-xl p-5 text-center text-xs ${subBoxClass} ${mutedClass}`}>
            لم تُسجّل عمليات على القاعدة بعد في هذا اليوم. سيظهر كل طلب قراءة وكتابة وحذف هنا فور حدوثه.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[460px] text-right text-xs">
              <thead>
                <tr className={`border-b ${dark ? 'border-[#2E2C28] text-[#A39E93]' : 'border-zinc-200 text-zinc-500'}`}>
                  <th className="py-2.5 pl-3 font-semibold">القسم</th>
                  <th className="py-2.5 px-2 font-semibold">قراءات</th>
                  <th className="py-2.5 px-2 font-semibold">كتابات</th>
                  <th className="py-2.5 px-2 font-semibold">حذوفات</th>
                  <th className="py-2.5 px-2 font-semibold">مستمعات</th>
                  <th className="py-2.5 pr-2 font-semibold">المجموع</th>
                </tr>
              </thead>
              <tbody className={`divide-y ${dark ? 'divide-[#262420]' : 'divide-zinc-100'}`}>
                {breakdownRows.map((row) => (
                  <tr key={row.col}>
                    <td className="py-2.5 pl-3 font-bold">
                      {row.label}
                      <span className={`mr-1.5 font-mono text-[10px] font-normal ${mutedClass}`} dir="ltr">
                        ({row.col})
                      </span>
                    </td>
                    <td className="py-2.5 px-2 font-mono text-emerald-500 font-bold">{row.reads.toLocaleString('en-US')}</td>
                    <td className="py-2.5 px-2 font-mono text-amber-500 font-bold">{row.writes.toLocaleString('en-US')}</td>
                    <td className="py-2.5 px-2 font-mono text-rose-500 font-bold">{row.deletes.toLocaleString('en-US')}</td>
                    <td className={`py-2.5 px-2 font-mono ${mutedClass}`}>{row.listeners}</td>
                    <td className="py-2.5 pr-2 font-mono font-bold">{row.total.toLocaleString('en-US')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <p className={`mt-4 rounded-xl border px-3 py-2 text-[11px] leading-relaxed ${
          dark
            ? 'border-[#2E2C28] bg-[#141311] text-[#A39E93]'
            : 'border-zinc-200 bg-zinc-50 text-zinc-600'
        }`}>
          <strong>ملاحظة دقيقة:</strong> يقيس هذا العدّاد العمليات الحقيقية التي ينفّذها هذا الجهاز/المتصفح لحظياً بدقة حرفية دون صرف أي قراءات إضافية. لمعرفة المجموع التراكمي لجميع أجهزة الزوار معاً، افتح زر «الإحصائية الرسمية لكل الأجهزة» في Firebase Console.
        </p>
      </div>
    </div>
  );
}
