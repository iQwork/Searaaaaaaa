import type { Timestamp } from 'firebase/firestore';

export type UserRole = 'root_owner' | 'main_admin' | 'branch_user' | 'guest';

export type SaleUnit = 'carton' | 'sqm' | 'piece';

export type ProductAvailability = 'in_stock' | 'low_stock' | 'out_of_stock' | 'pre_order';

export type OrderStatus =
  | 'pending'
  | 'under_review'
  | 'approved'
  | 'confirmed'
  | 'preparing'
  | 'ready'
  | 'shipped'
  | 'delivered'
  | 'rejected'
  | 'cancelled';

export type MovementType =
  | 'opening'
  | 'purchase_in'
  | 'sale_out'
  | 'damaged'
  | 'returned'
  | 'adjustment_in'
  | 'adjustment_out';

export type ExpenseCategory = 'salaries' | 'rent' | 'transport' | 'loading' | 'maintenance' | 'other';

export type AdPlacement =
  | 'home_hero'
  | 'top_products'
  | 'between_products'
  | 'inside_categories'
  | 'footer_banner';

export interface AdminPermissions {
  canTogglePrices: boolean;
  canManageBranches: boolean;
  canManageBranchPricing: boolean;
  canManageInventory: boolean;
  canManageAccounting: boolean;
  canManageCatalog: boolean;
  canManageOrders: boolean;
  canManageAds: boolean;
  canManageSettings: boolean;
  canManageDebts: boolean;
  canUseRoomVisualizer: boolean;
  canViewQuotaStats: boolean;
}

export interface SystemOwnerRecord {
  uid: string;
  email: string;
  displayName: string;
  isActive: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AdministratorRecord {
  uid: string;
  email: string;
  displayName: string;
  isActive: boolean;
  permissions: AdminPermissions;
  inviteId?: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface BranchCustomLink {
  label: string;
  url: string;
}

export interface BranchRecord {
  id: string;
  slug: string;
  name: string;
  ownerName: string;
  phone?: string;
  city?: string;
  address?: string;
  mapUrl?: string;
  displayLabel?: string;
  storefrontTitle?: string;
  storefrontSubtitle?: string;
  heroImageUrl?: string;
  workingHours?: string;
  instagramUrl?: string;
  facebookUrl?: string;
  customLinks?: BranchCustomLink[];
  deliveryPolicy?: string;
  exchangePolicy?: string;
  returnPolicy?: string;
  isActive: boolean;
  hideAllPrices: boolean;
  allowBranchPriceToggle?: boolean;
  assignedProductIds?: string[];
  priceVersion?: number;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface BranchUserRecord {
  uid: string;
  email: string;
  displayName: string;
  branchId: string;
  isActive: boolean;
  inviteId?: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PendingInviteRecord {
  id: string;
  email: string;
  displayName: string;
  targetRole: 'main_admin' | 'branch_user';
  branchId?: string;
  permissions?: AdminPermissions;
  isActive: boolean;
  claimedUid?: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface CategoryRecord {
  id: string;
  name: string;
  description?: string;
  imageUrl: string;
  sortOrder: number;
  isVisible: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ProductRecord {
  id: string;
  name: string;
  sku: string;
  barcode: string;
  categoryId: string;
  brand: string;
  origin: string;
  color?: string;
  design?: string;
  dimensions: string;
  usage?: string;
  finish?: string;
  description?: string;
  imageUrls: string[];
  piecesPerCarton: number;
  sqmPerCarton: number;
  saleUnits: SaleUnit[];
  availability: ProductAvailability;
  isPublished: boolean;
  isFeatured?: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ProductPricingRecord {
  productId: string;
  pricePerMeter: number;
  pricePerCarton: number;
  pricePerPiece: number;
  updatedBy: string;
  updatedAt?: Timestamp;
}

export interface ProductCostRecord {
  productId: string;
  purchaseCostPerMeter: number;
  purchaseCostPerCarton: number;
  shippingCostPerCarton: number;
  updatedBy: string;
  updatedAt?: Timestamp;
}

export interface BranchPricingRecord {
  id: string;
  branchId: string;
  productId: string;
  pricePerMeter: number;
  pricePerCarton: number;
  pricePerPiece: number;
  isVisibleInBranch: boolean;
  updatedBy: string;
  updatedAt?: Timestamp;
}

export interface WarehouseRecord {
  id: string;
  name: string;
  location: string;
  managerName?: string;
  isActive: boolean;
  createdAt?: Timestamp;
}

export interface InventoryRecord {
  id: string;
  productId: string;
  warehouseId: string;
  cartonsAvailable: number;
  cartonsReserved: number;
  cartonsDamaged: number;
  cartonsReturned: number;
  sqmPerCarton: number;
  piecesPerCarton: number;
  totalSqmAvailable: number;
  totalPiecesAvailable: number;
  updatedAt?: Timestamp;
}

export interface InventoryMovementRecord {
  id: string;
  productId: string;
  warehouseId: string;
  type: MovementType;
  cartonsDelta: number;
  sqmDelta: number;
  piecesDelta: number;
  cartonsAfter: number;
  referenceId?: string;
  note: string;
  createdBy: string;
  createdAt?: Timestamp;
}

export interface OrderLineItem {
  productId: string;
  name: string;
  sku: string;
  dimensions: string;
  saleUnit: SaleUnit;
  requestedQty: number;
  cartons: number;
  sqm: number;
  pieces: number;
  unitPrice: number;
  lineTotal: number;
}

export interface OrderRecord {
  id: string;
  orderNumber: string;
  sourceType: 'main_store' | 'branch';
  branchId: string;
  customerName: string;
  phone: string;
  altPhone?: string;
  governorate: string;
  district?: string;
  area?: string;
  address?: string;
  mapLocation?: string;
  deliveryMethod: 'pickup' | 'delivery';
  paymentMethod: 'cash_on_delivery' | 'bank_transfer' | 'showroom_cash';
  discountCode?: string;
  discountAmount: number;
  subtotal: number;
  finalTotal: number;
  hasPriceSnapshot: boolean;
  notes?: string;
  status: OrderStatus;
  inventoryDeducted: boolean;
  invoiceId?: string;
  itemsSummary: OrderLineItem[];
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface OrderStatusHistoryRecord {
  id: string;
  fromStatus: string;
  toStatus: string;
  note?: string;
  actorUid: string;
  actorEmail: string;
  createdAt?: Timestamp;
}

export interface CustomerRecord {
  id: string;
  customerCode?: string;
  name: string;
  phone: string;
  governorate: string;
  address?: string;
  mapLocation?: string;
  totalOrders: number;
  totalSpent: number;
  notes?: string;
  lastOrderAt?: Timestamp;
  createdAt?: Timestamp;
}

export interface SupplierRecord {
  id: string;
  name: string;
  company?: string;
  phone: string;
  country?: string;
  balanceDue: number;
  notes?: string;
  createdAt?: Timestamp;
}

export interface PurchaseRecord {
  id: string;
  supplierId: string;
  supplierName?: string;
  productId: string;
  productName?: string;
  cartons: number;
  unitCostPerCarton: number;
  transportCost: number;
  totalCost: number;
  paidAmount: number;
  remainingAmount: number;
  createdBy: string;
  createdAt?: Timestamp;
}

export interface InvoiceRecord {
  id: string;
  invoiceNumber: string;
  orderId: string;
  orderNumber?: string;
  customerName: string;
  customerPhone?: string;
  customerAddress?: string;
  branchId?: string;
  items: OrderLineItem[];
  subtotal: number;
  discount: number;
  finalTotal: number;
  paidAmount: number;
  remainingAmount: number;
  mapLocation?: string;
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
  paymentHistory?: { date: string; amount: number; note?: string; recordedBy?: string }[];
  createdBy: string;
  createdAt?: Timestamp;
}

export interface FinancialTxRecord {
  id: string;
  type: 'sale_revenue' | 'cogs' | 'purchase_payment' | 'expense' | 'customer_payment' | 'refund';
  direction: 'in' | 'out';
  amount: number;
  referenceId?: string;
  branchId?: string;
  description: string;
  createdBy: string;
  createdAt?: Timestamp;
}

export interface ExpenseRecord {
  id: string;
  category: ExpenseCategory;
  title: string;
  amount: number;
  note?: string;
  employeeName?: string;
  isPaid?: boolean;
  createdBy: string;
  createdAt?: Timestamp;
}

export interface DiscountRecord {
  id: string;
  code: string;
  type: 'percent' | 'fixed';
  value: number;
  isActive: boolean;
  createdAt?: Timestamp;
}

export interface AdvertisementRecord {
  id: string;
  title: string;
  description?: string;
  imageUrl: string;
  linkUrl?: string;
  placement: AdPlacement;
  startDate?: string;
  endDate?: string;
  isActive: boolean;
  showInBranches: boolean;
  sortOrder: number;
  createdAt?: Timestamp;
}

export interface AuditLogRecord {
  id: string;
  actorUid: string;
  actorEmail: string;
  actorRole: 'root_owner' | 'main_admin' | 'branch_user';
  action: string;
  targetCollection: string;
  targetId: string;
  summary: string;
  previousValue?: string;
  newValue?: string;
  createdAt?: Timestamp;
}

export interface SystemSettingsRecord {
  storeName: string;
  storeTagline?: string;
  description?: string;
  logoUrl?: string;
  accentColor?: string;
  heroTitle?: string;
  heroSubtitle?: string;
  heroImageUrl?: string;
  heroCtaText?: string;
  whatsappNumber: string;
  phone?: string;
  address?: string;
  workingHours?: string;
  mapUrl?: string;
  instagramUrl?: string;
  facebookUrl?: string;
  tiktokUrl?: string;
  youtubeUrl?: string;
  telegramUrl?: string;
  snapchatUrl?: string;
  customLinks?: BranchCustomLink[];
  currency: string;
  deliveryFee?: number;
  deliveryFeesByGovernorate?: Record<string, number>;
  freeDeliveryThreshold?: number;
  taxPercent?: number;
  invoiceFooterNote?: string;
  lowStockThreshold?: number;
  allowWhatsAppWhenPricesShown?: boolean;
  deliveryPolicy?: string;
  returnPolicy?: string;
  exchangePolicy?: string;
  showMainStorePrices: boolean;
  showProducts: boolean;
  adsEnabled?: boolean;
  roomVisualizerEnabled?: boolean;
  ordersEnabled: boolean;
  maxBranches?: number;
  catalogVersion?: number;
  pricingVersion?: number;
  updatedAt?: Timestamp;
}

export interface CartItem {
  product: ProductRecord;
  pricing: ProductPricingRecord | null;
  saleUnit: SaleUnit;
  quantity: number;
}
