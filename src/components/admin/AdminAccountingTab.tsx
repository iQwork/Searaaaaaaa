import React, { useMemo, useState } from 'react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { FileDown, Printer } from 'lucide-react';
import { auth, db, writeAuditLog } from '../../firebase';
import { adjustInventoryWithLedger, settleInvoicePayment } from '../../services/firestoreService';
import type {
  ExpenseCategory,
  ExpenseRecord,
  FinancialTxRecord,
  InvoiceRecord,
  OrderRecord,
  ProductRecord,
  PurchaseRecord,
  SupplierRecord,
  SystemSettingsRecord,
  WarehouseRecord,
} from '../../types/commerce';
import {
  EXPENSE_CATEGORY_LABELS,
  exportToCsv,
  formatCurrencyAmount,
  formatDate,
  formatDateTime,
  formatIQD,
  numInputValue,
  parseNumInput,
} from '../../utils/ceramic';
import { exportInvoicePdf, exportTablePdf, type InvoicePdfTemplate } from '../../utils/pdfExport';
import { SafeImage } from '../common/SafeImage';

const TEMPLATE_STORAGE_KEY = 'ceramic_invoice_pdf_template';
const TEMPLATE_OPTIONS: { id: InvoicePdfTemplate; label: string; primary: string; accent: string }[] = [
  { id: 'classic', label: 'كلاسيكي (Classic)', primary: '#2E4057', accent: '#048A81' },
  { id: 'modern', label: 'حديث (Modern)', primary: '#1F487E', accent: '#FF914D' },
  { id: 'professional', label: 'احترافي (Minimal)', primary: '#1E3D58', accent: '#F5F5F5' },
];

function readSavedTemplate(): InvoicePdfTemplate {
  try {
    const v = window.localStorage.getItem(TEMPLATE_STORAGE_KEY);
    if (v === 'modern' || v === 'professional' || v === 'classic') return v;
  } catch {
    // ignore storage errors
  }
  return 'classic';
}

interface Props {
  initialSubTab?: 'overview' | 'pnl' | 'receivables' | 'reports' | 'invoices' | 'suppliers' | 'expenses';
  debtsOnlyMode?: boolean;
  settings: SystemSettingsRecord;
  products: ProductRecord[];
  warehouses: WarehouseRecord[];
  orders: OrderRecord[];
  suppliers: SupplierRecord[];
  purchases: PurchaseRecord[];
  expenses: ExpenseRecord[];
  invoices: InvoiceRecord[];
  transactions: FinancialTxRecord[];
  actorRole: 'root_owner' | 'main_admin';
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

type AccountingSubTab = 'pnl' | 'receivables' | 'reports' | 'invoices' | 'suppliers' | 'expenses';

export function AdminAccountingTab({
  initialSubTab,
  debtsOnlyMode = false,
  settings,
  products,
  warehouses,
  orders,
  suppliers,
  purchases,
  expenses,
  invoices,
  transactions,
  actorRole,
  onRefresh,
  onNotify,
}: Props) {
  const resolvedInitialSub: AccountingSubTab = debtsOnlyMode
    ? 'receivables'
    : initialSubTab && initialSubTab !== 'overview'
    ? initialSubTab
    : 'pnl';
  const [sub, setSub] = useState<AccountingSubTab>(resolvedInitialSub);
  const [previewInvoice, setPreviewInvoice] = useState<InvoiceRecord | null>(null);
  const [pdfTemplate, setPdfTemplate] = useState<InvoicePdfTemplate>(() => readSavedTemplate());
  const [recFilter, setRecFilter] = useState<'all' | 'open' | 'partial' | 'unpaid' | 'paid'>('open');
  const [recSearch, setRecSearch] = useState('');
  const [planMonths, setPlanMonths] = useState(3);

  const handleTemplateChange = (next: InvoicePdfTemplate) => {
    setPdfTemplate(next);
    try {
      window.localStorage.setItem(TEMPLATE_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  };

  // Supplier form
  const [supName, setSupName] = useState('');
  const [supCompany, setSupCompany] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supCountry, setSupCountry] = useState('إيطاليا');

  // Settle supplier debt state
  const [settleSupId, setSettleSupId] = useState<string | null>(null);
  const [settleAmount, setSettleAmount] = useState<number>(0);

  // Settle customer invoice debt state
  const [settleInvId, setSettleInvId] = useState<string | null>(null);
  const [settleInvAmount, setSettleInvAmount] = useState<number>(0);
  const [settleInvNote, setSettleInvNote] = useState('');

  // Iraqi legal guarantor & installment plan editor state
  const [guarantorInvId, setGuarantorInvId] = useState<string | null>(null);
  const [gName, setGName] = useState('');
  const [gPhone, setGPhone] = useState('');
  const [gIdNumber, setGIdNumber] = useState('');
  const [gAddress, setGAddress] = useState('');
  const [gWorkplace, setGWorkplace] = useState('');
  const [gNotes, setGNotes] = useState('');
  const [gFirstDueDate, setGFirstDueDate] = useState('');
  const [gInstallmentCount, setGInstallmentCount] = useState(3);
  const [gInstallmentMonths, setGInstallmentMonths] = useState(3);
  const [gSaving, setGSaving] = useState(false);

  // Purchase form
  const [purSupId, setPurSupId] = useState('');
  const [purProdId, setPurProdId] = useState('');
  const [purWhId, setPurWhId] = useState(warehouses[0]?.id || 'main_warehouse');
  const [purCartons, setPurCartons] = useState(0);
  const [purUnitCost, setPurUnitCost] = useState(0);
  const [purTransport, setPurTransport] = useState(0);
  const [purPaid, setPurPaid] = useState(0);
  const [exportingPdf, setExportingPdf] = useState(false);

  // Expense form
  const [expCat, setExpCat] = useState<ExpenseCategory>('rent');
  const [expTitle, setExpTitle] = useState('');
  const [expAmount, setExpAmount] = useState(0);
  const [expNote, setExpNote] = useState('');
  const [expEmployeeName, setExpEmployeeName] = useState('');
  const [expIsPaid, setExpIsPaid] = useState(true);
  const [togglingExpId, setTogglingExpId] = useState<string | null>(null);

  const enrichInvoiceForPdf = (inv: InvoiceRecord): InvoiceRecord => {
    if (inv.mapLocation) return inv;
    const matched = orders.find((o) => o.id === inv.orderId || (inv.orderNumber && o.orderNumber === inv.orderNumber));
    return matched?.mapLocation ? { ...inv, mapLocation: matched.mapLocation } : inv;
  };

  // True Profit & Loss Separation (never treat revenue as net profit!)
  const pnl = useMemo(() => {
    const revenue = transactions
      .filter((t) => t.type === 'sale_revenue' || t.type === 'customer_payment')
      .reduce((s, t) => s + Number(t.amount || 0), 0);
    const cogs = transactions
      .filter((t) => t.type === 'cogs')
      .reduce((s, t) => s + Number(t.amount || 0), 0);
    const totalExpenses = expenses.reduce((s, e) => s + Number(e.amount || 0), 0);
    const purchasePayments = transactions
      .filter((t) => t.type === 'purchase_payment')
      .reduce((s, t) => s + Number(t.amount || 0), 0);
    const supplierDebts = suppliers.reduce((s, sp) => s + Number(sp.balanceDue || 0), 0);
    const customerReceivables = invoices.reduce((s, inv) => s + Number(inv.remainingAmount || 0), 0);
    const grossProfit = revenue - cogs;
    const netProfit = grossProfit - totalExpenses;
    const cashBalance =
      transactions.filter((t) => t.direction === 'in').reduce((s, t) => s + t.amount, 0) -
      transactions.filter((t) => t.direction === 'out').reduce((s, t) => s + t.amount, 0);

    return {
      revenue,
      cogs,
      grossProfit,
      totalExpenses,
      netProfit,
      purchasePayments,
      supplierDebts,
      customerReceivables,
      cashBalance,
    };
  }, [transactions, expenses, suppliers, invoices]);

  // Daily / Monthly / Yearly Sales Breakdown from real orders
  const periodSales = useMemo(() => {
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);
    const monthStr = now.toISOString().slice(0, 7);
    const yearStr = String(now.getFullYear());

    let dailyTotal = 0;
    let dailyCount = 0;
    let monthlyTotal = 0;
    let monthlyCount = 0;
    let yearlyTotal = 0;
    let yearlyCount = 0;

    for (const o of orders) {
      if (o.status === 'rejected' || o.status === 'cancelled') continue;
      const d = o.createdAt?.toDate?.();
      if (!d) continue;
      const iso = d.toISOString();
      const total = Number(o.finalTotal || 0);
      if (iso.startsWith(todayStr)) {
        dailyTotal += total;
        dailyCount += 1;
      }
      if (iso.startsWith(monthStr)) {
        monthlyTotal += total;
        monthlyCount += 1;
      }
      if (iso.startsWith(yearStr)) {
        yearlyTotal += total;
        yearlyCount += 1;
      }
    }

    return { dailyTotal, dailyCount, monthlyTotal, monthlyCount, yearlyTotal, yearlyCount };
  }, [orders]);

  // Best-selling & Least-selling products from real orders
  const productPerformance = useMemo(() => {
    const stats: Record<string, { name: string; sku: string; cartons: number; sqm: number; revenue: number; ordersCount: number }> = {};
    for (const p of products) {
      stats[p.id] = { name: p.name, sku: p.sku, cartons: 0, sqm: 0, revenue: 0, ordersCount: 0 };
    }
    for (const o of orders) {
      if (o.status === 'rejected' || o.status === 'cancelled') continue;
      for (const it of o.itemsSummary) {
        if (!stats[it.productId]) {
          stats[it.productId] = { name: it.name, sku: it.sku, cartons: 0, sqm: 0, revenue: 0, ordersCount: 0 };
        }
        stats[it.productId].cartons += Number(it.cartons || 0);
        stats[it.productId].sqm += Number(it.sqm || 0);
        stats[it.productId].revenue += Number(it.lineTotal || 0);
        stats[it.productId].ordersCount += 1;
      }
    }
    const list = Object.values(stats);
    const best = [...list].sort((a, b) => b.cartons - a.cartons).slice(0, 8);
    const least = [...list].sort((a, b) => a.cartons - b.cartons).slice(0, 8);
    return { best, least };
  }, [products, orders]);

  const chartData = useMemo(
    () => [
      { name: 'الإيرادات', value: pnl.revenue },
      { name: 'تكلفة البضاعة', value: pnl.cogs },
      { name: 'إجمالي الربح', value: Math.max(0, pnl.grossProfit) },
      { name: 'المصروفات', value: pnl.totalExpenses },
      { name: 'صافي الربح', value: Math.max(0, pnl.netProfit) },
    ],
    [pnl]
  );

  // Branch revenue breakdown
  const branchSales = useMemo(() => {
    const map: Record<string, number> = {};
    for (const o of orders) {
      if (o.status === 'rejected' || o.status === 'cancelled') continue;
      map[o.branchId] = (map[o.branchId] || 0) + Number(o.finalTotal || 0);
    }
    return Object.entries(map).map(([branchId, total]) => ({
      name: branchId === 'main_store' ? 'المتجر الرئيسي' : branchId,
      total,
    }));
  }, [orders]);

  const handleAddSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = `sup_${Date.now()}`;
    await setDoc(doc(db, 'suppliers', id), {
      name: supName.trim(),
      company: supCompany.trim(),
      phone: supPhone.trim(),
      country: supCountry.trim(),
      balanceDue: 0,
      notes: '',
      createdAt: serverTimestamp(),
    });
    setSupName('');
    setSupCompany('');
    setSupPhone('');
    onNotify('تمت إضافة المورد بنجاح.');
    await onRefresh();
  };

  const handleSettleDebt = async (sup: SupplierRecord) => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    const pay = Math.max(0, Number(settleAmount) || 0);
    if (pay <= 0) {
      onNotify('أدخل مبلغ تسديد أكبر من صفر.');
      return;
    }
    const nextBalance = Math.max(0, Number(sup.balanceDue || 0) - pay);
    await updateDoc(doc(db, 'suppliers', sup.id), {
      balanceDue: nextBalance,
    });
    await setDoc(doc(db, 'financialTransactions', `tx_settle_${Date.now()}`), {
      type: 'purchase_payment',
      direction: 'out',
      amount: pay,
      referenceId: sup.id,
      branchId: 'main_store',
      description: `تسديد دفعة دين للمورد ${sup.name}`,
      createdBy: uid,
      createdAt: serverTimestamp(),
    });
    await writeAuditLog({
      actorRole,
      action: 'settle_supplier_debt',
      targetCollection: 'suppliers',
      targetId: sup.id,
      summary: `تسديد ${formatIQD(pay)} للمورد ${sup.name}`,
      previousValue: String(sup.balanceDue),
      newValue: String(nextBalance),
    });
    setSettleSupId(null);
    setSettleAmount(0);
    onNotify(`تم تسجيل دفعة للمورد ${sup.name} وتحديث الرصيد المتبقي.`);
    await onRefresh();
  };

  const handleAddPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    const sup = suppliers.find((s) => s.id === (purSupId || suppliers[0]?.id));
    const prod = products.find((p) => p.id === (purProdId || products[0]?.id));
    if (!sup || !prod) {
      onNotify('يرجى اختيار مورد ومنتج.');
      return;
    }
    if (purCartons <= 0) {
      onNotify('يرجى إدخال عدد الكارتونات أكبر من صفر.');
      return;
    }
    const totalCost = purCartons * purUnitCost + purTransport;
    const remaining = Math.max(0, totalCost - purPaid);
    const purId = `pur_${Date.now()}`;

    await setDoc(doc(db, 'purchases', purId), {
      supplierId: sup.id,
      supplierName: sup.name,
      productId: prod.id,
      productName: prod.name,
      cartons: purCartons,
      unitCostPerCarton: purUnitCost,
      transportCost: purTransport,
      totalCost,
      paidAmount: purPaid,
      remainingAmount: remaining,
      createdBy: uid,
      createdAt: serverTimestamp(),
    });

    await updateDoc(doc(db, 'suppliers', sup.id), {
      balanceDue: Number(sup.balanceDue || 0) + remaining,
    });

    if (purPaid > 0) {
      await setDoc(doc(db, 'financialTransactions', `tx_pur_${Date.now()}`), {
        type: 'purchase_payment',
        direction: 'out',
        amount: purPaid,
        referenceId: purId,
        branchId: 'main_store',
        description: `دفعة مشتريات للمورد ${sup.name} — ${prod.name}`,
        createdBy: uid,
        createdAt: serverTimestamp(),
      });
    }

    await adjustInventoryWithLedger({
      productId: prod.id,
      warehouseId: purWhId || warehouses[0]?.id || 'main_warehouse',
      sqmPerCarton: prod.sqmPerCarton,
      piecesPerCarton: prod.piecesPerCarton,
      type: 'purchase_in',
      cartonsDelta: purCartons,
      referenceId: purId,
      note: `فاتورة شراء من المورد ${sup.name}`,
      actorRole,
    });

    onNotify('تم تسجيل عملية الشراء وإضافة الكمية للمخزن وتحديث رصيد المورد.');
    await onRefresh();
  };

  const openGuarantorEditor = (inv: InvoiceRecord) => {
    if (guarantorInvId === inv.id) {
      setGuarantorInvId(null);
      return;
    }
    setGuarantorInvId(inv.id);
    setGName(inv.guarantorName || '');
    setGPhone(inv.guarantorPhone || '');
    setGIdNumber(inv.guarantorIdNumber || '');
    setGAddress(inv.guarantorAddress || '');
    setGWorkplace(inv.guarantorWorkplace || '');
    setGNotes(inv.guarantorNotes || '');
    setGFirstDueDate(inv.firstDueDate || '');
    setGInstallmentCount(Math.max(1, Number(inv.installmentCount || planMonths || 3)));
    setGInstallmentMonths(Math.max(1, Number(inv.installmentMonths || planMonths || 3)));
  };

  const handleSaveGuarantorDetails = async (inv: InvoiceRecord) => {
    setGSaving(true);
    try {
      const count = Math.max(1, Math.round(gInstallmentCount) || 1);
      const months = Math.max(1, Math.round(gInstallmentMonths) || 1);
      const baseRemaining = Math.max(0, Number(inv.remainingAmount || 0));
      const nextMonthly = count > 0 ? Math.ceil(baseRemaining / count) : 0;
      await updateDoc(doc(db, 'invoices', inv.id), {
        guarantorName: gName.trim(),
        guarantorPhone: gPhone.trim(),
        guarantorIdNumber: gIdNumber.trim(),
        guarantorAddress: gAddress.trim(),
        guarantorWorkplace: gWorkplace.trim(),
        guarantorNotes: gNotes.trim(),
        firstDueDate: gFirstDueDate.trim(),
        installmentCount: count,
        installmentMonths: months,
        monthlyInstallment: nextMonthly,
      });
      await writeAuditLog({
        actorRole,
        action: 'update_invoice_guarantor',
        targetCollection: 'invoices',
        targetId: inv.id,
        summary: `تحديث بيانات الكفيل القانوني والأقساط للفاتورة ${inv.invoiceNumber}`,
      });
      setGuarantorInvId(null);
      onNotify(`تم حفظ بيانات الكفيل القانوني وخطة الأقساط للفاتورة ${inv.invoiceNumber}.`);
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حفظ بيانات الكفيل القانوني.');
    } finally {
      setGSaving(false);
    }
  };

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    const id = `exp_${Date.now()}`;
    const cleanAmount = Math.max(0, Number(expAmount) || 0);
    const empName = expCat === 'salaries' ? expEmployeeName.trim() : '';
    const paidFlag = expCat === 'salaries' ? expIsPaid : true;
    await setDoc(doc(db, 'expenses', id), {
      category: expCat,
      title: expTitle.trim() || (empName ? `راتب ${empName}` : ''),
      amount: cleanAmount,
      note: expNote.trim(),
      ...(empName ? { employeeName: empName } : {}),
      isPaid: paidFlag,
      createdBy: uid,
      createdAt: serverTimestamp(),
    });
    if (paidFlag) {
      await setDoc(doc(db, 'financialTransactions', `tx_exp_${Date.now()}`), {
        type: 'expense',
        direction: 'out',
        amount: cleanAmount,
        referenceId: id,
        branchId: 'main_store',
        description: `مصروف (${EXPENSE_CATEGORY_LABELS[expCat]}): ${expTitle.trim()}${empName ? ` — ${empName}` : ''}`,
        createdBy: uid,
        createdAt: serverTimestamp(),
      });
    }
    await writeAuditLog({
      actorRole,
      action: 'record_expense',
      targetCollection: 'expenses',
      targetId: id,
      summary: `تسجيل مصروف: ${expTitle}${empName ? ` (${empName} - ${paidFlag ? 'مسدد' : 'غير مسدد'})` : ''} بقيمة ${formatIQD(cleanAmount)}`,
    });
    setExpTitle('');
    setExpAmount(0);
    setExpNote('');
    setExpEmployeeName('');
    setExpIsPaid(true);
    onNotify(paidFlag ? 'تم تسجيل المصروف وخصمه من الصندوق.' : 'تم تسجيل راتب الموظف بحالة «غير مسدد».');
    await onRefresh();
  };

  const handleToggleExpensePaid = async (exp: ExpenseRecord) => {
    setTogglingExpId(exp.id);
    try {
      const nextPaid = exp.isPaid === false ? true : false;
      await updateDoc(doc(db, 'expenses', exp.id), { isPaid: nextPaid });
      await writeAuditLog({
        actorRole,
        action: 'toggle_expense_paid',
        targetCollection: 'expenses',
        targetId: exp.id,
        summary: `تغيير حالة دفع (${exp.title}${exp.employeeName ? ` - ${exp.employeeName}` : ''}) إلى ${nextPaid ? 'مسدد' : 'غير مسدد'}`,
      });
      onNotify(`تم تحديث حالة الدفع إلى: ${nextPaid ? 'مسدد' : 'غير مسدد'}.`);
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحديث حالة الدفع.');
    } finally {
      setTogglingExpId(null);
    }
  };

  const sortedTransactions = useMemo(
    () => [...transactions].sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0)),
    [transactions]
  );

  const filteredReceivables = useMemo(() => {
    const q = recSearch.trim().toLowerCase();
    return invoices.filter((inv) => {
      const rem = Number(inv.remainingAmount || 0);
      const paid = Number(inv.paidAmount || 0);
      if (recFilter === 'open' && rem <= 0) return false;
      if (recFilter === 'partial' && !(rem > 0 && paid > 0)) return false;
      if (recFilter === 'unpaid' && !(rem > 0 && paid <= 0)) return false;
      if (recFilter === 'paid' && rem > 0) return false;
      if (!q) return true;
      return (
        inv.invoiceNumber.toLowerCase().includes(q) ||
        inv.customerName.toLowerCase().includes(q) ||
        (inv.customerPhone || '').toLowerCase().includes(q) ||
        (inv.orderNumber || '').toLowerCase().includes(q)
      );
    });
  }, [invoices, recFilter, recSearch]);

  const openInvoicesCount = useMemo(
    () => invoices.filter((i) => Number(i.remainingAmount || 0) > 0).length,
    [invoices]
  );

  const exportAllInvoicesPdf = async () => {
    setExportingPdf(true);
    try {
      await exportTablePdf({
        titleAr: 'كشف شامل لجميع الفواتير والأقساط',
        titleEn: 'Complete Invoices & Installments Statement',
        storeName: settings.storeName,
        storeLogoUrl: settings.logoUrl,
        accentColor: settings.accentColor,
        summaryCards: [
          { labelAr: 'عدد الفواتير', labelEn: 'Invoices', value: String(invoices.length) },
          { labelAr: 'إجمالي المبيعات', labelEn: 'Billed Total', value: formatCurrencyAmount(invoices.reduce((s, i) => s + Number(i.finalTotal || 0), 0), settings.currency) },
          { labelAr: 'إجمالي المحصل', labelEn: 'Collected', value: formatCurrencyAmount(invoices.reduce((s, i) => s + Number(i.paidAmount || 0), 0), settings.currency) },
          { labelAr: 'المتبقي / ذمم', labelEn: 'Receivables', value: formatCurrencyAmount(pnl.customerReceivables, settings.currency), accent: true },
        ],
        columns: [
          { headerAr: 'رقم الفاتورة', headerEn: 'Invoice', align: 'center' },
          { headerAr: 'التاريخ', headerEn: 'Date', align: 'center' },
          { headerAr: 'العميل', headerEn: 'Customer', align: 'right' },
          { headerAr: 'الهاتف', headerEn: 'Phone', align: 'center' },
          { headerAr: 'الإجمالي', headerEn: 'Total', align: 'left' },
          { headerAr: 'المدفوع', headerEn: 'Paid', align: 'left' },
          { headerAr: 'المتبقي', headerEn: 'Remaining', align: 'left' },
          { headerAr: 'الحالة', headerEn: 'Status', align: 'center' },
        ],
        rows: invoices.map((inv) => [
          inv.invoiceNumber,
          formatDate(inv.createdAt),
          inv.customerName,
          inv.customerPhone || '—',
          formatCurrencyAmount(inv.finalTotal, settings.currency),
          formatCurrencyAmount(inv.paidAmount, settings.currency),
          formatCurrencyAmount(inv.remainingAmount, settings.currency),
          inv.remainingAmount <= 0 ? 'مدفوعة' : inv.paidAmount > 0 ? 'واصل جزء' : 'آجل / أقساط',
        ]),
        footerNote: settings.invoiceFooterNote,
        filename: 'all-invoices-installments.pdf',
        orientation: 'landscape',
      });
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Studio Admin Sub-Navigation + Comprehensive Export Bar */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E4E4E7] bg-white p-3 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        {debtsOnlyMode ? (
          <div className="px-1">
            <h2 className="text-sm font-bold text-[#09090B]">الديون والأقساط والكفيل القانوني</h2>
            <p className="text-[11px] text-[#71717A]">
              متابعة ذمم العملاء، خطط التقسيط والدفعة الأولى، بيانات الكفيل القانوني حسب العرف العراقي، وسجل الدفعات.
            </p>
          </div>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {[
              { id: 'pnl', label: 'الأرباح والخسائر والصندوق' },
              { id: 'receivables', label: `الأقساط والذمم (${openInvoicesCount})` },
              { id: 'reports', label: 'التقارير الدورية' },
              { id: 'invoices', label: `الفواتير (${invoices.length})` },
              { id: 'suppliers', label: `الموردون والمشتريات (${suppliers.length})` },
              { id: 'expenses', label: `المصروفات (${expenses.length})` },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSub(t.id as typeof sub)}
                className={`rounded-lg px-3.5 py-2 text-xs font-medium transition ${
                  sub === t.id
                    ? 'bg-[#18181B] text-white shadow-xs'
                    : 'border border-[#E4E4E7] bg-[#FAFAFA] text-[#3F3F46] hover:bg-[#F4F4F5]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={exportingPdf || invoices.length === 0}
            onClick={() => void exportAllInvoicesPdf()}
            className="flex h-8 items-center gap-1.5 rounded-lg bg-[#18181B] px-3 text-[11px] font-medium text-white hover:bg-[#27272A] disabled:opacity-50"
          >
            <FileDown className="h-3.5 w-3.5" />
            تصدير كل الفواتير PDF
          </button>
          <button
            type="button"
            onClick={() =>
              exportToCsv(
                'all-accounting-invoices.csv',
                ['رقم الفاتورة', 'رقم الطلب', 'التاريخ', 'العميل', 'الهاتف', 'الإجمالي', 'المدفوع', 'المتبقي', 'الحالة'],
                invoices.map((i) => [
                  i.invoiceNumber,
                  i.orderNumber || '',
                  formatDate(i.createdAt),
                  i.customerName,
                  i.customerPhone || '',
                  i.finalTotal,
                  i.paidAmount,
                  i.remainingAmount,
                  i.remainingAmount <= 0 ? 'مدفوعة' : i.paidAmount > 0 ? 'واصل جزء' : 'آجل / أقساط',
                ])
              )
            }
            className="h-8 rounded-lg border border-[#E4E4E7] bg-white px-3 text-[11px] font-medium text-[#3F3F46] hover:bg-[#F4F4F5]"
          >
            كل الفواتير CSV
          </button>
        </div>
      </div>

      {/* Dedicated Installments, Partial Payments & Receivables Sub-Tab */}
      {sub === 'receivables' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-[#E4E4E7] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <p className="text-xs text-[#71717A]">إجمالي الذمم والأقساط المتبقية</p>
              <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#09090B]">
                {formatCurrencyAmount(pnl.customerReceivables, settings.currency)}
              </p>
              <p className="mt-1 text-[11px] text-[#71717A]">{openInvoicesCount} فاتورة غير مسددة بالكامل</p>
            </div>
            <div className="rounded-xl border border-[#E4E4E7] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <p className="text-xs text-[#71717A]">إجمالي المبالغ المحصلة من الفواتير</p>
              <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-emerald-700">
                {formatCurrencyAmount(invoices.reduce((s, i) => s + Number(i.paidAmount || 0), 0), settings.currency)}
              </p>
              <p className="mt-1 text-[11px] text-[#71717A]">موزعة على {invoices.length} فاتورة رسمية</p>
            </div>
            <div className="rounded-xl border border-[#E4E4E7] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <p className="text-xs text-[#71717A]">حاسبة تقسيم الأقساط السريعة</p>
              <div className="mt-2 flex items-center gap-2">
                <select
                  value={planMonths}
                  onChange={(e) => setPlanMonths(Number(e.target.value))}
                  className="h-9 rounded-lg border border-[#E4E4E7] bg-white px-2.5 text-xs font-medium"
                >
                  {[2, 3, 4, 6, 10, 12].map((m) => (
                    <option key={m} value={m}>{m} أقساط</option>
                  ))}
                </select>
                <span className="font-mono text-sm font-bold text-[#09090B]">
                  {formatCurrencyAmount(planMonths > 0 ? Math.ceil(pnl.customerReceivables / planMonths) : 0, settings.currency)}/قسط
                </span>
              </div>
              <p className="mt-1 text-[11px] text-[#71717A]">تقدير توزيع إجمالي الذمم على {planMonths} دفعات</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-[#E4E4E7] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <input
              value={recSearch}
              onChange={(e) => setRecSearch(e.target.value)}
              placeholder="بحث باسم العميل، رقم الفاتورة، الهاتف..."
              className="h-9 min-w-[220px] flex-1 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-3 text-xs focus:border-[#18181B] focus:bg-white focus:outline-none"
            />
            {[
              { id: 'open' as const, label: 'الذمم المفتوحة' },
              { id: 'partial' as const, label: 'واصل جزء' },
              { id: 'unpaid' as const, label: 'آجل بالكامل' },
              { id: 'paid' as const, label: 'مسددة بالكامل' },
              { id: 'all' as const, label: 'الكل' },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setRecFilter(f.id)}
                className={`h-9 rounded-lg px-3 text-xs font-medium transition ${
                  recFilter === f.id
                    ? 'bg-[#18181B] text-white'
                    : 'border border-[#E4E4E7] bg-white text-[#3F3F46] hover:bg-[#F4F4F5]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="overflow-hidden rounded-xl border border-[#E4E4E7] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="border-b border-[#E4E4E7] bg-[#FAFAFA] text-[#71717A]">
                  <tr>
                    <th className="px-4 py-3 font-medium">رقم الفاتورة</th>
                    <th className="px-4 py-3 font-medium">العميل</th>
                    <th className="px-4 py-3 font-medium">الإجمالي</th>
                    <th className="px-4 py-3 font-medium">المدفوع</th>
                    <th className="px-4 py-3 font-medium">المتبقي</th>
                    <th className="px-4 py-3 font-medium">نسبة السداد</th>
                    <th className="px-4 py-3 font-medium">القسط التقديري ({planMonths})</th>
                    <th className="px-4 py-3 font-medium">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F4F4F5]">
                  {filteredReceivables.map((inv) => {
                    const pct = inv.finalTotal > 0 ? Math.min(100, Math.round((inv.paidAmount / inv.finalTotal) * 100)) : 100;
                    const invCount = Math.max(1, Number(inv.installmentCount || planMonths));
                    const installmentEst = inv.remainingAmount > 0 ? (inv.monthlyInstallment && inv.monthlyInstallment > 0 ? inv.monthlyInstallment : Math.ceil(inv.remainingAmount / invCount)) : 0;
                    const isGuarantorOpen = guarantorInvId === inv.id;
                    return (
                      <React.Fragment key={inv.id}>
                        <tr className="hover:bg-[#FAFAFA]">
                          <td className="px-4 py-3">
                            <span className="font-mono font-semibold text-[#09090B]" dir="ltr">{inv.invoiceNumber}</span>
                            {inv.firstDueDate && (
                              <p className="mt-0.5 text-[10px] text-amber-700">أول قسط: <span className="font-mono" dir="ltr">{inv.firstDueDate}</span></p>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-medium text-[#09090B]">{inv.customerName}</p>
                            <p className="font-mono text-[10px] text-[#71717A]" dir="ltr">{inv.customerPhone || '—'}</p>
                            {inv.guarantorName && (
                              <p className="mt-0.5 text-[10px] text-emerald-700">الكفيل: {inv.guarantorName}</p>
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono tabular-nums">{formatCurrencyAmount(inv.finalTotal, settings.currency)}</td>
                          <td className="px-4 py-3 font-mono font-semibold tabular-nums text-emerald-700">{formatCurrencyAmount(inv.paidAmount, settings.currency)}</td>
                          <td className="px-4 py-3 font-mono font-semibold tabular-nums text-rose-700">{formatCurrencyAmount(inv.remainingAmount, settings.currency)}</td>
                          <td className="px-4 py-3 min-w-[120px]">
                            <div className="flex items-center gap-2">
                              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#F4F4F5]">
                                <div className="h-full rounded-full bg-[#18181B]" style={{ width: `${pct}%` }} />
                              </div>
                              <span className="font-mono text-[10px] font-semibold text-[#52525B]">{pct}%</span>
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono tabular-nums text-[#52525B]">
                            {installmentEst > 0 ? (
                              <div>
                                <p className="font-semibold text-[#09090B]">{formatCurrencyAmount(installmentEst, settings.currency)}</p>
                                <p className="text-[10px] text-[#71717A]">
                                  {inv.installmentCount ? `${inv.installmentCount} دفعة / ${inv.installmentMonths || inv.installmentCount} شهر` : `تقديري (${planMonths})`}
                                </p>
                              </div>
                            ) : (
                              'مسددة'
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap gap-1.5">
                              {inv.remainingAmount > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSettleInvId(settleInvId === inv.id ? null : inv.id);
                                    setSettleInvAmount(installmentEst > 0 ? installmentEst : inv.remainingAmount);
                                    setSettleInvNote('');
                                  }}
                                  className="rounded-lg bg-[#18181B] px-3 py-1 text-[11px] font-medium text-white hover:bg-[#27272A]"
                                >
                                  تسديد دفعة
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openGuarantorEditor(inv)}
                                className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                                  isGuarantorOpen
                                    ? 'border-[#18181B] bg-[#18181B] text-white'
                                    : 'border-[#E4E4E7] bg-white text-[#3F3F46] hover:bg-[#F4F4F5]'
                                }`}
                              >
                                الكفيل والسجل
                              </button>
                              <button
                                type="button"
                                disabled={exportingPdf}
                                onClick={async () => {
                                  setExportingPdf(true);
                                  try {
                                    await exportInvoicePdf(enrichInvoiceForPdf(inv), settings, undefined, products, pdfTemplate);
                                  } finally {
                                    setExportingPdf(false);
                                  }
                                }}
                                className="rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1 text-[11px] font-medium text-[#3F3F46] hover:bg-[#F4F4F5] disabled:opacity-50"
                              >
                                PDF
                              </button>
                            </div>
                          </td>
                        </tr>
                        {settleInvId === inv.id && (
                          <tr className="bg-[#FAFAFA]">
                            <td colSpan={8} className="px-4 py-3">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-medium text-[#09090B]">
                                  تحصيل دفعة للفاتورة <span className="font-mono" dir="ltr">{inv.invoiceNumber}</span>:
                                </span>
                                <input
                                  type="number"
                                  min={1}
                                  max={inv.remainingAmount}
                                  value={numInputValue(settleInvAmount)}
                                  onChange={(e) => setSettleInvAmount(Math.max(0, Math.min(inv.remainingAmount, parseNumInput(e.target.value))))}
                                  className="h-8 w-36 rounded-lg border border-[#E4E4E7] bg-white px-2.5 font-mono text-xs"
                                />
                                <input
                                  type="text"
                                  placeholder="ملاحظة الدفعة (اختياري)"
                                  value={settleInvNote}
                                  onChange={(e) => setSettleInvNote(e.target.value)}
                                  className="h-8 w-44 rounded-lg border border-[#E4E4E7] bg-white px-2.5 text-xs"
                                />
                                {[25, 50, 100].map((pctBtn) => (
                                  <button
                                    key={pctBtn}
                                    type="button"
                                    onClick={() => setSettleInvAmount(Math.round((inv.remainingAmount * pctBtn) / 100))}
                                    className="h-8 rounded-lg border border-[#E4E4E7] bg-white px-2.5 font-mono text-[10px] hover:bg-[#F4F4F5]"
                                  >
                                    {pctBtn === 100 ? 'كامل المتبقي' : `${pctBtn}%`}
                                  </button>
                                ))}
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      await settleInvoicePayment({
                                        invoiceId: inv.id,
                                        invoiceNumber: inv.invoiceNumber,
                                        branchId: inv.branchId,
                                        customerName: inv.customerName,
                                        currentPaid: inv.paidAmount,
                                        finalTotal: inv.finalTotal,
                                        paymentAmount: settleInvAmount,
                                        note: settleInvNote.trim() || undefined,
                                        existingHistory: inv.paymentHistory,
                                        actorRole,
                                      });
                                      setSettleInvId(null);
                                      setSettleInvNote('');
                                      onNotify(`تم تسجيل دفعة بقيمة ${formatCurrencyAmount(settleInvAmount, settings.currency)} للفاتورة ${inv.invoiceNumber}.`);
                                      await onRefresh();
                                    } catch (err) {
                                      onNotify(err instanceof Error ? err.message : 'تعذر تسجيل الدفعة.');
                                    }
                                  }}
                                  className="h-8 rounded-lg bg-emerald-700 px-4 text-xs font-medium text-white hover:bg-emerald-800"
                                >
                                  تأكيد التحصيل
                                </button>
                              </div>
                            </td>
                          </tr>
                        )}
                        {isGuarantorOpen && (
                          <tr className="bg-[#F8F8FA]">
                            <td colSpan={8} className="px-4 py-4">
                              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                                <div className="space-y-3 rounded-xl border border-[#E4E4E7] bg-white p-4 lg:col-span-7">
                                  <p className="text-xs font-bold text-[#09090B]">بيانات الكفيل القانوني (العرف العراقي) وخطة الأقساط</p>
                                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                                    <input
                                      placeholder="الاسم الثلاثي للكفيل"
                                      value={gName}
                                      onChange={(e) => setGName(e.target.value)}
                                      className="h-9 rounded-lg border border-[#E4E4E7] px-2.5 text-xs"
                                    />
                                    <input
                                      placeholder="رقم هاتف الكفيل"
                                      value={gPhone}
                                      onChange={(e) => setGPhone(e.target.value)}
                                      dir="ltr"
                                      className="h-9 rounded-lg border border-[#E4E4E7] px-2.5 font-mono text-xs"
                                    />
                                    <input
                                      placeholder="رقم البطاقة الوطنية / الهوية"
                                      value={gIdNumber}
                                      onChange={(e) => setGIdNumber(e.target.value)}
                                      dir="ltr"
                                      className="h-9 rounded-lg border border-[#E4E4E7] px-2.5 font-mono text-xs"
                                    />
                                    <input
                                      placeholder="سكن الكفيل / المنطقة"
                                      value={gAddress}
                                      onChange={(e) => setGAddress(e.target.value)}
                                      className="h-9 rounded-lg border border-[#E4E4E7] px-2.5 text-xs"
                                    />
                                    <input
                                      placeholder="دائرة / محل عمل الكفيل"
                                      value={gWorkplace}
                                      onChange={(e) => setGWorkplace(e.target.value)}
                                      className="h-9 rounded-lg border border-[#E4E4E7] px-2.5 text-xs sm:col-span-2"
                                    />
                                    <div>
                                      <label className="mb-0.5 block text-[10px] text-[#71717A]">عدد الدفعات</label>
                                      <input
                                        type="number"
                                        min={1}
                                        value={gInstallmentCount}
                                        onChange={(e) => setGInstallmentCount(Math.max(1, parseNumInput(e.target.value)))}
                                        className="h-9 w-full rounded-lg border border-[#E4E4E7] px-2.5 font-mono text-xs"
                                      />
                                    </div>
                                    <div>
                                      <label className="mb-0.5 block text-[10px] text-[#71717A]">المدة (أشهر)</label>
                                      <input
                                        type="number"
                                        min={1}
                                        value={gInstallmentMonths}
                                        onChange={(e) => setGInstallmentMonths(Math.max(1, parseNumInput(e.target.value)))}
                                        className="h-9 w-full rounded-lg border border-[#E4E4E7] px-2.5 font-mono text-xs"
                                      />
                                    </div>
                                    <div>
                                      <label className="mb-0.5 block text-[10px] text-[#71717A]">موعد أول قسط</label>
                                      <input
                                        type="date"
                                        value={gFirstDueDate}
                                        onChange={(e) => setGFirstDueDate(e.target.value)}
                                        className="h-9 w-full rounded-lg border border-[#E4E4E7] px-2.5 font-mono text-xs"
                                      />
                                    </div>
                                    <textarea
                                      rows={2}
                                      placeholder="ملاحظات الكفالة القانونية أو الكمبيالة / الصك..."
                                      value={gNotes}
                                      onChange={(e) => setGNotes(e.target.value)}
                                      className="rounded-lg border border-[#E4E4E7] px-2.5 py-1.5 text-xs sm:col-span-3"
                                    />
                                  </div>
                                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                    <span className="text-[11px] text-[#71717A]">
                                      القسط الواحد المتوقع:{' '}
                                      <strong className="font-mono text-[#09090B]">
                                        {formatCurrencyAmount(
                                          gInstallmentCount > 0 ? Math.ceil(inv.remainingAmount / gInstallmentCount) : 0,
                                          settings.currency
                                        )}
                                      </strong>
                                    </span>
                                    <div className="flex gap-2">
                                      <button
                                        type="button"
                                        onClick={() => setGuarantorInvId(null)}
                                        className="rounded-lg border border-[#E4E4E7] px-3 py-1.5 text-xs"
                                      >
                                        إغلاق
                                      </button>
                                      <button
                                        type="button"
                                        disabled={gSaving}
                                        onClick={() => void handleSaveGuarantorDetails(inv)}
                                        className="rounded-lg bg-[#18181B] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#27272A] disabled:opacity-50"
                                      >
                                        {gSaving ? 'جارٍ الحفظ...' : 'حفظ بيانات الكفيل'}
                                      </button>
                                    </div>
                                  </div>
                                </div>

                                <div className="space-y-2 rounded-xl border border-[#E4E4E7] bg-white p-4 lg:col-span-5">
                                  <p className="text-xs font-bold text-[#09090B]">سجل الدفعات والتحصيلات</p>
                                  {inv.paymentHistory && inv.paymentHistory.length > 0 ? (
                                    <ul className="max-h-52 space-y-1.5 overflow-y-auto text-[11px]">
                                      {inv.paymentHistory.map((h, idx) => (
                                        <li key={idx} className="flex items-center justify-between gap-2 rounded-lg border border-[#F4F4F5] bg-[#FAFAFA] px-3 py-2">
                                          <div>
                                            <p className="font-medium text-[#09090B]">{h.note || 'دفعة قسط'}</p>
                                            <p className="font-mono text-[10px] text-[#71717A]" dir="ltr">{h.date}</p>
                                          </div>
                                          <span className="font-mono font-bold text-emerald-700" dir="ltr">
                                            {formatCurrencyAmount(h.amount, settings.currency)}
                                          </span>
                                        </li>
                                      ))}
                                    </ul>
                                  ) : (
                                    <p className="py-4 text-center text-[11px] text-[#71717A]">
                                      {inv.paidAmount > 0
                                        ? `تم تحصيل ${formatCurrencyAmount(inv.paidAmount, settings.currency)} مسبقاً.`
                                        : 'لا توجد دفعات مسجلة حتى الآن.'}
                                    </p>
                                  )}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                  {filteredReceivables.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-4 py-10 text-center text-xs text-[#71717A]">
                        لا توجد فواتير مطابقة لمرشح الذمم والأقساط الحالي.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {sub === 'pnl' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
            {[
              { label: 'إجمالي الإيرادات', val: pnl.revenue },
              { label: 'تكلفة البضاعة المباعة (COGS)', val: pnl.cogs },
              { label: 'المصروفات التشغيلية', val: pnl.totalExpenses },
              { label: 'صافي الربح الفعلي', val: pnl.netProfit },
              { label: 'إجمالي الربح (قبل المصاريف)', val: pnl.grossProfit },
              { label: 'رصيد الصندوق (التدفق النقدي)', val: pnl.cashBalance },
              { label: 'المدفوع للموردين', val: pnl.purchasePayments },
              { label: 'ديون الموردين المتبقية', val: pnl.supplierDebts },
              { label: 'ذمم العملاء / الأقساط المتبقية', val: pnl.customerReceivables },
            ].map((k) => (
              <div key={k.label} className="rounded-xl border border-[#E4E4E7] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                <p className="text-[11px] text-[#71717A]">{k.label}</p>
                <p className="mt-1.5 font-mono text-lg font-bold tabular-nums text-[#09090B]">{formatCurrencyAmount(k.val, settings.currency)}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="rounded-xl border border-[#E4E4E7] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <h3 className="mb-4 text-sm font-semibold text-[#09090B]">تقرير الأرباح والخسائر (IQD)</h3>
              <div className="h-64 w-full" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E4E4E7" />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#71717A' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#71717A' }} />
                    <Tooltip formatter={(v) => formatIQD(Number(v))} />
                    <Bar dataKey="value" fill="#18181B" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-xl border border-[#E4E4E7] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <h3 className="mb-4 text-sm font-semibold text-[#09090B]">مبيعات المتجر والفروع</h3>
              <div className="h-64 w-full" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={branchSales}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E4E4E7" />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#71717A' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#71717A' }} />
                    <Tooltip formatter={(v) => formatIQD(Number(v))} />
                    <Bar dataKey="total" fill="#52525B" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-[#E4E4E7] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E4E7] px-4 py-3">
              <span className="text-sm font-semibold text-[#09090B]">سجل الحركات المالية ({sortedTransactions.length})</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={exportingPdf}
                  onClick={async () => {
                    setExportingPdf(true);
                    try {
                      await exportTablePdf({
                        titleAr: 'سجل الحركات المالية والأرباح',
                        titleEn: 'Financial Ledger & P&L Report',
                        storeName: settings.storeName,
                        columns: [
                          { headerAr: 'التاريخ', headerEn: 'Date', align: 'center' },
                          { headerAr: 'النوع', headerEn: 'Type', align: 'center' },
                          { headerAr: 'الوصف', headerEn: 'Description', align: 'right' },
                          { headerAr: 'الاتجاه', headerEn: 'Dir', align: 'center' },
                          { headerAr: 'المبلغ', headerEn: 'Amount', align: 'left' },
                        ],
                        rows: sortedTransactions.map((t) => [
                          formatDateTime(t.createdAt),
                          t.type,
                          t.description,
                          t.direction === 'in' ? 'داخل / IN' : 'خارج / OUT',
                          formatCurrencyAmount(t.amount, settings.currency),
                        ]),
                        summaryCards: [
                          { labelAr: 'إجمالي الإيرادات', labelEn: 'Revenue', value: formatCurrencyAmount(pnl.revenue, settings.currency) },
                          { labelAr: 'صافي الربح', labelEn: 'Net Profit', value: formatCurrencyAmount(pnl.netProfit, settings.currency), accent: true },
                          { labelAr: 'رصيد الصندوق', labelEn: 'Cash Balance', value: formatCurrencyAmount(pnl.cashBalance, settings.currency) },
                        ],
                        filename: 'financial-transactions.pdf',
                        orientation: 'landscape',
                      });
                    } finally {
                      setExportingPdf(false);
                    }
                  }}
                  className="flex items-center gap-1 rounded-lg bg-[#18181B] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#27272A] disabled:opacity-50"
                >
                  <FileDown className="h-3.5 w-3.5" />
                  {exportingPdf ? 'جارٍ التصدير...' : 'تصدير PDF'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportToCsv(
                      'financial-transactions.csv',
                      ['التاريخ', 'النوع', 'الوصف', 'الاتجاه', 'المبلغ'],
                      sortedTransactions.map((t) => [
                        formatDateTime(t.createdAt),
                        t.type,
                        t.description,
                        t.direction === 'in' ? 'داخل' : 'خارج',
                        t.amount,
                      ])
                    )
                  }
                  className="rounded-lg border border-[#E4E4E7] bg-white px-3 py-1.5 text-xs font-medium text-[#3F3F46] hover:bg-[#F4F4F5]"
                >
                  تصدير CSV
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="border-b border-[#E4E4E7] bg-[#FAFAFA] text-[#71717A]">
                <tr>
                  <th className="p-3 font-medium">التاريخ</th>
                  <th className="p-3 font-medium">النوع</th>
                  <th className="p-3 font-medium">الوصف</th>
                  <th className="p-3 font-medium">الاتجاه</th>
                  <th className="p-3 font-medium">المبلغ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F4F4F5]">
                {sortedTransactions.map((t) => (
                  <tr key={t.id} className="hover:bg-[#FAFAFA]">
                    <td className="p-3 font-mono text-[11px] whitespace-nowrap text-[#71717A]">{formatDateTime(t.createdAt)}</td>
                    <td className="p-3 font-mono">{t.type}</td>
                    <td className="p-3">{t.description}</td>
                    <td className="p-3">
                      <span className={`inline-block rounded-md px-2 py-0.5 text-[10px] font-medium ${t.direction === 'in' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>
                        {t.direction === 'in' ? 'داخل' : 'خارج'}
                      </span>
                    </td>
                    <td className="p-3 font-mono font-semibold tabular-nums text-[#09090B]">{formatIQD(t.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}

      {sub === 'reports' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="rounded-xl border border-[#E4E4E7] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <p className="text-xs text-[#71717A]">مبيعات اليوم</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-[#09090B]">{formatIQD(periodSales.dailyTotal)}</p>
              <p className="mt-1 text-xs text-[#71717A]">عدد الطلبات: {periodSales.dailyCount}</p>
            </div>
            <div className="rounded-xl border border-[#E4E4E7] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <p className="text-xs text-[#71717A]">مبيعات هذا الشهر</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-[#09090B]">{formatIQD(periodSales.monthlyTotal)}</p>
              <p className="mt-1 text-xs text-[#71717A]">عدد الطلبات: {periodSales.monthlyCount}</p>
            </div>
            <div className="rounded-xl border border-[#E4E4E7] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <p className="text-xs text-[#71717A]">مبيعات هذه السنة</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-[#09090B]">{formatIQD(periodSales.yearlyTotal)}</p>
              <p className="mt-1 text-xs text-[#71717A]">عدد الطلبات: {periodSales.yearlyCount}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="overflow-hidden rounded-xl border border-[#E4E4E7] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <div className="flex items-center justify-between border-b border-[#E4E4E7] px-4 py-3">
                <span className="text-sm font-semibold text-[#09090B]">المنتجات الأكثر مبيعاً</span>
                <button
                  type="button"
                  disabled={exportingPdf}
                  onClick={async () => {
                    setExportingPdf(true);
                    try {
                      await exportTablePdf({
                        titleAr: 'تقرير المنتجات الأكثر مبيعاً',
                        titleEn: 'Best Selling Products Report',
                        storeName: settings.storeName,
                        columns: [
                          { headerAr: 'المنتج', headerEn: 'Product', align: 'right' },
                          { headerAr: 'SKU', headerEn: 'SKU', align: 'center' },
                          { headerAr: 'الكارتونات', headerEn: 'Cartons', align: 'center' },
                          { headerAr: 'الأمتار', headerEn: 'm²', align: 'center' },
                          { headerAr: 'الإيراد', headerEn: 'Revenue', align: 'left' },
                        ],
                        rows: productPerformance.best.map((p) => [
                          p.name,
                          p.sku,
                          p.cartons,
                          p.sqm.toFixed(2),
                          formatCurrencyAmount(p.revenue, settings.currency),
                        ]),
                        filename: 'best-selling-products.pdf',
                      });
                    } finally {
                      setExportingPdf(false);
                    }
                  }}
                  className="flex items-center gap-1 rounded-lg border border-[#E4E4E7] px-2.5 py-1 text-[11px] font-medium hover:bg-[#18181B] hover:text-white disabled:opacity-50"
                >
                  <FileDown className="h-3 w-3" /> PDF
                </button>
              </div>
              <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="border-b border-[#E4E4E7] bg-[#FAFAFA] text-[#71717A]">
                  <tr>
                    <th className="p-3 font-medium">المنتج</th>
                    <th className="p-3 font-medium">الكارتونات</th>
                    <th className="p-3 font-medium">الأمتار (م²)</th>
                    <th className="p-3 font-medium">الإيراد</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F4F4F5]">
                  {productPerformance.best.map((p) => (
                    <tr key={p.sku} className="hover:bg-[#FAFAFA]">
                      <td className="p-3">
                        <p className="font-medium text-[#09090B]">{p.name}</p>
                        <p className="font-mono text-[10px] text-[#71717A]">{p.sku}</p>
                      </td>
                      <td className="p-3 font-mono tabular-nums">{p.cartons}</td>
                      <td className="p-3 font-mono tabular-nums">{p.sqm.toFixed(2)}</td>
                      <td className="p-3 font-mono tabular-nums">{formatIQD(p.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>

            <div className="overflow-hidden rounded-xl border border-[#E4E4E7] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <div className="flex items-center justify-between border-b border-[#E4E4E7] px-4 py-3">
                <span className="text-sm font-semibold text-[#09090B]">المنتجات الأقل مبيعاً</span>
                <button
                  type="button"
                  disabled={exportingPdf}
                  onClick={async () => {
                    setExportingPdf(true);
                    try {
                      await exportTablePdf({
                        titleAr: 'تقرير المنتجات الأقل مبيعاً',
                        titleEn: 'Least Selling Products Report',
                        storeName: settings.storeName,
                        columns: [
                          { headerAr: 'المنتج', headerEn: 'Product', align: 'right' },
                          { headerAr: 'SKU', headerEn: 'SKU', align: 'center' },
                          { headerAr: 'الكارتونات', headerEn: 'Cartons', align: 'center' },
                          { headerAr: 'الأمتار', headerEn: 'm²', align: 'center' },
                          { headerAr: 'الإيراد', headerEn: 'Revenue', align: 'left' },
                        ],
                        rows: productPerformance.least.map((p) => [
                          p.name,
                          p.sku,
                          p.cartons,
                          p.sqm.toFixed(2),
                          formatCurrencyAmount(p.revenue, settings.currency),
                        ]),
                        filename: 'least-selling-products.pdf',
                      });
                    } finally {
                      setExportingPdf(false);
                    }
                  }}
                  className="flex items-center gap-1 rounded-lg border border-[#E4E4E7] px-2.5 py-1 text-[11px] font-medium hover:bg-[#18181B] hover:text-white disabled:opacity-50"
                >
                  <FileDown className="h-3 w-3" /> PDF
                </button>
              </div>
              <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="border-b border-[#E4E4E7] bg-[#FAFAFA] text-[#71717A]">
                  <tr>
                    <th className="p-3 font-medium">المنتج</th>
                    <th className="p-3 font-medium">الكارتونات</th>
                    <th className="p-3 font-medium">الأمتار (م²)</th>
                    <th className="p-3 font-medium">الإيراد</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F4F4F5]">
                  {productPerformance.least.map((p) => (
                    <tr key={p.sku} className="hover:bg-[#FAFAFA]">
                      <td className="p-3">
                        <p className="font-medium text-[#09090B]">{p.name}</p>
                        <p className="font-mono text-[10px] text-[#71717A]">{p.sku}</p>
                      </td>
                      <td className="p-3 font-mono tabular-nums">{p.cartons}</td>
                      <td className="p-3 font-mono tabular-nums">{p.sqm.toFixed(2)}</td>
                      <td className="p-3 font-mono tabular-nums">{formatIQD(p.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {sub === 'invoices' && (
        <div className="space-y-6">
          <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E4E4E7] bg-white px-4 py-3 text-xs shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <span className="font-medium text-[#09090B]">قالب الفاتورة (PDF والمعاينة):</span>
            <div className="flex flex-wrap gap-2">
              {TEMPLATE_OPTIONS.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => handleTemplateChange(tpl.id)}
                  className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 transition ${
                    pdfTemplate === tpl.id
                      ? 'border-[#18181B] bg-[#18181B] font-bold text-white'
                      : 'border-[#E4E4E7] bg-white text-[#18181B] hover:bg-[#F4F4F5]'
                  }`}
                >
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-full border border-black/15"
                    style={{ backgroundColor: tpl.primary }}
                  />
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-full border border-black/15"
                    style={{ backgroundColor: tpl.accent }}
                  />
                  <span>{tpl.label}</span>
                </button>
              ))}
            </div>
          </div>

          {previewInvoice && (() => {
            const isClassic = pdfTemplate === 'classic';
            const isModern = pdfTemplate === 'modern';
            const headerBg = isClassic ? '#2E4057' : isModern ? '#1F487E' : '#FFFFFF';
            const headerText = isClassic || isModern ? '#FFFFFF' : '#1E3D58';
            const tableHeaderBg = isClassic ? '#2E4057' : isModern ? '#FF914D' : '#F5F5F5';
            const tableHeaderText = isClassic || isModern ? '#FFFFFF' : '#000000';
            const accentBorder = isClassic ? '#048A81' : isModern ? '#1F487E' : '#1E3D58';
            const infoBg = isClassic ? '#F8F9FA' : isModern ? '#E8E8E8' : '#FFFFFF';
            const mutedColor = isClassic ? '#6C757D' : isModern ? '#555555' : '#999999';
            const thankText = isClassic || isModern ? 'شكراً لتعاملكم معنا' : 'نشكركم على ثقتكم بنا';

            return (
              <div
                className="overflow-hidden border border-[#D4D0C8] bg-white"
                style={{ fontFamily: "'Amiri', 'IBM Plex Sans Arabic', serif" }}
              >
                {/* Template Header */}
                <div
                  className={`flex flex-wrap items-center justify-between gap-4 px-7 py-6 ${
                    !isClassic && !isModern ? 'border-b border-[#E5E7EB]' : ''
                  }`}
                  style={{ backgroundColor: headerBg, color: headerText }}
                >
                  <div className="flex items-center gap-3">
                    {settings.logoUrl && (
                      <SafeImage
                        src={settings.logoUrl}
                        alt={settings.storeName}
                        className={`h-14 w-14 object-contain ${
                          isClassic || isModern ? 'rounded bg-white p-1' : ''
                        }`}
                      />
                    )}
                    <div>
                      <p className="text-lg font-bold leading-snug">{settings.storeName}</p>
                      <p
                        className="text-xs opacity-85"
                        style={{ fontFamily: "'IBM Plex Sans Arabic', sans-serif" }}
                      >
                        {settings.address} · <span dir="ltr" className="font-mono">{settings.phone}</span>
                      </p>
                    </div>
                  </div>
                  <div className="text-center">
                    <h2 className="text-3xl font-bold leading-tight">فــاتــورة</h2>
                    <p
                      className="text-[10px] tracking-[0.16em] opacity-80"
                      dir="ltr"
                      style={{ fontFamily: "'IBM Plex Sans Arabic', sans-serif" }}
                    >
                      INVOICE
                    </p>
                  </div>
                  <div
                    className="rounded px-3 py-2 text-left text-[11px]"
                    dir="ltr"
                    style={{
                      backgroundColor: isClassic || isModern ? 'rgba(255,255,255,0.12)' : '#F5F5F5',
                      fontFamily: "'IBM Plex Mono', monospace",
                    }}
                  >
                    <p className="font-bold">{previewInvoice.invoiceNumber}</p>
                    <p className="opacity-85">ORDER: {previewInvoice.orderNumber}</p>
                    <p className="opacity-85">DATE: {formatDate(previewInvoice.createdAt)}</p>
                  </div>
                </div>

                {/* Body */}
                <div className={isClassic || isModern ? 'p-7' : 'p-9'}>
                  {/* Info & Client/Sender Split */}
                  {isClassic ? (
                    <div className="mb-6 space-y-5">
                      <div className="flex justify-start">
                        <div
                          className="w-full max-w-xs border px-4 py-3 text-xs"
                          style={{ backgroundColor: infoBg, borderColor: '#6C757D' }}
                        >
                          <div className="flex justify-between py-0.5">
                            <span style={{ color: mutedColor }}>رقم الفاتورة:</span>
                            <span dir="ltr" className="font-mono font-bold">{previewInvoice.invoiceNumber}</span>
                          </div>
                          <div className="flex justify-between py-0.5">
                            <span style={{ color: mutedColor }}>التاريخ:</span>
                            <span>{formatDate(previewInvoice.createdAt)}</span>
                          </div>
                          <div className="flex justify-between py-0.5">
                            <span style={{ color: mutedColor }}>الحالة:</span>
                            <span>{previewInvoice.remainingAmount > 0 ? 'متبقي للدفع' : 'مدفوعة بالكامل'}</span>
                          </div>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 border-2 sm:grid-cols-2" style={{ borderColor: '#048A81' }}>
                        <div className="border-b border-[#048A81] sm:border-b-0 sm:border-l">
                          <div className="bg-[#048A81] px-3 py-1.5 text-center text-sm font-bold text-white">
                            معلومات العميل <span className="text-[10px] font-normal opacity-90" dir="ltr">/ Client Info</span>
                          </div>
                          <div className="space-y-1 p-3 text-center text-xs">
                            <p className="font-bold">{previewInvoice.customerName}</p>
                            <p dir="ltr" className="font-mono">{previewInvoice.customerPhone}</p>
                            <p>{previewInvoice.customerAddress}</p>
                          </div>
                        </div>
                        <div>
                          <div className="bg-[#048A81] px-3 py-1.5 text-center text-sm font-bold text-white">
                            معلومات المرسل <span className="text-[10px] font-normal opacity-90" dir="ltr">/ Sender Info</span>
                          </div>
                          <div className="space-y-1 p-3 text-center text-xs">
                            <p className="font-bold">{settings.storeName}</p>
                            <p dir="ltr" className="font-mono">{settings.phone}</p>
                            <p>{settings.address}</p>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="mb-6 grid grid-cols-1 gap-4 text-xs sm:grid-cols-2">
                      <div className="space-y-1">
                        <p className="font-bold" style={{ color: accentBorder }}>معلومات العميل:</p>
                        <p>{previewInvoice.customerName}</p>
                        <p dir="ltr" className="inline-block font-mono">{previewInvoice.customerPhone}</p>
                        <p>{previewInvoice.customerAddress}</p>
                      </div>
                      <div
                        className={`space-y-1 sm:text-left ${isModern ? 'p-3' : ''}`}
                        style={{ backgroundColor: isModern ? '#E8E8E8' : 'transparent' }}
                      >
                        <p className="font-bold" style={{ color: accentBorder }}>معلومات الشركة:</p>
                        <p>{settings.storeName}</p>
                        <p dir="ltr" className="inline-block font-mono">{settings.phone}</p>
                        <p>{settings.address}</p>
                      </div>
                    </div>
                  )}

                  {/* Items Table */}
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-right text-xs">
                      <thead>
                        <tr style={{ backgroundColor: tableHeaderBg, color: tableHeaderText }}>
                          {isClassic && <th className="p-2.5 text-center">م</th>}
                          <th className="p-2.5">الوصف / Description</th>
                          {isClassic && <th className="p-2.5 text-center">الوحدة / Unit</th>}
                          <th className="p-2.5 text-center">الكمية / Qty</th>
                          {isClassic && <th className="p-2.5 text-center">الأمتار (م²)</th>}
                          <th className="p-2.5 text-left">الإجمالي / Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {previewInvoice.items.map((it, i) => (
                          <tr
                            key={i}
                            style={{
                              backgroundColor: isClassic && i % 2 === 1 ? '#F1F1F1' : '#FFFFFF',
                              borderBottom: '1px solid #E5E7EB',
                            }}
                          >
                            {isClassic && <td className="p-2.5 text-center font-mono">{i + 1}</td>}
                            <td className="p-2.5">
                              <div className="font-bold">{it.name}</div>
                              {it.dimensions && (
                                <div className="text-[11px]" style={{ color: mutedColor }}>{it.dimensions}</div>
                              )}
                            </td>
                            {isClassic && <td className="p-2.5 text-center">كارتون</td>}
                            <td className="p-2.5 text-center font-mono">{it.cartons}</td>
                            {isClassic && <td className="p-2.5 text-center font-mono">{it.sqm}</td>}
                            <td className="p-2.5 text-left font-mono font-bold">{formatIQD(it.lineTotal)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Totals & Notes */}
                  <div className="mt-6 flex flex-col justify-between gap-5 sm:flex-row">
                    <div className="max-w-sm text-xs leading-relaxed">
                      <p className="mb-1 font-bold text-[#000000]">شروط الدفع والملاحظات:</p>
                      <p style={{ color: mutedColor }}>
                        • {settings.invoiceFooterNote || 'يُرجى فحص الكمية والمقاس ودرجة اللون عند الاستلام.'}
                      </p>
                    </div>
                    <div
                      className={`w-full text-xs sm:w-72 ${isClassic ? 'border border-black' : ''}`}
                    >
                      <div className="flex justify-between px-3 py-1.5">
                        <span style={{ color: mutedColor }}>المجموع الفرعي:</span>
                        <span className="font-mono" dir="ltr">{formatCurrencyAmount(previewInvoice.subtotal, settings.currency)}</span>
                      </div>
                      {previewInvoice.discount > 0 && (
                        <div className="flex justify-between px-3 py-1.5">
                          <span style={{ color: mutedColor }}>الخصم:</span>
                          <span className="font-mono text-red-700" dir="ltr">{formatCurrencyAmount(previewInvoice.discount, settings.currency)}</span>
                        </div>
                      )}
                      <div className="flex justify-between px-3 py-1.5">
                        <span style={{ color: mutedColor }}>المدفوع:</span>
                        <span className="font-mono text-emerald-700" dir="ltr">{formatCurrencyAmount(previewInvoice.paidAmount, settings.currency)}</span>
                      </div>
                      <div className="flex justify-between px-3 py-1.5">
                        <span style={{ color: mutedColor }}>المتبقي:</span>
                        <span className="font-mono text-red-700" dir="ltr">{formatCurrencyAmount(previewInvoice.remainingAmount, settings.currency)}</span>
                      </div>
                      <div
                        className="flex justify-between px-3 py-2.5 text-sm font-bold"
                        style={
                          isClassic
                            ? { backgroundColor: '#048A81', color: '#FFFFFF' }
                            : { borderTop: `2px solid ${accentBorder}`, color: accentBorder }
                        }
                      >
                        <span>المجموع النهائي:</span>
                        <span className="font-mono" dir="ltr">{formatCurrencyAmount(previewInvoice.finalTotal, settings.currency)}</span>
                      </div>
                    </div>
                  </div>

                  {/* Footer */}
                  <div
                    className="mt-8 border-t pt-3 text-center"
                    style={{ borderColor: isClassic ? '#6C757D' : '#E5E7EB' }}
                  >
                    <p
                      className="text-sm font-bold"
                      style={{ color: isClassic || isModern ? '#000000' : '#1E3D58' }}
                    >
                      {thankText}
                    </p>
                    <p
                      className="mt-0.5 text-[10px]"
                      dir="ltr"
                      style={{ color: mutedColor, fontFamily: "'IBM Plex Sans Arabic', sans-serif" }}
                    >
                      Thank you for your business • {settings.storeName}
                    </p>
                  </div>

                  <div className="no-print mt-6 flex flex-wrap gap-2" style={{ fontFamily: "'IBM Plex Sans Arabic', sans-serif" }}>
                    <button
                      type="button"
                      disabled={exportingPdf}
                      onClick={async () => {
                        setExportingPdf(true);
                        try {
                          await exportInvoicePdf(enrichInvoiceForPdf(previewInvoice), settings, undefined, products, pdfTemplate);
                        } finally {
                          setExportingPdf(false);
                        }
                      }}
                      className="flex items-center gap-1.5 bg-[#1E1D1B] px-5 py-2 text-xs text-white disabled:opacity-50"
                    >
                      <FileDown className="h-3.5 w-3.5" /> {exportingPdf ? 'جارٍ التجهيز...' : 'تصدير PDF (على جهازك)'}
                    </button>
                    <button type="button" onClick={() => window.print()} className="flex items-center gap-1.5 border border-[#1E1D1B] px-4 py-2 text-xs">
                      <Printer className="h-3.5 w-3.5" /> طباعة مباشرة
                    </button>
                    <button type="button" onClick={() => setPreviewInvoice(null)} className="border border-[#D4D0C8] px-4 py-2 text-xs">إغلاق</button>
                  </div>
                </div>
              </div>
            );
          })()}

          <div className="overflow-hidden rounded-xl border border-[#E4E4E7] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="border-b border-[#E4E4E7] bg-[#FAFAFA] text-[#71717A]">
                <tr>
                  <th className="p-3 font-medium">رقم الفاتورة</th>
                  <th className="p-3 font-medium">التاريخ</th>
                  <th className="p-3 font-medium">العميل</th>
                  <th className="p-3 font-medium">الإجمالي</th>
                  <th className="p-3 font-medium">المدفوع</th>
                  <th className="p-3 font-medium">المتبقي</th>
                  <th className="p-3 font-medium">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F4F4F5]">
                {invoices.map((inv) => (
                  <React.Fragment key={inv.id}>
                    <tr className="hover:bg-[#FAFAFA]">
                      <td className="p-3 font-mono font-semibold text-[#09090B]" dir="ltr">{inv.invoiceNumber}</td>
                      <td className="p-3 font-mono text-[11px] whitespace-nowrap text-[#71717A]">{formatDate(inv.createdAt)}</td>
                      <td className="p-3 font-medium">{inv.customerName}</td>
                      <td className="p-3 font-mono tabular-nums">{formatCurrencyAmount(inv.finalTotal, settings.currency)}</td>
                      <td className="p-3 font-mono tabular-nums text-emerald-700">{formatCurrencyAmount(inv.paidAmount, settings.currency)}</td>
                      <td className="p-3 font-mono tabular-nums text-rose-700">{formatCurrencyAmount(inv.remainingAmount, settings.currency)}</td>
                      <td className="p-3">
                        <div className="flex flex-wrap gap-1.5">
                          <button type="button" onClick={() => setPreviewInvoice(inv)} className="rounded-lg border border-[#E4E4E7] bg-white px-3 py-1 hover:bg-[#F4F4F5]">
                            عرض وطباعة
                          </button>
                          <button
                            type="button"
                            disabled={exportingPdf}
                            onClick={async () => {
                              setExportingPdf(true);
                              try {
                                await exportInvoicePdf(enrichInvoiceForPdf(inv), settings, undefined, products, pdfTemplate);
                              } finally {
                                setExportingPdf(false);
                              }
                            }}
                            className="flex items-center gap-1 rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1 hover:bg-[#18181B] hover:text-white disabled:opacity-50"
                          >
                            <FileDown className="h-3 w-3" /> PDF
                          </button>
                          {inv.remainingAmount > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setSettleInvId(settleInvId === inv.id ? null : inv.id);
                                setSettleInvAmount(inv.remainingAmount);
                              }}
                              className="rounded-lg bg-[#18181B] px-3 py-1 font-medium text-white hover:bg-[#27272A]"
                            >
                              تحصيل دفعة
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                    {settleInvId === inv.id && (
                      <tr className="bg-[#FAFAFA]">
                        <td colSpan={7} className="p-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <span>مبلغ التحصيل للفاتورة <strong className="font-mono" dir="ltr">{inv.invoiceNumber}</strong>:</span>
                            <input
                              type="number"
                              min={1}
                              max={inv.remainingAmount}
                              placeholder="مبلغ التحصيل"
                              value={numInputValue(settleInvAmount)}
                              onChange={(e) => setSettleInvAmount(Math.max(0, parseNumInput(e.target.value)))}
                              className="w-36 rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 font-mono text-xs focus:border-[#18181B] focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await settleInvoicePayment({
                                    invoiceId: inv.id,
                                    invoiceNumber: inv.invoiceNumber,
                                    branchId: inv.branchId,
                                    customerName: inv.customerName,
                                    currentPaid: inv.paidAmount,
                                    finalTotal: inv.finalTotal,
                                    paymentAmount: settleInvAmount,
                                    existingHistory: inv.paymentHistory,
                                    actorRole,
                                  });
                                  setSettleInvId(null);
                                  onNotify(`تم تسجيل دفعة للفاتورة ${inv.invoiceNumber} وإضافتها إلى الصندوق.`);
                                  await onRefresh();
                                } catch (err) {
                                  onNotify(err instanceof Error ? err.message : 'تعذر تسجيل الدفعة.');
                                }
                              }}
                              className="rounded-lg bg-emerald-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
                            >
                              تأكيد التحصيل
                            </button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}

      {sub === 'suppliers' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-5 lg:col-span-5">
            <form onSubmit={handleAddSupplier} className="space-y-3 rounded-xl border border-[#E4E4E7] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <h3 className="text-sm font-semibold text-[#09090B]">إضافة مورد</h3>
              <input required placeholder="اسم المورد" value={supName} onChange={(e) => setSupName(e.target.value)} className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm focus:border-[#18181B] focus:outline-none" />
              <input placeholder="اسم الشركة / المصنع" value={supCompany} onChange={(e) => setSupCompany(e.target.value)} className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm focus:border-[#18181B] focus:outline-none" />
              <div className="grid grid-cols-2 gap-2">
                <input required placeholder="الهاتف" value={supPhone} onChange={(e) => setSupPhone(e.target.value)} dir="ltr" className="rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm focus:border-[#18181B] focus:outline-none" />
                <input placeholder="البلد" value={supCountry} onChange={(e) => setSupCountry(e.target.value)} className="rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm focus:border-[#18181B] focus:outline-none" />
              </div>
              <button type="submit" className="w-full rounded-lg bg-[#18181B] py-2 text-sm font-medium text-white hover:bg-[#27272A]">حفظ المورد</button>
            </form>

            <form onSubmit={handleAddPurchase} className="space-y-3 rounded-xl border border-[#E4E4E7] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <h3 className="text-sm font-semibold text-[#09090B]">تسجيل عملية شراء (تُضاف تلقائياً للمخزن)</h3>
              <select value={purSupId || suppliers[0]?.id || ''} onChange={(e) => setPurSupId(e.target.value)} className="w-full rounded-lg border border-[#E4E4E7] bg-white px-3 py-2 text-sm focus:border-[#18181B] focus:outline-none">
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <select value={purProdId || products[0]?.id || ''} onChange={(e) => setPurProdId(e.target.value)} className="w-full rounded-lg border border-[#E4E4E7] bg-white px-3 py-2 text-sm focus:border-[#18181B] focus:outline-none">
                {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <select value={purWhId || warehouses[0]?.id || 'main_warehouse'} onChange={(e) => setPurWhId(e.target.value)} className="w-full rounded-lg border border-[#E4E4E7] bg-white px-3 py-2 text-sm focus:border-[#18181B] focus:outline-none">
                {warehouses.length === 0 ? (
                  <option value="main_warehouse">المخزن الرئيسي</option>
                ) : (
                  warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)
                )}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <input required type="number" min={1} placeholder="عدد الكارتونات" value={numInputValue(purCartons)} onChange={(e) => setPurCartons(parseNumInput(e.target.value))} className="rounded-lg border border-[#E4E4E7] px-3 py-2 font-mono text-sm focus:border-[#18181B] focus:outline-none" />
                <input required type="number" min={0} placeholder="تكلفة الكارتون (IQD)" value={numInputValue(purUnitCost)} onChange={(e) => setPurUnitCost(parseNumInput(e.target.value))} className="rounded-lg border border-[#E4E4E7] px-3 py-2 font-mono text-sm focus:border-[#18181B] focus:outline-none" />
                <input type="number" min={0} placeholder="تكلفة النقل (اختياري)" value={numInputValue(purTransport)} onChange={(e) => setPurTransport(parseNumInput(e.target.value))} className="rounded-lg border border-[#E4E4E7] px-3 py-2 font-mono text-sm focus:border-[#18181B] focus:outline-none" />
                <input type="number" min={0} placeholder="المدفوع (اتركه للآجل)" value={numInputValue(purPaid)} onChange={(e) => setPurPaid(parseNumInput(e.target.value))} className="rounded-lg border border-[#E4E4E7] px-3 py-2 font-mono text-sm focus:border-[#18181B] focus:outline-none" />
              </div>
              <button type="submit" disabled={suppliers.length === 0 || products.length === 0} className="w-full rounded-lg border border-[#18181B] py-2 text-sm font-medium text-[#18181B] hover:bg-[#18181B] hover:text-white disabled:opacity-40">
                تسجيل الشراء وإدخال المخزن
              </button>
            </form>
          </div>

          <div className="space-y-4 lg:col-span-7">
            <div className="overflow-hidden rounded-xl border border-[#E4E4E7] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <div className="border-b border-[#E4E4E7] px-4 py-3 text-sm font-semibold text-[#09090B]">أرصدة الموردين وتسديد الديون</div>
              <table className="w-full text-right text-xs">
                <tbody className="divide-y divide-[#F4F4F5]">
                  {suppliers.map((s) => (
                    <React.Fragment key={s.id}>
                      <tr className="hover:bg-[#FAFAFA]">
                        <td className="p-3 font-medium">
                          {s.name} ({s.country})
                          {s.company && <p className="text-[11px] text-[#71717A]">{s.company}</p>}
                        </td>
                        <td className="p-3 font-mono" dir="ltr">{s.phone}</td>
                        <td className="p-3 font-mono font-semibold text-rose-700">دين: {formatIQD(s.balanceDue)}</td>
                        <td className="p-3">
                          {s.balanceDue > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setSettleSupId(settleSupId === s.id ? null : s.id);
                                setSettleAmount(s.balanceDue);
                              }}
                              className="rounded-lg border border-[#E4E4E7] px-2.5 py-1 text-[11px] font-medium hover:bg-[#18181B] hover:text-white"
                            >
                              تسديد دفعة
                            </button>
                          )}
                        </td>
                      </tr>
                      {settleSupId === s.id && (
                        <tr className="bg-[#FAFAFA]">
                          <td colSpan={4} className="p-3">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs">مبلغ التسديد للمورد {s.name}:</span>
                              <input
                                type="number"
                                min={1}
                                placeholder="مبلغ التسديد"
                                value={numInputValue(settleAmount)}
                                onChange={(e) => setSettleAmount(parseNumInput(e.target.value))}
                                className="w-40 rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 font-mono text-xs focus:border-[#18181B] focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => handleSettleDebt(s)}
                                className="rounded-lg bg-[#18181B] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#27272A]"
                              >
                                تأكيد التسديد
                              </button>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="overflow-hidden rounded-xl border border-[#E4E4E7] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <div className="border-b border-[#E4E4E7] px-4 py-3 text-sm font-semibold text-[#09090B]">سجل المشتريات</div>
              <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="border-b border-[#E4E4E7] bg-[#FAFAFA] text-[#71717A]">
                  <tr>
                    <th className="p-3 font-medium">التاريخ</th>
                    <th className="p-3 font-medium">المنتج</th>
                    <th className="p-3 font-medium">المورد</th>
                    <th className="p-3 font-medium">الكارتونات</th>
                    <th className="p-3 font-medium">الإجمالي</th>
                    <th className="p-3 font-medium">المتبقي</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F4F4F5]">
                  {purchases.map((p) => (
                    <tr key={p.id} className="hover:bg-[#FAFAFA]">
                      <td className="p-3 font-mono text-[11px] whitespace-nowrap text-[#71717A]">{formatDate(p.createdAt)}</td>
                      <td className="p-3">{p.productName}</td>
                      <td className="p-3">{p.supplierName}</td>
                      <td className="p-3 font-mono">{p.cartons} ك</td>
                      <td className="p-3 font-mono">{formatIQD(p.totalCost)}</td>
                      <td className="p-3 font-mono text-rose-700">{formatIQD(p.remainingAmount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {sub === 'expenses' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <form onSubmit={handleAddExpense} className="space-y-3 rounded-xl border border-[#E4E4E7] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] lg:col-span-4">
            <h3 className="text-sm font-semibold text-[#09090B]">تسجيل مصروف تشغيلي</h3>
            <select value={expCat} onChange={(e) => setExpCat(e.target.value as ExpenseCategory)} className="w-full rounded-lg border border-[#E4E4E7] bg-white px-3 py-2 text-sm focus:border-[#18181B] focus:outline-none">
              {Object.entries(EXPENSE_CATEGORY_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            {expCat === 'salaries' && (
              <div className="space-y-2 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-3">
                <input
                  required
                  placeholder="اسم الموظف"
                  value={expEmployeeName}
                  onChange={(e) => setExpEmployeeName(e.target.value)}
                  className="w-full rounded-lg border border-[#E4E4E7] bg-white px-3 py-2 text-sm focus:border-[#18181B] focus:outline-none"
                />
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-[#3F3F46]">حالة الراتب:</span>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setExpIsPaid(true)}
                      className={`rounded-lg px-3 py-1 font-medium transition ${
                        expIsPaid ? 'bg-emerald-700 text-white' : 'border border-[#E4E4E7] bg-white text-[#52525B]'
                      }`}
                    >
                      مسدد
                    </button>
                    <button
                      type="button"
                      onClick={() => setExpIsPaid(false)}
                      className={`rounded-lg px-3 py-1 font-medium transition ${
                        !expIsPaid ? 'bg-rose-700 text-white' : 'border border-[#E4E4E7] bg-white text-[#52525B]'
                      }`}
                    >
                      غير مسدد
                    </button>
                  </div>
                </div>
              </div>
            )}
            <input required placeholder={expCat === 'salaries' ? 'بيان الراتب (مثال: راتب شهر كانون)' : 'بيان المصروف'} value={expTitle} onChange={(e) => setExpTitle(e.target.value)} className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm focus:border-[#18181B] focus:outline-none" />
            <input required type="number" min={0} placeholder="المبلغ (IQD)" value={numInputValue(expAmount)} onChange={(e) => setExpAmount(parseNumInput(e.target.value))} className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 font-mono text-sm focus:border-[#18181B] focus:outline-none" />
            <textarea rows={2} placeholder="ملاحظة" value={expNote} onChange={(e) => setExpNote(e.target.value)} className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm focus:border-[#18181B] focus:outline-none" />
            <button type="submit" className="w-full rounded-lg bg-[#18181B] py-2 text-sm font-medium text-white hover:bg-[#27272A]">حفظ المصروف</button>
          </form>

          <div className="overflow-hidden rounded-xl border border-[#E4E4E7] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)] lg:col-span-8">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E4E7] px-4 py-3">
              <span className="text-sm font-semibold text-[#09090B]">سجل المصروفات ({expenses.length})</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={exportingPdf}
                  onClick={async () => {
                    setExportingPdf(true);
                    try {
                      await exportTablePdf({
                        titleAr: 'سجل المصروفات التشغيلية',
                        titleEn: 'Operating Expenses Report',
                        storeName: settings.storeName,
                        columns: [
                          { headerAr: 'التاريخ', headerEn: 'Date', align: 'center' },
                          { headerAr: 'الفئة', headerEn: 'Category', align: 'center' },
                          { headerAr: 'البيان / الموظف', headerEn: 'Title / Employee', align: 'right' },
                          { headerAr: 'الحالة', headerEn: 'Status', align: 'center' },
                          { headerAr: 'المبلغ', headerEn: 'Amount', align: 'left' },
                        ],
                        rows: expenses.map((e) => [
                          formatDateTime(e.createdAt),
                          EXPENSE_CATEGORY_LABELS[e.category],
                          `${e.title}${e.employeeName ? ` — ${e.employeeName}` : ''}`,
                          e.isPaid === false ? 'غير مسدد' : 'مسدد',
                          formatCurrencyAmount(e.amount, settings.currency),
                        ]),
                        summaryCards: [
                          { labelAr: 'إجمالي المصروفات', labelEn: 'Total Expenses', value: formatCurrencyAmount(pnl.totalExpenses, settings.currency), accent: true },
                        ],
                        filename: 'expenses-report.pdf',
                      });
                    } finally {
                      setExportingPdf(false);
                    }
                  }}
                  className="flex items-center gap-1 rounded-lg bg-[#18181B] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#27272A] disabled:opacity-50"
                >
                  <FileDown className="h-3.5 w-3.5" />
                  {exportingPdf ? 'جارٍ التصدير...' : 'تصدير PDF'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportToCsv(
                      'expenses-report.csv',
                      ['التاريخ', 'الفئة', 'البيان', 'الموظف', 'حالة الدفع', 'المبلغ', 'ملاحظة'],
                      expenses.map((e) => [
                        formatDateTime(e.createdAt),
                        EXPENSE_CATEGORY_LABELS[e.category],
                        e.title,
                        e.employeeName || '',
                        e.isPaid === false ? 'غير مسدد' : 'مسدد',
                        e.amount,
                        e.note || '',
                      ])
                    )
                  }
                  className="rounded-lg border border-[#E4E4E7] bg-white px-3 py-1.5 text-xs font-medium text-[#3F3F46] hover:bg-[#F4F4F5]"
                >
                  تصدير CSV
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="border-b border-[#E4E4E7] bg-[#FAFAFA] text-[#71717A]">
                <tr>
                  <th className="p-3 font-medium">التاريخ</th>
                  <th className="p-3 font-medium">الفئة</th>
                  <th className="p-3 font-medium">البيان / الموظف</th>
                  <th className="p-3 font-medium">الحالة</th>
                  <th className="p-3 font-medium">المبلغ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F4F4F5]">
                {expenses.map((e) => {
                  const isPaid = e.isPaid !== false;
                  return (
                    <tr key={e.id} className="hover:bg-[#FAFAFA]">
                      <td className="p-3 font-mono text-[11px] whitespace-nowrap text-[#71717A]">{formatDate(e.createdAt)}</td>
                      <td className="p-3">{EXPENSE_CATEGORY_LABELS[e.category]}</td>
                      <td className="p-3 font-medium text-[#09090B]">
                        {e.title}
                        {e.employeeName && (
                          <p className="text-[11px] font-semibold text-[#3F3F46]">الموظف: {e.employeeName}</p>
                        )}
                        {e.note && <p className="text-[11px] font-normal text-[#71717A]">{e.note}</p>}
                      </td>
                      <td className="p-3">
                        <button
                          type="button"
                          disabled={togglingExpId === e.id}
                          onClick={() => void handleToggleExpensePaid(e)}
                          title="اضغط لتبديل حالة الدفع"
                          className={`rounded-md px-2.5 py-1 text-[10px] font-semibold transition disabled:opacity-50 ${
                            isPaid
                              ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                              : 'bg-rose-50 text-rose-700 hover:bg-rose-100'
                          }`}
                        >
                          {isPaid ? 'مسدد' : 'غير مسدد'}
                        </button>
                      </td>
                      <td className="p-3 font-mono tabular-nums">{formatIQD(e.amount)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
