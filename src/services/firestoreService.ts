import {
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  DEFAULT_WHATSAPP_NUMBER,
  handleFirestoreError,
  OperationType,
  writeAuditLog,
} from '../firebase';
import type {
  MovementType,
  OrderRecord,
  OrderStatus,
  ProductRecord,
} from '../types/commerce';
import { generateInvoiceNumber, sanitizeDocId } from '../utils/ceramic';

/**
 * Adjusts inventory atomically and appends an immutable row to inventoryMovements.
 * Direct modification without a ledger record is prohibited by design.
 */
export async function adjustInventoryWithLedger(params: {
  productId: string;
  warehouseId: string;
  sqmPerCarton: number;
  piecesPerCarton: number;
  type: MovementType;
  cartonsDelta: number;
  note: string;
  referenceId?: string;
  actorRole: 'root_owner' | 'main_admin';
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('يجب تسجيل الدخول لتنفيذ العملية.');

  const inventoryId = `${sanitizeDocId(params.warehouseId)}__${sanitizeDocId(params.productId)}`;
  const invRef = doc(db, 'inventory', inventoryId);
  const movId = `mov_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const movRef = doc(db, 'inventoryMovements', movId);

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(invRef);
      const current = snap.exists()
        ? snap.data()
        : {
            productId: params.productId,
            warehouseId: params.warehouseId,
            cartonsAvailable: 0,
            cartonsReserved: 0,
            cartonsDamaged: 0,
            cartonsReturned: 0,
            sqmPerCarton: params.sqmPerCarton,
            piecesPerCarton: params.piecesPerCarton,
          };

      let nextAvailable = Number(current.cartonsAvailable || 0);
      let nextDamaged = Number(current.cartonsDamaged || 0);
      let nextReturned = Number(current.cartonsReturned || 0);

      if (params.type === 'damaged') {
        const dmgQty = Math.abs(params.cartonsDelta);
        if (dmgQty > nextAvailable) {
          throw new Error('الكمية التالفة أكبر من المخزون المتاح.');
        }
        nextAvailable -= dmgQty;
        nextDamaged += dmgQty;
      } else if (params.type === 'returned') {
        const retQty = Math.abs(params.cartonsDelta);
        nextAvailable += retQty;
        nextReturned += retQty;
      } else {
        nextAvailable += params.cartonsDelta;
      }

      if (nextAvailable < 0) {
        throw new Error('الرصيد المتاح لا يكفي لإتمام عملية الخصم.');
      }

      const sqmDelta = Number((params.cartonsDelta * params.sqmPerCarton).toFixed(2));
      const piecesDelta = Math.round(params.cartonsDelta * params.piecesPerCarton);
      const totalSqmAvailable = Number((nextAvailable * params.sqmPerCarton).toFixed(2));
      const totalPiecesAvailable = Math.round(nextAvailable * params.piecesPerCarton);

      tx.set(invRef, {
        productId: params.productId,
        warehouseId: params.warehouseId,
        cartonsAvailable: nextAvailable,
        cartonsReserved: Number(current.cartonsReserved || 0),
        cartonsDamaged: nextDamaged,
        cartonsReturned: nextReturned,
        sqmPerCarton: params.sqmPerCarton,
        piecesPerCarton: params.piecesPerCarton,
        totalSqmAvailable,
        totalPiecesAvailable,
        updatedAt: serverTimestamp(),
      });

      tx.set(movRef, {
        productId: params.productId,
        warehouseId: params.warehouseId,
        type: params.type,
        cartonsDelta: params.cartonsDelta,
        sqmDelta,
        piecesDelta,
        cartonsAfter: nextAvailable,
        referenceId: params.referenceId || '',
        note: params.note.slice(0, 400),
        createdBy: uid,
        createdAt: serverTimestamp(),
      });
    });

    await writeAuditLog({
      actorRole: params.actorRole,
      action: `inventory_${params.type}`,
      targetCollection: 'inventory',
      targetId: inventoryId,
      summary: `حركة مخزنية (${params.cartonsDelta} كارتون): ${params.note}`,
    });
  } catch (error) {
    if (error instanceof Error && (error.message.includes('المخزون') || error.message.includes('الرصيد'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `inventory/${inventoryId}`);
  }
}

/**
 * Transitions order status safely and writes immutable statusHistory entry.
 * ONLY deducts inventory atomically inside a Firestore Transaction when requested
 * and NEVER deducts twice (guarded by inventoryDeducted === false).
 */
export async function updateOrderStatusWithTransaction(params: {
  order: OrderRecord;
  toStatus: OrderStatus;
  note?: string;
  warehouseId: string;
  productsMap: Record<string, ProductRecord>;
  deductInventory: boolean;
  actorRole: 'root_owner' | 'main_admin';
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('يجب تسجيل الدخول.');

  const orderRef = doc(db, 'orders', params.order.id);
  const historyRef = doc(db, 'orders', params.order.id, 'statusHistory', `hist_${Date.now()}`);

  try {
    await runTransaction(db, async (tx) => {
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists()) throw new Error('الطلب غير موجود.');
      const liveOrder = orderSnap.data() as OrderRecord;

      const shouldDeduct = params.deductInventory && !liveOrder.inventoryDeducted;
      const invUpdates: {
        ref: ReturnType<typeof doc>;
        nextData: Record<string, unknown>;
        movRef: ReturnType<typeof doc>;
        movData: Record<string, unknown>;
      }[] = [];

      if (shouldDeduct) {
        for (const item of liveOrder.itemsSummary) {
          const prod = params.productsMap[item.productId];
          const sqmPerCarton = prod?.sqmPerCarton || (item.sqm / Math.max(1, item.cartons)) || 1.44;
          const piecesPerCarton = prod?.piecesPerCarton || (item.pieces / Math.max(1, item.cartons)) || 2;
          const invId = `${sanitizeDocId(params.warehouseId)}__${sanitizeDocId(item.productId)}`;
          const invRef = doc(db, 'inventory', invId);
          const invSnap = await tx.get(invRef);
          if (!invSnap.exists()) {
            throw new Error(`لا يوجد رصيد مخزني مسجل للمنتج: ${item.name}`);
          }
          const cur = invSnap.data();
          const currentCartons = Number(cur.cartonsAvailable || 0);
          if (currentCartons < item.cartons) {
            throw new Error(
              `الكمية المتاحة لا تكفي للمنتج ${item.name} (المتاح: ${currentCartons}، المطلوب: ${item.cartons}).`
            );
          }
          const nextCartons = currentCartons - item.cartons;
          const movRef = doc(
            db,
            'inventoryMovements',
            `mov_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
          );

          invUpdates.push({
            ref: invRef,
            nextData: {
              cartonsAvailable: nextCartons,
              totalSqmAvailable: Number((nextCartons * sqmPerCarton).toFixed(2)),
              totalPiecesAvailable: Math.round(nextCartons * piecesPerCarton),
              sqmPerCarton,
              piecesPerCarton,
              warehouseId: params.warehouseId,
              cartonsReserved: Number(cur.cartonsReserved || 0),
              cartonsDamaged: Number(cur.cartonsDamaged || 0),
              cartonsReturned: Number(cur.cartonsReturned || 0),
              updatedAt: serverTimestamp(),
            },
            movRef,
            movData: {
              productId: item.productId,
              warehouseId: params.warehouseId,
              type: 'sale_out',
              cartonsDelta: -item.cartons,
              sqmDelta: -Number((item.cartons * sqmPerCarton).toFixed(2)),
              piecesDelta: -Math.round(item.cartons * piecesPerCarton),
              cartonsAfter: nextCartons,
              referenceId: liveOrder.orderNumber,
              note: `خصم بيع تلقائي للطلب ${liveOrder.orderNumber}`,
              createdBy: user.uid,
              createdAt: serverTimestamp(),
            },
          });
        }
      }

      for (const u of invUpdates) {
        tx.update(u.ref, u.nextData);
        tx.set(u.movRef, u.movData);
      }

      tx.update(orderRef, {
        status: params.toStatus,
        inventoryDeducted: shouldDeduct ? true : liveOrder.inventoryDeducted,
        updatedAt: serverTimestamp(),
      });

      tx.set(historyRef, {
        fromStatus: liveOrder.status,
        toStatus: params.toStatus,
        note: (params.note || '').slice(0, 300),
        actorUid: user.uid,
        actorEmail: user.email || '',
        createdAt: serverTimestamp(),
      });
    });

    await writeAuditLog({
      actorRole: params.actorRole,
      action: 'order_status_change',
      targetCollection: 'orders',
      targetId: params.order.id,
      summary: `تحديث حالة الطلب ${params.order.orderNumber} إلى ${params.toStatus}${params.deductInventory ? ' مع خصم المخزون' : ''}`,
      previousValue: params.order.status,
      newValue: params.toStatus,
    });
  } catch (error) {
    if (error instanceof Error && (error.message.includes('الكمية') || error.message.includes('رصيد') || error.message.includes('الطلب'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `orders/${params.order.id}`);
  }
}

/**
 * Issues a printable commercial invoice linked to an order and writes financial ledger entries.
 */
export async function issueInvoiceForOrder(params: {
  order: OrderRecord;
  paidAmount: number;
  actorRole: 'root_owner' | 'main_admin';
  cogsEstimate?: number;
  paymentPlan?: 'full' | 'partial' | 'credit';
  downPayment?: number;
  installmentCount?: number;
  installmentMonths?: number;
  monthlyInstallment?: number;
  firstDueDate?: string;
  guarantorName?: string;
  guarantorPhone?: string;
  guarantorIdNumber?: string;
  guarantorAddress?: string;
  guarantorWorkplace?: string;
  guarantorNotes?: string;
}): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('يجب تسجيل الدخول.');

  const invoiceId = `inv_${Date.now()}`;
  const invoiceNumber = generateInvoiceNumber();
  const safePaid = Math.max(0, Math.min(params.order.finalTotal, Number(params.paidAmount) || 0));
  const remainingAmount = Math.max(0, params.order.finalTotal - safePaid);
  const resolvedPlan =
    params.paymentPlan ||
    (remainingAmount <= 0 ? 'full' : safePaid > 0 ? 'partial' : 'credit');

  try {
    const batch = writeBatch(db);
    const invoicePayload: Record<string, unknown> = {
      invoiceNumber,
      orderId: params.order.id,
      orderNumber: params.order.orderNumber,
      customerName: params.order.customerName,
      customerPhone: params.order.phone,
      customerAddress: [params.order.governorate, params.order.district, params.order.area, params.order.address]
        .filter(Boolean)
        .join(' - '),
      branchId: params.order.branchId,
      items: params.order.itemsSummary,
      subtotal: params.order.subtotal,
      discount: params.order.discountAmount,
      finalTotal: params.order.finalTotal,
      paidAmount: safePaid,
      remainingAmount,
      paymentPlan: resolvedPlan,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
    };
    if (params.order.mapLocation?.trim()) {
      invoicePayload.mapLocation = params.order.mapLocation.trim().slice(0, 600);
    }
    if (typeof params.downPayment === 'number' && params.downPayment >= 0) {
      invoicePayload.downPayment = Math.round(params.downPayment);
    }
    if (typeof params.installmentCount === 'number' && params.installmentCount > 0) {
      invoicePayload.installmentCount = Math.round(params.installmentCount);
    }
    if (typeof params.installmentMonths === 'number' && params.installmentMonths > 0) {
      invoicePayload.installmentMonths = Math.round(params.installmentMonths);
    }
    if (typeof params.monthlyInstallment === 'number' && params.monthlyInstallment >= 0) {
      invoicePayload.monthlyInstallment = Math.round(params.monthlyInstallment);
    }
    if (params.firstDueDate?.trim()) {
      invoicePayload.firstDueDate = params.firstDueDate.trim().slice(0, 40);
    }
    if (params.guarantorName?.trim()) {
      invoicePayload.guarantorName = params.guarantorName.trim().slice(0, 140);
    }
    if (params.guarantorPhone?.trim()) {
      invoicePayload.guarantorPhone = params.guarantorPhone.trim().slice(0, 40);
    }
    if (params.guarantorIdNumber?.trim()) {
      invoicePayload.guarantorIdNumber = params.guarantorIdNumber.trim().slice(0, 60);
    }
    if (params.guarantorAddress?.trim()) {
      invoicePayload.guarantorAddress = params.guarantorAddress.trim().slice(0, 300);
    }
    if (params.guarantorWorkplace?.trim()) {
      invoicePayload.guarantorWorkplace = params.guarantorWorkplace.trim().slice(0, 160);
    }
    if (params.guarantorNotes?.trim()) {
      invoicePayload.guarantorNotes = params.guarantorNotes.trim().slice(0, 500);
    }
    if (safePaid > 0) {
      invoicePayload.paymentHistory = [
        {
          date: new Date().toISOString().slice(0, 10),
          amount: Math.round(safePaid),
          note: resolvedPlan === 'full' ? 'تسديد كامل عند الإصدار' : 'دفعة أولى (واصل)',
          recordedBy: user.email || user.uid,
        },
      ];
    }

    batch.set(doc(db, 'invoices', invoiceId), invoicePayload);

    batch.update(doc(db, 'orders', params.order.id), {
      invoiceId,
      updatedAt: serverTimestamp(),
    });

    if (safePaid > 0) {
      batch.set(doc(db, 'financialTransactions', `tx_rev_${Date.now()}`), {
        type: 'sale_revenue',
        direction: 'in',
        amount: Math.round(safePaid),
        referenceId: invoiceNumber,
        branchId: params.order.branchId,
        description: `إيراد مبيعات فاتورة ${invoiceNumber} — طلب ${params.order.orderNumber}`,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
      });
    }

    if (params.cogsEstimate && params.cogsEstimate > 0) {
      batch.set(doc(db, 'financialTransactions', `tx_cogs_${Date.now() + 1}`), {
        type: 'cogs',
        direction: 'out',
        amount: Math.round(params.cogsEstimate),
        referenceId: invoiceNumber,
        branchId: params.order.branchId,
        description: `تكلفة البضاعة المباعة (COGS) للفاتورة ${invoiceNumber}`,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
      });
    }

    // Deduplicate customer by normalized phone
    const custKey = `cust_${params.order.phone.replace(/\D/g, '') || Date.now()}`;
    const custRef = doc(db, 'customers', custKey);
    const custSnap = await getDoc(custRef);
    if (custSnap.exists()) {
      const c = custSnap.data();
      batch.update(custRef, {
        name: params.order.customerName,
        governorate: params.order.governorate,
        totalOrders: Number(c.totalOrders || 0) + 1,
        totalSpent: Number(c.totalSpent || 0) + params.order.finalTotal,
        lastOrderAt: serverTimestamp(),
      });
    } else {
      batch.set(custRef, {
        customerCode: `C-${params.order.phone.replace(/\D/g, '').slice(-6)}`,
        name: params.order.customerName,
        phone: params.order.phone,
        governorate: params.order.governorate,
        address: params.order.address || '',
        mapLocation: params.order.mapLocation || '',
        totalOrders: 1,
        totalSpent: params.order.finalTotal,
        notes: '',
        lastOrderAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();

    await writeAuditLog({
      actorRole: params.actorRole,
      action: 'issue_invoice',
      targetCollection: 'invoices',
      targetId: invoiceId,
      summary: `إصدار فاتورة ${invoiceNumber} للطلب ${params.order.orderNumber}`,
    });

    return invoiceId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `invoices/${invoiceId}`);
  }
}

/**
 * Records a follow-up payment on an open/partial invoice and writes a customer_payment ledger row.
 */
export async function settleInvoicePayment(params: {
  invoiceId: string;
  invoiceNumber: string;
  branchId?: string;
  customerName: string;
  currentPaid: number;
  finalTotal: number;
  paymentAmount: number;
  note?: string;
  existingHistory?: { date: string; amount: number; note?: string; recordedBy?: string }[];
  actorRole: 'root_owner' | 'main_admin';
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('يجب تسجيل الدخول.');
  const pay = Math.max(0, Number(params.paymentAmount) || 0);
  if (pay <= 0) throw new Error('أدخل مبلغ تحصيل أكبر من صفر.');
  const remainingBefore = Math.max(0, params.finalTotal - params.currentPaid);
  const actualPay = Math.min(remainingBefore, pay);
  if (actualPay <= 0) throw new Error('هذه الفاتورة مسددة بالكامل.');

  const nextPaid = params.currentPaid + actualPay;
  const nextRemaining = Math.max(0, params.finalTotal - nextPaid);
  const nextHistory = [
    ...(params.existingHistory || []),
    {
      date: new Date().toISOString().slice(0, 10),
      amount: Math.round(actualPay),
      note: (params.note || 'دفعة قسط / تسديد').slice(0, 120),
      recordedBy: user.email || user.uid,
    },
  ].slice(-60);

  const batch = writeBatch(db);
  batch.update(doc(db, 'invoices', params.invoiceId), {
    paidAmount: nextPaid,
    remainingAmount: nextRemaining,
    paymentHistory: nextHistory,
  });
  batch.set(doc(db, 'financialTransactions', `tx_pay_${Date.now()}`), {
    type: 'customer_payment',
    direction: 'in',
    amount: Math.round(actualPay),
    referenceId: params.invoiceNumber,
    branchId: params.branchId || 'main_store',
    description: `تحصيل دفعة من العميل ${params.customerName} — فاتورة ${params.invoiceNumber}`,
    createdBy: user.uid,
    createdAt: serverTimestamp(),
  });
  await batch.commit();

  await writeAuditLog({
    actorRole: params.actorRole,
    action: 'settle_invoice',
    targetCollection: 'invoices',
    targetId: params.invoiceId,
    summary: `تحصيل دفعة ${Math.round(actualPay)} للفاتورة ${params.invoiceNumber} (المتبقي: ${nextRemaining})`,
    previousValue: String(params.currentPaid),
    newValue: String(nextPaid),
  });
}

/**
 * Explicit user-triggered initial catalog setup (NEVER runs automatically on mount).
 * Uses the generated high-fidelity ceramic photography saved under /src/assets/images/.
 */
export async function initializeStorefrontCatalog(actorRole: 'root_owner' | 'main_admin'): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('يجب تسجيل الدخول.');

  const settingsRef = doc(db, 'systemSettings', 'global');
  await setDoc(
    settingsRef,
    {
      storeName: 'قصر السيراميك',
      storeTagline: 'مجموعات البورسلان الإيطالي والإسباني للمشاريع السكنية والمعمارية',
      description:
        'معرض متخصص في استيراد وتجهيز أرقى ألواح البورسلان والسيراميك المعماري بمقاسات كبيرة، مع منظومة تجهيز فوري وتوزيع للفروع في عموم العراق.',
      logoUrl: '',
      accentColor: '#1E1D1B',
      whatsappNumber: DEFAULT_WHATSAPP_NUMBER,
      phone: DEFAULT_WHATSAPP_NUMBER,
      address: 'بغداد — شارع السعدون، مجمع البناء الحديث',
      mapUrl: 'https://maps.google.com',
      instagramUrl: '',
      facebookUrl: '',
      currency: 'IQD',
      deliveryPolicy: 'تجهيز وشحن مؤمّن لكافة المحافظات العراقية خلال 24 إلى 72 ساعة مع إمكانية التفريغ.',
      returnPolicy: 'يحق للعميل إرجاع الكارتونات السليمة وغير المفتوحة خلال 7 أيام من تاريخ الفاتورة.',
      exchangePolicy: 'يتم الاستبدال بنفس الدفعة (التون) المتوفرة في المستودع خلال 14 يوماً.',
      showMainStorePrices: true,
      showProducts: true,
      ordersEnabled: true,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  const whId = 'main_warehouse';
  await setDoc(doc(db, 'warehouses', whId), {
    name: 'المستودع الرئيسي — بغداد',
    location: 'بغداد — المنطقة الصناعية',
    managerName: 'إدارة المخزن المركزي',
    isActive: true,
    createdAt: serverTimestamp(),
  });

  const categories = [
    {
      id: 'cat_floors',
      name: 'سيراميك وبورسلان الأرضيات',
      description: 'ألواح مطفية ولامعة بمقاسات كبيرة للصالات والفلل.',
      imageUrl: '/src/assets/images/cat_floor_porcelain_1798713918575.jpg',
      sortOrder: 1,
    },
    {
      id: 'cat_walls',
      name: 'سيراميك الجدران المعماري',
      description: 'تصاميم ثلاثية الأبعاد ومضلّعة تمنح الجدران عمقاً فاخراً.',
      imageUrl: '/src/assets/images/cat_wall_ceramic_1798713918049.jpg',
      sortOrder: 2,
    },
    {
      id: 'cat_bathrooms',
      name: 'بورسلان الحمامات والرخام',
      description: 'مجموعات مقاومة للرطوبة والانزلاق بتعريقات طبيعية متناغمة.',
      imageUrl: '/src/assets/images/cat_bathroom_marble_1798713918727.jpg',
      sortOrder: 3,
    },
    {
      id: 'cat_kitchens',
      name: 'ألواح المطابخ والجزر',
      description: 'أسطح حجرية فائقة الكثافة مقاومة للحرارة والخدوش.',
      imageUrl: '/src/assets/images/cat_kitchen_terrazzo_1798713919027.jpg',
      sortOrder: 4,
    },
  ];

  const batch = writeBatch(db);
  for (const c of categories) {
    batch.set(doc(db, 'categories', c.id), {
      ...c,
      isVisible: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const starterProducts = [
    {
      id: 'prod_calacatta_gold_60x120',
      name: 'كالاكاتا غولد إيطالي',
      sku: 'CG-60120-IT',
      barcode: '628100100101',
      categoryId: 'cat_floors',
      brand: 'Florim Ceramiche',
      origin: 'إيطاليا',
      color: 'أبيض مع عروق ذهبية رمادية',
      design: 'رخامي بوك ماتش',
      dimensions: '30×50 سم',
      usage: 'أرضيات وجدران داخلية',
      finish: 'مطفي حريري',
      description:
        'سيراميك إيطالي فاخر مستوحى من رخام كالاكاتا الطبيعي، قص ليزري دقيق مع امتصاص ماء منخفض. الكارتون يغطي 1.80 م² ويحتوي على 12 قطعة (0.15 م² للقطعة الواحدة).',
      imageUrls: ['/src/assets/images/hero_ceramic_showroom_1798713917738.jpg'],
      piecesPerCarton: 12,
      sqmPerCarton: 1.8,
      pricePerMeter: 25000,
      pricePerCarton: 45000,
      costPerCarton: 30000,
      cartons: 500,
      isFeatured: true,
    },
    {
      id: 'prod_travertine_sand_120x120',
      name: 'ترافرتينو ساند مطفي',
      sku: 'TV-120120-ES',
      barcode: '628100100102',
      categoryId: 'cat_floors',
      brand: 'Porcelanosa',
      origin: 'إسبانيا',
      color: 'بيج حجري دافئ',
      design: 'حجر طبيعي خطي',
      dimensions: '120×120 سم',
      usage: 'أرضيات الصالات والمداخل',
      finish: 'مطفي طبيعي مضاد للانزلاق',
      description:
        'لوح بورسلان إسباني ضخم بملمس الحجر الترافرتيني الأصيل، يمنح المساحات المفتوحة هدوءاً بصرياً وتواصلاً معمارياً متجانساً.',
      imageUrls: ['/src/assets/images/cat_floor_porcelain_1798713918575.jpg'],
      piecesPerCarton: 1,
      sqmPerCarton: 1.44,
      pricePerMeter: 32000,
      pricePerCarton: 46080,
      costPerCarton: 31000,
      cartons: 280,
      isFeatured: true,
    },
    {
      id: 'prod_alabaster_fluted_40x120',
      name: 'ألاباستر مضلّع ثلاثي الأبعاد',
      sku: 'AF-40120-ES',
      barcode: '628100100103',
      categoryId: 'cat_walls',
      brand: 'Aparici',
      origin: 'إسبانيا',
      color: 'أوف وايت طباشيري',
      design: 'مضلّع معماري',
      dimensions: '40×120 سم',
      usage: 'جدران الديكور والمداخل',
      finish: 'مطفي محبب',
      description:
        'سيراميك جدران بارز بتفاصيل خطية عمودية تصنع تلاعباً أنيقاً بالضوء والظل، مثالي لخلفيات المداخل وغرف المعيشة والحمامات الراقية.',
      imageUrls: ['/src/assets/images/cat_wall_ceramic_1798713918049.jpg'],
      piecesPerCarton: 3,
      sqmPerCarton: 1.44,
      pricePerMeter: 22000,
      pricePerCarton: 31680,
      costPerCarton: 20500,
      cartons: 340,
      isFeatured: true,
    },
    {
      id: 'prod_statuario_graphite_60x120',
      name: 'ستاتواريو غرافيت سبا',
      sku: 'SG-60120-IT',
      barcode: '628100100104',
      categoryId: 'cat_bathrooms',
      brand: 'Atlas Concorde',
      origin: 'إيطاليا',
      color: 'فحمي عميق وأبيض معرّق',
      design: 'رخامي متباين',
      dimensions: '60×120 سم',
      usage: 'حمامات فاخرة ومناطق رطبة',
      finish: 'حجري مطفي ناعم',
      description:
        'مجموعة مصممة خصيصاً للحمامات العصرية بطراز المنتجعات، تجمع بين الأداء الفائق ضد الرطوبة والمظهر الحجري الرصين.',
      imageUrls: ['/src/assets/images/cat_bathroom_marble_1798713918727.jpg'],
      piecesPerCarton: 2,
      sqmPerCarton: 1.44,
      pricePerMeter: 28000,
      pricePerCarton: 40320,
      costPerCarton: 27000,
      cartons: 220,
      isFeatured: true,
    },
    {
      id: 'prod_ivory_monolith_120x260',
      name: 'آيفوري مونوليث سلاب',
      sku: 'IM-120260-IT',
      barcode: '628100100105',
      categoryId: 'cat_kitchens',
      brand: 'Laminam',
      origin: 'إيطاليا',
      color: 'عاجي رملي متجانس',
      design: 'حجر كوارتزي ناعم',
      dimensions: '120×260 سم',
      usage: 'جزر وأسطح وجدران المطابخ',
      finish: 'هوند ناعم مقاوم للبقع',
      description:
        'ألواح بورسلان ضخمة مخصصة للكسوة المتصلة لأسطح وجزر المطابخ، تتحمل الحرارة المباشرة والمواد الحمضية بسهولة تامة.',
      imageUrls: ['/src/assets/images/cat_kitchen_terrazzo_1798713919027.jpg'],
      piecesPerCarton: 1,
      sqmPerCarton: 3.12,
      pricePerMeter: 45000,
      pricePerCarton: 140400,
      costPerCarton: 98000,
      cartons: 95,
      isFeatured: true,
    },
  ];

  for (const p of starterProducts) {
    batch.set(doc(db, 'products', p.id), {
      name: p.name,
      sku: p.sku,
      barcode: p.barcode,
      categoryId: p.categoryId,
      brand: p.brand,
      origin: p.origin,
      color: p.color,
      design: p.design,
      dimensions: p.dimensions,
      usage: p.usage,
      finish: p.finish,
      description: p.description,
      imageUrls: p.imageUrls,
      piecesPerCarton: p.piecesPerCarton,
      sqmPerCarton: p.sqmPerCarton,
      saleUnits: ['carton', 'sqm', 'piece'],
      availability: 'in_stock',
      isPublished: true,
      isFeatured: p.isFeatured,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'productPricing', p.id), {
      productId: p.id,
      pricePerMeter: p.pricePerMeter,
      pricePerCarton: p.pricePerCarton,
      pricePerPiece: Math.round(p.pricePerCarton / p.piecesPerCarton),
      updatedBy: uid,
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'productCosts', p.id), {
      productId: p.id,
      purchaseCostPerMeter: Math.round(p.costPerCarton / p.sqmPerCarton),
      purchaseCostPerCarton: p.costPerCarton,
      shippingCostPerCarton: 1500,
      updatedBy: uid,
      updatedAt: serverTimestamp(),
    });

    const invId = `${whId}__${p.id}`;
    batch.set(doc(db, 'inventory', invId), {
      productId: p.id,
      warehouseId: whId,
      cartonsAvailable: p.cartons,
      cartonsReserved: 0,
      cartonsDamaged: 0,
      cartonsReturned: 0,
      sqmPerCarton: p.sqmPerCarton,
      piecesPerCarton: p.piecesPerCarton,
      totalSqmAvailable: Number((p.cartons * p.sqmPerCarton).toFixed(2)),
      totalPiecesAvailable: p.cartons * p.piecesPerCarton,
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'inventoryMovements', `mov_open_${p.id}`), {
      productId: p.id,
      warehouseId: whId,
      type: 'opening',
      cartonsDelta: p.cartons,
      sqmDelta: Number((p.cartons * p.sqmPerCarton).toFixed(2)),
      piecesDelta: p.cartons * p.piecesPerCarton,
      cartonsAfter: p.cartons,
      referenceId: 'OPENING-2026',
      note: 'رصيد افتتاحي للمستودع الرئيسي',
      createdBy: uid,
      createdAt: serverTimestamp(),
    });
  }

  await batch.commit();
  await updateDoc(doc(db, 'systemSettings', 'global'), { updatedAt: serverTimestamp() });
  void import('./catalogCacheService').then((m) => {
    m.schedulePublicCatalogRebuild();
    m.scheduleMainPricingRebuild();
  });

  await writeAuditLog({
    actorRole,
    action: 'initialize_catalog',
    targetCollection: 'products',
    targetId: 'initial_batch',
    summary: 'تهيئة الأقسام والمنتجات الأساسية والمستودع الرئيسي لأول مرة',
  });
}
