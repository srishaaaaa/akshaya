"use client";

import StockAlertSettingsModal from "@/app/components/StockAlertSettingsModal";
import DateParts from "@/app/components/DateParts";
import { summarizeCashflow, dedupeAdvance, allocatePayment } from "@/lib/paymentSplit";
import { buildPaymentRows, paymentModeLabel, advancePaymentSummary, upiViaOf } from "@/lib/paymentRows";
import ExpenseCategoryManager, { type CategoryChanges } from "@/app/components/ExpenseCategoryManager";
import { loadExpenseCategories, applyCategoryChanges as saveCategoryChanges, DEFAULT_EXPENSE_CATEGORIES } from "@/lib/expenseCategories";
import { buildXlsx, buildXlsxMulti, type XlsxCell } from "@/lib/xlsx";
import CreditDueNotifier from "@/app/components/CreditDueNotifier";
import React, { Fragment, useState, useRef, useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import {
  User,
  Users,
  Receipt,
  Search,
  ChevronDown,
  X,
  PackagePlus,
  ShoppingBag,
  Trash2,
  Plus,
  TrendingUp,
  Trophy,
  IndianRupee,
  BarChart2,
  Package,
  List,
  Globe,
  Zap,
  Menu,
  Printer,
  History,
  ChevronLeft,
  ChevronRight,
  Percent,
  Calendar,
  Download,
  LogOut,
  Eye,
  EyeOff,
  ShieldCheck,
  Shield,
  Lock,
  Pencil,
  Boxes,
  Gift,
  Smartphone,
  Check,
  Wallet,
  TrendingDown,
  Coins,
  Tag,
  Banknote,
  PiggyBank,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Loader2,
  Clock,
  AlertTriangle,
  Sparkles,
  Power,
  Store,
  MessageSquare,
  CreditCard,
  SlidersHorizontal,
  ScanBarcode,
  Settings,
  Bell,
  BarChart3,
  CheckCircle2,
} from "lucide-react";
import {
  verifyPasscode,
  setAdvanceDeliveryDate,
  advanceOrderIdExists,
  fetchProducts,
  fetchOrders,
  fetchOrderById,
  submitOrder,
  removeOrder,
  createProduct,
  editProduct,
  removeProduct,
  fetchExpenses,
  createExpense,
  editExpense,
  removeExpense,
  fetchCategories,
  createCategory,
  renameCategory,
  removeCategory,
  fetchAdvanceOrders,
  createAdvanceOrder,
  cancelAdvanceOrder,
  removeAdvanceOrder,
  finalizeAdvanceOrder,
  setAdvanceOrderStatus,
} from "@/app/pos/actions";
import { toast } from "@/lib/toast";
import { Product, ProductVariant, Expense, Category, AdvanceOrderWithRelations, AdvanceOrderStatus } from "@/lib/types";
import StoreSettings from "@/app/components/StoreSettings";
import { DEFAULT_PREFS, getPrefs, PREFS_EVENT, type ShopPrefs } from "@/lib/shopPrefs";
import Coupons from "@/app/components/Coupons";
import OutstandingCredits from "@/app/components/OutstandingCredits";
import CustomersCRM from "@/app/components/CustomersCRM";
import CustomerRatesEditor from "@/app/components/CustomerRatesEditor";
import { listCustomerRates, type CustomerRate } from "@/app/pos/customerRateActions";
import LowStockAlarmModal from "@/app/components/LowStockAlarmModal";
import StockAdjustmentModal from "@/app/components/StockAdjustmentModal";
import StockMovements from "@/app/components/StockMovements";
import Birthdays from "@/app/components/Birthdays";
import UpiPaymentPanel from "@/app/components/UpiPaymentPanel";
import type { UpiVia } from "@/lib/upi";
import { CreateBarcodeModal } from "@/app/components/barcode/CreateBarcodeModal";
import { BarcodeScannerInput, type ScannedItemPayload } from "@/app/components/barcode/BarcodeScannerInput";
import { BarcodeRedirectDialog } from "@/app/components/barcode/BarcodeRedirectDialog";
import { useHardwareBarcodeScanner } from "@/lib/useHardwareBarcodeScanner";
import { getCustomerProfile, saveCustomerBirthday } from "@/app/pos/birthdayActions";
import InvoiceModal from "@/app/components/InvoiceModal";
import PrintSettingsModal, { getStoredPrintPrefs } from "@/app/components/PrintSettingsModal";
import { checkCoupon, adjustProductStock } from "@/app/pos/actions";
import { BRAND_EN, BRAND_ADDRESS, BRAND_PHONE_DISPLAY, BRAND_LOGO, DEFAULT_SHOP_PROFILE, applyShopProfile, getShopProfile } from "@/lib/brand";
import { applyShopTheme, readCachedCardColor } from "@/lib/shopTheme";
import { syncShopProfiles } from "@/app/components/ShopProfileSync";
import { calculateTaxAndTotals, formatINR } from "@/lib/money";
import { getOrderTotals, calculateOrderTotals, calculateBillTotals } from "@/lib/orderTotals";
import { ORDER_STATUS } from "@/lib/orderStatus";
import { normalizeOrder } from "@/lib/normalizeOrder";
import AppFooter from "@/app/components/AppFooter";

// Preset expense categories (users can also type a custom one)
const EXPENSE_CATEGORIES = [
  "Stock Purchase",
  "Rent",
  "Salaries",
  "Utilities",
  "Electricity",
  "Transport",
  "Marketing",
  "Repairs & Maintenance",
  "Taxes & Fees",
  "Miscellaneous",
] as const;

const EXPENSE_PAYMENT_MODES = ["CASH", "UPI", "CARD", "BANK", "OTHER"] as const;

// Payment options available at the point of sale.
// ORDER_PAYMENT_MODES is used for single-mode contexts (advance deposit / balance).
// POS_PAYMENT_MODES adds Split and Credit for full sales at the billing counter.
const ORDER_PAYMENT_MODES = ["CASH", "GPAY"] as const;
const ADV_PAYMENT_MODES = ["CASH", "GPAY", "SPLIT"] as const;
const POS_PAYMENT_MODES = ["CASH", "GPAY", "SPLIT", "CREDIT"] as const;
type OrderPaymentMode = "CASH" | "GPAY" | "SPLIT" | "CREDIT";

/** Retail and Wholesale are separate billing counters sharing one inventory. */
type SaleChannel = "retail" | "wholesale";
const SALE_CHANNEL_KEY = "akshaya_sale_channel";
const channelOf = (o: any): SaleChannel =>
  o?.sale_channel === "wholesale" ||
  /^WS-/i.test(String(o?.invoice_no || o?.invoiceNo || o?.finalized_order_id || ""))
    ? "wholesale"
    : "retail";
/** Weights are billed in kg with up to 3 decimals (grams). */
const roundKg = (n: number) => Math.round(n * 1000) / 1000;

const QtyInput = ({ value, onChange }: { value: number; onChange: (n: number) => void }) => {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    if (Number(text) !== value) setText(String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label="Weight in kg"
      className="w-full min-w-0 text-center font-bold text-xs text-[#000000] bg-transparent focus:outline-none"
      value={text}
      onChange={(e) => {
        const t = e.target.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1");
        setText(t);
        const n = parseFloat(t);
        if (n > 0) onChange(roundKg(n));
      }}
      onBlur={() => setText(String(value))}
    />
  );
};

// Shared date-window test reused by the Expenses tab and the analytics dashboard.
type PeriodKey = "all" | "today" | "week" | "month" | "year" | "custom";
/** Today's date as YYYY-MM-DD in local time (for date inputs). */
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const isDateInPeriod = (
  dateStr: string,
  period: PeriodKey,
  startStr: string,
  endStr: string,
): boolean => {
  const now = new Date();
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return false;
  if (period === "all") return true;
  if (period === "today")
    return (
      d.getDate() === now.getDate() &&
      d.getMonth() === now.getMonth() &&
      d.getFullYear() === now.getFullYear()
    );
  if (period === "week") {
    const start = new Date(now);
    const dow = start.getDay();
    start.setDate(start.getDate() + (dow === 0 ? -6 : 1 - dow)); // Monday start
    start.setHours(0, 0, 0, 0);
    return d >= start;
  }
  if (period === "month")
    return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  if (period === "year") return d.getFullYear() === now.getFullYear();
  // custom range
  const t = d.getTime();
  const s = startStr ? new Date(startStr) : null;
  if (s) s.setHours(0, 0, 0, 0);
  const e = endStr ? new Date(endStr) : null;
  if (e) e.setHours(23, 59, 59, 999);
  if (s && e) return t >= s.getTime() && t <= e.getTime();
  if (s) return t >= s.getTime();
  if (e) return t <= e.getTime();
  return true;
};

type CatalogItem = {
  id: string;
  name: string;
  desc?: string;
  category?: string;
  price?: number;
  gstRate?: number;
  hsnCode?: string;
  productId?: string;
  sku?: string;
  barcode?: string;
  stockQuantity?: number;
  lowStockAlert?: number;
  purchasePrice?: number;
  itemType?: 'product' | 'service';
  unitLabel?: string;
  nameTa?: string;
  variants?: ProductVariant[];
  showInBilling?: boolean;
  wholesalePrice?: number; // Wholesale POS rate (blank = retail price)
  isCustomerRate?: boolean; // billing entry priced at the selected customer's special rate
  variantName?: string; // set on billing-only entries expanded from a variant
  baseId?: string; // billing-only entries: the catalog id of the parent product
  createdAt?: string;
};

// Variant row while editing the product form (text inputs keep blanks as blanks).
type VariantDraft = {
  id: string;
  name: string;
  price: string;
  cost: string;
  stock: number | "";
  barcode: string;
  alert: string; // per-variant low-stock alert level ("" → product default)
};

// Shared classes for the product form.
const pfLabel =
  "block text-[9px] font-black text-black uppercase tracking-wider mb-1.5";
const pfInput =
  "w-full bg-white border border-black/10 focus:border-[#2F6FED] focus:ring-2 focus:ring-[#2F6FED]/15 rounded-xl px-3 py-2.5 text-xs font-semibold text-black placeholder:text-black/35 focus:outline-none transition-colors";
const pfHint = "text-[9px] text-black/45 font-semibold mt-1";

const newVariantId = () =>
  `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

type OrderItem = {
  id: string;
  name: string;
  desc: string;
  price: number;
  qty: number;
  product_id?: string | null;
  customerRate?: boolean; // price came from this customer's special rate
};

type CompletedOrder = {
  id: string;
  customerName: string;
  customerPhone: string;
  customerAddress?: string | null;
  source: "ONLINE" | "OFFLINE";
  isGst: boolean;
  items: OrderItem[];
  subtotal: number;
  discount: number;
  discountType?: "PERCENT" | "FIXED";
  discountValue?: number;
  gstPercentage?: number;
  gstAmount?: number;
  deliveryFee: number;
  grandTotal: number;
  cashReceived: number;
  splitCash?: number;
  splitGpay?: number;
  settle_cash?: number;
  settle_gpay?: number;
  advance_cash?: number;
  advance_gpay?: number;
  paymentMode: OrderPaymentMode;
  date: string;
  createdAt: string;
  status: "Completed" | "Pending" | "COMPLETED" | "PENDING";
  is_credit?: boolean;
  credit_status?: "outstanding" | "paid" | null;
  credit_due_date?: string | null;
  credit_paid_at?: string | null;
  amount_paid?: number;
  balance_due?: number;
  is_advance?: boolean;
  order_type?: string;
  invoice_no?: string;
  invoiceNo?: string;
  customer_name?: string;
  customer_phone?: string;
  phone?: string;
  customer_address?: string | null;
  total?: number;
  grand_total?: number;
  payment_mode?: string;
  payment_method?: string;
  due_date?: string | null;
  bill_date?: string;
  created_at?: string;
  sale_channel?: SaleChannel;
  party_gst_no?: string | null;
};

const SearchableItemInput = ({
  item,
  catalog,
  updateItem,
  activeCategory = "ALL",
}: {
  item: OrderItem;
  catalog: CatalogItem[];
  updateItem: (id: string, field: keyof OrderItem, value: any) => void;
  activeCategory?: string;
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [internalSearch, setInternalSearch] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        wrapperRef.current &&
        !wrapperRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const filteredCatalog = catalog.filter(
    (c) =>
      (activeCategory === "ALL" || (c.category || "General") === activeCategory) &&
      (c.name.toLowerCase().includes(internalSearch.toLowerCase()) ||
        (c.desc && c.desc.toLowerCase().includes(internalSearch.toLowerCase()))),
  );

  // Apply a catalog pick to this cart row.
  const selectItem = (catItem: CatalogItem) => {
    updateItem(item.id, "name", catItem.name);
    updateItem(item.id, "desc", catItem.desc || "");
    updateItem(item.id, "product_id", catItem.productId || null);
    if (catItem.price !== undefined) {
      updateItem(item.id, "price", catItem.price);
    }
    updateItem(item.id, "customerRate", Boolean(catItem.isCustomerRate));
    setIsOpen(false);
    setTimeout(() => {
      const priceInput = document.getElementById(`price-${item.id}`);
      if (priceInput) priceInput.focus();
    }, 50);
  };

  useEffect(() => {
    setSelectedIndex(0);
  }, [internalSearch, isOpen]);

  useEffect(() => {
    if (listRef.current && listRef.current.children[selectedIndex]) {
      const activeItem = listRef.current.children[selectedIndex] as HTMLElement;
      activeItem.scrollIntoView({ block: "nearest" });
    }
  }, [selectedIndex, isOpen]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!isOpen && e.key !== "Escape") {
      setIsOpen(true);
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((prev) =>
        prev < filteredCatalog.length - 1 ? prev + 1 : prev,
      );
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((prev) => (prev > 0 ? prev - 1 : prev));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (filteredCatalog[selectedIndex]) {
        selectItem(filteredCatalog[selectedIndex]);
      } else if (internalSearch.trim()) {
        updateItem(item.id, "name", internalSearch.trim());
        updateItem(item.id, "desc", "");
        setIsOpen(false);
        setTimeout(() => {
          const priceInput = document.getElementById(`price-${item.id}`);
          if (priceInput) priceInput.focus();
        }, 50);
      }
    } else if (e.key === "Escape") {
      setIsOpen(false);
    }
  };

  return (
    <div className="relative w-full" ref={wrapperRef}>
      <div
        className={`relative cursor-pointer bg-[#FFFFFF] border ${isOpen ? "border-black/10 bg-white" : "border-black/10"} hover:border-black/10 rounded-lg px-4 py-2.5 transition-colors flex justify-between items-center group`}
        onClick={() => {
          setIsOpen(!isOpen);
          setInternalSearch("");
        }}
      >
        <div className="flex-1">
          <div className="font-semibold text-[#000000] text-sm">
            {item.name || (
              <span className="text-[#000000] font-normal">
                Select an item...
              </span>
            )}
          </div>
          {item.desc && !isOpen && (
            <div className="text-[10px] text-[#000000] mt-0.5">{item.desc}</div>
          )}
        </div>
        <ChevronDown
          className={`w-4 h-4 text-[#000000] group-hover:text-tertiary transition-transform ${isOpen ? "rotate-180" : ""}`}
        />
      </div>

      {isOpen && (
        <div className="absolute z-50 w-full mt-2 bg-[#FFFFFF] border border-black/10 rounded-lg shadow-[0_10px_40px_rgba(0,0,0,0.12)] overflow-hidden ring-1 ring-black/5 animate-in fade-in zoom-in-95 duration-200">
          <div className="p-2 border-b border-black/10 bg-[#FFFFFF]">
            <div className="bg-[#FFFFFF] flex items-center px-3 py-2 rounded-md">
              <Search className="w-4 h-4 text-[#000000] mr-2" />
              <input
                type="text"
                placeholder="Search catalog..."
                className="w-full bg-transparent text-[#000000] text-sm focus:outline-none placeholder:text-[#000000]"
                value={internalSearch}
                onChange={(e) => setInternalSearch(e.target.value)}
                onKeyDown={handleKeyDown}
                autoFocus
              />
            </div>
          </div>
          <div className="max-h-48 overflow-y-auto">
            {filteredCatalog.length > 0 ? (
              <ul className="py-1" ref={listRef}>
                {filteredCatalog.map((catItem, idx) => {
                  return (
                    <li
                      key={catItem.id}
                      className={`px-5 py-3 border-b border-transparent last:border-0 transition-colors cursor-pointer ${idx === selectedIndex ? "bg-[#FFFFFF] border-l-4 border-l-[#1D4ED8]" : "hover:bg-[#FFFFFF] border-l-4 border-l-transparent"}`}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        selectItem(catItem);
                      }}
                      onTouchStart={(e) => {
                        e.preventDefault();
                        selectItem(catItem);
                      }}
                      onClick={() => {
                        selectItem(catItem);
                      }}
                      onMouseEnter={() => setSelectedIndex(idx)}
                    >
                      <div className="flex justify-between items-center">
                        <div className="text-sm font-bold text-[#000000]">
                          {catItem.name}
                        </div>
                      </div>
                      {catItem.desc && (
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-[#000000] mt-1">
                          {catItem.desc}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="px-5 py-6 text-sm text-[#000000] text-center font-semibold">
                Press Enter to use "{internalSearch}"
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default function POSBilling() {
  const router = useRouter();
  const [isAuthorized, setIsAuthorized] = useState<boolean>(false);
  const [role, setRole] = useState<"staff" | "admin" | null>(null);
  const [passcode, setPasscode] = useState<string>("");
  const [passcodeError, setPasscodeError] = useState<string>("");
  const [showPasscode, setShowPasscode] = useState<boolean>(false);
  const [isCheckingAuth, setIsCheckingAuth] = useState<boolean>(true);

  const [activeCategory, setActiveCategory] = useState<string>("ALL");
  const [activeTab, setActiveTab] = useState<
    "billing" | "customers" | "orders" | "analytics" | "inventory" | "expenses" | "advance" | "coupons" | "birthdays" | "outstanding_credits" | "store_settings"
  >("billing");
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [adjustProduct, setAdjustProduct] = useState<CatalogItem | null>(null);
  const [adjustVariantId, setAdjustVariantId] = useState<string | null>(null);
  const [showStockAlertSettings, setShowStockAlertSettings] = useState(false);
  const [couponCodeInput, setCouponCodeInput] = useState<string>("");
  const [appliedCoupon, setAppliedCoupon] = useState<{ code: string; percentage: number; discountAmount: number } | null>(null);
  const [couponValidationMessage, setCouponValidationMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [isValidatingCoupon, setIsValidatingCoupon] = useState<boolean>(false);
  const [alarmDismissed, setAlarmDismissed] = useState<boolean>(false);
  // Acknowledging the alarm quiets it for this visit only: it re-arms each time Inventory is opened again.
  const [alarmTab, setAlarmTab] = useState(activeTab);
  if (alarmTab !== activeTab) {
    setAlarmTab(activeTab);
    if (activeTab === "inventory") setAlarmDismissed(false);
  }
  const [isOnline, setIsOnline] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerAddress, setCustomerAddress] = useState("");
  const [customerBirthday, setCustomerBirthday] = useState("");

  // Returning customer: fill in their saved birthday (and name) once the number is complete.
  useEffect(() => {
    if (customerPhone.length !== 10) return;
    let cancelled = false;
    getCustomerProfile(customerPhone)
      .then((profile) => {
        if (cancelled || !profile) return;
        if (profile.birth_date) setCustomerBirthday((cur) => cur || String(profile.birth_date).slice(0, 10));
        if (profile.name) setCustomerName((cur) => cur || String(profile.name));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [customerPhone]);
  const [customOrderDate, setCustomOrderDate] = useState<string>(
    new Date().toISOString().split("T")[0],
  );
  const [items, setItems] = useState<OrderItem[]>([
    { id: "1", name: "", desc: "", price: 0, qty: 1 },
  ]);
  const [allOrders, setOrders] = useState<CompletedOrder[]>([]);

  // Advance orders (partial-payment holds) — separate from real revenue.
  const [allAdvanceOrders, setAdvanceOrders] = useState<AdvanceOrderWithRelations[]>([]);

  // Retail / Wholesale counter. Bills, advances, credits and analytics are kept per
  // counter; inventory is shared.
  const [saleChannel, setSaleChannelState] = useState<SaleChannel>("retail");
  // Bumped when the active counter's shop profile is refreshed, so headers and receipts re-render.
  const [, setProfileVersion] = useState(0);
  useEffect(() => {
    try {
      if (localStorage.getItem(SALE_CHANNEL_KEY) === "wholesale") setSaleChannelState("wholesale");
    } catch {
      // ignore
    }
  }, []);
  const isWholesale = saleChannel === "wholesale";
  const orders = useMemo(() => allOrders.filter((o) => channelOf(o) === saleChannel), [allOrders, saleChannel]);
  const advanceOrders = useMemo(
    () => allAdvanceOrders.filter((a) => channelOf(a) === saleChannel),
    [allAdvanceOrders, saleChannel],
  );
  const [partyGstNo, setPartyGstNo] = useState("");
  const [customerRates, setCustomerRates] = useState<CustomerRate[]>([]);
  const [ratesForProduct, setRatesForProduct] = useState<CatalogItem | null>(null);
  // Set when "Save & add customer rates" is used on a new product: opens its rates once saved.
  const ratesAfterSaveRef = useRef(false);
  useEffect(() => {
    listCustomerRates().then(setCustomerRates).catch(() => {});
  }, []);
  const [showAdvanceSaveModal, setShowAdvanceSaveModal] = useState(false);
  const [advDeposit, setAdvDeposit] = useState<number | "">("");
  const [advDeliveryDate, setAdvDeliveryDate] = useState<string>("");
  const [advNotes, setAdvNotes] = useState<string>("");
  const [advDepositPaymentMode, setAdvDepositPaymentMode] = useState<OrderPaymentMode>("CASH");
  const [advSplitCash, setAdvSplitCash] = useState<string>("");
  const [advSplitGpay, setAdvSplitGpay] = useState<string>("");
  const [recvSplitCash, setRecvSplitCash] = useState<string>("");
  const [recvSplitGpay, setRecvSplitGpay] = useState<string>("");
  const [isSavingAdvance, setIsSavingAdvance] = useState(false);

  const [selectedAdvance, setSelectedAdvance] = useState<AdvanceOrderWithRelations | null>(null);
  const [advanceViewMode, setAdvanceViewMode] = useState<"view" | "receive" | null>(null);
  const [receivePaymentMode, setReceivePaymentMode] = useState<OrderPaymentMode>("CASH");
  const [receiveDiscountValue, setReceiveDiscountValue] = useState<number>(0);
  const [receiveDiscountType, setReceiveDiscountType] = useState<"fixed" | "percent">("fixed");
  const [receiveIsGst, setReceiveIsGst] = useState<boolean>(false);
  const [isFinalizing, setIsFinalizing] = useState(false);

  const [advSearchQuery, setAdvSearchQuery] = useState("");
  const [advNameQuery, setAdvNameQuery] = useState("");
  const [advPhoneQuery, setAdvPhoneQuery] = useState("");
  const [advStatusFilter, setAdvStatusFilter] = useState<"ALL" | AdvanceOrderStatus>("ALL");
  const [discountValue, setDiscountValue] = useState<number>(0);
  const [discountType, setDiscountType] = useState<"fixed" | "percent">(
    "fixed",
  );
  const [deliveryFee, setDeliveryFee] = useState<number>(0);
  const [cashReceived, setCashReceived] = useState<number>(0);
  const [paymentMode, setPaymentMode] = useState<OrderPaymentMode>("CASH");
  const [upiVia, setUpiVia] = useState<UpiVia>("Counter QR");
  const [creditDueDate, setCreditDueDate] = useState<string>("");
  // Split payment: cash + gpay portions (only used when paymentMode === "SPLIT")
  const [splitCash, setSplitCash] = useState<number>(0);
  const [splitGpay, setSplitGpay] = useState<number>(0);
  const [applyGST, setApplyGST] = useState<boolean>(false);
  const [gstPercentage, setGstPercentage] = useState<number>(18);
  // Inclusive: GST is inside the price. Exclusive: GST is added on top. Saved with every bill.
  const [taxMode, setTaxMode] = useState<"exclusive" | "inclusive">("inclusive");
  const [activeInvoiceId, setActiveInvoiceId] = useState<string | null>(null);
  const [activeInvoiceData, setActiveInvoiceData] = useState<CompletedOrder | any | null>(null);
  const [completedBillData, setCompletedBillData] =
    useState<CompletedOrder | null>(null);
  const [isSubmittingOrder, setIsSubmittingOrder] = useState<boolean>(false);
  // Billing defaults and stock-alert switches from Store Settings.
  const [shopPrefs, setShopPrefs] = useState<ShopPrefs>(DEFAULT_PREFS);
  useEffect(() => {
    const apply = () => {
      const p = getPrefs();
      setShopPrefs(p);
      setApplyGST(p.gstDefault);
      setTaxMode(p.taxMode);
      setGstPercentage(p.gstRate);
    };
    apply();
    window.addEventListener(PREFS_EVENT, apply);
    return () => window.removeEventListener(PREFS_EVENT, apply);
  }, []);
  const [printModalData, setPrintModalData] = useState<{ id: string, type: "invoice" | "advance" } | null>(null);
  const [printPrefs, setPrintPrefs] = useState<{ paper: "thermal" | "a4", size: "58" | "80" | "a4" | "a5" }>({ paper: "thermal", size: "80" });

  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [inventoryView, setInventoryView] = useState<"products" | "movements">("products");
  const [showBarcodeModal, setShowBarcodeModal] = useState(false);
  const [barcodeForProductId, setBarcodeForProductId] = useState<string | null>(null);
  const [pendingBarcode, setPendingBarcode] = useState<string | null>(null);
  const [externalScannedCode, setExternalScannedCode] = useState<string | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Modal States


  // Analytics filter/navigation states
  const [analyticsPeriod, setAnalyticsPeriod] = useState<
    "all" | "today" | "week" | "month" | "year" | "custom"
  >("all");
  const [analyticsStartDate, setAnalyticsStartDate] = useState<string>("");
  const [analyticsEndDate, setAnalyticsEndDate] = useState<string>("");
  const [analyticsSubTab, setAnalyticsSubTab] = useState<
    "revenue" | "today" | "products" | "coupons"
  >("revenue");
  // Which revenue dashboard is shown: all bills, GST invoices only, or non-GST bills only
  const [analyticsGstFilter, setAnalyticsGstFilter] = useState<
    "all" | "gst" | "nongst"
  >("all");
  const [analyticsSearchPhone, setAnalyticsSearchPhone] = useState("");
  const [productSearchQuery, setProductSearchQuery] = useState("");
  const [couponSearchQuery, setCouponSearchQuery] = useState("");

  // Expense tracker state
  const [allExpenses, setExpenses] = useState<Expense[]>([]);
  // Expenses are kept per counter, like bills.
  const expenses = useMemo(
    () => allExpenses.filter((e) => (e.sale_channel === "wholesale" ? "wholesale" : "retail") === saleChannel),
    [allExpenses, saleChannel],
  );
  const [expenseClientId, setExpenseClientId] = useState<string>(() =>
    typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : `exp-${Date.now()}-${Math.random().toString(36).slice(2)}`
  );
  const isSavingExpenseRef = useRef(false);

  const [expTitle, setExpTitle] = useState("");
  const [expCategory, setExpCategory] = useState<string>(EXPENSE_CATEGORIES[0]);
  const [expCustomCategory, setExpCustomCategory] = useState("");
  const [expAmount, setExpAmount] = useState<number | "">("");
  const [expPaymentMode, setExpPaymentMode] = useState<string>("CASH");
  const [expNotes, setExpNotes] = useState("");
  const [expDate, setExpDate] = useState<string>(
    new Date().toISOString().split("T")[0],
  );
  const [isSavingExpense, setIsSavingExpense] = useState(false);

  // Edit Expense modal state
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editCategory, setEditCategory] = useState<string>("General");
  const [editCustomCategory, setEditCustomCategory] = useState("");
  const [editAmount, setEditAmount] = useState<number | "">("");
  const [editPaymentMode, setEditPaymentMode] = useState<string>("CASH");
  const [editNotes, setEditNotes] = useState("");
  const [editDate, setEditDate] = useState<string>("");
  const [isSavingEditExpense, setIsSavingEditExpense] = useState(false);
  const isSavingEditExpenseRef = useRef(false);

  // PWA Install prompt state
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [isPwaInstalled, setIsPwaInstalled] = useState(false);

  useEffect(() => {
    if (
      typeof window !== "undefined" &&
      (window.matchMedia("(display-mode: standalone)").matches ||
        (window.navigator as any).standalone === true)
    ) {
      setIsPwaInstalled(true);
      return;
    }

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };

    const handleAppInstalled = () => {
      setIsPwaInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);

    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, []);

  const handleInstallPwa = async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === "accepted") {
      setIsPwaInstalled(true);
    }
    setDeferredPrompt(null);
  };
  const [expensePeriod, setExpensePeriod] = useState<
    "all" | "today" | "week" | "month" | "year" | "custom"
  >("month");
  const [expenseStartDate, setExpenseStartDate] = useState<string>("");
  const [expenseEndDate, setExpenseEndDate] = useState<string>("");
  const [expenseCategoryFilter, setExpenseCategoryFilter] = useState<string>("ALL");
  // Expense categories are managed from the Expense Tracker (Manage Categories)
  const [expenseCategoryList, setExpenseCategoryList] = useState<string[]>([...DEFAULT_EXPENSE_CATEGORIES]);
  const [showCategoryManager, setShowCategoryManager] = useState(false);
  const [savingCategories, setSavingCategories] = useState(false);
  const [expenseSearch, setExpenseSearch] = useState("");

  // Sorting states
  const [expenseSortField, setExpenseSortField] = useState<
    "date" | "title" | "category" | "payment_mode" | "amount"
  >("date");
  const [expenseSortOrder, setExpenseSortOrder] = useState<"asc" | "desc">("desc");

  const [orderSortField, setOrderSortField] = useState<
    "date" | "id" | "name" | "total" | "status"
  >("date");
  const [orderSortOrder, setOrderSortOrder] = useState<"asc" | "desc">("desc");

  // Main scroll container ref for resetting scroll to top
  const mainScrollRef = useRef<HTMLElement | null>(null);

  // Whenever activeTab, analyticsSubTab, or analyticsGstFilter changes, reset scroll to top
  useEffect(() => {
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTop = 0;
    }
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [activeTab, analyticsSubTab, analyticsGstFilter]);

  useEffect(() => {
    setPrintPrefs(getStoredPrintPrefs());

    const auth =
      sessionStorage.getItem("pos_authorized") ||
      localStorage.getItem("pos_authorized");
    const storedRole =
      sessionStorage.getItem("pos_role") || localStorage.getItem("pos_role");

    if (auth === "true") {
      sessionStorage.setItem("pos_authorized", "true");
      if (storedRole) {
        sessionStorage.setItem("pos_role", storedRole);
        setRole(storedRole as "staff" | "admin");
        if (storedRole === "staff") {
          setActiveTab("billing");
        }
      } else {
        setRole("admin");
      }
      setIsAuthorized(true);
    }
    setIsCheckingAuth(false);
  }, []);

  const handleVerifyPasscode = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const result = await verifyPasscode(passcode);
    if (result && result.success) {
      sessionStorage.setItem("pos_authorized", "true");
      sessionStorage.setItem("pos_role", result.role || "admin");
      setRole(result.role as "staff" | "admin");
      if (result.role === "staff") {
        setActiveTab("billing");
      }
      setIsAuthorized(true);
      setPasscode("");
      setPasscodeError("");
    } else {
      setPasscodeError("Incorrect passcode. Please try again.");
    }
  };

  const handleLogout = () => {
    sessionStorage.removeItem("pos_authorized");
    localStorage.removeItem("pos_authorized");
    sessionStorage.removeItem("pos_role");
    localStorage.removeItem("pos_role");
    setRole(null);
    setPasscode("");
    setPasscodeError("");
    setIsAuthorized(false);
  };

  const productToCatalogItem = (p: Product): CatalogItem => {
    return {
      id: p.id,
      productId: p.id,
      name: p.name,
      desc: p.description || undefined,
      category: p.category || undefined,
      price: Number(p.selling_price) || 0,
      gstRate: Number(p.gst_rate) || 0,
      hsnCode: p.hsn_code || undefined,
      sku: p.sku || undefined,
      barcode: p.barcode || undefined,
      stockQuantity: p.stock_quantity !== undefined ? Number(p.stock_quantity) : undefined,
      lowStockAlert: p.low_stock_alert !== undefined ? Number(p.low_stock_alert) : undefined,
      purchasePrice: p.purchase_price !== undefined ? Number(p.purchase_price) : undefined,
      itemType: p.item_type || 'service',
      unitLabel: p.unit_label || undefined,
      nameTa: p.name_ta || undefined,
      variants: p.variants && p.variants.length ? p.variants : undefined,
      showInBilling: p.show_in_billing !== false,
      wholesalePrice: p.wholesale_price != null ? Number(p.wholesale_price) : undefined,
      createdAt: p.created_at,
    };
  };

  const fetchData = async () => {
    setIsRefreshing(true);
    try {
      const [productsData, ordersData, expensesData, categoriesData, advanceData] = await Promise.all([
        fetchProducts(),
        fetchOrders(),
        fetchExpenses(),
        fetchCategories(),
        fetchAdvanceOrders(),
      ]);
      setAdvanceOrders(
        advanceData.map((a) => ({
          ...a,
          subtotal: Number(a.subtotal) || 0,
          total_amount: Number(a.total_amount) || 0,
          deposit_amount: Number(a.deposit_amount) || 0,
          items: a.items.map((i) => ({
            ...i,
            snapshot_price: Number(i.snapshot_price) || 0,
            quantity: Number(i.quantity) || 0,
          })),
        })),
      );
      setCatalog(productsData.map(productToCatalogItem));
      setCategories(categoriesData);
      setExpenses(
        expensesData.map((e) => ({ ...e, amount: Number(e.amount) || 0 })),
      );

      setOrders(
        ordersData.map((o) => {
          const norm = normalizeOrder(o) as any;
          return {
            ...norm,
            id: o.id,
            customerName: norm.customerName,
            customer_name: norm.customerName,
            customerPhone: norm.customerPhone,
            customer_phone: norm.customerPhone,
            phone: norm.customerPhone,
            customerAddress: norm.customerAddress,
            customer_address: norm.customerAddress,
            source: o.source,
            isGst: Boolean(o.is_gst),
            items: o.items.map((i) => ({
              id: i.id,
              name: i.snapshot_name,
              desc: i.snapshot_name === "Custom Item" ? "Custom" : "",
              price: Number(i.snapshot_price) || 0,
              qty: Number(i.quantity) || 0,
            })),
            subtotal: Number(o.subtotal) || 0,
            discount: Number(o.discount_amount) || 0,
            discountType: o.discount_type,
            discountValue: o.discount_value
              ? Number(o.discount_value)
              : undefined,
            gstPercentage: Number(o.gst_percentage) || 0,
            gstAmount: Number(o.gst_amount) || 0,
            deliveryFee: Number(o.delivery_fee) || 0,
            grandTotal: Number(o.grand_total) || 0,
            grand_total: Number(o.grand_total) || 0,
            total: Number(o.grand_total) || 0,
            amount_paid: Number(o.amount_paid ?? o.cash_received ?? 0),
            balance_due: Number(o.balance_due ?? norm.balance),
            cashReceived: Number(o.cash_received) || 0,
            splitCash: Number((o as { split_cash?: number }).split_cash) || 0,
            splitGpay: Number((o as { split_gpay?: number }).split_gpay) || 0,
            settle_cash: Number((o as any).settle_cash) || 0,
            settle_gpay: Number((o as any).settle_gpay) || 0,
            advance_cash: Number((o as any).advance_cash) || 0,
            advance_gpay: Number((o as any).advance_gpay) || 0,
            paymentMode: (POS_PAYMENT_MODES as readonly string[]).includes(
              String(o.payment_mode),
            )
              ? (o.payment_mode as OrderPaymentMode)
              : "CASH",
            payment_mode: o.payment_mode || "CASH",
            payment_method: o.payment_method || (o.payment_mode === "CREDIT" ? "CREDIT" : "CASH"),
            is_credit: Boolean(o.is_credit || o.payment_mode === "CREDIT" || o.payment_method === "CREDIT"),
            credit_status: o.credit_status || null,
            credit_due_date: o.credit_due_date || o.due_date || null,
            due_date: o.credit_due_date || o.due_date || null,
            date: o.bill_date,
            bill_date: o.bill_date,
            createdAt: o.created_at,
            created_at: o.created_at,
            status: String(o.status || "").toUpperCase() === "COMPLETED" ? "Completed" : "Pending",
            is_advance: Boolean((o as any).is_advance),
            order_type: (o as any).order_type,
          };
        }),
      );
    } catch (err) {
      console.error("Error refreshing data:", err);
    } finally {
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    fetchData();
    if (typeof window !== "undefined" && window.innerWidth < 1024) {
      setIsSidebarOpen(false);
    }
  }, []);

  // Modal State
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [showCatalogModal, setShowCatalogModal] = useState(false);
  const [editingCatalogId, setEditingCatalogId] = useState<string | null>(null);
  const [selectedOrder, setSelectedOrder] = useState<CompletedOrder | null>(
    null,
  );
  const [newCatName, setNewCatName] = useState("");
  const [newCatDesc, setNewCatDesc] = useState("");
  const [newCatPrice, setNewCatPrice] = useState<number | "">("");
  const [newCatWholesale, setNewCatWholesale] = useState<number | "">("");
  const [newCatGst, setNewCatGst] = useState<number | "">(5);
  const [newCatHsn, setNewCatHsn] = useState<string>("");
  const [newCatCategory, setNewCatCategory] = useState<string>("");
  const [newCatNameTa, setNewCatNameTa] = useState<string>("");
  const [newCatBarcode, setNewCatBarcode] = useState<string>("");
  const [newCatLowStock, setNewCatLowStock] = useState<number | "">(0);
  const [newCatCost, setNewCatCost] = useState<number | "">("");
  const [newCatStock, setNewCatStock] = useState<number | "">(0);
  const [newCatHasVariants, setNewCatHasVariants] = useState<boolean>(false);
  const [newCatVariants, setNewCatVariants] = useState<VariantDraft[]>([]);
  const [newCatShowInBilling, setNewCatShowInBilling] = useState<boolean>(true);

  const [isSavingCatalog, setIsSavingCatalog] = useState<boolean>(false); // guards Save Product against double-clicks
  const [inventorySearch, setInventorySearch] = useState<string>("");
  const [showLowStockOnly, setShowLowStockOnly] = useState<boolean>(false);
  const [inventoryCategoryFilter, setInventoryCategoryFilter] = useState<string>("ALL");
  const [inventoryStockFilter, setInventoryStockFilter] = useState<"ALL" | "IN" | "LOW" | "OUT">("ALL");
  const [inventoryVisibilityFilter, setInventoryVisibilityFilter] = useState<"ALL" | "SHOWN" | "HIDDEN">("ALL");
  const [isSeedingCatalog, setIsSeedingCatalog] = useState(false);
  const [seedResult, setSeedResult] = useState<string | null>(null);

  // Category management (create / rename / delete)
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);
  const [editCategoryName, setEditCategoryName] = useState("");
  const [isSavingCategory, setIsSavingCategory] = useState(false);

  // Advance-order receipt modal (shown after creating an advance order)
  const [advanceReceipt, setAdvanceReceipt] = useState<{
    id: string;
    customerName: string;
    customerPhone: string;
    total: number;
    deposit: number;
    balance: number;
    subtotal?: number;
    discount?: number;
    discountAmount?: number;
    discountType?: "PERCENT" | "FIXED";
    discountValue?: number;
    deliveryFee?: number;
    isGst?: boolean;
    gstPercentage?: number;
    gstAmount?: number;
    paymentMode?: string;
    taxMode?: string;
    splitCash?: number;
    splitGpay?: number;
    manualDiscount?: number;
    couponDiscount?: number;
    couponCode?: string | null;
    items?: any[];
  } | null>(null);

  // The saved advance order as the receipt/print code understands it (payment mode, split, discounts, GST).
  const advanceReceiptToOrder = (r: NonNullable<typeof advanceReceipt>) =>
    normalizeOrder({
      id: r.id,
      customer_name: r.customerName,
      customer_phone: r.customerPhone,
      total_amount: r.total,
      deposit_amount: r.deposit,
      is_advance: true,
      status: "pending_deposit",
      items: r.items || [],
      subtotal: r.subtotal,
      discount_amount: r.discountAmount ?? r.discount,
      discount_value: r.discountValue,
      discount_type: r.discountType,
      delivery_fee: r.deliveryFee,
      delivery_charge: r.deliveryFee,
      is_gst: r.isGst,
      gst_percentage: r.gstPercentage,
      gst_amount: r.gstAmount,
      tax_mode: r.taxMode,
      payment_mode: r.paymentMode || "CASH",
      deposit_payment_mode: r.paymentMode || "CASH",
      split_cash: r.splitCash || 0,
      split_gpay: r.splitGpay || 0,
      manualDiscount: r.manualDiscount,
      couponDiscount: r.couponDiscount,
      coupon_code: r.couponCode,
    });;

  const orderToPrint = useMemo(() => {
    if (!printModalData) return null;
    const cleanId = String(printModalData.id).replace(/^#/, "");
    if (printModalData.type === "advance") {
      if (advanceReceipt && (advanceReceipt.id === printModalData.id || advanceReceipt.id === cleanId)) {
        return advanceReceiptToOrder(advanceReceipt);
      }
      if (selectedAdvance && (selectedAdvance.id === printModalData.id || selectedAdvance.id === cleanId)) {
        return normalizeOrder(selectedAdvance);
      }
      const adv = advanceOrders.find(
        (a) =>
          a.id === printModalData.id ||
          a.id === cleanId ||
          (a as any).deposit_id === printModalData.id ||
          (a as any).deposit_id === cleanId
      );
      if (adv) return normalizeOrder(adv);
      return normalizeOrder({ id: printModalData.id, is_advance: true });
    }
    if (completedBillData && (completedBillData.id === printModalData.id || completedBillData.id === cleanId)) {
      return normalizeOrder(completedBillData);
    }
    const ord = orders.find(
      (o) =>
        o.id === printModalData.id ||
        o.id === cleanId ||
        o.invoiceNo === printModalData.id ||
        o.invoiceNo === cleanId ||
        o.invoice_no === printModalData.id ||
        o.invoice_no === cleanId
    );
    if (ord) return normalizeOrder(ord);
    return normalizeOrder({ id: printModalData.id });
  }, [printModalData, advanceReceipt, selectedAdvance, advanceOrders, completedBillData, orders]);
  const [expandedProductId, setExpandedProductId] = useState<string | null>(
    null,
  );

  const [activeCatalogRowId, setActiveCatalogRowId] = useState<string | null>(
    null,
  );
  const [catalogSearch, setCatalogSearch] = useState("");
  const [catalogTargetRowId, setCatalogTargetRowId] = useState<string | null>(
    null,
  );

  // Order search/filters state
  const [orderSearchId, setOrderSearchId] = useState("");
  const [orderSearchName, setOrderSearchName] = useState("");
  const [orderSearchPhone, setOrderSearchPhone] = useState("");
  // Order History shows 50 rows at a time (thousands of rows made the page freeze); the search text is
  // "deferred" so typing stays instant and the list updates right after.
  const HISTORY_PAGE = 50;
  const [historyVisible, setHistoryVisible] = useState(HISTORY_PAGE);
  const [orderFilterSource, setOrderFilterSource] = useState("ALL");
  const [orderFilterStatus, setOrderFilterStatus] = useState("ALL");
  const [historyPeriod, setHistoryPeriod] = useState<
    "all" | "today" | "week" | "month" | "year" | "custom"
  >("all");
  const [historyStartDate, setHistoryStartDate] = useState<string>("");
  const [historyEndDate, setHistoryEndDate] = useState<string>("");
  const deferredOrderSearchId = React.useDeferredValue(orderSearchId);
  const deferredOrderSearchName = React.useDeferredValue(orderSearchName);
  const deferredOrderSearchPhone = React.useDeferredValue(orderSearchPhone);
  useEffect(() => {
    setHistoryVisible(HISTORY_PAGE);
  }, [orderSearchId, orderSearchName, orderSearchPhone, orderFilterSource, orderFilterStatus, historyPeriod, historyStartDate, historyEndDate]);

  const [advPeriod, setAdvPeriod] = useState<
    "all" | "today" | "week" | "month" | "year" | "custom"
  >("all");
  const [advStartDate, setAdvStartDate] = useState<string>("");
  const [advEndDate, setAdvEndDate] = useState<string>("");

  const [selectedCoupon, setSelectedCoupon] = useState<string>("none");
  const coupons = [
    { code: "none", label: "No Coupon", type: "fixed", value: 0 },
    {
      code: "WELCOME10",
      label: "WELCOME10 (10% Off)",
      type: "percent",
      value: 10,
    },
    {
      code: "SUPERPOS",
      label: "SUPERPOS (₹100 Off)",
      type: "fixed",
      value: 100,
    },
    {
      code: "FESTIVE15",
      label: "FESTIVE15 (15% Off)",
      type: "percent",
      value: 15,
    },
  ];

  const handleCouponChange = (code: string) => {
    setSelectedCoupon(code);
    const coupon = coupons.find((c) => c.code === code);
    if (coupon) {
      setDiscountType(coupon.type as "fixed" | "percent");
      setDiscountValue(coupon.value);
    }
  };

  const getCouponCodeForOrder = (order: CompletedOrder) => {
    if (order.discount === 0) return "NONE";
    const matched = coupons.find((c) => {
      if (c.code === "none") return false;
      if (order.discountType && order.discountValue) {
        const typeMatches =
          c.type === (order.discountType === "PERCENT" ? "percent" : "fixed");
        const valMatches = c.value === order.discountValue;
        return typeMatches && valMatches;
      }
      if (c.type === "fixed") {
        return c.value === order.discount;
      } else {
        const calculated = order.subtotal * (c.value / 100);
        return Math.abs(calculated - order.discount) < 2;
      }
    });
    return matched ? matched.code.toUpperCase() : "PROMO";
  };

  const addItem = () => {
    setItems([
      ...items,
      { id: Math.random().toString(), name: "", desc: "", price: 0, qty: 1 },
    ]);
  };

  const removeItem = (id: string) => {
    setItems(items.filter((item) => item.id !== id));
  };

  // Catalog popover: tick several products, then add them to the bill in one go.
  const [catalogPicks, setCatalogPicks] = useState<string[]>([]);
  const toggleCatalogPick = (id: string) =>
    setCatalogPicks((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  // One bill line per ticked product: empty rows are filled first (starting with the row the
  // catalog was opened from); a product already on the bill just gets 1 kg more.
  const addCatalogPicks = (rowId: string) => {
    const picked = catalogPicks
      .map((id) => billingCatalog.find((c) => c.id === id))
      .filter((c): c is CatalogItem => !!c);
    setItems((prev) => {
      let next = [...prev];
      const isEmpty = (i: OrderItem) => !i.name.trim() && !Number(i.price);
      for (const c of picked) {
        const pid = String(c.productId || c.id);
        const existing = next.findIndex((i) => String(i.product_id ?? "") === pid && i.name === c.name);
        if (existing >= 0) {
          next = next.map((i, idx) => (idx === existing ? { ...i, qty: roundKg((Number(i.qty) || 0) + 1) } : i));
          continue;
        }
        const line = { name: c.name, desc: c.desc || "", price: Number(c.price ?? 0), qty: 1, product_id: pid, customerRate: Boolean(c.isCustomerRate) };
        const own = next.findIndex((i) => i.id === rowId && isEmpty(i));
        const slot = own >= 0 ? own : next.findIndex(isEmpty);
        if (slot >= 0) next = next.map((i, idx) => (idx === slot ? { ...i, ...line } : i));
        else next.push({ id: Math.random().toString(), ...line });
      }
      return next;
    });
    setCatalogPicks([]);
    setActiveCatalogRowId(null);
  };

  const updateItem = (id: string, field: keyof OrderItem, value: any) => {
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, [field]: value } : item)),
    );
  };

  const handleQtyChange = (id: string, newQty: number) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        if (!(newQty > 0)) return item;
        return { ...item, qty: roundKg(newQty) };
      }),
    );
  };

  // Scanned item: +1 qty if already on the bill, else fill the first empty row or add a new one.
  // Past customers from bills and advance orders, newest visit first, for name / number suggestions in billing.
  const [custSuggestFor, setCustSuggestFor] = useState<"name" | "phone" | null>(null);
  const knownCustomers = useMemo(() => {
    const map = new Map<string, { name: string; phone: string; address: string; last: string; bills: number }>();
    const add = (nameRaw: unknown, phoneRaw: unknown, addrRaw: unknown, when: unknown) => {
      const name = String(nameRaw || "").trim();
      const phone = String(phoneRaw || "").replace(/\D/g, "").slice(-10);
      if (!phone && (!name || /^(guest|walk-in customer|counter customer)$/i.test(name))) return;
      const key = phone || `name:${name.toLowerCase()}`;
      const last = String(when || "");
      const cur = map.get(key);
      if (!cur) {
        map.set(key, { name: /^(guest|walk-in customer)$/i.test(name) ? "" : name, phone, address: String(addrRaw || "").trim(), last, bills: 1 });
        return;
      }
      cur.bills += 1;
      if (last > cur.last) {
        cur.last = last;
        if (name && !/^(guest|walk-in customer)$/i.test(name)) cur.name = name;
        if (addrRaw) cur.address = String(addrRaw).trim();
      }
      if (!cur.name && name && !/^(guest|walk-in customer)$/i.test(name)) cur.name = name;
      if (!cur.address && addrRaw) cur.address = String(addrRaw).trim();
    };
    for (const o of orders) {
      add(o.customerName || o.customer_name, o.customerPhone || o.customer_phone || o.phone, o.customerAddress || o.customer_address, o.createdAt || o.created_at || o.date);
    }
    for (const a of advanceOrders as any[]) {
      add(a.customer_name, a.customer_phone, a.customer_address, a.created_at);
    }
    return Array.from(map.values()).sort((x, y) => (x.last < y.last ? 1 : -1));
  }, [orders, advanceOrders]);

  const customerSuggestions = useMemo(() => {
    if (!custSuggestFor) return [];
    if (custSuggestFor === "phone") {
      const q = customerPhone.replace(/\D/g, "");
      if (q.length < 2) return [];
      return knownCustomers.filter((c) => c.phone.includes(q) && c.phone !== q).slice(0, 6);
    }
    const q = customerName.trim().toLowerCase();
    if (q.length < 1) return [];
    return knownCustomers.filter((c) => c.name.toLowerCase().includes(q) && c.name.toLowerCase() !== q).slice(0, 6);
  }, [custSuggestFor, customerName, customerPhone, knownCustomers]);

  const pickCustomer = (c: { name: string; phone: string; address: string }) => {
    if (c.name) setCustomerName(c.name);
    if (c.phone) setCustomerPhone(c.phone);
    if (c.address) setCustomerAddress(c.address);
    setCustSuggestFor(null);
  };

  const renderCustomerSuggestions = (kind: "name" | "phone") =>
    custSuggestFor === kind && customerSuggestions.length > 0 ? (
      <div className="absolute left-0 right-0 top-full z-40 mt-1.5 overflow-hidden rounded-xl border border-[#2F6FED]/40 bg-white shadow-[0_16px_40px_-12px_rgba(0,0,0,0.25)]">
        <p className="border-b border-black/5 bg-[#EEF4FF] px-3 py-1.5 text-[9px] font-black uppercase tracking-wider text-[#1E3A8A]">
          Past customers
        </p>
        {customerSuggestions.map((c) => (
          <button
            key={c.phone || c.name}
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              pickCustomer(c);
            }}
            className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-[#EEF4FF]/70 transition-colors cursor-pointer"
          >
            <span className="min-w-0">
              <span className="block truncate text-sm font-black text-black">{c.name || "No name"}</span>
              <span className="block truncate text-[11px] font-semibold text-black/55">
                {c.phone || "No number"}
                {c.address ? ` · ${c.address}` : ""}
              </span>
            </span>
            <span className="shrink-0 rounded-md bg-black/5 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-black/60">
              {c.bills} bill{c.bills === 1 ? "" : "s"}
            </span>
          </button>
        ))}
      </div>
    ) : null;

  // Same rule as the Outstanding Credits page: a credit bill is settled once it is COMPLETED or marked paid.
  const outstandingCreditCount = useMemo(
    () =>
      orders.filter((o) => {
        const isCredit = Boolean(
          o.is_credit ||
            String(o.payment_mode || o.payment_method || "").toUpperCase() === "CREDIT" ||
            o.credit_status,
        );
        return isCredit && String(o.status || "").toUpperCase() !== ORDER_STATUS.COMPLETED && o.credit_status !== "paid";
      }).length,
    [orders],
  );

  const handleScannedItem = (scanned: ScannedItemPayload) => {
    setItems((prev) => {
      const existing = prev.findIndex((i) => i.product_id === scanned.product_id && i.name === scanned.product_name);
      if (existing >= 0) {
        return prev.map((i, idx) => (idx === existing ? { ...i, qty: (Number(i.qty) || 0) + 1 } : i));
      }
      const line: OrderItem = {
        id: Math.random().toString(),
        name: scanned.product_name,
        desc: scanned.description || "",
        price:
          customerRateMap.get(String(scanned.product_id)) ??
          (isWholesale
            ? catalog.find((c) => (c.productId || c.id) === scanned.product_id)?.wholesalePrice ?? scanned.price
            : scanned.price),
        customerRate: customerRateMap.has(String(scanned.product_id)),
        qty: 1,
        product_id: scanned.product_id,
      };
      const empty = prev.findIndex((i) => !i.name.trim() && !i.product_id && !Number(i.price));
      return empty >= 0 ? prev.map((i, idx) => (idx === empty ? { ...line, id: i.id } : i)) : [...prev, line];
    });
  };

  const handleOffTabScan = React.useCallback((code: string) => setPendingBarcode(code), []);
  const handleExternalCodeHandled = React.useCallback(() => setExternalScannedCode(null), []);
  // A scanner used on another tab asks before jumping to billing.
  useHardwareBarcodeScanner({ enabled: activeTab !== "billing", onScan: handleOffTabScan });

  const clearOrder = () => {
    setItems([
      { id: Math.random().toString(), name: "", desc: "", price: 0, qty: 1 },
    ]);
  };

  /** Move between the Retail and Wholesale counters. The open bill is cleared because its rates belong to the other counter. */
  const switchSaleChannel = (next: SaleChannel) => {
    if (next === saleChannel) return;
    const hasCart = items.some((i) => i.name.trim() || Number(i.price) > 0);
    if (hasCart && !confirm(`Switch to ${next === "wholesale" ? "Wholesale" : "Retail"} billing? The current bill will be cleared.`)) return;
    if (hasCart) clearOrder();
    setAppliedCoupon(null);
    setCompletedBillData(null);
    try {
      localStorage.setItem(SALE_CHANNEL_KEY, next);
    } catch {
      // ignore
    }
    // Each counter has its own shop profile and colour: show the cached copy now, then refresh it.
    applyShopProfile(getShopProfile(next), false, next);
    applyShopTheme(readCachedCardColor());
    setPrintPrefs(getStoredPrintPrefs());
    setSaleChannelState(next);
    void syncShopProfiles(next)
      .then(() => setProfileVersion((v) => v + 1))
      .catch(() => {});
  };

  const resetCatalogForm = () => {
    setNewCatName("");
    setNewCatDesc("");
    setNewCatPrice("");
    setNewCatWholesale("");
    setNewCatGst(5);
    setNewCatHsn("");
    setNewCatCategory("");
    setNewCatNameTa("");
    setNewCatBarcode("");
    setNewCatLowStock(0);
    setNewCatCost("");
    setNewCatStock(0);
    setNewCatHasVariants(false);
    setNewCatVariants([]);
    setNewCatShowInBilling(true);
  };

  const openEditCatalog = (catItem: CatalogItem, targetRowId?: string) => {
    setEditingCatalogId(catItem.id);
    setNewCatName(catItem.name || "");
    setNewCatDesc(catItem.desc || "");
    setNewCatPrice(catItem.price ?? "");
    setNewCatWholesale(catItem.wholesalePrice ?? "");
    setNewCatGst(typeof catItem.gstRate === "number" ? catItem.gstRate : 18);
    setNewCatHsn(catItem.hsnCode || "");
    setNewCatCategory(catItem.category || "");
    setNewCatNameTa(catItem.nameTa || "");
    setNewCatBarcode(catItem.barcode || "");
    setNewCatLowStock(catItem.lowStockAlert ?? 0);
    setNewCatCost(catItem.purchasePrice ? catItem.purchasePrice : "");
    setNewCatStock(catItem.stockQuantity ?? 0);
    setNewCatHasVariants(Boolean(catItem.variants?.length));
    setNewCatVariants(
      (catItem.variants || []).map((v) => ({
        id: v.id,
        name: v.name,
        price: v.price !== null ? String(v.price) : catItem.price ? String(catItem.price) : "",
        cost: v.cost !== null ? String(v.cost) : catItem.purchasePrice ? String(catItem.purchasePrice) : "",
        stock: v.stock,
        barcode: v.barcode || "",
        alert: v.lowStockAlert ? String(v.lowStockAlert) : catItem.lowStockAlert ? String(catItem.lowStockAlert) : "",
      })),
    );
    setNewCatShowInBilling(catItem.showInBilling !== false);

    setCatalogTargetRowId(targetRowId || null);
    setShowCatalogModal(true);
  };

  // ── Category management (create / rename / delete) ──────────────────
  const refreshCategories = async () => {
    try {
      const data = await fetchCategories();
      setCategories(data);
    } catch (err) {
      console.error("Failed to refresh categories:", err);
    }
  };

  const handleAddCategory = async () => {
    const name = newCategoryName.trim();
    if (!name) {
      alert("Please enter a category name.");
      return;
    }
    if (
      categories.some((c) => c.name.toLowerCase() === name.toLowerCase())
    ) {
      alert("That category already exists.");
      return;
    }
    setIsSavingCategory(true);
    try {
      await createCategory(name);
      setNewCategoryName("");
      await refreshCategories();
    } catch (err) {
      console.error("Failed to add category:", err);
      alert("Could not add the category. Please try again.");
    } finally {
      setIsSavingCategory(false);
    }
  };

  const handleSaveEditCategory = async () => {
    if (!editingCategoryId) return;
    const name = editCategoryName.trim();
    if (!name) {
      alert("Category name cannot be empty.");
      return;
    }
    setIsSavingCategory(true);
    try {
      await renameCategory(editingCategoryId, name);
      setEditingCategoryId(null);
      setEditCategoryName("");
      // Renaming also updates products, so refresh both lists.
      await Promise.all([
        refreshCategories(),
        fetchProducts().then((data) => setCatalog(data.map(productToCatalogItem))),
      ]);
    } catch (err) {
      console.error("Failed to rename category:", err);
      alert("Could not rename the category. Please try again.");
    } finally {
      setIsSavingCategory(false);
    }
  };

  const handleDeleteCategory = async (cat: Category) => {
    if (
      !window.confirm(
        `Delete category "${cat.name}"? Products already using it keep their category name.`,
      )
    )
      return;
    try {
      await removeCategory(cat.id);
      await refreshCategories();
    } catch (err) {
      console.error("Failed to delete category:", err);
      alert("Could not delete the category. Please try again.");
    }
  };

  // ── Product form: variants ──────────────────────────────────────────
  const variantStockTotal = newCatVariants.reduce(
    (sum, v) => sum + (Number(v.stock) || 0),
    0,
  );

  const toggleVariants = (on: boolean) => {
    setNewCatHasVariants(on);
    if (on && newCatVariants.length === 0) {
      // Start with one row that carries the stock already typed in,
      // so switching on variants never wipes the count.
      setNewCatVariants([
        {
          id: newVariantId(),
          name: "",
          price: newCatPrice === "" ? "" : String(newCatPrice),
          cost: newCatCost === "" ? "" : String(newCatCost),
          stock: Number(newCatStock) || 0,
          barcode: "",
          alert: Number(newCatLowStock) > 0 ? String(newCatLowStock) : "",
        },
      ]);
    }
    if (!on) setNewCatStock(variantStockTotal || Number(newCatStock) || 0);
  };

  const updateVariantDraft = (id: string, patch: Partial<VariantDraft>) =>
    setNewCatVariants((prev) =>
      prev.map((v) => (v.id === id ? { ...v, ...patch } : v)),
    );

  const addVariantDraft = () =>
    setNewCatVariants((prev) => [
      ...prev,
      { id: newVariantId(), name: "", price: "", cost: "", stock: 0, barcode: "", alert: "" },
    ]);

  const removeVariantDraft = (id: string) =>
    setNewCatVariants((prev) => prev.filter((v) => v.id !== id));

  const addToCatalog = async () => {
    if (!newCatName.trim()) {
      alert("Product name is required.");
      return;
    }

    const priceNum = Number(newCatPrice);
    if (priceNum > 99999999.99) {
      alert(
        "The price exceeds the maximum allowable system limit of ₹99,999,999.99.",
      );
      return;
    }

    const variants: ProductVariant[] = newCatHasVariants
      ? newCatVariants
          .filter((v) => v.name.trim())
          .map((v) => ({
            id: v.id,
            name: v.name.trim(),
            price: v.price.trim() === "" ? null : Number(v.price),
            cost: v.cost.trim() === "" ? null : Number(v.cost),
            stock: Math.max(0, Math.round((Number(v.stock) || 0) * 1000) / 1000),
            barcode: v.barcode.trim() || null,
            lowStockAlert: Number(v.alert) > 0 ? Math.floor(Number(v.alert)) : null,
          }))
      : [];
    if (newCatHasVariants && variants.length === 0) {
      alert("Add at least one variant name (e.g. M / Red), or switch off multi-variant.");
      return;
    }
    const variantNames = variants.map((v) => v.name.toLowerCase());
    if (new Set(variantNames).size !== variantNames.length) {
      alert("Two variants have the same name. Please give each a different name.");
      return;
    }
    const variantCodes = variants.map((v) => (v.barcode || "").trim().toUpperCase()).filter(Boolean);
    if (new Set(variantCodes).size !== variantCodes.length) {
      alert("Two variants have the same barcode. Each size / colour needs its own barcode.");
      return;
    }

    // With variants, every size / colour carries its own price; the product shows the lowest.
    if (newCatHasVariants) {
      const noPrice = variants.find((v) => v.price === null || !(Number(v.price) > 0));
      if (noPrice) {
        alert(`Enter a price for "${noPrice.name}". With variants, each size / colour needs its own price.`);
        return;
      }
    }
    const lowest = (list: (number | null)[]) => {
      const nums = list.filter((n): n is number => n !== null && Number.isFinite(n));
      return nums.length ? Math.min(...nums) : 0;
    };

    const stockQty = newCatHasVariants
      ? variants.reduce((sum, v) => sum + v.stock, 0)
      : Math.max(0, roundKg(Number(newCatStock) || 0));

    const productPayload = {
      name: newCatName.trim(),
      description: newCatDesc || null,
      category: newCatCategory.trim() || "General",
      gst_rate: 0,
      hsn_code: null,
      selling_price: newCatHasVariants ? lowest(variants.map((v) => v.price)) : newCatPrice === "" ? 0 : Number(newCatPrice),
      purchase_price: newCatHasVariants ? lowest(variants.map((v) => v.cost)) : newCatCost === "" ? 0 : Number(newCatCost),
      stock_quantity: stockQty,
      low_stock_alert: newCatHasVariants ? 0 : Math.max(0, Math.floor(Number(newCatLowStock) || 0)),
      barcode: newCatBarcode.trim() || null,
      name_ta: newCatNameTa.trim() || null,
      variants,
      show_in_billing: newCatShowInBilling,
      wholesale_price: newCatWholesale === "" ? null : Number(newCatWholesale),
    };

    // Persist a newly-typed category so it appears in the managed list next time.
    const catName = newCatCategory.trim();
    if (
      catName &&
      !categories.some((c) => c.name.toLowerCase() === catName.toLowerCase())
    ) {
      try {
        const created = await createCategory(catName);
        setCategories((prev) =>
          prev.some((c) => c.id === created.id) ? prev : [...prev, created],
        );
      } catch {
        /* non-fatal: product still saves with the category text */
      }
    }

    if (isSavingCatalog) return; // ignore double-clicks
    setIsSavingCatalog(true);
    try {
    const currentItem = catalog.find(c => c.id === editingCatalogId);
    const targetId = currentItem?.productId || (editingCatalogId && !isNaN(Number(editingCatalogId)) ? editingCatalogId : null);

    if (targetId) {
      const data = await editProduct(targetId, productPayload);
      if (!data) {
        alert(
          "Product not found — it may have been removed. Refresh and try again.",
        );
        return;
      }

      setCatalog((prev) =>
        prev.map((c) =>
          c.id === editingCatalogId ? productToCatalogItem(data) : c,
        ),
      );

      if (catalogTargetRowId) {
        updateItem(catalogTargetRowId, "name", data.name);
        updateItem(catalogTargetRowId, "price", Number(data.selling_price) || 0);
        setCatalogTargetRowId(null);
      }

      resetCatalogForm();
      setEditingCatalogId(null);
      setShowCatalogModal(false);
    } else {
      // New items are stocked products; an unseeded brochure course keeps its own type.
      const product = await createProduct(
        editingCatalogId ? productPayload : { ...productPayload, item_type: "product" },
      );
      const newItem = productToCatalogItem(product);
      
      if (editingCatalogId) {
        // Editing an unseeded brochure item: replace it in the UI instead of appending
        setCatalog((prev) => prev.map(c => c.id === editingCatalogId ? newItem : c));
      } else {
        setCatalog([...catalog, newItem]);
        if (ratesAfterSaveRef.current) setRatesForProduct(newItem);
      }
      ratesAfterSaveRef.current = false;

      if (catalogTargetRowId) {
        updateItem(catalogTargetRowId, "name", product.name);
        updateItem(
          catalogTargetRowId,
          "price",
          Number(product.selling_price) || 0,
        );
        setCatalogTargetRowId(null);
      }

      resetCatalogForm();
      setEditingCatalogId(null);
      setShowCatalogModal(false);
    }
    } finally {
      setIsSavingCatalog(false);
    }
  };

  const deleteFromCatalog = async (id: string) => {
    await removeProduct(id);
    setCatalog((prev) => prev.filter((c) => c.id !== id));
  };

  const currentBillTotals = calculateBillTotals({
    items,
    discountType: discountType === "percent" ? "PERCENT" : "FIXED",
    discountValue: Number(discountValue) || 0,
    couponDiscount: appliedCoupon ? Number(appliedCoupon.discountAmount) || 0 : 0,
    isGst: applyGST,
    gstPercentage: applyGST ? Number(gstPercentage) || 0 : 0,
    taxMode,
    deliveryFee: Number(deliveryFee) || 0,
  });

  const subtotal = currentBillTotals.subtotal;
  const manualDiscount = currentBillTotals.manualDiscount;
  const couponDiscount = currentBillTotals.couponDiscount;
  const calculatedDiscount = currentBillTotals.discount;
  const netDiscounted = currentBillTotals.taxableAmount;
  const taxableAmount = currentBillTotals.taxableAmount;
  const gstAmount = currentBillTotals.gstAmount;
  const cgstAmount = currentBillTotals.cgst;
  const sgstAmount = currentBillTotals.sgst;
  const grandTotal = currentBillTotals.grandTotal;

  const handleApplyCoupon = async () => {
    if (!couponCodeInput.trim()) return;
    setIsValidatingCoupon(true);
    setCouponValidationMessage(null);
    try {
      const res = await checkCoupon(couponCodeInput.trim(), subtotal, customerPhone, saleChannel);
      if (res && res.data) {
        setAppliedCoupon({
          code: res.data.code,
          percentage: res.data.percentage,
          discountAmount: res.data.discount,
        });
        setCouponValidationMessage({
          type: 'success',
          text: `Applied ${res.data.percentage}% off (-₹${res.data.discount.toFixed(2)})`,
        });
      } else {
        setCouponValidationMessage({
          type: 'error',
          text: res?.error || 'Invalid or expired coupon',
        });
      }
    } catch (err: any) {
      setCouponValidationMessage({ type: 'error', text: err?.message || 'Error validating coupon' });
    } finally {
      setIsValidatingCoupon(false);
    }
  };

  const handleRemoveCoupon = () => {
    setAppliedCoupon(null);
    setCouponCodeInput("");
    setCouponValidationMessage(null);
  };

  // A product's own "Low Stock Alert" number wins; otherwise the default from Stock Alert settings applies.
  // With a limit of 0 an item still alerts once it is out of stock.
  const stockLimitOf = (p: CatalogItem) =>
    (p.lowStockAlert ?? 0) > 0 ? (p.lowStockAlert as number) : shopPrefs.defaultStockLimit;
  // A product with variants is low when any variant is at / below its own alert (else the product limit).
  const variantIsLow = (p: CatalogItem) =>
    (p.variants || []).some((v) => {
      const lim = (v.lowStockAlert ?? 0) > 0 ? (v.lowStockAlert as number) : stockLimitOf(p);
      return v.stock <= lim;
    });

  // Money figures for a product: with variants they come from each size / colour, not the product row.
  const variantPrice = (p: CatalogItem, v: ProductVariant) => Number(v.price ?? p.price ?? 0);
  const variantCost = (p: CatalogItem, v: ProductVariant) => Number(v.cost ?? p.purchasePrice ?? 0);
  const productStockValue = (p: CatalogItem) =>
    p.variants && p.variants.length > 0
      ? p.variants.reduce((n, v) => n + Math.max(0, v.stock) * variantPrice(p, v), 0)
      : Math.max(0, Number(p.stockQuantity ?? 0)) * Number(p.price ?? 0);
  const productRange = (p: CatalogItem, kind: "price" | "cost") => {
    if (!p.variants || p.variants.length === 0) {
      const n = Number(kind === "price" ? p.price ?? 0 : p.purchasePrice ?? 0);
      return { min: n, max: n };
    }
    const list = p.variants.map((v) => (kind === "price" ? variantPrice(p, v) : variantCost(p, v)));
    return { min: Math.min(...list), max: Math.max(...list) };
  };

  const lowStockItems = useMemo(() => {
    if (alarmDismissed || !shopPrefs.lowStockAlarm) return [];
    // A product with sizes / colours is listed per low variant (its own stock and alert), never as a total.
    return catalog
      .filter((p) => !p.id.startsWith('default-') && p.itemType !== 'service' && typeof p.stockQuantity === 'number')
      .flatMap((p) => {
        if (p.variants && p.variants.length > 0) {
          return p.variants
            .map((v) => ({ v, lim: (v.lowStockAlert ?? 0) > 0 ? (v.lowStockAlert as number) : stockLimitOf(p) }))
            .filter(({ v, lim }) => v.stock <= lim)
            .map(({ v, lim }) => ({
              id: `${p.id}::${v.id}`,
              name: `${p.name} (${v.name})`,
              category: p.category ? `${p.category} · Size / colour: ${v.name}` : `Size / colour: ${v.name}`,
              stock: v.stock,
              alertLimit: lim,
            }));
        }
        const lim = stockLimitOf(p);
        return (p.stockQuantity ?? 0) <= lim
          ? [{ id: p.id, name: p.name, category: p.category, stock: p.stockQuantity ?? 0, alertLimit: lim }]
          : [];
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog, alarmDismissed, shopPrefs.lowStockAlarm, shopPrefs.defaultStockLimit]);

  // Suggest a GST % from the products currently in the cart (their per-product
  // default rate). Used to pre-fill the changeable GST field when a GST invoice
  // is switched on. Falls back to the current value or 18%.
  const suggestGstRate = (): number => {
    for (const item of items) {
      if (!item.name) continue;
      const catItem = catalog.find(
        (c) =>
          (item.product_id &&
            (c.id === item.product_id || c.productId === item.product_id)) ||
          c.name.trim().toLowerCase() === item.name.trim().toLowerCase(),
      );
      if (catItem && typeof catItem.gstRate === "number" && catItem.gstRate > 0) {
        return catItem.gstRate;
      }
    }
    return gstPercentage || 18;
  };

  // Toggle between a GST invoice and a non-GST bill. When switching a GST
  // invoice on, pre-fill the (still editable) rate from the cart's products.
  const setGstBill = (on: boolean) => {
    setApplyGST(on);
    if (on) {
      setGstPercentage(suggestGstRate());
    }
  };

  // ─────────────────────────────────────────
  // ADVANCE ORDERS — deposit-only holds
  // ─────────────────────────────────────────

  // Format: DEP-YYYY-NNNNN (e.g. DEP-2026-87472). Uniqueness is checked before saving.
  const generateAdvanceOrderId = () => {
    const year = new Date().getFullYear();
    const rand = Math.floor(10000 + Math.random() * 90000);
    return `DEP-${year}-${rand}`;
  };

  const openAdvanceSaveModal = () => {
    if (!customerPhone || customerPhone.length !== 10) {
      alert("Please enter a valid 10-digit mobile contact number before saving an advance order.");
      return;
    }
    const hasInvalidItem = items.some(
      (i) => !i.name || i.name.trim() === "" || i.price === undefined || i.price <= 0,
    );
    if (hasInvalidItem || items.length === 0) {
      alert("Please ensure all items have a valid name and price greater than 0 before saving an advance order.");
      return;
    }
    setAdvDeposit("");
    setAdvSplitCash("");
    setAdvSplitGpay("");
    setAdvDeliveryDate("");
    setAdvNotes("");
    setAdvDepositPaymentMode(paymentMode);
    setShowAdvanceSaveModal(true);
  };

  const saveAdvanceOrder = async () => {
    if (isSavingAdvance) return;
    const deposit = Number(advDeposit) || 0;
    if (deposit <= 0) {
      alert("Deposit amount must be greater than 0.");
      return;
    }
    if (deposit > grandTotal) {
      alert("Deposit cannot exceed the grand total. Use 'Complete Sale' for full payment.");
      return;
    }

    if (advDepositPaymentMode === "SPLIT") {
      const sc = Number(advSplitCash) || 0;
      const sg = Number(advSplitGpay) || 0;
      if (Math.abs(sc + sg - deposit) > 0.009) {
        alert("Cash + GPay must add up to the deposit amount.");
        return;
      }
    }

    setIsSavingAdvance(true);
    let advId = generateAdvanceOrderId();
    try {
      // Re-roll on the rare clash with an existing deposit number.
      for (let i = 0; i < 5; i++) {
        const taken = await advanceOrderIdExists(advId).catch(() => false);
        if (!taken) break;
        advId = generateAdvanceOrderId();
      }
      if (customerPhone.length === 10 && customerBirthday) {
        void saveCustomerBirthday({ phone: customerPhone, name: customerName, birthDate: customerBirthday });
      }
      await createAdvanceOrder({
        advanceOrderId: advId,
        customerName: customerName || "Guest",
        customerPhone,
        customerAddress: customerAddress || null,
        subtotal,
        totalAmount: grandTotal,
        depositAmount: deposit,
        depositPaymentMode: advDepositPaymentMode,
        deliveryDate: advDeliveryDate || null,
        notes: advNotes.trim() || null,
        isGst: applyGST,
        gstPercentage: applyGST ? Number(gstPercentage) || 0 : 0,
        gstAmount: applyGST ? Number(gstAmount) || 0 : 0,
        discountAmount: calculatedDiscount,
        discountType: discountType === "percent" ? "PERCENT" : "FIXED",
        discountValue: Number(discountValue) || 0,
        manualDiscountAmount: manualDiscount,
        couponDiscountAmount: couponDiscount,
        couponCode: appliedCoupon?.code || null,
        taxMode,
        depositSplitCash: advDepositPaymentMode === "SPLIT" ? Number(advSplitCash) || 0 : 0,
        depositSplitGpay: advDepositPaymentMode === "SPLIT" ? Number(advSplitGpay) || 0 : 0,
        deliveryFee: Number(deliveryFee) || 0,
        saleChannel,
        partyGstNo: partyGstNo.trim() || null,
        items: items.map((i) => ({
          product_id: i.product_id || null,
          snapshot_name: i.name,
          snapshot_desc: i.desc || null,
          snapshot_price: i.price,
          quantity: i.qty,
        })),
      });

      // Capture receipt details before clearing the form.
      const receiptCustomerName = customerName || "Guest";
      const receiptCustomerPhone = customerPhone;
      const receiptItems = items.map((i) => ({
        snapshot_name: i.name,
        snapshot_price: i.price,
        quantity: i.qty,
      }));
      const receiptSubtotal = subtotal;
      const receiptDiscount = calculatedDiscount;
      const receiptDiscountType = discountType === "percent" ? "PERCENT" : "FIXED";
      const receiptDiscountValue = Number(discountValue) || 0;
      const receiptDeliveryFee = Number(deliveryFee) || 0;
      const receiptIsGst = applyGST;
      const receiptGstPercentage = applyGST ? Number(gstPercentage) || 0 : 0;
      const receiptGstAmount = applyGST ? Number(gstAmount) || 0 : 0;

      // Reset billing form.
      setItems([{ id: "1", name: "", desc: "", price: 0, qty: 1 }]);
      setCustomerName("");
      setCustomerPhone("");
      setCustomerAddress("");
      setPartyGstNo("");
      setCustomerBirthday("");
      setUpiVia("Counter QR");
      setDiscountValue(0);
      setDeliveryFee(0);
      setCashReceived(0);
      setSplitCash(0);
      setSplitGpay(0);
      setShowAdvanceSaveModal(false);
      await fetchData();
      try {
        router.refresh();
      } catch {}

      // Show a shareable receipt modal (Print / WhatsApp / New Sale).
      setAdvanceReceipt({
        id: advId,
        customerName: receiptCustomerName,
        customerPhone: receiptCustomerPhone,
        total: grandTotal,
        deposit,
        balance: Math.max(0, grandTotal - deposit),
        subtotal: receiptSubtotal,
        discount: receiptDiscount,
        discountAmount: receiptDiscount,
        discountType: receiptDiscountType as "PERCENT" | "FIXED",
        discountValue: receiptDiscountValue,
        deliveryFee: receiptDeliveryFee,
        isGst: receiptIsGst,
        gstPercentage: receiptGstPercentage,
        gstAmount: receiptGstAmount,
        paymentMode: advDepositPaymentMode,
        taxMode,
        splitCash: advDepositPaymentMode === "SPLIT" ? Number(advSplitCash) || 0 : 0,
        splitGpay: advDepositPaymentMode === "SPLIT" ? Number(advSplitGpay) || 0 : 0,
        manualDiscount,
        couponDiscount,
        couponCode: appliedCoupon?.code || null,
        items: receiptItems,
      });
    } catch (err) {
      console.error("Failed to save advance order:", err);
      alert("Could not save the advance order. Please try again.");
    } finally {
      setIsSavingAdvance(false);
    }
  };

  const openReceiveBalance = (adv: AdvanceOrderWithRelations) => {
    setSelectedAdvance(adv);
    setAdvanceViewMode("receive");
    setReceivePaymentMode("CASH");
    setRecvSplitCash("");
    setRecvSplitGpay("");
    setReceiveDiscountValue(0);
    setReceiveDiscountType("fixed");
    const advTotals = getOrderTotals(adv);
    setReceiveIsGst(advTotals.gstAmount > 0 || Boolean(adv.is_gst));
  };

  const openAdvanceView = (adv: AdvanceOrderWithRelations) => {
    setSelectedAdvance(adv);
    setAdvanceViewMode("view");
  };

  const closeAdvanceDialog = () => {
    setSelectedAdvance(null);
    setAdvanceViewMode(null);
  };

  const balanceRemaining = (adv: AdvanceOrderWithRelations) =>
    getOrderTotals(adv).balance;

  const confirmReceiveBalance = async () => {
    if (!selectedAdvance || isFinalizing) return;
    setIsFinalizing(true);
    try {
      const existingInv = (selectedAdvance as any).invoice_number || (selectedAdvance as any).invoice_no || selectedAdvance.id;
      const invoiceId = (existingInv && String(existingInv).startsWith("DEP-"))
        ? String(existingInv).replace(/^DEP-/i, channelOf(selectedAdvance) === "wholesale" ? "WS-" : "INV-")
        : (existingInv && /^(INV|WS)-/.test(String(existingInv)) ? existingInv : `${channelOf(selectedAdvance) === "wholesale" ? "WS" : "INV"}-${new Date().getFullYear()}-${Math.random().toString(36).substr(2, 5).toUpperCase()}`);

      const advTotals = getOrderTotals(selectedAdvance);
      const cappedDiscount = advTotals.discount;
      const finalGrandTotal = advTotals.grandTotal;
      const advancePaidEarlier = advTotals.paid;
      const finalAmountPaidNow = advTotals.balance;
      const recvCash = receivePaymentMode === "SPLIT" ? Number(recvSplitCash) || 0 : receivePaymentMode === "GPAY" ? 0 : finalAmountPaidNow;
      const recvGpay = receivePaymentMode === "SPLIT" ? Number(recvSplitGpay) || 0 : receivePaymentMode === "GPAY" ? finalAmountPaidNow : 0;
      if (receivePaymentMode === "SPLIT" && Math.abs(recvCash + recvGpay - finalAmountPaidNow) > 0.009) {
        alert("Cash + GPay must add up to the balance due.");
        setIsFinalizing(false);
        return;
      }
      const depMode = String((selectedAdvance as any).deposit_payment_mode || "CASH").toUpperCase();

      const advItems = selectedAdvance.items.map((i, idx) => ({
        id: `oi-${invoiceId}-${idx}`,
        product_id: i.product_id || null,
        name: i.snapshot_name,
        snapshot_name: i.snapshot_name,
        desc: i.snapshot_desc || "",
        price: Number(i.snapshot_price) || 0,
        snapshot_price: Number(i.snapshot_price) || 0,
        qty: Number(i.quantity) || 1,
        quantity: Number(i.quantity) || 1,
      }));

      const nowIso = new Date().toISOString();

      // Persist to backend first! If this throws, execution jumps to catch and popup stays open
      const finalizeResult = await finalizeAdvanceOrder({
        advanceOrderId: selectedAdvance.id,
        invoiceId,
        isGst: advTotals.gstAmount > 0,
        gstPercentage: advTotals.gstPercent,
        discountType: advTotals.discountType,
        discountValue: advTotals.discountValue,
        discountAmount: cappedDiscount,
        deliveryFee: advTotals.deliveryFee,
        paymentMode: receivePaymentMode,
        splitCash: recvCash,
        splitGpay: recvGpay,
        billDate: nowIso,
      });
      if (finalizeResult?.error) throw new Error(finalizeResult.error);

      const mappedOrder: any = normalizeOrder({
        id: invoiceId,
        invoice_no: invoiceId,
        invoiceNo: invoiceId,
        customerName: (selectedAdvance.customer_name || "Guest").trim(),
        customer_name: (selectedAdvance.customer_name || "Guest").trim(),
        customerPhone: selectedAdvance.customer_phone || "",
        customer_phone: selectedAdvance.customer_phone || "",
        phone: selectedAdvance.customer_phone || "",
        customerAddress: selectedAdvance.customer_address || null,
        customer_address: selectedAdvance.customer_address || null,
        source: "OFFLINE",
        isGst: advTotals.gstAmount > 0,
        items: advItems,
        subtotal: advTotals.subtotal,
        discount: cappedDiscount,
        discount_amount: cappedDiscount,
        discountType: advTotals.discountType,
        discountValue: advTotals.discountValue,
        gstPercentage: advTotals.gstPercent,
        gst_percentage: advTotals.gstPercent,
        gstAmount: advTotals.gstAmount,
        gst_amount: advTotals.gstAmount,
        deliveryFee: advTotals.deliveryFee,
        delivery_fee: advTotals.deliveryFee,
        grandTotal: finalGrandTotal,
        grand_total: finalGrandTotal,
        total: finalGrandTotal,
        cashReceived: finalAmountPaidNow,
        cash_received: finalAmountPaidNow,
        actualAmountReceived: finalAmountPaidNow,
        advancePaidEarlier: advancePaidEarlier,
        manualDiscount: advTotals.manualDiscount,
        couponDiscount: advTotals.couponDiscount,
        tax_mode: advTotals.taxMode,
        advance_paid_earlier: advancePaidEarlier,
        settle_mode: receivePaymentMode === "GPAY" || receivePaymentMode === "SPLIT" ? receivePaymentMode : "CASH",
        settle_cash: recvCash,
        settle_gpay: recvGpay,
        advance_mode: depMode,
        advance_cash: depMode === "SPLIT" ? Number((selectedAdvance as any).split_cash) || 0 : depMode === "GPAY" ? 0 : advancePaidEarlier,
        advance_gpay: depMode === "SPLIT" ? Number((selectedAdvance as any).split_gpay) || 0 : depMode === "GPAY" ? advancePaidEarlier : 0,
        settle_amount: finalAmountPaidNow,
        changeReturned: 0,
        amount_paid: finalGrandTotal,
        balance_due: 0,
        paymentMode: receivePaymentMode,
        payment_mode: receivePaymentMode,
        payment_method: receivePaymentMode,
        date: nowIso,
        bill_date: nowIso,
        createdAt: nowIso,
        created_at: nowIso,
        status: ORDER_STATUS.COMPLETED,
        referenceNumber: selectedAdvance.id,
        sale_channel: channelOf(selectedAdvance),
        party_gst_no: (selectedAdvance as any).party_gst_no || null,
      });

      // Update local advance orders state so status shows COMPLETED and balance settles to 0 immediately
      setAdvanceOrders((prev) =>
        prev.map((item) =>
          item.id === selectedAdvance.id
            ? {
                ...item,
                status: "COMPLETED" as AdvanceOrderStatus,
                deposit_amount: finalGrandTotal,
                remaining_balance: 0,
                finalized_order_id: invoiceId,
              }
            : item
        )
      );

      // Add to orders history and open Bill Generated popup immediately
      setOrders((prev) => [mappedOrder, ...prev.filter((o) => o.id !== invoiceId)]);
      setCompletedBillData(mappedOrder);
      closeAdvanceDialog();

      await fetchData();
    } catch (err) {
      console.error("Failed to finalize advance order:", err);
      alert(`Could not finalize the advance order.\n\nReason: ${(err as Error)?.message || "unknown error"}`);
    } finally {
      setIsFinalizing(false);
    }
  };

  const doCancelAdvance = async (adv: AdvanceOrderWithRelations) => {
    if (!confirm(`Cancel advance order ${adv.id}? The deposit is treated as forfeit/refunded outside the system.`)) return;
    try {
      await cancelAdvanceOrder(adv.id);
      await fetchData();
    } catch (err) {
      console.error("Cancel failed:", err);
      alert("Could not cancel the advance order.");
    }
  };

  const doDeleteAdvance = async (adv: AdvanceOrderWithRelations) => {
    if (!confirm(`Permanently delete advance order ${adv.id}? This cannot be undone.`)) return;
    try {
      await removeAdvanceOrder(adv.id);
      await fetchData();
    } catch (err) {
      console.error("Delete failed:", err);
      alert("Could not delete the advance order.");
    }
  };

  const toggleAdvanceReady = async (adv: AdvanceOrderWithRelations) => {
    const next: AdvanceOrderStatus = adv.status === "READY" ? "PENDING" : "READY";
    try {
      await setAdvanceOrderStatus(adv.id, next);
      await fetchData();
    } catch (err) {
      console.error("Status update failed:", err);
    }
  };

  // Completes and saves the sale to the database. Returns the created order
  // (or null if validation/creation failed). WhatsApp sharing is a separate,
  // Completes and saves the sale to the database with instant optimistic updates.
  const completeSale = async (): Promise<CompletedOrder | null> => {
    if (isSubmittingOrder) return null;

    if (!customerPhone || customerPhone.length !== 10) {
      alert(
        "Please enter a valid 10-digit mobile contact number to complete the sale.",
      );
      return null;
    }

    // Strict validation: every single row must have a name and a price > 0
    const hasInvalidItem = items.some(
      (i) =>
        !i.name ||
        i.name.trim() === "" ||
        i.price === undefined ||
        i.price <= 0,
    );

    if (hasInvalidItem || items.length === 0) {
      alert(
        "Please ensure all items have a valid name and a price greater than 0. Remove any empty rows before proceeding.",
      );
      return null;
    }
    const itemsToSave = items;

    const localTotals = calculateBillTotals({
      items: itemsToSave,
      discountType: discountType === "percent" ? "PERCENT" : "FIXED",
      discountValue: Number(discountValue) || 0,
      couponDiscount: appliedCoupon ? Number(appliedCoupon.discountAmount) || 0 : 0,
      isGst: applyGST,
      gstPercentage: applyGST ? Number(gstPercentage) || 0 : 0,
      taxMode,
      deliveryFee: Number(deliveryFee) || 0,
    });
    const localSubtotal = localTotals.subtotal;
    const localCalculatedDiscount = localTotals.discount;
    const localNetDiscounted = localTotals.taxableAmount;
    const localTaxableAmount = localTotals.taxableAmount;
    const localGstAmount = localTotals.gstAmount;
    const localGrandTotal = localTotals.grandTotal;

    // Validate totals against PostgreSQL numeric(10,2) overflow limit (99,999,999.99)
    const MAX_LIMIT = 99999999.99;
    if (
      localSubtotal > MAX_LIMIT ||
      localGrandTotal > MAX_LIMIT ||
      cashReceived > MAX_LIMIT ||
      deliveryFee > MAX_LIMIT
    ) {
      alert(
        "The order totals exceed the maximum allowable system limit of ₹99,999,999.99. Please adjust the item prices, delivery fee, or cash received.",
      );
      return null;
    }

    // Validate individual item prices
    const hasTooExpensiveItem = itemsToSave.some(
      (i) => i.price > MAX_LIMIT || i.price * i.qty > MAX_LIMIT,
    );
    if (hasTooExpensiveItem) {
      alert(
        "One or more item prices exceed the maximum system limit of ₹99,999,999.99. Please correct the item prices.",
      );
      return null;
    }

    const currentTimeStr = new Date().toTimeString().split(" ")[0];
    let orderTimestamp = new Date().toISOString();
    if (customOrderDate) {
      const parsedDate = new Date(`${customOrderDate}T${currentTimeStr}`);
      if (!isNaN(parsedDate.getTime())) {
        orderTimestamp = parsedDate.toISOString();
      }
    }

    // Resolve the amount tendered and the split breakdown per payment mode.
    let receivedAmount = cashReceived;
    let splitCashVal = 0;
    let splitGpayVal = 0;
    if (paymentMode === "SPLIT") {
      splitCashVal = Number(splitCash) || 0;
      splitGpayVal = Number(splitGpay) || 0;
      receivedAmount = splitCashVal + splitGpayVal;
    } else if (paymentMode === "GPAY") {
      // GPay is an exact digital transfer — no change to return.
      receivedAmount = cashReceived > 0 ? cashReceived : localGrandTotal;
    } else if (paymentMode === "CREDIT") {
      // Credit is unpaid sale pending settlement
      if (!customerPhone || !customerPhone.trim()) {
        alert("A customer mobile number is required to issue a credit sale.");
        return null;
      }
      if (!creditDueDate || !creditDueDate.trim()) {
        alert("Please select a payment due date for this credit sale.");
        return null;
      }
      receivedAmount = 0;
    }

    setIsSubmittingOrder(true);

    try {
      if (customerPhone.length === 10 && customerBirthday) {
        void saveCustomerBirthday({ phone: customerPhone, name: customerName, birthDate: customerBirthday });
      }
      const { orderId: newOrderId, id: dbUuid } = await submitOrder({
        orderId: `${isWholesale ? "WS" : "INV"}-${new Date().getFullYear()}-${Math.random().toString(36).substr(2, 5).toUpperCase()}`,
        saleChannel,
        partyGstNo: partyGstNo.trim() || null,
        customerName: customerName || "Guest",
        customerPhone: customerPhone,
        customerAddress: customerAddress || null,
        source: isOnline ? "ONLINE" : "OFFLINE",
        isGst: applyGST,
        billDate: orderTimestamp,
        items: itemsToSave.map((i) => ({
          id: i.id,
          product_id: i.product_id || null,
          name: i.name,
          desc: i.desc,
          price: i.price,
          qty: i.qty,
        })),
        discountType: discountType === "percent" ? "PERCENT" : "FIXED",
        discountValue: discountValue,
        discountAmount: localCalculatedDiscount,
        gstPercentage: applyGST ? gstPercentage : 0,
        gstAmount: localGstAmount,
        deliveryFee: deliveryFee,
        grandTotal: localGrandTotal,
        cashReceived: receivedAmount,
        splitCash: splitCashVal,
        splitGpay: splitGpayVal,
        paymentMode: paymentMode,
        creditDueDate: paymentMode === "CREDIT" ? (creditDueDate || null) : null,
        upiVia: paymentMode === "GPAY" ? upiVia : null,
        couponCode: appliedCoupon?.code || null,
        taxMode,
        manualDiscountAmount: localTotals.manualDiscount,
        couponDiscountAmount: localTotals.couponDiscount,
      });

      // Construct mappedOrder directly in memory to respond with ZERO blocking delay
      const mappedOrder: any = normalizeOrder({
        id: dbUuid || newOrderId,
        invoice_no: newOrderId,
        invoiceNo: newOrderId,
        customerName: customerName.trim() || "Guest",
        customer_name: customerName.trim() || "Guest",
        customerPhone: customerPhone,
        customer_phone: customerPhone,
        phone: customerPhone,
        customerAddress: customerAddress.trim() || null,
        customer_address: customerAddress.trim() || null,
        upi_via: paymentMode === "GPAY" ? upiVia : null,
        sale_channel: saleChannel,
        party_gst_no: partyGstNo.trim() || null,
        source: isOnline ? "ONLINE" : "OFFLINE",
        isGst: Boolean(applyGST),
        items: itemsToSave.map((i, idx) => ({
          id: `oi-${newOrderId}-${idx}`,
          name: i.name,
          snapshot_name: i.name,
          desc: i.name === "Custom Item" ? "Custom" : (i.desc || ""),
          price: Number(i.price) || 0,
          snapshot_price: Number(i.price) || 0,
          qty: Number(i.qty) || 0,
          quantity: Number(i.qty) || 0,
        })),
        subtotal: Number(localSubtotal) || 0,
        discount: Number(localCalculatedDiscount) || 0,
        discount_amount: Number(localCalculatedDiscount) || 0,
        manualDiscount: localTotals.manualDiscount,
        couponDiscount: localTotals.couponDiscount,
        tax_mode: taxMode,
        split_cash: splitCashVal,
        split_gpay: splitGpayVal,
        discountType: discountType === "percent" ? "PERCENT" : "FIXED",
        discountValue: discountValue ? Number(discountValue) : undefined,
        gstPercentage: applyGST ? Number(gstPercentage) : 0,
        gst_percentage: applyGST ? Number(gstPercentage) : 0,
        gstAmount: Number(localGstAmount) || 0,
        gst_amount: Number(localGstAmount) || 0,
        deliveryFee: Number(deliveryFee) || 0,
        delivery_fee: Number(deliveryFee) || 0,
        grandTotal: Number(localGrandTotal) || 0,
        grand_total: Number(localGrandTotal) || 0,
        total: Number(localGrandTotal) || 0,
        cashReceived: Number(receivedAmount) || 0,
        cash_received: Number(receivedAmount) || 0,
        amount_paid: paymentMode === "CREDIT" ? 0 : Number(localGrandTotal) || 0,
        balance_due: paymentMode === "CREDIT" ? Number(localGrandTotal) || 0 : 0,
        splitCash: splitCashVal,
        splitGpay: splitGpayVal,
        paymentMode: paymentMode,
        payment_mode: paymentMode,
        payment_method: paymentMode === "CREDIT" ? "CREDIT" : paymentMode,
        is_credit: paymentMode === "CREDIT",
        credit_status: paymentMode === "CREDIT" ? "outstanding" : null,
        credit_due_date: paymentMode === "CREDIT" ? (creditDueDate || null) : null,
        due_date: paymentMode === "CREDIT" ? (creditDueDate || null) : null,
        date: orderTimestamp,
        bill_date: orderTimestamp,
        createdAt: new Date().toISOString(),
        created_at: new Date().toISOString(),
        status: (paymentMode === "CREDIT" ? ORDER_STATUS.PENDING : ORDER_STATUS.COMPLETED) as any,
      });

      // Instantly update orders history and open the completed receipt banner
      setOrders((prev) => [mappedOrder, ...prev]);
      // Show the Bill Generated popup only; its View button opens the invoice preview.
      setCompletedBillData(mappedOrder as any);

      // Non-blocking sync with backend database in the background
      fetchProducts()
        .then((data) => setCatalog(data.map(productToCatalogItem)))
        .catch((err) => console.error("Background sync error:", err));

      // Reset Form immediately
      setCustomerName("");
      setCustomerPhone("");
      setCustomerAddress("");
      setPartyGstNo("");
      setCustomerBirthday("");
      setUpiVia("Counter QR");
      setCreditDueDate("");
      setCustomOrderDate(new Date().toISOString().split("T")[0]);
      setItems([{ id: "1", name: "", desc: "", price: 0, qty: 1 }]);
      setDiscountValue(0);
      setDeliveryFee(0);
      setCashReceived(0);
      setSplitCash(0);
      setSplitGpay(0);
      setPaymentMode("CASH");
      setApplyGST(shopPrefs.gstDefault);
      setTaxMode(shopPrefs.taxMode);
      setGstPercentage(shopPrefs.gstRate);

      return mappedOrder;
    } catch (err: any) {
      console.error("Failed to complete sale:", err);
      alert("An error occurred while saving the sale. Please try again.");
      return null;
    } finally {
      setIsSubmittingOrder(false);
    }
  };

  // Completes the sale first, then shares the saved bill over WhatsApp.
  const handleCompleteAndSendWhatsApp = async () => {
    if (!customerPhone || customerPhone.length !== 10) {
      alert(
        "Please enter a valid 10-digit mobile contact number to send bill via WhatsApp.",
      );
      return;
    }

    // Pre-open blank tab on desktop to prevent popup blocker from blocking WhatsApp after async await
    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
    let popupWindow: Window | null = null;
    if (!isMobile) {
      popupWindow = window.open("about:blank", "_blank");
    }

    try {
      const order = await completeSale();
      if (order) {
        resendWhatsApp(order, popupWindow);
      } else if (popupWindow) {
        popupWindow.close();
      }
    } catch (err) {
      if (popupWindow) popupWindow.close();
      console.error(err);
    }
  };

  const resendWhatsApp = (
    order: CompletedOrder,
    existingWindow?: Window | null,
  ) => {
    if (!order.customerPhone || order.customerPhone.length < 10) {
      alert("Invalid customer phone number for this order.");
      if (existingWindow) existingWindow.close();
      return;
    }
    const orderTotals = calculateBillTotals(order);
    const domain = window.location.origin;
    const invoiceUrl = `${domain}/invoice/${order.id}`;
    const shopEmoji = String.fromCodePoint(0x2728);
    const checkEmoji = String.fromCodePoint(0x2705);
    const moneyEmoji = String.fromCodePoint(0x1f4b0);
    const receiptEmoji = String.fromCodePoint(0x1f4e6);
    let message = `${shopEmoji} *${BRAND_EN.toUpperCase()}* ${shopEmoji}\n\n`;
    message += `${checkEmoji} Here are your ${orderTotals.isGst ? "GST invoice" : "bill"} details!\n\n`;

    message += `Subtotal: ₹${orderTotals.subtotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}\n`;
    if (orderTotals.discount > 0) {
      message += `Discount Applied: -₹${orderTotals.discount.toLocaleString(undefined, { minimumFractionDigits: 2 })}\n`;
    }

    if (orderTotals.isGst && orderTotals.gstAmount > 0) {
      message += `Taxable Amount: ₹${orderTotals.taxableAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}\n`;
      const gstExcl = orderTotals.taxMode === "exclusive";
      message += `GST @ ${orderTotals.gstPercent}% (${gstExcl ? "added" : "included"}): ${gstExcl ? "+" : ""}₹${orderTotals.gstAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}\n`;
      message += `CGST ${orderTotals.gstPercent / 2}%: ₹${orderTotals.cgst.toLocaleString(undefined, { minimumFractionDigits: 2 })}  |  SGST ${orderTotals.gstPercent / 2}%: ₹${orderTotals.sgst.toLocaleString(undefined, { minimumFractionDigits: 2 })}\n`;
    }

    if (orderTotals.deliveryFee > 0) {
      message += `Delivery Fee: ₹${orderTotals.deliveryFee.toLocaleString(undefined, { minimumFractionDigits: 2 })}\n`;
    }

    message += `\n${moneyEmoji} *Total Amount: ₹${orderTotals.grandTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}*\n`;
    message += `Payment: ${paymentModeLabel(order)}${paymentModeLabel(order) === "SPLIT" ? ` (Cash ₹${(order.splitCash || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })} + GPay ₹${(order.splitGpay || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })})` : ""}\n\n`;
    message += `${receiptEmoji} View and download your detailed digital receipt here:\n${invoiceUrl}`;
    const encodedMessage = encodeURIComponent(message);
    const cleanPhone = order.customerPhone.replace(/\D/g, "").slice(-10);
    const whatsappUrl = `https://api.whatsapp.com/send?phone=91${cleanPhone}&text=${encodedMessage}`;
    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
    if (existingWindow && !isMobile) {
      existingWindow.location.href = whatsappUrl;
    } else if (isMobile) {
      window.location.href = whatsappUrl;
    } else {
      window.open(whatsappUrl, "_blank");
    }
  };

  // Opens the Print Settings Modal for advance receipts
  const printAdvanceReceipt = (advId: string) => {
    setPrintModalData({ id: advId, type: "advance" });
  };

  // Shares the advance-order receipt link over WhatsApp.
  const shareAdvanceReceiptWhatsApp = (receipt: {
    id: string;
    customerName: string;
    customerPhone: string;
    total: number;
    deposit: number;
    balance: number;
  }) => {
    if (typeof window === "undefined") return;
    const domain = window.location.origin;
    const receiptUrl = `${domain}/advance/${receipt.id}`;
    const fmt = (n: number) =>
      n.toLocaleString(undefined, { minimumFractionDigits: 2 });
    const shopEmoji = String.fromCodePoint(0x2728);
    const receiptEmoji = String.fromCodePoint(0x1f4e6);
    let message = `${shopEmoji} *${BRAND_EN.toUpperCase()}* ${shopEmoji}\n\n`;
    message += `Advance order confirmed!\n\n`;
    message += `Order Total: ₹${fmt(receipt.total)}\n`;
    message += `Deposit Paid: ₹${fmt(receipt.deposit)}\n`;
    {
      const rm = String((receipt as any).paymentMode || "CASH").toUpperCase();
      message += `Deposit via: ${rm === "SPLIT" ? `Split (Cash ₹${fmt(Number((receipt as any).splitCash) || 0)} + GPay ₹${fmt(Number((receipt as any).splitGpay) || 0)})` : rm === "GPAY" ? "GPay" : "Cash"}\n`;
    }
    message += `Balance Due: ₹${fmt(receipt.balance)}\n\n`;
    message += `${receiptEmoji} View your advance receipt here:\n${receiptUrl}`;
    const encoded = encodeURIComponent(message);
    const cleanPhone = (receipt.customerPhone || "").replace(/\D/g, "").slice(-10);
    const url = cleanPhone
      ? `https://api.whatsapp.com/send?phone=91${cleanPhone}&text=${encoded}`
      : `https://api.whatsapp.com/send?text=${encoded}`;
    window.open(url, "_blank");
  };

  const handleDeleteOrder = async (orderId: string) => {
    if (
      !window.confirm(
        "Are you sure you want to delete this invoice? This action cannot be undone.",
      )
    )
      return;
    try {
      await removeOrder(orderId);
    } catch (err: any) {
      console.error("Failed to delete order:", err);
      alert(`Failed to delete invoice: ${err?.message || "database rejected the delete"}`);
      return;
    }
    setOrders((prev) => prev.filter((o) => o.id !== orderId));
    if (selectedOrder?.id === orderId) setSelectedOrder(null);
    if (completedBillData?.id === orderId) setCompletedBillData(null);
    if (activeInvoiceId === orderId) setActiveInvoiceId(null);
  };

  // ── Expense tracker: handlers ──────────────────────────────────────
  const handleAddExpense = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isSavingExpenseRef.current || isSavingExpense) return;

    const amountNum =
      typeof expAmount === "number" ? expAmount : parseFloat(String(expAmount));
    const category =
      (expCategory === "__custom__" ? expCustomCategory : expCategory).trim() ||
      "General";

    if (!expTitle.trim()) {
      toast.error("Please enter what the expense was for.");
      return;
    }
    if (!amountNum || amountNum <= 0 || isNaN(amountNum)) {
      toast.error("Please enter a valid amount greater than 0.");
      return;
    }
    if (!expDate) {
      toast.error("Please select a date for the expense.");
      return;
    }

    isSavingExpenseRef.current = true;
    setIsSavingExpense(true);
    try {
      const created = await createExpense({
        id: expenseClientId,
        title: expTitle.trim(),
        category,
        amount: Number(amountNum.toFixed(2)),
        payment_mode: expPaymentMode,
        notes: expNotes.trim() || null,
        expense_date: expDate,
        sale_channel: saleChannel,
      });

      const formattedCreated: Expense = {
        ...created,
        sale_channel: created.sale_channel ?? saleChannel,
        amount: Number(created.amount) || 0,
      };

      setExpenses((prev) => {
        const exists = prev.some((r) => r.id === formattedCreated.id);
        if (exists) {
          return prev.map((r) =>
            r.id === formattedCreated.id ? formattedCreated : r,
          );
        }
        return [formattedCreated, ...prev];
      });

      toast.success("Expense added successfully");

      // Reset form and generate fresh idempotency client ID
      setExpTitle("");
      setExpAmount("");
      setExpNotes("");
      setExpenseClientId(
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `exp-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      );
      if (expCategory === "__custom__") {
        setExpCategory(category);
        setExpCustomCategory("");
      }
    } catch (err: any) {
      console.error("Error adding expense:", err);
      toast.error(err?.message || "Could not save the expense. Please try again.");
    } finally {
      isSavingExpenseRef.current = false;
      setIsSavingExpense(false);
    }
  };

  const openEditExpenseModal = (expense: Expense) => {
    setEditingExpense(expense);
    setEditTitle(expense.title || "");
    const isPreset = allExpenseCategories.includes(expense.category);
    if (isPreset) {
      setEditCategory(expense.category);
      setEditCustomCategory("");
    } else {
      setEditCategory("__custom__");
      setEditCustomCategory(expense.category || "");
    }
    setEditAmount(expense.amount);
    setEditPaymentMode(expense.payment_mode || "CASH");
    setEditNotes(expense.notes || "");
    setEditDate(expense.expense_date || new Date().toISOString().split("T")[0]);
  };

  const handleSaveEditExpense = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isSavingEditExpenseRef.current || isSavingEditExpense) return;
    if (!editingExpense || !editingExpense.id) {
      toast.error("Expense record has no valid id");
      return;
    }

    const amountNum =
      typeof editAmount === "number" ? editAmount : parseFloat(String(editAmount));
    const category =
      (editCategory === "__custom__" ? editCustomCategory : editCategory).trim() ||
      "General";

    if (!editTitle.trim()) {
      toast.error("Please enter expense name / description.");
      return;
    }
    if (!amountNum || amountNum <= 0 || isNaN(amountNum)) {
      toast.error("Please enter a valid amount greater than 0.");
      return;
    }
    if (!editDate) {
      toast.error("Please select a date for the expense.");
      return;
    }

    isSavingEditExpenseRef.current = true;
    setIsSavingEditExpense(true);
    try {
      const updated = await editExpense(editingExpense.id, {
        title: editTitle.trim(),
        category,
        amount: Number(amountNum.toFixed(2)),
        payment_mode: editPaymentMode,
        notes: editNotes.trim() || null,
        expense_date: editDate,
      });

      if (!updated) {
        throw new Error("Update affected 0 rows (check database policies)");
      }

      const formattedUpdated: Expense = {
        ...updated,
        amount: Number(updated.amount) || 0,
      };

      setExpenses((prev) =>
        prev.map((r) =>
          r.id === formattedUpdated.id ? formattedUpdated : r,
        ),
      );

      toast.success("Expense updated successfully");
      setEditingExpense(null);
    } catch (err: any) {
      console.error("Error updating expense:", err);
      toast.error(err?.message || "Could not update the expense.");
    } finally {
      isSavingEditExpenseRef.current = false;
      setIsSavingEditExpense(false);
    }
  };

  const handleDeleteExpense = async (id: string) => {
    if (!window.confirm("Delete this expense? This cannot be undone.")) return;
    try {
      await removeExpense(id);
      setExpenses((prev) => prev.filter((e) => e.id !== id));
      toast.success("Expense deleted");
    } catch (err: any) {
      console.error("Error deleting expense:", err);
      toast.error(err?.message || "Could not delete the expense.");
    }
  };

  useEffect(() => {
    void loadExpenseCategories().then((list) => setExpenseCategoryList(list));
  }, []);

  // Every category in the list, plus any category an existing expense still uses (nothing is ever hidden)
  const allExpenseCategories = React.useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    [...expenseCategoryList, ...expenses.map((e) => e.category)].forEach((c) => {
      const name = String(c || "").trim();
      if (name && !seen.has(name.toLowerCase())) {
        seen.add(name.toLowerCase());
        out.push(name);
      }
    });
    return out;
  }, [expenseCategoryList, expenses]);

  const categoryUsage = React.useMemo(() => {
    const m: Record<string, { count: number; total: number }> = {};
    expenses.forEach((e) => {
      const k = e.category;
      m[k] = m[k] || { count: 0, total: 0 };
      m[k].count += 1;
      m[k].total += Number(e.amount) || 0;
    });
    return m;
  }, [expenses]);

  // Add / rename / delete categories in the database, then reload so every screen shows the result.
  const applyCategoryChanges = async (ch: CategoryChanges) => {
    setSavingCategories(true);
    try {
      await saveCategoryChanges({ adds: ch.adds, renames: ch.renames, deletes: ch.deletes, moves: ch.moves });
      const [list, fresh] = await Promise.all([loadExpenseCategories(), fetchExpenses()]);
      setExpenseCategoryList(list);
      setExpenses(fresh.map((e) => ({ ...e, amount: Number(e.amount) || 0 })));
      const gone = (c: string) => ch.deletes.includes(c) || ch.renames[c] !== undefined;
      if (expenseCategoryFilter !== "ALL" && gone(expenseCategoryFilter)) setExpenseCategoryFilter("ALL");
      if (!list.includes(expCategory) && expCategory !== "__custom__") setExpCategory(list[0] || "Miscellaneous");
      setShowCategoryManager(false);
      toast.success("Categories updated");
    } catch (err: any) {
      toast.error(err?.message || "Could not update categories");
    } finally {
      setSavingCategories(false);
    }
  };

  // Expenses filtered for the Expenses tab (period + category + search)
  const expenseStats = React.useMemo(() => {
    const filtered = expenses.filter((e) => {
      if (
        !isDateInPeriod(
          e.expense_date,
          expensePeriod,
          expenseStartDate,
          expenseEndDate,
        )
      )
        return false;
      if (expenseCategoryFilter !== "ALL" && e.category !== expenseCategoryFilter)
        return false;
      if (expenseSearch) {
        const q = expenseSearch.toLowerCase();
        if (
          !e.title.toLowerCase().includes(q) &&
          !e.category.toLowerCase().includes(q) &&
          !(e.notes || "").toLowerCase().includes(q)
        )
          return false;
      }
      return true;
    });
    const sortedFiltered = [...filtered].sort((a, b) => {
      let comparison = 0;
      if (expenseSortField === "date") {
        comparison =
          new Date(a.expense_date).getTime() - new Date(b.expense_date).getTime();
      } else if (expenseSortField === "title") {
        comparison = (a.title || "").localeCompare(b.title || "");
      } else if (expenseSortField === "category") {
        comparison = (a.category || "").localeCompare(b.category || "");
      } else if (expenseSortField === "payment_mode") {
        comparison = (a.payment_mode || "").localeCompare(b.payment_mode || "");
      } else if (expenseSortField === "amount") {
        comparison = a.amount - b.amount;
      }
      return expenseSortOrder === "asc" ? comparison : -comparison;
    });

    const total = filtered.reduce((acc, e) => acc + e.amount, 0);
    const byCategory: Record<string, number> = {};
    filtered.forEach((e) => {
      byCategory[e.category] = (byCategory[e.category] || 0) + e.amount;
    });
    const categoryBreakdown = Object.entries(byCategory)
      .map(([category, amount]) => ({ category, amount }))
      .sort((a, b) => b.amount - a.amount);
    const topCategory = categoryBreakdown[0]?.category || "None";
    const allCategories = Array.from(
      new Set([...expenseCategoryList, ...expenses.map((e) => e.category)]),
    ).sort((a, b) => a.localeCompare(b));
    return {
      filtered: sortedFiltered,
      total,
      categoryBreakdown,
      topCategory,
      count: filtered.length,
      allCategories,
    };
  }, [
    expenses,
    expensePeriod,
    expenseStartDate,
    expenseEndDate,
    expenseCategoryFilter,
    expenseSearch,
    expenseSortField,
    expenseSortOrder,
    expenseCategoryList,
  ]);

  // Download the expenses currently shown (period + category + search + sort) as .xlsx.
  const exportExpensesExcel = () => {
    const list = expenseStats.filtered;
    if (list.length === 0) {
      alert("No expenses to export for the selected filters.");
      return;
    }
    const fmt = (d: string) =>
      d ? new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "";
    const rows: XlsxCell[][] = list.map((e, i) => [
      i + 1,
      fmt(e.expense_date),
      e.title,
      e.category,
      e.payment_mode,
      Number(e.amount) || 0,
      e.notes || "",
    ]);
    rows.push(["", "", "TOTAL", "", "", Math.round(expenseStats.total * 100) / 100, ""]);
    rows.push([]);
    rows.push(["", "", "Category summary", "", "", "", ""]);
    expenseStats.categoryBreakdown.forEach((c) =>
      rows.push(["", "", c.category, "", "", Math.round(c.amount * 100) / 100, ""]),
    );
    const modeTotals: Record<string, number> = {};
    list.forEach((e) => {
      const m = String(e.payment_mode || "OTHER").toUpperCase();
      modeTotals[m] = (modeTotals[m] || 0) + (Number(e.amount) || 0);
    });
    rows.push([]);
    rows.push(["", "", "Payment mode summary", "", "", "", ""]);
    Object.entries(modeTotals).forEach(([m, amt]) => rows.push(["", "", m, "", "", Math.round(amt * 100) / 100, ""]));

    const blob = buildXlsx({
      sheetName: "Expenses",
      headers: ["#", "Date", "Title", "Category", "Payment Mode", "Amount (₹)", "Notes"],
      rows,
      widths: [6, 14, 30, 18, 14, 14, 40],
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `expenses-${expensePeriod}-${new Date().toISOString().slice(0, 10)}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Total expenses within the CURRENT analytics window (drives Net Profit on the dashboard)
  const analyticsExpensesTotal = React.useMemo(() => {
    return expenses
      .filter((e) =>
        isDateInPeriod(
          e.expense_date,
          analyticsPeriod,
          analyticsStartDate,
          analyticsEndDate,
        ),
      )
      .reduce((acc, e) => acc + e.amount, 0);
  }, [expenses, analyticsPeriod, analyticsStartDate, analyticsEndDate]);

  // Real-time analytics derived from orders with period filtering
  const {
    analyticsFilteredOrders,
    totalOrdersCount,
    totalRevenueAmount,
    gstRevenue,
    nonGstRevenue,
    gstOrdersCount,
    nonGstOrdersCount,
    avgOrderValue,
    onlineOrders,
    offlineOrders,
    onlineRevenue,
    offlineRevenue,
    payTotals,
    topItems,
    currentWeekNumber,
    weekRevenue,
    maxWeekRevenue,
    monthRevenue,
    maxMonthRevenue,
    totalYearRevenue,
    avgMonthRevenue,
    todayOrders,
    todayRevenue,
    todayOrdersCount,
    todayOnlineOrdersCount,
    todayOfflineOrdersCount,
    todayOnlineRevenue,
    todayOfflineRevenue,
    todayItemsSold,
    todayTopItems,
    monthlyRevenue,
    totalItemsSold,
    topCategory,
    topProduct,
    dayNames,
    monthNames,
    itemSales,
    now,
  } = React.useMemo(() => {
    const now = new Date();

    // GST dashboard scope: "all" bills, GST invoices only, or non-GST bills only.
    const passesGst = (o: CompletedOrder) =>
      analyticsGstFilter === "all" ||
      (analyticsGstFilter === "gst" ? o.isGst : !o.isGst);

    const passesPeriod = (dateStr: string): boolean => {
    const orderDate = new Date(dateStr);
    if (analyticsPeriod === "today") {
      return (
        orderDate.getDate() === now.getDate() &&
        orderDate.getMonth() === now.getMonth() &&
        orderDate.getFullYear() === now.getFullYear()
      );
    }
    if (analyticsPeriod === "week") {
      const startOfWeek = new Date(now);
      const dayOfWeek = startOfWeek.getDay();
      const distToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
      startOfWeek.setDate(startOfWeek.getDate() + distToMonday); // Monday start of week
      startOfWeek.setHours(0, 0, 0, 0);
      return orderDate >= startOfWeek;
    }
    if (analyticsPeriod === "month") {
      return (
        orderDate.getMonth() === now.getMonth() &&
        orderDate.getFullYear() === now.getFullYear()
      );
    }
    if (analyticsPeriod === "year") {
      return orderDate.getFullYear() === now.getFullYear();
    }
    if (analyticsPeriod === "custom") {
      const orderTime = orderDate.getTime();
      const start = analyticsStartDate ? new Date(analyticsStartDate) : null;
      if (start) start.setHours(0, 0, 0, 0);
      const end = analyticsEndDate ? new Date(analyticsEndDate) : null;
      if (end) end.setHours(23, 59, 59, 999);

      if (start && end) {
        return orderTime >= start.getTime() && orderTime <= end.getTime();
      } else if (start) {
        return orderTime >= start.getTime();
      } else if (end) {
        return orderTime <= end.getTime();
      }
      return true;
    }
    return true; // "all"
    };

    const analyticsFilteredOrders = dedupeAdvance(orders.filter((o) => {
      // Realized revenue and sales volume must only recognize finalized sales
      if (o.is_advance === true && o.status.toUpperCase() !== "COMPLETED") {
        return false;
      }
      const isCredit = Boolean(
        (o as any).is_credit ||
        String(o.payment_mode || (o as any).payment_method || o.paymentMode || "").toUpperCase() === "CREDIT" ||
        (o as any).credit_status
      );
      if (isCredit) {
        const isSettled = String(o.status || "").toUpperCase() === "COMPLETED" || (o as any).credit_status === "paid";
        if (!isSettled) return false;
      }
      if (String(o.status || "").toUpperCase() !== "COMPLETED") {
        return false;
      }
      if (!passesGst(o)) return false;
      if (
        analyticsSearchPhone &&
        !o.customerPhone.includes(analyticsSearchPhone)
      ) {
        return false;
      }
      return passesPeriod(o.date);
    }), orders);

    const totalOrdersCount = analyticsFilteredOrders.length;
    const totalRevenueAmount = analyticsFilteredOrders.reduce(
      (acc, o) => acc + o.grandTotal,
      0,
    );
    const avgOrderValue =
      totalOrdersCount > 0 ? totalRevenueAmount / totalOrdersCount : 0;

    const gstOrders = analyticsFilteredOrders.filter((o) => o.isGst);
    const nonGstOrders = analyticsFilteredOrders.filter((o) => !o.isGst);
    const gstRevenue = gstOrders.reduce((acc, o) => acc + o.grandTotal, 0);
    const nonGstRevenue = nonGstOrders.reduce(
      (acc, o) => acc + o.grandTotal,
      0,
    );
    const gstOrdersCount = gstOrders.length;
    const nonGstOrdersCount = nonGstOrders.length;

    // Split channels
    const onlineOrders = analyticsFilteredOrders.filter(
      (o) => o.source === "ONLINE",
    ).length;
    const offlineOrders = analyticsFilteredOrders.filter(
      (o) => o.source === "OFFLINE",
    ).length;

    // Split revenues
    const onlineRevenue = analyticsFilteredOrders
      .filter((o) => o.source === "ONLINE")
      .reduce((acc, o) => acc + o.grandTotal, 0);
    const offlineRevenue = analyticsFilteredOrders
      .filter((o) => o.source === "OFFLINE")
      .reduce((acc, o) => acc + o.grandTotal, 0);

    // Money received per payment mode. Split bills are divided between Cash and GPay, credit
    // counts once it is paid, and advance deposits count while the advance is still open.
    const cashflowScope = (o: any) =>
      passesGst({ isGst: Boolean(o.isGst ?? o.is_gst) } as CompletedOrder) &&
      (!analyticsSearchPhone || String(o.customerPhone ?? o.customer_phone ?? "").includes(analyticsSearchPhone));
    const openAdvances = advanceOrders
      .filter((a: any) => {
        const st = String(a.status || "").toUpperCase();
        return st !== "COMPLETED" && st !== "CANCELLED" && String(a.id || "").toUpperCase().startsWith("DEP-");
      })
      .map((a: any) => ({
        ...a,
        is_advance: true,
        invoice_no: a.id,
        isGst: Boolean(a.is_gst),
        customerPhone: a.customer_phone,
        amount_paid: a.deposit_amount ?? a.amount_paid,
        total: a.total_amount ?? a.grand_total ?? a.total,
      }));
    const payTotals = summarizeCashflow(
      dedupeAdvance(
        [
          ...orders.filter(
            (o: any) =>
              !(String(o.status || "").toUpperCase() !== "COMPLETED" && (o.is_advance === true || o.order_type === "ADVANCE")),
          ),
          ...openAdvances,
        ].filter((o: any) => cashflowScope(o) && passesPeriod(o.date ?? o.created_at)),
        orders,
      ),
    );

    // Top items by revenue in analyticsFilteredOrders
    const itemSales: Record<
      string,
      { name: string; revenue: number; qty: number }
    > = {};
    analyticsFilteredOrders.forEach((order) => {
      order.items.forEach((item) => {
        if (!item.name || item.name.startsWith("GST (")) return;
        if (!itemSales[item.name])
          itemSales[item.name] = { name: item.name, revenue: 0, qty: 0 };
        itemSales[item.name].revenue += item.price * item.qty;
        itemSales[item.name].qty += item.qty;
      });
    });
    const topItems = Object.values(itemSales)
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 5);

    // Helper to get ISO week number of the year
    const getWeekOfYear = (d: Date) => {
      const target = new Date(d.valueOf());
      const dayNr = (d.getDay() + 6) % 7; // Monday = 0, Sunday = 6
      target.setDate(target.getDate() - dayNr + 3); // Nearest Thursday
      const firstThursday = target.valueOf();
      target.setMonth(0, 1);
      if (target.getDay() !== 4) {
        target.setMonth(0, 1 + ((4 - target.getDay() + 7) % 7));
      }
      return 1 + Math.ceil((firstThursday - target.valueOf()) / 604800000);
    };
    const currentWeekNumber = getWeekOfYear(now);

    // Trend charts count realized sales only: completed bills (so unpaid credit is excluded until
    // it is paid) with a completed advance's duplicate row removed.
    const realizedOrders = dedupeAdvance(
      orders.filter((o) => String(o.status || "").toUpperCase() === "COMPLETED"),
      orders,
    );

    // Revenue per day of current week (Mon–Sun) - CONSTANT (independent of analyticsPeriod filters)
    const dayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    const weekRevenue = [0, 0, 0, 0, 0, 0, 0];

    // Find Monday to Sunday of current calendar week
    const currentDayOfWeek = now.getDay();
    const distToMon = currentDayOfWeek === 0 ? -6 : 1 - currentDayOfWeek;
    const mondayOfThisWeek = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + distToMon,
    );
    mondayOfThisWeek.setHours(0, 0, 0, 0);

    const sundayOfThisWeek = new Date(mondayOfThisWeek);
    sundayOfThisWeek.setDate(mondayOfThisWeek.getDate() + 6);
    sundayOfThisWeek.setHours(23, 59, 59, 999);

    realizedOrders.forEach((order) => {
      if (!passesGst(order)) return;
      if (analyticsSearchPhone) {
        const q = analyticsSearchPhone.toLowerCase();
        const matchPhone = order.customerPhone.includes(q);
        const matchInvoice = order.id.toLowerCase().includes(q);
        if (!matchPhone && !matchInvoice) {
          return;
        }
      }
      const orderDate = new Date(order.date);
      const orderTime = orderDate.getTime();
      if (
        orderTime >= mondayOfThisWeek.getTime() &&
        orderTime <= sundayOfThisWeek.getTime()
      ) {
        const day = (orderDate.getDay() + 6) % 7;
        weekRevenue[day] += order.grandTotal;
      }
    });
    const maxWeekRevenue = Math.max(...weekRevenue, 1);

    // Revenue per month of current year - CONSTANT (independent of analyticsPeriod filters)
    const monthNames = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ];
    const monthRevenue = Array(12).fill(0);
    realizedOrders.forEach((order) => {
      if (!passesGst(order)) return;
      if (analyticsSearchPhone) {
        const q = analyticsSearchPhone.toLowerCase();
        const matchPhone = order.customerPhone.includes(q);
        const matchInvoice = order.id.toLowerCase().includes(q);
        if (!matchPhone && !matchInvoice) {
          return;
        }
      }
      const d = new Date(order.date);
      if (d.getFullYear() === now.getFullYear()) {
        monthRevenue[d.getMonth()] += order.grandTotal;
      }
    });
    const maxMonthRevenue = Math.max(...monthRevenue, 1);
    const totalYearRevenue = monthRevenue.reduce((a, b) => a + b, 0);
    const avgMonthRevenue = totalYearRevenue / 12;

    // New Detailed KPI Computations based on analyticsFilteredOrders
    const todayOrders = orders.filter((o) => {
      if (!passesGst(o)) return false;
      if (analyticsSearchPhone) {
        const q = analyticsSearchPhone.toLowerCase();
        const matchPhone = o.customerPhone.includes(q);
        const matchInvoice = o.id.toLowerCase().includes(q);
        if (!matchPhone && !matchInvoice) {
          return false;
        }
      }
      const d = new Date(o.date);
      return (
        d.getDate() === now.getDate() &&
        d.getMonth() === now.getMonth() &&
        d.getFullYear() === now.getFullYear()
      );
    });

    const todayRevenue = todayOrders.reduce((acc, o) => acc + o.grandTotal, 0);

    const todayOrdersCount = todayOrders.length;
    const todayOnlineOrdersCount = todayOrders.filter(
      (o) => o.source === "ONLINE",
    ).length;
    const todayOfflineOrdersCount = todayOrders.filter(
      (o) => o.source === "OFFLINE",
    ).length;

    const todayOnlineRevenue = todayOrders
      .filter((o) => o.source === "ONLINE")
      .reduce((acc, o) => acc + o.grandTotal, 0);
    const todayOfflineRevenue = todayOrders
      .filter((o) => o.source === "OFFLINE")
      .reduce((acc, o) => acc + o.grandTotal, 0);

    const todayItemsSold = todayOrders.reduce(
      (acc, o) =>
        acc +
        o.items.reduce((sum, item) => {
          const isGST = item.name && item.name.startsWith("GST (");
          return sum + (isGST ? 0 : item.qty);
        }, 0),
      0,
    );

    // Today's top items
    const todayItemSales: Record<
      string,
      { name: string; revenue: number; qty: number }
    > = {};
    todayOrders.forEach((order) => {
      order.items.forEach((item) => {
        if (!item.name || item.name.startsWith("GST (")) return;
        if (!todayItemSales[item.name])
          todayItemSales[item.name] = { name: item.name, revenue: 0, qty: 0 };
        todayItemSales[item.name].revenue += item.price * item.qty;
        todayItemSales[item.name].qty += item.qty;
      });
    });
    const todayTopItems = Object.values(todayItemSales)
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 5);

    const monthlyRevenue = orders
      .filter((o) => {
        if (!passesGst(o)) return false;
        const d = new Date(o.date);
        return (
          d.getMonth() === now.getMonth() &&
          d.getFullYear() === now.getFullYear()
        );
      })
      .reduce((acc, o) => acc + o.grandTotal, 0);

    const totalItemsSold = analyticsFilteredOrders.reduce(
      (acc, o) =>
        acc +
        o.items.reduce((sum, item) => {
          const isGST = item.name && item.name.startsWith("GST (");
          return sum + (isGST ? 0 : item.qty);
        }, 0),
      0,
    );

    const categorySales: Record<string, number> = {};
    analyticsFilteredOrders.forEach((order) => {
      order.items.forEach((item) => {
        if (item.name && item.name.startsWith("GST (")) return;
        const cat = item.desc || "Uncategorized";
        if (!categorySales[cat]) categorySales[cat] = 0;
        categorySales[cat] += item.price * item.qty;
      });
    });
    const topCategory =
      Object.keys(categorySales).length > 0
        ? Object.entries(categorySales).sort((a, b) => b[1] - a[1])[0][0]
        : "None";
    const topProduct = topItems[0]?.name || "None";
    return {
      analyticsFilteredOrders,
      totalOrdersCount,
      totalRevenueAmount,
      gstRevenue,
      nonGstRevenue,
      gstOrdersCount,
      nonGstOrdersCount,
      avgOrderValue,
      onlineOrders,
      offlineOrders,
      onlineRevenue,
      offlineRevenue,
      payTotals,
      topItems,
      currentWeekNumber,
      weekRevenue,
      maxWeekRevenue,
      monthRevenue,
      maxMonthRevenue,
      totalYearRevenue,
      avgMonthRevenue,
      todayOrders,
      todayRevenue,
      todayOrdersCount,
      todayOnlineOrdersCount,
      todayOfflineOrdersCount,
      todayOnlineRevenue,
      todayOfflineRevenue,
      todayItemsSold,
      todayTopItems,
      monthlyRevenue,
      totalItemsSold,
      topCategory,
      topProduct,
      dayNames,
      monthNames,
      itemSales,
      now,
    };
  }, [
    orders,
    analyticsSearchPhone,
    analyticsPeriod,
    analyticsStartDate,
    analyticsEndDate,
    analyticsGstFilter,
  ]);

  // Products Excel: everything about the products sold in the current Analytics filters.
  //  Sheet 1  Product Summary  - qty, bills and revenue per product
  //  Sheet 2  Product Lines    - every sold line with its bill, date, customer and payment mode
  //  Sheet 3  Bills            - one row per bill: discount, coupon, GST split, delivery, total, payment split, status
  //  Sheet 4  Payment Summary  - cash / GPay / split / card received, credit and advance orders
  const exportProductsExcel = () => {
    const bills = analyticsFilteredOrders;
    if (bills.length === 0) {
      alert("No sold products for the selected filters.");
      return;
    }
    const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
    const fmtD = (d: any) => {
      const t = new Date(d);
      return isNaN(t.getTime()) ? "" : t.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
    };
    const modeName = (m: string) =>
      m === "GPAY" || m === "UPI" ? "GPay / UPI" : m === "SPLIT" ? "Split" : m === "CARD" ? "Card" : m === "CREDIT" ? "Credit" : "Cash";

    type Line = { bill: any; t: ReturnType<typeof getOrderTotals>; pay: ReturnType<typeof allocatePayment>; name: string; qty: number; rate: number };
    const lines: Line[] = [];
    const billRows: XlsxCell[][] = [];
    bills.forEach((o: any) => {
      const t = getOrderTotals(o);
      const pay = allocatePayment(o);
      const kind = o.is_advance || String(o.invoice_no || o.id || "").toUpperCase().startsWith("DEP-")
        ? "Advance"
        : o.is_credit || String(o.payment_mode || "").toUpperCase() === "CREDIT" ? "Credit" : "Normal";
      const mode = String(o.payment_mode || o.paymentMode || "CASH").toUpperCase();
      billRows.push([
        o.invoice_no || o.invoiceNo || o.id,
        fmtD(o.date),
        o.customerName || o.customer_name || "",
        o.customerPhone || o.customer_phone || "",
        t.gstAmount > 0 ? "GST invoice" : "Non-GST bill",
        kind,
        r2(t.subtotal),
        r2(t.manualDiscount),
        t.discountType === "PERCENT" && t.discountValue > 0 ? `${t.discountValue}%` : "",
        r2(t.couponDiscount),
        o.coupon_code || "",
        t.gstAmount > 0 ? (t.taxMode === "exclusive" ? "Exclusive (added)" : "Inclusive") : "",
        r2(t.taxableAmount),
        t.gstAmount > 0 ? t.gstPercent : "",
        r2(t.gstAmount),
        r2(t.cgst),
        r2(t.sgst),
        r2(t.deliveryFee),
        r2(t.grandTotal),
        paymentModeLabel(o) + (upiViaOf(o) ? ` (${upiViaOf(o)})` : ""),
        r2(pay.cash),
        r2(pay.gpay),
        r2(pay.card),
        kind === "Credit" ? "Settled" : kind === "Advance" ? "Completed" : "Paid",
        r2((o.advance_paid_earlier as number) || 0),
        o.credit_paid_at ? fmtD(o.credit_paid_at) : "",
      ]);
      (o.items || []).forEach((it: any) => {
        lines.push({ bill: o, t, pay, name: it.name || it.snapshot_name || "Item", qty: Number(it.qty ?? it.quantity ?? 1) || 1, rate: Number(it.price ?? it.snapshot_price ?? 0) || 0 });
      });
    });

    const summary = new Map<string, { qty: number; revenue: number; bills: Set<string> }>();
    lines.forEach((l) => {
      const e = summary.get(l.name) || { qty: 0, revenue: 0, bills: new Set<string>() };
      e.qty += l.qty;
      e.revenue += l.qty * l.rate;
      e.bills.add(String(l.bill.invoice_no || l.bill.id));
      summary.set(l.name, e);
    });
    const totalRev = [...summary.values()].reduce((a, e) => a + e.revenue, 0);
    const summaryRows: XlsxCell[][] = [...summary.entries()]
      .sort((a, b) => b[1].revenue - a[1].revenue)
      .map(([name, e], i) => [i + 1, name, e.qty, e.bills.size, r2(e.qty ? e.revenue / e.qty : 0), r2(e.revenue), totalRev > 0 ? `${((e.revenue / totalRev) * 100).toFixed(1)}%` : ""]);
    summaryRows.push(["", "TOTAL", [...summary.values()].reduce((a, e) => a + e.qty, 0), bills.length, "", r2(totalRev), "100%"]);

    const lineRows: XlsxCell[][] = lines.map((l, i) => [
      i + 1,
      l.bill.invoice_no || l.bill.invoiceNo || l.bill.id,
      fmtD(l.bill.date),
      l.bill.customerName || l.bill.customer_name || "",
      l.bill.customerPhone || l.bill.customer_phone || "",
      l.name,
      l.qty,
      r2(l.rate),
      r2(l.qty * l.rate),
      l.t.gstAmount > 0 ? "GST invoice" : "Non-GST bill",
      modeName(String(l.bill.payment_mode || l.bill.paymentMode || "CASH").toUpperCase()),
    ]);

    const p = payTotals;
    const payRows: XlsxCell[][] = [
      ["Cash received", r2(p.cash), p.cashBills],
      ["GPay / UPI received", r2(p.gpay), p.gpayBills],
      ["Split bills (cash + GPay)", r2(p.splitAmount), p.splitBills],
      ["   of which Cash", r2(p.splitCash), ""],
      ["   of which GPay", r2(p.splitGpay), ""],
      ["Card received", r2(p.card), p.cardBills],
      ["Credit - outstanding (unpaid)", r2(p.credit.outstanding), p.credit.outstandingBills],
      ["Credit - collected (paid)", r2(p.credit.collected), p.credit.collectedBills],
      ["Advance orders - balance pending", r2(p.advance.pending), p.advance.pendingBills],
      ["Advance orders - deposits received", r2(p.advance.deposits), p.advance.depositBills],
      ["Total revenue (completed bills)", r2(bills.reduce((a: number, o: any) => a + (Number(o.grandTotal) || 0), 0)), bills.length],
    ];

    const blob = buildXlsxMulti([
      { sheetName: "Product Summary", headers: ["Rank", "Product", "Weight Sold (Kg)", "No. of Bills", "Avg Rate / Kg (₹)", "Revenue (₹)", "Share"], rows: summaryRows, widths: [7, 34, 11, 13, 14, 16, 9] },
      { sheetName: "Product Lines", headers: ["#", "Bill No", "Date", "Customer", "Phone", "Product", "Weight (Kg)", "Rate / Kg (₹)", "Line Amount (₹)", "Bill Type", "Payment Mode"], rows: lineRows, widths: [6, 22, 14, 20, 14, 30, 7, 12, 16, 14, 14] },
      {
        sheetName: "Bills",
        headers: ["Bill No", "Date", "Customer", "Phone", "Bill Type", "Kind", "Subtotal (₹)", "Manual Discount (₹)", "Discount %", "Coupon Discount (₹)", "Coupon Code", "GST Mode", "Taxable (₹)", "GST %", "GST (₹)", "CGST (₹)", "SGST (₹)", "Delivery (₹)", "Bill Total (₹)", "Payment Mode", "Cash (₹)", "GPay (₹)", "Card (₹)", "Status", "Advance Paid Earlier (₹)", "Credit Paid On"],
        rows: billRows,
        widths: [22, 14, 20, 14, 14, 10, 14, 16, 11, 16, 14, 16, 14, 8, 12, 12, 12, 12, 15, 14, 12, 12, 11, 11, 18, 14],
      },
      { sheetName: "Payment Summary", headers: ["Payment / Account", "Amount (₹)", "Bills"], rows: payRows, widths: [38, 16, 10] },
    ]);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `products-analytics-${analyticsPeriod}-${new Date().toISOString().slice(0, 10)}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  };


  // Billing picks: products switched off for billing are left out, and a
  // product with variants is offered once per variant ("Name (M / Red)").
  const channelCatalog = useMemo<CatalogItem[]>(
    () =>
      catalog
        .filter((c) => c.showInBilling !== false)
        .flatMap((c): CatalogItem[] =>
          c.variants && c.variants.length
            ? c.variants.map((v) => ({
                ...c,
                id: `${c.id}::${v.id}`,
                baseId: c.id,
                productId: c.productId || c.id,
                name: `${c.name} (${v.name})`,
                price: isWholesale ? c.wholesalePrice ?? v.price ?? c.price : v.price ?? c.price,
                purchasePrice: v.cost ?? c.purchasePrice,
                stockQuantity: v.stock,
                barcode: v.barcode || c.barcode,
                variantName: v.name,
                variants: undefined,
              }))
            : [{ ...c, baseId: c.id, price: isWholesale ? c.wholesalePrice ?? c.price : c.price }],
        ),
    [catalog, isWholesale],
  );

  // Customers billed on this counter, offered when setting a customer-wise rate.
  // Includes each customer's bill count, last bill and what they paid per product, for the rate finder.
  const rateCustomers = useMemo(() => {
    const map = new Map<string, { phone: string; name: string; bills: number; billed: number; lastAt: string; products: Record<string, { kg: number; lastRate: number; lastAt: string }> }>();
    for (const o of orders as any[]) {
      const phone = String(o.customerPhone || o.customer_phone || "").replace(/\D/g, "").slice(-10);
      if (phone.length !== 10) continue;
      const at = String(o.createdAt || o.created_at || "");
      const c = map.get(phone) || { phone, name: "", bills: 0, billed: 0, lastAt: "", products: {} };
      const name = String(o.customerName || o.customer_name || "").trim();
      if (name && (!c.name || at >= c.lastAt)) c.name = name;
      c.bills += 1;
      c.billed += Number(o.grandTotal ?? o.grand_total ?? o.total) || 0;
      if (at > c.lastAt) c.lastAt = at;
      for (const it of o.items || []) {
        const pid = String(it.product_id ?? "");
        if (!pid) continue;
        const e = c.products[pid] || { kg: 0, lastRate: 0, lastAt: "" };
        e.kg += Number(it.qty ?? it.quantity) || 0;
        if (at >= e.lastAt) {
          e.lastAt = at;
          e.lastRate = Number(it.price ?? it.snapshot_price) || 0;
        }
        c.products[pid] = e;
      }
      map.set(phone, c);
    }
    return [...map.values()];
  }, [orders]);
  const rateProducts = useMemo(
    () =>
      channelCatalog
        .filter((c) => !c.variantName)
        .map((c) => ({ id: String(c.productId || c.id), name: c.name, price: Number(c.price) || 0 })),
    [channelCatalog],
  );

  // Customer-wise rates for the customer being billed on this counter (product id -> rate).
  const customerRateMap = useMemo(() => {
    const map = new Map<string, number>();
    const phone = customerPhone.replace(/\D/g, "").slice(-10);
    if (phone.length !== 10) return map;
    for (const r of customerRates) {
      if (r.sale_channel === saleChannel && r.phone === phone) map.set(r.product_id, r.rate);
    }
    return map;
  }, [customerRates, customerPhone, saleChannel]);

  const billingCatalog = useMemo<CatalogItem[]>(
    () =>
      channelCatalog.map((c) => {
        const rate = customerRateMap.get(String(c.baseId ?? c.productId ?? c.id));
        return rate !== undefined ? { ...c, price: rate, isCustomerRate: true } : c;
      }),
    [channelCatalog, customerRateMap],
  );

  // When the customer (or their rates) changes, re-price lines already in the bill.
  useEffect(() => {
    setItems((prev) => {
      let changed = false;
      const next = prev.map((i) => {
        if (!i.product_id) return i;
        const rate = customerRateMap.get(String(i.product_id));
        if (rate !== undefined) {
          if (i.price === rate && i.customerRate) return i;
          changed = true;
          return { ...i, price: rate, customerRate: true };
        }
        if (!i.customerRate) return i;
        const base = channelCatalog.find((c) => c.name === i.name) ?? channelCatalog.find((c) => (c.productId || c.id) === i.product_id);
        changed = true;
        return { ...i, price: base?.price ?? i.price, customerRate: false };
      });
      return changed ? next : prev;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerRateMap]);

  // Inventory-derived data (pure catalog — stock tracking removed).
  // Listed in the order they were added: first product on top, newest at the bottom.
  const addedAt = (p: CatalogItem) => new Date(p.createdAt || 0).getTime();
  const inventoryProducts = catalog
    .filter((c) => !c.id.startsWith("default-"))
    .sort((a, b) => addedAt(a) - addedAt(b));

  // Products at or below their alert limit; out of stock always counts, even with no limit set.
  const isLowStock = (p: CatalogItem) =>
    p.itemType !== "service" &&
    typeof p.stockQuantity === "number" &&
    (p.variants && p.variants.length > 0 ? variantIsLow(p) : p.stockQuantity <= stockLimitOf(p));
  const lowStockProducts = inventoryProducts.filter(isLowStock);
  const outOfStockCount = lowStockProducts.filter((p) => (p.stockQuantity ?? 0) <= 0).length;

  const filteredInventory = inventoryProducts
    .filter((p) => !showLowStockOnly || isLowStock(p))
    .filter((p) => inventoryCategoryFilter === "ALL" || (p.category || "") === inventoryCategoryFilter)
    .filter((p) => {
      const q = Number(p.stockQuantity ?? 0);
      if (inventoryStockFilter === "OUT") return q <= 0;
      if (inventoryStockFilter === "LOW") return q > 0 && isLowStock(p);
      if (inventoryStockFilter === "IN") return q > 0 && !isLowStock(p);
      return true;
    })
    .filter((p) =>
      inventoryVisibilityFilter === "ALL" ||
      (inventoryVisibilityFilter === "HIDDEN" ? p.showInBilling === false : p.showInBilling !== false),
    )
    .filter((p) => {
      if (!inventorySearch.trim()) return true;
      const q = inventorySearch.toLowerCase();
      return (
        p.name.toLowerCase().includes(q) ||
        (p.desc || "").toLowerCase().includes(q) ||
        (p.hsnCode || "").toLowerCase().includes(q) ||
        (p.nameTa || "").toLowerCase().includes(q) ||
        (p.barcode || "").toLowerCase().includes(q) ||
        (p.sku || "").toLowerCase().includes(q) ||
        (p.category || "").toLowerCase().includes(q)
      );
    });

  if (isCheckingAuth) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] flex items-center justify-center font-sans">
        <div className="flex flex-col items-center gap-3">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[#1D4ED8]"></div>
          <span className="text-xs text-[#000000] font-bold uppercase tracking-wider">
            Verifying Session...
          </span>
        </div>
      </div>
    );
  }

  if (!isAuthorized) {
    return (
      <div className="min-h-screen w-full relative overflow-hidden font-sans bg-[#00185C] text-white flex items-center">
        {/* Soft blue glow top-left, deep blue gradient base */}
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(47,111,237,0.16),transparent_55%),linear-gradient(135deg,#001A66_0%,#00226F_45%,#0A3AA8_100%)]" />

        <div className="relative z-10 w-full max-w-6xl mx-auto px-6 sm:px-10 py-12 grid lg:grid-cols-2 gap-12 lg:gap-24 items-center">
          {/* Left: brand */}
          <section>
            <div className="w-28 h-28 rounded-3xl bg-white border border-[#2F6FED]/30 overflow-hidden shadow-[0_20px_50px_-15px_rgba(0,0,0,0.8)]">
              <img src="/logo.png" alt="Akshaya Products logo" className="block w-full h-full object-contain" />
            </div>

            <div className="mt-8 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/[0.06] border border-white/10">
              <span className="w-1.5 h-1.5 rounded-full bg-[#2F6FED]" />
              <span className="text-[10px] font-bold uppercase tracking-[0.15em] text-white/80">System Online</span>
            </div>

            <h1 className="mt-7 text-5xl lg:text-6xl font-black tracking-tight leading-[1.05] bg-gradient-to-b from-white to-[#9A9A9A] bg-clip-text text-transparent">
              Next-Gen<br />POS Control.
            </h1>
            <p className="mt-7 max-w-md text-base leading-relaxed text-white/50">
              Seamlessly manage orders, analytics, and digital invoices for {BRAND_EN} through a unified, hyper-fast portal.
            </p>
          </section>

          {/* Right: glass card */}
          <section className="w-full max-w-md lg:ml-auto">
            <div className="rounded-[2.25rem] bg-white/[0.06] backdrop-blur-xl border border-white/10 p-8 sm:p-10 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.8)]">
              <h2 className="text-2xl font-bold text-white">Welcome Back</h2>
              <p className="mt-1.5 text-sm text-white/45">Enter your secure passcode to access the terminal.</p>

              <form onSubmit={handleVerifyPasscode} className="mt-9 space-y-5">
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-[0.2em] text-white/60 mb-2.5 ml-1">
                    Security Passcode
                  </label>
                  <div className="relative">
                    <Lock className="absolute left-5 top-1/2 -translate-y-1/2 w-4 h-4 text-white/40" />
                    <input
                      type={showPasscode ? "text" : "password"}
                      name="update-pos-passcode"
                      autoComplete="new-password"
                      placeholder="••••••••"
                      className="w-full bg-black/70 border border-[#2F6FED]/50 focus:border-[#2F6FED] focus:shadow-[0_0_0_3px_rgba(47,111,237,0.15)] rounded-2xl pl-12 pr-12 py-4 text-white font-mono tracking-[0.25em] text-base focus:outline-none transition-all placeholder:text-white/25"
                      value={passcode}
                      onChange={(e) => {
                        setPasscode(e.target.value);
                        if (passcodeError) setPasscodeError("");
                      }}
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={() => setShowPasscode(!showPasscode)}
                      className="absolute right-5 top-1/2 -translate-y-1/2 text-white/40 hover:text-[#2F6FED] transition-colors cursor-pointer"
                      aria-label={showPasscode ? "Hide passcode" : "Show passcode"}
                    >
                      {showPasscode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {passcodeError && (
                    <p className="text-xs text-[#F2A7A7] font-semibold mt-3 ml-1 animate-in fade-in slide-in-from-top-1">{passcodeError}</p>
                  )}
                </div>

                <button
                  type="submit"
                  className="w-full py-4 rounded-2xl bg-gradient-to-b from-[#E2C25A] to-[#B8922C] hover:brightness-110 active:scale-[0.98] text-shop font-black text-xs uppercase tracking-[0.25em] shadow-[0_14px_34px_-10px_rgba(47,111,237,0.6)] transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  Authenticate
                  <ChevronRight className="w-4 h-4" />
                </button>
              </form>
            </div>

            <p className="mt-6 flex items-center justify-center gap-2 text-[10px] font-bold uppercase tracking-[0.2em] text-white/35">
              <ShieldCheck className="w-3.5 h-3.5" />
              End-to-end encrypted session
            </p>
          </section>
        </div>

        {/* Floating PWA Install Card */}
        {deferredPrompt && !isPwaInstalled && (
          <div className="fixed bottom-6 right-6 z-50 max-w-[calc(100vw-3rem)] bg-white border border-[#C9A063]/60 rounded-2xl p-3 pl-3 pr-3.5 flex items-center gap-3.5 shadow-[0_18px_45px_-12px_rgba(94,11,43,0.45)] animate-in fade-in slide-in-from-bottom-4 duration-300">
            <img
              src="/icon.png"
              alt=""
              className="w-11 h-11 rounded-xl bg-white object-contain shrink-0 ring-1 ring-[#C9A063]/60"
            />
            <div className="text-left min-w-0">
              <div className="text-[11px] font-black uppercase tracking-wider text-[#000000] truncate">
                Install {BRAND_EN}
              </div>
              <div className="text-[10px] text-[#8A6A3A] font-semibold flex items-center gap-1">
                <Smartphone className="w-3 h-3" /> POS &amp; Billing App
              </div>
            </div>
            <button
              type="button"
              onClick={handleInstallPwa}
              className="bg-gradient-to-r from-[#1D4ED8] via-[#2F6FED] to-[#1D4ED8] hover:brightness-110 text-black text-xs font-bold px-4 py-2 rounded-xl flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 shadow-md"
            >
              <Download className="w-3.5 h-3.5" />
              INSTALL
            </button>
          </div>
        )}
      </div>
    );
  }

  // Filtered orders for Order History tab
  // Order History lists a sale once: a completed advance order has both its original advance
  // row and its final invoice row (same number) - keep only the final invoice. Unpaid credit
  // and open advances never appear here; they arrive after full payment.
  const historyFilteredOrders = dedupeAdvance(orders, orders).filter((order) => {
    // Strictly isolate advance orders: exclude active/incomplete advance orders
    if (order.is_advance === true && String(order.status || "").toUpperCase() !== "COMPLETED") {
      return false;
    }
    // Strictly isolate credit orders: pending/unsettled credit orders MUST NEVER appear in Order History
    const isCreditOrder = Boolean(
      order.is_credit ||
      String(order.payment_mode || (order as any).payment_method || order.paymentMode || "").toUpperCase() === "CREDIT" ||
      order.credit_status
    );
    if (isCreditOrder) {
      const isSettled = String(order.status || "").toUpperCase() === "COMPLETED" || order.credit_status === "paid";
      if (!isSettled) return false;
    }
    // Order History only shows completed transactions
    if (String(order.status || "").toUpperCase() !== "COMPLETED") {
      return false;
    }
    const matchId = (order.invoiceNo || order.invoice_no || order.id || "")
      .toLowerCase()
      .includes(deferredOrderSearchId.toLowerCase());
    const matchName = (order.customerName || order.customer_name || "")
      .toLowerCase()
      .includes(deferredOrderSearchName.toLowerCase());
    const matchPhone = (order.customerPhone || order.customer_phone || order.phone || "").includes(deferredOrderSearchPhone);
    const matchSource =
      orderFilterSource === "ALL" || order.source === orderFilterSource;
    const matchStatus =
      orderFilterStatus === "ALL" ||
      String(order.status || "").toUpperCase() === orderFilterStatus.toUpperCase();

    // Period match
    let matchPeriod = true;
    if (historyPeriod !== "all") {
      const orderDate = new Date(order.date);
      const orderTime = orderDate.getTime();
      const now = new Date();

      if (historyPeriod === "today") {
        matchPeriod = orderDate.toDateString() === now.toDateString();
      } else if (historyPeriod === "week") {
        const currentDay = now.getDay();
        const distanceToMon = currentDay === 0 ? -6 : 1 - currentDay;
        const startOfWeek = new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate() + distanceToMon,
        );
        startOfWeek.setHours(0, 0, 0, 0);
        matchPeriod = orderTime >= startOfWeek.getTime();
      } else if (historyPeriod === "month") {
        const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
        matchPeriod = orderTime >= startOfMonth.getTime();
      } else if (historyPeriod === "year") {
        const startOfYear = new Date(now.getFullYear(), 0, 1);
        matchPeriod = orderTime >= startOfYear.getTime();
      } else if (historyPeriod === "custom") {
        const start = historyStartDate ? new Date(historyStartDate) : null;
        if (start) start.setHours(0, 0, 0, 0);
        const end = historyEndDate ? new Date(historyEndDate) : null;
        if (end) end.setHours(23, 59, 59, 999);

        if (start && end) {
          matchPeriod =
            orderTime >= start.getTime() && orderTime <= end.getTime();
        } else if (start) {
          matchPeriod = orderTime >= start.getTime();
        } else if (end) {
          matchPeriod = orderTime <= end.getTime();
        }
      }
    }

    return (
      matchId &&
      matchName &&
      matchPhone &&
      matchSource &&
      matchStatus &&
      matchPeriod
    );
  }).sort((a, b) => {
    let comparison = 0;
    if (orderSortField === "date") {
      comparison = new Date(a.date).getTime() - new Date(b.date).getTime();
    } else if (orderSortField === "id") {
      comparison = (a.id || "").localeCompare(b.id || "");
    } else if (orderSortField === "name") {
      comparison = (a.customerName || "").localeCompare(b.customerName || "");
    } else if (orderSortField === "total") {
      comparison = (a.grandTotal || 0) - (b.grandTotal || 0);
    } else if (orderSortField === "status") {
      comparison = (a.status || "").localeCompare(b.status || "");
    }
    return orderSortOrder === "asc" ? comparison : -comparison;
  });

  const handleExportCSV = () => {
    if (historyFilteredOrders.length === 0) {
      alert("No orders available to export.");
      return;
    }

    // CSV Headers padded with spaces to ensure columns default to a readable width in Excel
    const headers = [
      "Order ID          ",
      "Date                   ",
      "Customer Name           ",
      "Customer Phone          ",
      "Source        ",
      "Subtotal      ",
      "Discount      ",
      "Delivery Fee  ",
      "Grand Total   ",
      "Status        ",
      "Items                                                                               ",
    ];

    // CSV Rows
    const rows = historyFilteredOrders.map((o) => {
      const itemsStr = o.items.map((i) => `${i.name} (x${i.qty})`).join("; ");

      // Formatting date: MM/DD/YYYY HH:MM AM/PM as an Excel text formula to prevent ### errors.
      // Date comes from the (backdatable) bill_date; the time comes from the real
      // transaction timestamp (created_at) rendered in IST.
      const dateStr = new Date(o.date).toLocaleDateString("en-IN");
      const timeStr = new Date(o.createdAt || o.date).toLocaleTimeString(
        "en-IN",
        {
          hour: "2-digit",
          minute: "2-digit",
          timeZone: "Asia/Kolkata",
        },
      );
      const formattedDate = `"=""${dateStr} ${timeStr}"""`;

      // Formatting phone number as an Excel text formula to prevent scientific notation
      const formattedPhone = o.customerPhone
        ? `"=""${o.customerPhone}"""`
        : `"N/A"`;

      return [
        o.invoiceNo || o.invoice_no || o.id,
        formattedDate,
        o.customerName,
        formattedPhone,
        o.source,
        o.subtotal,
        o.discount,
        o.deliveryFee,
        o.grandTotal,
        o.status,
        `"${itemsStr.replace(/"/g, '""')}"`,
      ];
    });

    const csvContent = [
      headers.join(","),
      ...rows.map((row) =>
        row
          .map((val) => {
            if (typeof val === "string" && !val.startsWith('"')) {
              return `"${val.replace(/"/g, '""')}"`;
            }
            return val;
          })
          .join(","),
      ),
    ].join("\n");

    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute(
      "download",
      `Order_History_${historyPeriod}_${new Date().toISOString().split("T")[0]}.csv`,
    );
    link.style.visibility = "hidden";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Advance Orders list: period + Deposit ID / name / phone / status filters.
  const filteredAdvanceOrders = advanceOrders.filter((a) => {
    if (!isDateInPeriod(a.created_at, advPeriod, advStartDate, advEndDate)) return false;
    if (advStatusFilter !== "ALL" && (a.status?.toUpperCase() ?? "PENDING") !== advStatusFilter) return false;
    const id = advSearchQuery.trim().toLowerCase();
    if (id && !a.id.toLowerCase().includes(id)) return false;
    const name = advNameQuery.trim().toLowerCase();
    if (name && !(a.customer_name || "").toLowerCase().includes(name)) return false;
    const phone = advPhoneQuery.replace(/\D/g, "");
    if (phone && !(a.customer_phone || "").replace(/\D/g, "").includes(phone)) return false;
    return true;
  });

  const exportAdvanceCSV = () => {
    if (filteredAdvanceOrders.length === 0) {
      alert("No advance orders to export for the current filters.");
      return;
    }
    const headers = ["Deposit ID", "Date", "Customer", "Phone", "Total", "Paid", "Balance", "Delivery", "Status", "Items"];
    const rows = filteredAdvanceOrders.map((a) => {
      const t = calculateOrderTotals({ ...a, status: a.status === "COMPLETED" ? "PENDING" : a.status, credit_status: undefined } as any);
      return [
        a.id,
        new Date(a.created_at).toLocaleString("en-IN"),
        a.customer_name,
        a.customer_phone,
        t.total.toFixed(2),
        t.paid.toFixed(2),
        t.balance.toFixed(2),
        a.delivery_date ? String(a.delivery_date).slice(0, 10) : "",
        a.status,
        a.items.map((i) => `${i.quantity}x ${i.snapshot_name}`).join("; "),
      ];
    });
    const csv = [headers, ...rows].map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `Advance_Orders_${new Date().toISOString().split("T")[0]}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const changeAdvanceDeliveryDate = async (a: AdvanceOrderWithRelations, date: string) => {
    if (!date) return;
    setAdvanceOrders((prev) => prev.map((x) => (x.id === a.id ? { ...x, delivery_date: date } : x)));
    const res = await setAdvanceDeliveryDate(a.id, date);
    if (!res.success) {
      alert(res.error || "Could not change the delivery date.");
      void fetchData();
    }
  };

  const exportInventoryExcel = () => {
    if (inventoryProducts.length === 0) {
      alert("No products in inventory to export.");
      return;
    }
    const r2 = (n: number) => Math.round(n * 100) / 100;
    const statusOf = (stock: number, low: boolean) =>
      stock <= 0 ? "Out of stock" : low ? "Low stock" : "In stock";

    // One row per product; a product with sizes / colours gets a separate row for each of them.
    const productRows: XlsxCell[][] = inventoryProducts.flatMap((p, i) => {
      const variants: (ProductVariant | null)[] = p.variants && p.variants.length > 0 ? p.variants : [null];
      return variants.map((v) => {
        const price = v ? variantPrice(p, v) : Number(p.price ?? 0);
        const cost = v ? variantCost(p, v) : Number(p.purchasePrice ?? 0);
        const stock = Number((v ? v.stock : p.stockQuantity) ?? 0);
        const limit = v && Number(v.lowStockAlert) > 0 ? Number(v.lowStockAlert) : stockLimitOf(p);
        return [
          i + 1,
          p.name,
          v ? v.name : "",
          p.category || "General",
          p.desc || "",
          (v ? v.barcode : p.barcode) || "",
          price,
          cost,
          stock,
          limit,
          statusOf(stock, v ? stock <= limit : isLowStock(p)),
          r2(Math.max(0, stock) * price),
          r2(Math.max(0, stock) * cost),
          p.showInBilling === false ? "Hidden" : "Visible",
        ];
      });
    });

    const blob = buildXlsxMulti([
      {
        sheetName: "Products",
        headers: ["#", "Product Name", "Grade / Pack", "Category", "Description", "Barcode", "Retail Rate / Kg (₹)", "Cost / Kg (₹)", "Stock (Kg)", "Low Stock Alert (Kg)", "Status", "Stock Value (₹)", "Stock Cost (₹)", "Billing Panel"],
        rows: productRows,
        widths: [5, 30, 18, 16, 30, 18, 17, 15, 9, 16, 14, 16, 15, 14],
      },
    ]);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `Inventory_${new Date().toISOString().split("T")[0]}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#000000] flex flex-row font-sans overflow-hidden">
      <CreditDueNotifier channel={saleChannel} />
      {/* Category Management Modal */}
      {showCategoryModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[110] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-[0_20px_60px_rgba(0,0,0,0.3)] border border-black/10 w-full max-w-md overflow-hidden transform animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between p-5 border-b border-black/10">
              <div className="flex items-center gap-2">
                <Tag className="w-5 h-5 text-shop" />
                <div>
                  <h3 className="text-base font-black text-black tracking-tight">
                    Manage Categories
                  </h3>
                  <p className="text-[10px] font-semibold text-black/50">
                    Create, rename or delete product categories
                  </p>
                </div>
              </div>
              <button
                onClick={() => {
                  setShowCategoryModal(false);
                  setEditingCategoryId(null);
                  setEditCategoryName("");
                  setNewCategoryName("");
                }}
                className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-[#1D4ED8] hover:border-[#1D4ED8] hover:text-white transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {/* Add new category */}
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <label className="block text-[10px] font-bold text-gray-600 uppercase tracking-widest mb-1.5">
                    New Category
                  </label>
                  <input
                    type="text"
                    placeholder="e.g., Shirts, Trousers, Fabrics"
                    className="w-full bg-white border border-gray-200 hover:border-gray-300 focus:border-[#2F6FED] rounded-lg px-3.5 py-2.5 text-sm font-semibold text-black focus:outline-none transition-colors shadow-xs"
                    value={newCategoryName}
                    onChange={(e) => setNewCategoryName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleAddCategory();
                    }}
                  />
                </div>
                <button
                  onClick={handleAddCategory}
                  disabled={isSavingCategory}
                  className="py-2.5 px-4 bg-[#1D4ED8] hover:bg-[#1E3A8A] text-white rounded-lg font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer flex items-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {isSavingCategory ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Plus className="w-4 h-4" />
                  )}
                  Add
                </button>
              </div>

              {/* Category list */}
              <div className="border border-black/10 rounded-lg divide-y divide-black/5 max-h-[320px] overflow-y-auto">
                {categories.length === 0 ? (
                  <div className="p-6 text-center text-xs font-semibold text-black/50">
                    No categories yet. Add your first one above.
                  </div>
                ) : (
                  categories.map((cat) => (
                    <div
                      key={cat.id}
                      className="flex items-center justify-between gap-2 p-2.5"
                    >
                      {editingCategoryId === cat.id ? (
                        <>
                          <input
                            type="text"
                            className="flex-1 bg-white border border-black/15 focus:border-[#2F6FED] rounded-lg px-3 py-1.5 text-sm font-semibold text-black focus:outline-none"
                            value={editCategoryName}
                            onChange={(e) => setEditCategoryName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") handleSaveEditCategory();
                            }}
                            autoFocus
                          />
                          <button
                            onClick={handleSaveEditCategory}
                            disabled={isSavingCategory}
                            className="text-[10px] font-bold text-white bg-[#16A34A] hover:bg-[#15803D] px-2.5 py-1.5 rounded uppercase tracking-wider transition-colors cursor-pointer"
                          >
                            Save
                          </button>
                          <button
                            onClick={() => {
                              setEditingCategoryId(null);
                              setEditCategoryName("");
                            }}
                            className="text-[10px] font-bold text-black/70 hover:text-black bg-black/5 hover:bg-black/10 px-2.5 py-1.5 rounded uppercase tracking-wider transition-colors cursor-pointer"
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <>
                          <span className="flex-1 text-sm font-bold text-black truncate">
                            {cat.name}
                          </span>
                          <button
                            onClick={() => {
                              setEditingCategoryId(cat.id);
                              setEditCategoryName(cat.name);
                            }}
                            className="text-[10px] font-bold text-shop hover:text-white hover:bg-[#1D4ED8] border border-[#2F6FED]/30 px-2.5 py-1.5 rounded uppercase tracking-wider transition-colors cursor-pointer inline-flex items-center gap-1"
                          >
                            <Pencil className="w-3 h-3" /> Edit
                          </button>
                          <button
                            onClick={() => handleDeleteCategory(cat)}
                            className="text-[10px] font-bold text-[#DC2626] hover:text-white hover:bg-[#DC2626] border border-[#DC2626]/30 px-2.5 py-1.5 rounded uppercase tracking-wider transition-colors cursor-pointer inline-flex items-center gap-1"
                          >
                            <Trash2 className="w-3 h-3" /> Delete
                          </button>
                        </>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Catalog Modal */}
      {showCatalogModal && (() => {
        const closeCatalog = () => {
          ratesAfterSaveRef.current = false;
          resetCatalogForm();
          setEditingCatalogId(null);
          setShowCatalogModal(false);
        };
        const section = (n: string, title: string, sub?: string) => (
          <div className="mb-3 flex items-center gap-2.5">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#2F6FED]/15 text-[10px] font-black text-[#1E3A8A]">{n}</span>
            <div>
              <p className="text-[11px] font-black uppercase tracking-wider text-black leading-tight">{title}</p>
              {sub && <p className="text-[10px] font-semibold text-black/45">{sub}</p>}
            </div>
          </div>
        );
        const numInput = (value: number | "", set: (v: number | "") => void, opts: { float?: boolean; placeholder?: string; disabled?: boolean } = {}) => (
          <input
            type="number"
            min="0"
            disabled={opts.disabled}
            placeholder={opts.placeholder ?? (opts.float ? "0.00" : "0")}
            className={`${pfInput} font-bold disabled:cursor-not-allowed disabled:bg-black/[0.03] disabled:text-black/30 disabled:placeholder:text-black/35 disabled:placeholder:font-semibold`}
            value={value}
            onWheel={(e) => e.currentTarget.blur()}
            onChange={(e) => set(e.target.value === "" ? "" : opts.float ? parseFloat(e.target.value) : parseInt(e.target.value, 10))}
          />
        );
        return (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[100] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-black/10 w-full max-w-3xl max-h-[92vh] overflow-hidden flex flex-col animate-in zoom-in-95 duration-200">
            {/* Header */}
            <div className="px-6 py-4 border-b border-[#2F6FED]/30 bg-gradient-to-br from-[#EEF4FF] via-white to-[#DCE7FD] flex justify-between items-center shrink-0">
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-[#DCE7FD] via-[#2F6FED] to-[#1D4ED8] text-black shadow-md shadow-[#2F6FED]/20">
                  <PackagePlus className="w-5 h-5" />
                </span>
                <div>
                  <p className="text-[9px] font-black uppercase tracking-[0.3em] text-[#1D4ED8]">Inventory</p>
                  <h3 className="text-lg font-black text-black tracking-tight leading-tight">
                    {editingCatalogId ? "Edit Product" : "Add New Product"}
                  </h3>
                </div>
              </div>
              <button
                onClick={closeCatalog}
                aria-label="Close"
                className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-[#1D4ED8] hover:border-[#1D4ED8] hover:text-white transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 min-h-0 overflow-y-auto bg-[#F7F9FE] p-5 space-y-4">
              {/* 1. Basic details */}
              <section className="rounded-2xl border border-black/10 bg-white p-4 shadow-sm">
                {section("1", "Basic Details", "Name, category and a short note")}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                    <label className={pfLabel}>
                      Product Name <span className="text-[#DC2626]">*</span>
                    </label>
                    <input
                      type="text"
                      placeholder="e.g., Peeled Garlic / Whole Small Onion"
                      className={`${pfInput} font-bold`}
                      value={newCatName}
                      onChange={(e) => setNewCatName(e.target.value)}
                      autoFocus
                    />
                  </div>
                  <div>
                    <label className={pfLabel}>Category</label>
                    <input
                      type="text"
                      list="catalog-category-list"
                      placeholder="e.g., Garlic, Onion"
                      className={pfInput}
                      value={newCatCategory}
                      onChange={(e) => setNewCatCategory(e.target.value)}
                    />
                    <datalist id="catalog-category-list">
                      {categories.map((c) => (
                        <option key={c.id} value={c.name} />
                      ))}
                    </datalist>
                    <p className={pfHint}>Pick one or type a new category.</p>
                  </div>
                  <div>
                    <label className={pfLabel}>Description / Notes</label>
                    <input
                      type="text"
                      placeholder="e.g., Ooty garlic, medium size, cleaned"
                      className={pfInput}
                      value={newCatDesc}
                      onChange={(e) => setNewCatDesc(e.target.value)}
                    />
                    <p className={pfHint}>Optional.</p>
                  </div>
                </div>
              </section>

              {/* 2. Pricing & stock */}
              <section className="rounded-2xl border border-black/10 bg-white p-4 shadow-sm">
                {section("2", "Pricing & Stock", newCatHasVariants ? "With grades / packs, rate and cost per kg are set for each one below" : "Cost price is for your records only — never used in billing")}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  <div className={newCatHasVariants ? "opacity-60" : ""}>
                    <label className={pfLabel}>
                      Retail Rate / Kg (₹) {!newCatHasVariants && <span className="text-[#DC2626]">*</span>}
                    </label>
                    {newCatHasVariants
                      ? numInput("", () => {}, { float: true, disabled: true, placeholder: "Per variant" })
                      : numInput(newCatPrice, setNewCatPrice, { float: true })}
                  </div>
                  <div>
                    <label className={pfLabel}>Wholesale Rate / Kg (₹)</label>
                    {numInput(newCatWholesale, setNewCatWholesale, { float: true, placeholder: "Same as retail" })}
                  </div>
                  <div className={newCatHasVariants ? "opacity-60" : ""}>
                    <label className={pfLabel}>Cost Price / Kg (₹)</label>
                    {newCatHasVariants
                      ? numInput("", () => {}, { float: true, disabled: true, placeholder: "Per variant" })
                      : numInput(newCatCost, setNewCatCost, { float: true })}
                  </div>
                  <div>
                    <label className={pfLabel}>Current Stock (Kg)</label>
                    {newCatHasVariants ? (
                      <div className="w-full rounded-xl border border-[#2F6FED]/40 bg-[#EEF4FF] px-3 py-2.5 text-xs font-black text-black flex items-baseline gap-1.5">
                        {variantStockTotal}
                        <span className="text-[9px] font-black uppercase tracking-wider text-[#1E3A8A]">All variants</span>
                      </div>
                    ) : (
                      numInput(newCatStock, setNewCatStock, { float: true, placeholder: "0.000" })
                    )}
                  </div>
                  <div className={newCatHasVariants ? "opacity-60" : ""}>
                    <label className={pfLabel}>Low Stock Alert (Kg)</label>
                    {newCatHasVariants
                      ? numInput("", () => {}, { disabled: true, placeholder: "Per variant" })
                      : numInput(newCatLowStock, setNewCatLowStock, { placeholder: String(shopPrefs.defaultStockLimit || 0) })}
                  </div>
                </div>
                <p className={pfHint}>
                  {newCatHasVariants
                    ? "Price, cost and stock come from the variants. Low stock alert is also set per variant."
                    : `Low stock alert warns you in Inventory when stock falls to this level${shopPrefs.defaultStockLimit > 0 ? ` (0 uses the default of ${shopPrefs.defaultStockLimit})` : ""}.`}
                </p>
              </section>

              {/* 3. Variants */}
              <section className="rounded-2xl border border-black/10 bg-white p-4 shadow-sm">
                <div className="flex items-start justify-between gap-3">
                  {section("3", "Grades / Packs", "Grades or pack sizes, e.g. Premium, Medium, 5 Kg bag, 25 Kg bag")}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={newCatHasVariants}
                    onClick={() => toggleVariants(!newCatHasVariants)}
                    className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition-colors cursor-pointer ${newCatHasVariants ? "bg-[#1D4ED8]" : "bg-black/15"}`}
                  >
                    <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${newCatHasVariants ? "left-[22px]" : "left-0.5"}`} />
                  </button>
                </div>

                {newCatHasVariants && (
                  <div className="space-y-3">
                    <div className="rounded-xl border border-black/5 bg-[#F7F9FE] p-3 space-y-2">
                      <div className="hidden sm:grid grid-cols-[1.4fr_0.9fr_0.9fr_0.8fr_0.9fr_auto] gap-2 px-1">
                        {["Grade / Pack", "Rate / Kg (₹)", "Cost / Kg (₹)", "Stock (Kg)", "Low Stock Alert (Kg)"].map((h) => (
                          <span key={h} className="text-[9px] font-black text-black uppercase tracking-wider">
                            {h}
                          </span>
                        ))}
                        <span className="w-8" />
                      </div>
                      {newCatVariants.map((v) => {
                        const own = Number(v.alert) > 0 ? Number(v.alert) : 0;
                        const limit = own || shopPrefs.defaultStockLimit;
                        const qty = v.stock === "" ? 0 : Number(v.stock);
                        const state = qty <= 0 ? "out" : limit > 0 && qty <= limit ? "low" : "ok";
                        return (
                          <div
                            key={v.id}
                            className="grid grid-cols-2 sm:grid-cols-[1.4fr_0.9fr_0.9fr_0.8fr_0.9fr_auto] gap-2 items-center"
                          >
                            <input
                              type="text"
                              placeholder="e.g., M / Red"
                              aria-label="Variant name"
                              className={`${pfInput} col-span-2 sm:col-span-1`}
                              value={v.name}
                              onChange={(e) => updateVariantDraft(v.id, { name: e.target.value })}
                            />
                            <input
                              type="number"
                              min="0"
                              aria-label="Variant price"
                              placeholder="Price *"
                              className={pfInput}
                              value={v.price}
                              onWheel={(e) => e.currentTarget.blur()}
                              onChange={(e) => updateVariantDraft(v.id, { price: e.target.value })}
                            />
                            <input
                              type="number"
                              min="0"
                              aria-label="Variant cost"
                              placeholder="Cost"
                              className={pfInput}
                              value={v.cost}
                              onWheel={(e) => e.currentTarget.blur()}
                              onChange={(e) => updateVariantDraft(v.id, { cost: e.target.value })}
                            />
                            <div className="relative">
                              <input
                                type="number"
                                min="0"
                                step="0.001"
                                aria-label="Variant stock"
                                placeholder="0.000"
                                className={`${pfInput} font-bold pr-6 ${state === "out" ? "!border-[#DC2626]/50 !bg-[#FEF2F2]" : state === "low" ? "!border-[#F59E0B]/60 !bg-[#FFFBEB]" : ""}`}
                                value={v.stock}
                                onWheel={(e) => e.currentTarget.blur()}
                                onChange={(e) =>
                                  updateVariantDraft(v.id, {
                                    stock: e.target.value === "" ? "" : parseFloat(e.target.value),
                                  })
                                }
                              />
                              <span
                                title={state === "out" ? "Out of stock" : state === "low" ? `Low stock (alert at ${limit})` : "In stock"}
                                className={`pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-2 w-2 rounded-full ${state === "out" ? "bg-[#DC2626]" : state === "low" ? "bg-[#F59E0B]" : "bg-[#16A34A]"}`}
                              />
                            </div>
                            <input
                              type="number"
                              min="0"
                              aria-label="Variant low stock alert"
                              title="Alert when this variant's stock falls to this number. Blank uses the default in Inventory → Stock Alert."
                              placeholder={String(shopPrefs.defaultStockLimit || 0)}
                              className={pfInput}
                              value={v.alert}
                              onWheel={(e) => e.currentTarget.blur()}
                              onChange={(e) => updateVariantDraft(v.id, { alert: e.target.value })}
                            />
                            <button
                              type="button"
                              onClick={() => removeVariantDraft(v.id)}
                              className="w-8 h-8 flex items-center justify-center rounded-lg bg-[#FEE2E2] text-[#DC2626] hover:bg-[#FECACA] transition-colors cursor-pointer justify-self-end"
                              title="Remove variant"
                              aria-label="Remove variant"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      onClick={addVariantDraft}
                      className="px-4 py-2.5 border border-dashed border-[#2F6FED]/70 bg-white hover:bg-[#EEF4FF] rounded-xl text-[10px] font-black uppercase tracking-wider text-[#1E3A8A] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Variant
                    </button>
                    <p className={pfHint}>
                      Barcodes for each size / colour are made from Inventory → Show variants. Each variant needs a price; cost is optional. Blank alert uses the default in Inventory → Stock Alert. The dot shows green (in stock), amber (low) or red (out). Product stock is the total of all variants.
                    </p>
                  </div>
                )}
              </section>

              {/* 4. Visibility */}
              <section className="rounded-2xl border border-black/10 bg-white p-4 shadow-sm flex items-center justify-between gap-3">
                {section("4", "Show In Billing Panel", "Turn off to hide it from billing (it stays in Inventory)")}
                <button
                  type="button"
                  role="switch"
                  aria-checked={newCatShowInBilling}
                  onClick={() => setNewCatShowInBilling(!newCatShowInBilling)}
                  className={`relative h-6 w-11 shrink-0 rounded-full transition-colors cursor-pointer ${newCatShowInBilling ? "bg-[#1D4ED8]" : "bg-black/15"}`}
                >
                  <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${newCatShowInBilling ? "left-[22px]" : "left-0.5"}`} />
                </button>
              </section>

              {/* 5. Customer-wise rates */}
              <section className="rounded-2xl border border-black/10 bg-white p-4 shadow-sm">
                {section(
                  "5",
                  `Customer-wise Rates · ${isWholesale ? "Wholesale" : "Retail"}`,
                  "A special rate per kg for one customer. It is used automatically when you bill that customer's mobile number.",
                )}
                {(() => {
                  const editing = catalog.find((c) => c.id === editingCatalogId);
                  const pid = editing ? String(editing.productId || editing.id) : "";
                  if (!editingCatalogId || !pid || isNaN(Number(pid))) {
                    return (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-[#2F6FED]/40 bg-[#F3F7FF] px-3.5 py-3">
                        <p className="text-xs font-semibold text-[#1E3A8A]">Save this product first, then add rates for your customers.</p>
                        <button
                          type="button"
                          disabled={isSavingCatalog}
                          onClick={() => {
                            ratesAfterSaveRef.current = true;
                            void addToCatalog();
                          }}
                          className="rounded-xl bg-[#002A9A] px-4 py-2 text-[11px] font-black uppercase tracking-wider text-white hover:bg-[#1D4ED8] disabled:opacity-50 cursor-pointer"
                        >
                          Save &amp; add customer rates
                        </button>
                      </div>
                    );
                  }
                  return (
                    <div className="mt-3">
                      <CustomerRatesEditor
                        channel={saleChannel}
                        products={rateProducts}
                        rates={customerRates}
                        onRatesChange={setCustomerRates}
                        productId={pid}
                        customers={rateCustomers}
                      />
                    </div>
                  );
                })()}
              </section>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between gap-3 border-t border-black/10 bg-white px-5 py-3.5 shrink-0">
              <button
                type="button"
                onClick={closeCatalog}
                className="px-5 py-2.5 rounded-xl border border-black/10 text-[11px] font-black uppercase tracking-wider text-black hover:bg-black/5 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={addToCatalog}
                disabled={isSavingCatalog}
                className="px-6 py-2.5 rounded-xl bg-[#1D4ED8] hover:bg-[#1E3A8A] text-white text-[11px] font-black uppercase tracking-wider transition-colors shadow-sm cursor-pointer flex items-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {isSavingCatalog ? <Loader2 className="w-4 h-4 animate-spin" /> : <PackagePlus className="w-4 h-4" />}
                {editingCatalogId ? "Save Changes" : "Save Product"}
              </button>
            </div>
          </div>
        </div>
        );
      })()}

      {/* Mobile/Tablet Sidebar Backdrop */}
      {isSidebarOpen && (
        <div
          onClick={() => setIsSidebarOpen(false)}
          className="fixed inset-0 bg-black/40 backdrop-blur-xs z-30 lg:hidden"
        />
      )}

      {/* Collapsible Left Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 bottom-0 left-0 bg-shop text-[#FFFFFF] flex flex-col h-screen max-h-screen shrink-0 shadow-2xl z-40 transition-all duration-300 ease-in-out ${isSidebarOpen ? "w-64 border-r border-white/20 translate-x-0" : "w-0 min-w-0 border-r-0 -translate-x-64 overflow-hidden"}`}
      >
        <div className="w-64 flex flex-col h-full shrink-0 overflow-hidden relative">
          {/* Header branding - Fixed Static Header */}
          <div className="flex-shrink-0 p-5 border-b border-white/20 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <img
                src="/icon.png"
                alt="Akshaya Products"
                className="w-11 h-11 rounded-xl bg-white object-contain flex-shrink-0 ring-1 ring-[#2F6FED]/60"
              />
              {/* White "AKSHAYA PRODUCTS" wordmark for the blue sidebar */}
              <img
                src="/logo-wordmark-white.png"
                alt={BRAND_EN}
                className="h-10 w-auto max-w-[130px] object-contain"
              />
            </div>

            {/* Close Button Inside Sidebar (Mobile) */}
            <button
              onClick={() => setIsSidebarOpen(false)}
              className="w-8 h-8 rounded-lg hover:bg-white/20 flex items-center justify-center text-white font-bold hover:text-white transition-all cursor-pointer lg:hidden"
              title="Close Menu"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Retail / Wholesale counter switch (inventory is shared) */}
          <div className="flex-shrink-0 px-3 pt-4">
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-white/10 p-1" role="tablist" aria-label="Billing counter">
              {(["retail", "wholesale"] as const).map((ch) => (
                <button
                  key={ch}
                  role="tab"
                  aria-selected={saleChannel === ch}
                  onClick={() => switchSaleChannel(ch)}
                  className={`rounded-lg py-2 text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer ${
                    saleChannel === ch ? "bg-white text-[#002A9A] shadow" : "text-white/80 hover:bg-white/15 hover:text-white"
                  }`}
                >
                  {ch === "retail" ? "Retail" : "Wholesale"}
                </button>
              ))}
            </div>
          </div>

          {/* Navigation Links - Independently Scrollable */}
          <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1.5 scrollbar-thin scrollbar-thumb-white/20 scrollbar-track-transparent">
            <button
              onClick={() => {
                setActiveTab("billing");
                setCompletedBillData(null);
                if (mainScrollRef.current) mainScrollRef.current.scrollTop = 0;
                window.scrollTo({ top: 0, behavior: "instant" });
              }}
              className={`w-full flex items-center gap-3.5 px-3.5 py-3 rounded-xl font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer ${
                activeTab === "billing"
                  ? "bg-white text-[#1E3A8A] shadow-md"
                  : "text-white/90 hover:bg-white/20 hover:text-white"
              }`}
            >
              <Receipt className="w-5 h-5 shrink-0" />
              Billing Panel
            </button>
            {role === "admin" && (
            <button
              onClick={() => {
                setActiveTab("customers");
                setCompletedBillData(null);
                if (mainScrollRef.current) mainScrollRef.current.scrollTop = 0;
                window.scrollTo({ top: 0, behavior: "instant" });
              }}
              className={`w-full flex items-center gap-3.5 px-3.5 py-3 rounded-xl font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer ${
                activeTab === "customers"
                  ? "bg-white text-[#1E3A8A] shadow-md"
                  : "text-white/90 hover:bg-white/20 hover:text-white"
              }`}
            >
              <Users className="w-5 h-5 shrink-0" />
              Customers
            </button>
            )}
            <button
              onClick={() => {
                setActiveTab("advance");
                setCompletedBillData(null);
                if (mainScrollRef.current) mainScrollRef.current.scrollTop = 0;
                window.scrollTo({ top: 0, behavior: "instant" });
              }}
              className={`w-full flex items-center gap-3.5 px-3.5 py-3 rounded-xl font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer relative ${
                activeTab === "advance"
                  ? "bg-white text-[#1E3A8A] shadow-md"
                  : "text-white/90 hover:bg-white/20 hover:text-white"
              }`}
            >
              <Clock className="w-5 h-5 shrink-0" />
              Advance Orders
              {advanceOrders.filter((a) => a.status === "PENDING" || a.status === "READY").length > 0 && (
                <span className="ml-auto min-w-[22px] h-[22px] px-1.5 rounded-full text-[10px] font-black flex items-center justify-center bg-[#F59E0B] text-white">
                  {advanceOrders.filter((a) => a.status === "PENDING" || a.status === "READY").length}
                </span>
              )}
            </button>
            <button
              onClick={() => {
                setActiveTab("orders");
                setCompletedBillData(null);
                if (mainScrollRef.current) mainScrollRef.current.scrollTop = 0;
                window.scrollTo({ top: 0, behavior: "instant" });
              }}
              className={`w-full flex items-center gap-3.5 px-3.5 py-3 rounded-xl font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer ${
                activeTab === "orders"
                  ? "bg-white text-[#1E3A8A] shadow-md"
                  : "text-white/90 hover:bg-white/20 hover:text-white"
              }`}
            >
              <History className="w-5 h-5 shrink-0" />
              Order History
            </button>
            {role === "admin" && (
              <button
                onClick={() => {
                  setActiveTab("outstanding_credits");
                  setCompletedBillData(null);
                  if (mainScrollRef.current) mainScrollRef.current.scrollTop = 0;
                  window.scrollTo({ top: 0, behavior: "instant" });
                }}
                className={`w-full flex items-center gap-3.5 px-3.5 py-3 rounded-xl font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer relative ${
                  activeTab === "outstanding_credits"
                    ? "bg-white text-[#1E3A8A] shadow-md"
                    : "text-white/90 hover:bg-white/20 hover:text-white"
                }`}
              >
                <CreditCard className="w-5 h-5 shrink-0" />
                Outstanding Credits
                {outstandingCreditCount > 0 && (
                  <span className="ml-auto min-w-[22px] h-[22px] px-1.5 rounded-full text-[10px] font-black flex items-center justify-center bg-white text-shop shadow-xs">
                    {outstandingCreditCount}
                  </span>
                )}
              </button>
            )}
            {role === "admin" && (
              <button
                onClick={() => {
                  setActiveTab("analytics");
                  setCompletedBillData(null);
                  if (mainScrollRef.current) mainScrollRef.current.scrollTop = 0;
                  window.scrollTo({ top: 0, behavior: "instant" });
                }}
                className={`w-full flex items-center gap-3.5 px-3.5 py-3 rounded-xl font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer ${
                  activeTab === "analytics"
                    ? "bg-white text-[#1E3A8A] shadow-md"
                    : "text-white/90 hover:bg-white/20 hover:text-white"
                }`}
              >
                <BarChart2 className="w-5 h-5 shrink-0" />
                Analytics Dashboard
              </button>
            )}
            {role === "admin" && (
              <button
                onClick={() => {
                  setActiveTab("inventory");
                  setCompletedBillData(null);
                  if (mainScrollRef.current) mainScrollRef.current.scrollTop = 0;
                  window.scrollTo({ top: 0, behavior: "instant" });
                }}
                className={`w-full flex items-center gap-3.5 px-3.5 py-3 rounded-xl font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer ${
                  activeTab === "inventory"
                    ? "bg-white text-[#1E3A8A] shadow-md"
                    : "text-white/90 hover:bg-white/20 hover:text-white"
                }`}
              >
                <Boxes className="w-5 h-5 shrink-0" />
                Inventory
              </button>
            )}
            {role === "admin" && (
              <button
                onClick={() => {
                  setActiveTab("expenses");
                  setCompletedBillData(null);
                  if (mainScrollRef.current) mainScrollRef.current.scrollTop = 0;
                  window.scrollTo({ top: 0, behavior: "instant" });
                }}
                className={`w-full flex items-center gap-3.5 px-3.5 py-3 rounded-xl font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer ${
                  activeTab === "expenses"
                    ? "bg-white text-[#1E3A8A] shadow-md"
                    : "text-white/90 hover:bg-white/20 hover:text-white"
                }`}
              >
                <Wallet className="w-5 h-5 shrink-0" />
                Expense Tracker
              </button>
            )}
            {role === "admin" && (
              <button
                onClick={() => {
                  setActiveTab("coupons");
                  setCompletedBillData(null);
                  if (mainScrollRef.current) mainScrollRef.current.scrollTop = 0;
                  window.scrollTo({ top: 0, behavior: "instant" });
                }}
                className={`w-full flex items-center gap-3.5 px-3.5 py-3 rounded-xl font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer ${
                  activeTab === "coupons"
                    ? "bg-white text-[#1E3A8A] shadow-md"
                    : "text-white/90 hover:bg-white/20 hover:text-white"
                }`}
              >
                <Tag className="w-5 h-5 shrink-0" />
                Coupons
              </button>
            )}
            {role === "admin" && (
              <button
                onClick={() => {
                  setActiveTab("birthdays");
                  setCompletedBillData(null);
                  if (mainScrollRef.current) mainScrollRef.current.scrollTop = 0;
                  window.scrollTo({ top: 0, behavior: "instant" });
                }}
                className={`w-full flex items-center gap-3.5 px-3.5 py-3 rounded-xl font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer ${
                  activeTab === "birthdays"
                    ? "bg-white text-[#1E3A8A] shadow-md"
                    : "text-white/90 hover:bg-white/20 hover:text-white"
                }`}
              >
                <Gift className="w-5 h-5 shrink-0" />
                Birthdays
              </button>
            )}
            {role === "admin" && (
              <button
                onClick={() => {
                  setActiveTab("store_settings");
                  setCompletedBillData(null);
                  if (mainScrollRef.current) mainScrollRef.current.scrollTop = 0;
                  window.scrollTo({ top: 0, behavior: "instant" });
                }}
                className={`w-full flex items-center gap-3.5 px-3.5 py-3 rounded-xl font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer ${
                  activeTab === "store_settings"
                    ? "bg-white text-[#1E3A8A] shadow-md"
                    : "text-white/90 hover:bg-white/20 hover:text-white"
                }`}
              >
                <Settings className="w-5 h-5 shrink-0" />
                Settings
              </button>
            )}
          </nav>

          {/* Bottom Footer Section (Logout + Staff Badge) - Pinned to Bottom */}
          <div className="flex-shrink-0 p-3 border-t border-white/20 mt-auto bg-shop space-y-2">
            <button
              onClick={handleLogout}
              className="w-full flex items-center gap-3 px-4 py-2.5 rounded-xl font-bold text-xs uppercase tracking-wider text-white bg-white/10 hover:bg-white/25 hover:shadow-md border border-white/20 transition-all cursor-pointer"
            >
              <LogOut className="w-5 h-5 shrink-0" />
              <span>LOG OUT</span>
            </button>
            <div className="p-2.5 rounded-xl bg-white/10 border border-white/20 flex items-center gap-2.5">
              <div className="w-7 h-7 rounded-full bg-white/20 border border-white/30 flex items-center justify-center text-white font-black text-xs uppercase shrink-0">
                {role === "admin" ? "A" : "S"}
              </div>
              <div className="min-w-0">
                <span className="text-[11px] font-bold text-white block uppercase tracking-wider truncate">
                  {role === "admin" ? "Admin Access" : "Staff Access"}
                </span>
              </div>
            </div>
          </div>
        </div>
      </aside>
      {/* Main Content Area */}
      <main
        ref={mainScrollRef}
        className="flex-1 h-screen overflow-y-auto overflow-x-hidden min-w-0 px-3 sm:px-8 lg:px-12 pt-3 pb-8 relative flex flex-col animate-in fade-in duration-300 bg-white"
      >
        {/* Global Top Navbar */}
        <header className="flex-shrink-0 flex flex-col sm:flex-row justify-between items-start sm:items-center py-4 border-b border-black/10 w-full mb-6 gap-4">
          <div className="flex items-center gap-4">
            {!isSidebarOpen && (
              <button
                onClick={() => setIsSidebarOpen(true)}
                className="w-9 h-9 bg-white border border-black/10 hover:bg-[#FFFFFF]/40 rounded-lg flex items-center justify-center transition-all shadow-sm cursor-pointer"
                title="Open Menu"
              >
                <Menu className="w-4.5 h-4.5 text-shop" />
              </button>
            )}
            <div>
              <h1 className="text-lg font-black text-[#000000] tracking-tight">
                {BRAND_EN.toUpperCase()}
              </h1>
            </div>
          </div>

          {/* OFFLINE / ONLINE Toggle (only shown when billing tab is active) */}
          {activeTab === "billing" && (
            <div className="flex items-center bg-[#FFFFFF]/60 border border-black/10 rounded-full p-1 shadow-sm">
              <button
                onClick={() => setIsOnline(false)}
                className={`flex items-center gap-2 px-4 py-1.5 rounded-full text-[10px] font-bold tracking-wider transition-all uppercase cursor-pointer ${!isOnline ? "bg-[#1D4ED8] text-[#FFFFFF] shadow-sm" : "text-[#000000] hover:text-[#000000]"}`}
              >
                <span className="w-2 h-2 rounded-full bg-white"></span>
                OFFLINE (POS)
              </button>
              <button
                onClick={() => setIsOnline(true)}
                className={`flex items-center gap-2 px-4 py-1.5 rounded-full text-[10px] font-bold tracking-wider transition-all uppercase cursor-pointer ${isOnline ? "bg-[#00A86B] text-[#FFFFFF] shadow-sm" : "text-[#000000] hover:text-[#000000]"}`}
              >
                <span className="w-2 h-2 rounded-full bg-[#00A86B]"></span>
                ONLINE ORDER
              </button>
            </div>
          )}
        </header>

        {/* Bill Generated — shown as a modal over the billing screen (not a new page) */}
        {completedBillData && (
          <div className="fixed inset-0 z-[390] flex items-center justify-center p-2 sm:p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="flex flex-col gap-4 w-full max-w-[640px] min-w-0 bg-white rounded-2xl shadow-2xl p-4 sm:p-5 max-h-[94vh] overflow-y-auto animate-in zoom-in-95 duration-200">
              {/* Header Bar */}
              <div className="flex justify-between items-center pb-2 border-b border-black/10">
                <div>
                  <div className="flex items-center gap-2">
                    <h1 className="text-xl sm:text-2xl font-black text-[#000000] tracking-tight">
                      Bill Generated
                    </h1>
                    <span
                      className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded ${completedBillData.isGst ? "bg-[#2F6FED]/10 text-shop" : "bg-black/5 text-[#111827]"}`}
                    >
                      {completedBillData.isGst ? "GST" : "Non-GST"}
                    </span>
                  </div>
                  <p className="text-sm font-mono font-black tracking-wider text-[#1E3A8A] mt-0.5">
                    #{(completedBillData as any).invoice_no || (completedBillData as any).invoiceNo || completedBillData.id}
                  </p>
                </div>
                <button
                  onClick={() => setCompletedBillData(null)}
                  aria-label="Close"
                  className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-[#1D4ED8] hover:border-[#1D4ED8] hover:text-white transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Payment Receipt Card */}
              <div className="bg-white rounded-xl p-4 sm:p-5 border border-black/10 shadow-xs space-y-3">
                <div className="text-[10px] font-extrabold text-gray-400 uppercase tracking-widest border-b border-gray-100 pb-2 flex justify-between items-center">
                  <span>Payment Receipt</span>
                  <span className="text-[9px] font-black text-shop bg-black/5 px-2 py-0.5 rounded">
                    {completedBillData.paymentMode === "CREDIT"
                      ? "Credit · Unpaid"
                      : (() => {
                          const l = paymentModeLabel(completedBillData);
                          return l === "SPLIT" ? "Split · Cash + GPay" : l === "GPAY" ? "GPay" : l === "CASH" ? "Cash" : l;
                        })()}
                  </span>
                </div>

                {/* Bill summary: subtotal, discount, coupon, GST split-up, delivery */}
                {(() => {
                  const bt = getOrderTotals(completedBillData);
                  const money = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
                  const row = (label: string, value: string, cls = "") => (
                    <div key={label} className="flex justify-between items-center text-xs">
                      <span className="font-semibold text-gray-600">{label}</span>
                      <span className={`font-bold text-black ${cls}`}>{value}</span>
                    </div>
                  );
                  return (
                    <div className="space-y-1.5 pb-2 border-b border-dashed border-gray-200">
                      {row("Subtotal", money(bt.subtotal))}
                      {bt.manualDiscount > 0 &&
                        row(
                          `Manual Discount${bt.discountType === "PERCENT" && bt.discountValue > 0 ? ` (${bt.discountValue}%)` : ""}`,
                          `-${money(bt.manualDiscount)}`,
                          "text-shop",
                        )}
                      {bt.couponDiscount > 0 &&
                        row(
                          `Coupon${(completedBillData as any).coupon_code ? ` (${(completedBillData as any).coupon_code})` : ""}`,
                          `-${money(bt.couponDiscount)}`,
                          "text-shop",
                        )}
                      {bt.gstAmount > 0 ? (
                        <>
                          {row(bt.taxMode === "exclusive" ? "Taxable Amount (before GST)" : "Taxable Amount", money(bt.taxableAmount))}
                          {row(`GST @ ${bt.gstPercent}% (${bt.taxMode === "exclusive" ? "added" : "included"})`, money(bt.gstAmount))}
                          {row(`CGST @ ${bt.gstPercent / 2}%`, money(bt.cgst))}
                          {row(`SGST @ ${bt.gstPercent / 2}%`, money(bt.sgst))}
                        </>
                      ) : (
                        row("GST", "Non-GST bill")
                      )}
                      {bt.deliveryFee > 0 && row("Delivery", money(bt.deliveryFee))}
                    </div>
                  );
                })()}

                <div className="flex justify-between items-center text-xs">
                  <span className="font-semibold text-gray-600">
                    Grand Total
                  </span>
                  <span className="text-xl font-black text-black">
                    ₹
                    {completedBillData.grandTotal.toLocaleString(undefined, {
                      minimumFractionDigits: 2,
                    })}
                  </span>
                </div>

                {/* Payment split-up for paid bills: method, cash / GPay split, advance paid earlier, balance */}
                {completedBillData.paymentMode !== "CREDIT" &&
                  buildPaymentRows(completedBillData).map((r, i) => (
                    <div key={i} className="flex justify-between items-center text-xs">
                      <span className="font-semibold text-gray-600 whitespace-pre">{r.label}</span>
                      <span
                        className={`text-sm ${r.strong ? "font-black" : "font-bold"} ${
                          r.tone === "good" ? "text-emerald-600" : r.tone === "bad" ? "text-rose-600" : "text-black"
                        }`}
                      >
                        {r.value}
                      </span>
                    </div>
                  ))}

                {/* Credit sale: what was paid now (nothing) */}
                {completedBillData.paymentMode === "CREDIT" && (
                  <div className="flex justify-between items-center text-xs">
                    <span className="font-semibold text-gray-600">Paid Now</span>
                    <span className="text-sm font-black text-black">₹0.00</span>
                  </div>
                )}

                {/* Credit sale: nothing received yet - show what is still owed */}
                {completedBillData.paymentMode === "CREDIT" && (
                  <div className="bg-amber-50 border border-amber-300 rounded-lg p-3 sm:p-3.5 flex justify-between items-center mt-1">
                    <span className="text-xs font-bold text-amber-900">Balance Due (on credit)</span>
                    <span className="text-base sm:text-lg font-black text-amber-900">
                      ₹{Number(completedBillData.grandTotal || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </span>
                  </div>
                )}
                {completedBillData.paymentMode === "CREDIT" && ((completedBillData as any).credit_due_date || (completedBillData as any).due_date) && (
                  <div className="flex justify-between items-center text-xs">
                    <span className="font-semibold text-gray-600">Payment Due Date</span>
                    <span className="font-black text-black">
                      {new Date(String((completedBillData as any).credit_due_date || (completedBillData as any).due_date)).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}
                    </span>
                  </div>
                )}

                {/* Change Returned Box — cash change only */}
                {completedBillData.paymentMode !== "GPAY" && completedBillData.paymentMode !== "CREDIT" && (
                  <div className="bg-[#F4F4F5] border border-[#E4E4E7] rounded-lg p-3 sm:p-3.5 flex justify-between items-center mt-1">
                    <span className="text-xs font-bold text-[#3B4A6B]">
                      Change Returned
                    </span>
                    <span className="text-base sm:text-lg font-black text-[#3B4A6B]">
                      ₹
                      {Math.max(
                        0,
                        (completedBillData as any).changeReturned ??
                          ((completedBillData.cashReceived || 0) > completedBillData.grandTotal
                            ? (completedBillData.cashReceived || 0) - completedBillData.grandTotal
                            : 0)
                      ).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </span>
                  </div>
                )}
              </div>

              {/* Action Buttons Bar */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <button
                  onClick={() => setPrintModalData({ id: completedBillData.id, type: "invoice" })}
                  className="bg-white border border-gray-300 hover:bg-gray-50 text-black h-11 px-3 rounded-xl font-black text-[10px] uppercase tracking-wider whitespace-nowrap flex items-center justify-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5 text-shop" />
                  Print Receipt
                </button>
                <button
                  onClick={() => resendWhatsApp(completedBillData)}
                  className="bg-[#10B981] hover:bg-[#059669] text-white h-11 px-3 rounded-xl font-black text-[10px] uppercase tracking-wider whitespace-nowrap flex items-center justify-center gap-1.5 shadow-sm transition-colors cursor-pointer"
                >
                  <svg
                    className="w-3.5 h-3.5"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                  >
                    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51a12.8 12.8 0 0 0-.57-.012c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z" />
                  </svg>
                  WhatsApp Invoice
                </button>
                <button
                  onClick={() => {
                    setCompletedBillData(null);
                    setActiveTab("billing");
                  }}
                  className="bg-[#1D4ED8] hover:bg-[#1E3A8A] text-white h-11 px-3 rounded-xl font-black text-[10px] uppercase tracking-wider whitespace-nowrap flex items-center justify-center gap-1.5 shadow-sm transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New Sale
                </button>
              </div>

              {/* Items Sold Card */}
              <div className="bg-white rounded-xl p-4 sm:p-5 border border-black/10 shadow-xs space-y-3">
                <div className="text-[10px] font-extrabold text-gray-400 uppercase tracking-widest border-b border-gray-100 pb-2">
                  Items Sold
                </div>

                <div className="space-y-2 max-h-[220px] overflow-y-auto pr-1">
                  {completedBillData.items.map((item, idx) => (
                    <div
                      key={idx}
                      className="flex justify-between items-center text-xs py-1 border-b border-gray-50 last:border-none"
                    >
                      <span className="font-semibold text-black">
                        {item.name}{" "}
                        <span className="text-gray-400 font-bold text-[10px] ml-1">
                          × {item.qty} {item.qty === 1 ? "piece" : "pieces"}
                        </span>
                      </span>
                      <span className="font-bold text-black">
                        ₹
                        {(item.price * item.qty).toLocaleString(undefined, {
                          minimumFractionDigits: 2,
                        })}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ── Advance Order created — shareable receipt modal ─────── */}
        {advanceReceipt && (
          <div className="fixed inset-0 z-[395] flex items-center justify-center p-2 sm:p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="flex flex-col gap-4 w-full max-w-[520px] min-w-0 bg-white rounded-2xl shadow-2xl p-4 sm:p-5 max-h-[94vh] overflow-y-auto animate-in zoom-in-95 duration-200">
              <div className="flex justify-between items-center pb-2 border-b border-black/10">
                <div>
                  <div className="flex items-center gap-2">
                    <h1 className="text-xl sm:text-2xl font-black text-[#000000] tracking-tight">
                      Advance Order Saved
                    </h1>
                    <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded bg-[#FEF3C7] text-[#B45309]">
                      Deposit
                    </span>
                  </div>
                  <p className="text-sm font-mono font-black tracking-wider text-[#1E3A8A] mt-0.5">
                    #{advanceReceipt.id}
                  </p>
                </div>
                <button
                  onClick={() => {
                    setAdvanceReceipt(null);
                    setActiveTab("advance");
                  }}
                  className="bg-[#1D4ED8] hover:bg-[#1E3A8A] text-white px-3.5 py-1.5 rounded-lg text-[10px] font-extrabold uppercase tracking-wider flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New Sale
                </button>
              </div>

              {/* Deposit Receipt Card */}
              <div className="bg-white rounded-xl p-4 sm:p-5 border border-black/10 shadow-xs space-y-3">
                <div className="text-[10px] font-extrabold text-gray-400 uppercase tracking-widest border-b border-gray-100 pb-2">
                  Advance Receipt — {advanceReceipt.customerName}
                </div>
                <div className="flex justify-between items-center text-xs">
                  <span className="font-semibold text-gray-600">Order Total</span>
                  <span className="text-lg font-black text-black">
                    ₹{advanceReceipt.total.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </span>
                </div>
                {/* Bill summary + how the deposit was paid (method / cash-GPay split) */}
                {(() => {
                  const ro = advanceReceiptToOrder(advanceReceipt);
                  const bt = getOrderTotals(ro);
                  const money = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
                  const line = (label: string, value: string, cls = "") => (
                    <div key={label} className="flex justify-between items-center text-xs">
                      <span className="font-semibold text-gray-600">{label}</span>
                      <span className={`font-bold text-black ${cls}`}>{value}</span>
                    </div>
                  );
                  const payRows = buildPaymentRows(ro).filter(
                    (r) => !["Bill Total:", "Balance Due:", "Due Date:"].includes(r.label),
                  );
                  return (
                    <>
                      <div className="space-y-1.5 pb-2 border-b border-dashed border-gray-200">
                        {line("Subtotal", money(bt.subtotal))}
                        {bt.manualDiscount > 0 && line(`Manual Discount${bt.discountType === "PERCENT" && bt.discountValue > 0 ? ` (${bt.discountValue}%)` : ""}`, `-${money(bt.manualDiscount)}`, "text-shop")}
                        {bt.couponDiscount > 0 && line(`Coupon${advanceReceipt.couponCode ? ` (${advanceReceipt.couponCode})` : ""}`, `-${money(bt.couponDiscount)}`, "text-shop")}
                        {bt.gstAmount > 0 ? (
                          <>
                            {line(bt.taxMode === "exclusive" ? "Taxable Amount (before GST)" : "Taxable Amount", money(bt.taxableAmount))}
                            {line(`GST @ ${bt.gstPercent}% (${bt.taxMode === "exclusive" ? "added" : "included"})`, money(bt.gstAmount))}
                            {line(`CGST @ ${bt.gstPercent / 2}%`, money(bt.cgst))}
                            {line(`SGST @ ${bt.gstPercent / 2}%`, money(bt.sgst))}
                          </>
                        ) : (
                          line("GST", "Non-GST bill")
                        )}
                        {bt.deliveryFee > 0 && line("Delivery", money(bt.deliveryFee))}
                      </div>
                      {payRows.map((r, i) => (
                        <div key={i} className="flex justify-between items-center text-xs">
                          <span className="font-semibold text-gray-600 whitespace-pre">{r.label}</span>
                          <span className={`text-sm ${r.strong ? "font-black text-[#166534]" : "font-bold text-black"}`}>{r.value}</span>
                        </div>
                      ))}
                    </>
                  );
                })()}
                <div className="bg-[#FEE2E2] border border-[#DC2626]/30 rounded-lg p-3 sm:p-3.5 flex justify-between items-center mt-1">
                  <span className="text-xs font-bold text-[#991B1B]">Balance Due</span>
                  <span className="text-base sm:text-lg font-black text-[#991B1B]">
                    ₹{advanceReceipt.balance.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </span>
                </div>
              </div>

              {/* Action Buttons Bar */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <button
                  onClick={() => printAdvanceReceipt(advanceReceipt.id)}
                  className="bg-white border border-gray-300 hover:bg-gray-50 text-black py-2.5 px-3 rounded-lg font-bold text-[10px] uppercase tracking-wider flex items-center justify-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5 text-shop" />
                  Print Receipt
                </button>
                <button
                  onClick={() => shareAdvanceReceiptWhatsApp(advanceReceipt)}
                  className="bg-[#10B981] hover:bg-[#059669] text-white py-2.5 px-3 rounded-lg font-bold text-[10px] uppercase tracking-wider flex items-center justify-center gap-1.5 shadow-sm transition-colors cursor-pointer"
                >
                  <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51a12.8 12.8 0 0 0-.57-.012c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z" />
                  </svg>
                  WhatsApp
                </button>
                <button
                  onClick={() => {
                    setAdvanceReceipt(null);
                    setActiveTab("advance");
                  }}
                  className="bg-[#1D4ED8] hover:bg-[#1E3A8A] text-white py-2.5 px-3 rounded-lg font-bold text-[10px] uppercase tracking-wider flex items-center justify-center gap-1.5 shadow-sm transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New Sale
                </button>
              </div>
            </div>
          </div>
        )}

        {activeTab === "billing" && (
            <div className="flex-1 flex flex-col gap-6 max-w-[1400px] min-w-0 mx-auto w-full">
              {/* Subheader Accent Bar and Title */}
              <div className="flex justify-between items-center py-2 border-b border-black/10 w-full">
                <div>
                  <h2 className="flex items-center gap-2.5 text-[28px] md:text-3xl font-black text-[#111111] tracking-tight leading-tight">
                    <span className="w-1.5 h-8 rounded-full bg-[#1D4ED8] flex-shrink-0 inline-block" />
                    <span>{isWholesale ? "Wholesale Billing" : "Retail Billing"}</span>
                    <span
                      className={`ml-1 rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider ${
                        isWholesale ? "bg-[#002A9A] text-white" : "bg-[#E6EEFD] text-[#002A9A]"
                      }`}
                    >
                      {isWholesale ? "Wholesale POS" : "Retail POS"}
                    </span>
                  </h2>
                  <p className="text-sm font-medium text-gray-500 leading-snug mt-1 ml-4">
                    {isWholesale
                      ? "Wholesale rates per kg · bills numbered WS-… · same inventory as retail"
                      : "Retail rates per kg · bills numbered INV-… · same inventory as wholesale"}
                  </p>
                </div>
              </div>

              {/* Grid Layout */}
              <div className="flex flex-col lg:flex-row gap-8 w-full">
                {/* Left Column */}
                <div className="w-full lg:w-[60%] xl:w-[65%] flex flex-col gap-6 h-auto lg:h-full">
                  {/* Customer Details */}
                  <div className="flex-shrink-0 bg-white border border-black/10 rounded-xl p-4 sm:p-6 shadow-sm hover:shadow-[0_8px_30px_rgb(0,0,0,0.06)] transition-all duration-300 relative z-20 group">
                    <h2 className="text-base font-black flex items-center gap-3 text-[#000000] mb-6 tracking-tight">
                      <User className="w-4 h-4 text-shop" />
                      Customer Details
                    </h2>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-x-6 gap-y-6">
                      <div className="relative">
                        <label className="block text-[10px] font-bold text-[#000000] uppercase tracking-[0.15em] mb-2">
                          Customer Name
                        </label>
                        <input
                          type="text"
                          autoComplete="off"
                          onFocus={() => setCustSuggestFor("name")}
                          onBlur={() => setCustSuggestFor(null)}
                          placeholder="Walk-in Customer"
                          className="w-full bg-[#FFFFFF]/40 border border-black/10 hover:border-black/10 focus:border-[#2F6FED] focus:bg-white rounded-lg px-4 py-2.5 text-[#000000] text-sm font-semibold focus:outline-none transition-colors placeholder:text-[#000000] placeholder:font-normal shadow-sm"
                          value={customerName}
                          onChange={(e) => {
                            setCustomerName(e.target.value);
                            setCustSuggestFor("name");
                          }}
                        />
                        {renderCustomerSuggestions("name")}
                      </div>
                      <div className="relative">
                        <label className="block text-[10px] font-bold text-[#000000] uppercase tracking-[0.15em] mb-2">
                          Mobile Number (WhatsApp)
                        </label>
                        <input
                          type="tel"
                          autoComplete="off"
                          onFocus={() => setCustSuggestFor("phone")}
                          onBlur={() => setCustSuggestFor(null)}
                          placeholder="Enter 10-digit number"
                          maxLength={10}
                          className="w-full bg-[#FFFFFF]/40 border border-black/10 hover:border-black/10 focus:border-[#2F6FED] focus:bg-white rounded-lg px-4 py-2.5 text-[#000000] text-sm font-semibold focus:outline-none transition-colors placeholder:text-[#000000] placeholder:font-normal shadow-sm"
                          value={customerPhone}
                          onChange={(e) => {
                            setCustomerPhone(e.target.value.replace(/\D/g, "").slice(0, 10));
                            setCustSuggestFor("phone");
                          }}
                        />
                        {renderCustomerSuggestions("phone")}
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-[#000000] uppercase tracking-[0.15em] mb-2 flex items-center justify-between">
                          <span className="flex items-center gap-1.5">
                            <Calendar className="w-3.5 h-3.5 text-shop" />
                            Bill Date
                          </span>
                          <span className="text-[9px] text-shop font-extrabold uppercase">
                            Custom / Past
                          </span>
                        </label>
                        <DateParts
                          max={new Date().toISOString().split("T")[0]}
                          className="w-full bg-[#FFFFFF]/40 border border-black/10 hover:border-black/10 focus:border-[#2F6FED] focus:bg-white rounded-lg px-4 py-2.5 text-[#000000] text-sm font-bold focus:outline-none transition-colors cursor-pointer shadow-sm"
                          value={customOrderDate}
                          onChange={(v: string) => setCustomOrderDate(v)}
                        />
                      </div>
                    </div>
                    <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-x-6">
                      <div>
                        <label className="block text-[10px] font-bold text-[#000000] uppercase tracking-[0.15em] mb-2">
                          Birthday (Optional)
                        </label>
                        <DateParts
                          max={new Date().toISOString().split("T")[0]}
                          className="w-full bg-[#FFFFFF]/40 border border-black/10 hover:border-black/10 focus:border-[#2F6FED] focus:bg-white rounded-lg px-4 py-2.5 text-[#000000] text-sm font-semibold focus:outline-none transition-colors cursor-pointer shadow-sm"
                          value={customerBirthday}
                          onChange={(v: string) => setCustomerBirthday(v)}
                        />
                      </div>
                      <div className="mt-6 md:mt-0">
                        <label className="block text-[10px] font-bold text-[#000000] uppercase tracking-[0.15em] mb-2">
                          Address (Optional)
                        </label>
                        <input
                          type="text"
                          autoComplete="off"
                          placeholder="Shop / delivery address"
                          className="w-full bg-[#FFFFFF]/40 border border-black/10 hover:border-black/10 focus:border-[#2F6FED] focus:bg-white rounded-lg px-4 py-2.5 text-[#000000] text-sm font-semibold focus:outline-none transition-colors placeholder:text-[#000000]/40 placeholder:font-normal shadow-sm"
                          value={customerAddress}
                          onChange={(e) => setCustomerAddress(e.target.value)}
                        />
                      </div>
                      <div className="mt-6 md:mt-0">
                        <label className="block text-[10px] font-bold text-[#000000] uppercase tracking-[0.15em] mb-2">
                          Party GST No. {isWholesale ? "" : "(Optional)"}
                        </label>
                        <input
                          type="text"
                          autoComplete="off"
                          maxLength={15}
                          placeholder="e.g. 33ABCDE1234F1Z5"
                          className="w-full bg-[#FFFFFF]/40 border border-black/10 hover:border-black/10 focus:border-[#2F6FED] focus:bg-white rounded-lg px-4 py-2.5 text-[#000000] text-sm font-semibold uppercase focus:outline-none transition-colors placeholder:text-[#000000]/40 placeholder:font-normal placeholder:normal-case shadow-sm"
                          value={partyGstNo}
                          onChange={(e) => setPartyGstNo(e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, ""))}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Order Items Ledger */}
                  <div className="flex-1 bg-white border border-black/10 rounded-xl shadow-sm hover:shadow-[0_8px_30px_rgb(0,0,0,0.06)] transition-all duration-300 flex flex-col overflow-visible">
                    <div className="flex-shrink-0 flex flex-col sm:flex-row justify-between items-start sm:items-center px-4 sm:px-6 pt-4 sm:pt-6 pb-2 border-b border-transparent gap-4">
                      <h2 className="text-base font-black flex items-center gap-3 text-[#000000] tracking-tight">
                        <Receipt className="w-4 h-4 text-shop" />
                        Order Items
                      </h2>
                      <div className="flex flex-wrap gap-2 w-full sm:w-auto justify-start sm:justify-end">
                        <button
                          onClick={clearOrder}
                          className="text-[10px] font-bold text-[#000000] bg-[#FFFFFF] hover:bg-[#FFFFFF] border border-black/10 px-4 py-2 rounded-lg uppercase tracking-wider flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Clear Order
                        </button>
                        <button
                          onClick={() => {
                            setNewCatName("");
                            setNewCatDesc("");
                            setNewCatPrice("");
                            setCatalogTargetRowId(null);
                            setShowCatalogModal(true);
                          }}
                          className="text-[10px] font-bold text-[#000000] bg-[#FFFFFF] hover:bg-[#FFFFFF] border border-black/10 px-4 py-2 rounded-lg uppercase tracking-wider flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <PackagePlus className="w-3.5 h-3.5 text-shop" />{" "}
                          Add To Catalog
                        </button>
                        <button
                          onClick={addItem}
                          className="text-[10px] font-bold text-shop bg-[#2F6FED]/5 hover:bg-[#2F6FED]/10 border border-[#2F6FED]/20 px-4 py-2 rounded-lg uppercase tracking-wider flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" /> Add Custom Item
                        </button>
                      </div>
                    </div>

                    <div className="px-4 sm:px-6 pt-2">
                      <BarcodeScannerInput
                        onItemScanned={handleScannedItem}
                        externalCode={externalScannedCode}
                        onExternalCodeHandled={handleExternalCodeHandled}
                      />
                    </div>

                    <div className="flex-1 px-4 sm:px-6 pb-4 sm:pb-6 overflow-visible">
                      {/* Table Header */}
                      <div className="hidden sm:grid grid-cols-12 gap-4 pb-3 border-b border-black/10 text-[9px] font-black text-[#000000] uppercase tracking-[0.15em] mt-4 mb-2">
                        <div className="col-span-6 pl-2">
                          Item Name / Description
                        </div>
                        <div className="col-span-6 grid grid-cols-[minmax(0,1fr)_110px_80px] gap-4">
                          <div className="text-center">Rate / Kg (₹)</div>
                          <div className="text-center">Weight (Kg)</div>
                          <div></div>
                        </div>
                      </div>

                      {/* Items List */}
                      <div className="space-y-4 pt-2 overflow-visible">
                        {items.map((item) => (
                          <div
                            key={item.id}
                            className="flex flex-col sm:grid sm:grid-cols-12 gap-3 sm:gap-4 items-stretch sm:items-center group border-b border-transparent pb-4 pt-1 overflow-visible relative"
                          >
                            {/* Item Name / Description Input + Catalog Button */}
                            <div className="col-span-6 relative flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full">
                              <input
                                type="text"
                                placeholder="Type custom item name..."
                                className="flex-1 bg-white border border-black/10 focus:border-[#2F6FED] rounded-lg px-4 py-2 text-xs font-semibold text-[#000000] focus:outline-none transition-colors placeholder:text-[#000000] min-w-0"
                                value={item.name}
                                onChange={(e) =>
                                  updateItem(item.id, "name", e.target.value)
                                }
                              />
                              <button
                                onClick={() => {
                                  setActiveCatalogRowId(
                                    activeCatalogRowId === item.id
                                      ? null
                                      : item.id,
                                  );
                                  setCatalogSearch("");
                                  setCatalogPicks([]);
                                }}
                                className="flex items-center justify-center gap-1.5 border border-[#2F6FED]/30 bg-[#2F6FED]/5 text-shop hover:bg-[#2F6FED]/10 px-3 py-2 rounded-lg text-[10px] font-bold transition-colors uppercase tracking-wider shrink-0 cursor-pointer w-full sm:w-auto"
                              >
                                <List className="w-3.5 h-3.5" />
                                Catalog
                              </button>

                              {/* Catalog Dropdown Popover */}
                              {activeCatalogRowId === item.id && (
                                <div className="absolute z-[80] top-full left-0 mt-1 w-full sm:w-80 max-w-[calc(100vw-2.5rem)] bg-[#FFFFFF] border-2 border-black/10 rounded-lg shadow-2xl overflow-hidden animate-in fade-in slide-in-from-top-2 duration-150">
                                  <div className="p-2 border-b border-black/10 bg-[#FFFFFF] space-y-2">
                                    <div className="flex items-center justify-between gap-2">
                                      <input
                                        type="text"
                                        placeholder="Search catalog items..."
                                        className="w-full bg-white border border-black/10 focus:border-[#2F6FED] rounded-md px-3 py-1.5 text-xs font-semibold focus:outline-none transition-colors"
                                        value={catalogSearch}
                                        onChange={(e) =>
                                          setCatalogSearch(e.target.value)
                                        }
                                        autoFocus
                                      />
                                      <button
                                        onClick={() =>
                                          setActiveCatalogRowId(null)
                                        }
                                        className="text-[#000000] hover:text-tertiary cursor-pointer"
                                      >
                                        <X className="w-4 h-4" />
                                      </button>
                                    </div>
                                    <select
                                      value={activeCategory}
                                      onChange={(e) =>
                                        setActiveCategory(e.target.value)
                                      }
                                      className="w-full bg-white border border-black/10 focus:border-[#2F6FED] rounded-md px-3 py-1.5 text-xs font-bold text-[#000000] focus:outline-none transition-colors cursor-pointer"
                                    >
                                      <option value="ALL">All categories</option>
                                      {categories.map((c) => (
                                        <option key={c.id} value={c.name}>
                                          {c.name}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                  <div className="max-h-72 overflow-y-auto">
                                    {(() => {
                                      // Listed category by category (in category order), others last.
                                      const rank = (c: CatalogItem) => {
                                        const i = categories.findIndex((k) => k.name === (c.category || "General"));
                                        return i < 0 ? categories.length : i;
                                      };
                                      const list = billingCatalog.filter(
                                        (c) =>
                                          (activeCategory === "ALL" ||
                                            (c.category || "General") ===
                                              activeCategory) &&
                                          [c.name, c.nameTa, c.barcode].some((f) =>
                                            (f || "")
                                              .toLowerCase()
                                              .includes(catalogSearch.trim().toLowerCase()),
                                          ),
                                      );
                                      list.sort((x, y) => rank(x) - rank(y));
                                      return list.length > 0 ? (
                                        list.map((catItem, idx) => {
                                          const picked = catalogPicks.includes(catItem.id);
                                          return (
                                            <Fragment key={catItem.id}>
                                            {(idx === 0 || rank(list[idx - 1]) !== rank(catItem)) && (
                                              <div className="sticky top-0 z-10 border-y border-black/10 bg-[#F3F7FF] px-4 py-1.5 text-[10px] font-black uppercase tracking-[0.15em] text-[#1E3A8A]">
                                                {catItem.category || "General"}
                                              </div>
                                            )}
                                            <div
                                              className="w-full flex items-center border-b border-transparent last:border-0 hover:bg-[#F7F9FE] transition-colors"
                                            >
                                              <button
                                                type="button"
                                                role="checkbox"
                                                aria-checked={picked}
                                                className={`relative flex-1 text-left pl-12 pr-4 py-2.5 flex flex-col cursor-pointer ${picked ? "bg-[#2F6FED]/10" : ""}`}
                                                onClick={() => toggleCatalogPick(catItem.id)}
                                              >
                                                <span
                                                  className={`absolute left-4 top-1/2 -translate-y-1/2 flex h-4 w-4 items-center justify-center rounded border text-[11px] font-black leading-none ${picked ? "border-[#1D4ED8] bg-[#1D4ED8] text-white" : "border-black/30 bg-white text-transparent"}`}
                                                >
                                                  ✓
                                                </span>
                                                <div className="flex justify-between items-center w-full">
                                                  <span className="text-xs font-bold text-[#000000]">
                                                    {catItem.name}
                                                  </span>
                                                </div>
                                                {catItem.desc && (
                                                  <span className="text-[10px] font-semibold uppercase tracking-wider text-[#000000] mt-0.5">
                                                    {catItem.desc}
                                                  </span>
                                                )}
                                                {catItem.nameTa && (
                                                  <span className="text-[10px] font-semibold text-[#000000]/60 mt-0.5">
                                                    {catItem.nameTa}
                                                  </span>
                                                )}
                                                {catItem.price !==
                                                  undefined && (
                                                  <span className="text-[10px] font-bold text-shop mt-0.5">
                                                    ₹{catItem.price}/kg
                                                    {catItem.isCustomerRate && (
                                                      <span className="ml-1.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[9px] font-black uppercase text-emerald-700">
                                                        Customer rate
                                                      </span>
                                                    )}
                                                  </span>
                                                )}
                                              </button>
                                              <div className="flex shrink-0">
                                                <button
                                                  onClick={(e) => {
                                                    e.stopPropagation();
                                                    openEditCatalog(
                                                      catalog.find(
                                                        (c) => c.id === (catItem.baseId ?? catItem.id),
                                                      ) ?? catItem,
                                                      item.id,
                                                    );
                                                    setActiveCatalogRowId(null);
                                                  }}
                                                  className="px-3 py-2.5 text-[#000000] hover:text-shop transition-colors cursor-pointer"
                                                  title="Edit item"
                                                >
                                                  <Pencil className="w-4 h-4" />
                                                </button>
                                                <button
                                                  onClick={(e) => {
                                                    e.stopPropagation();
                                                    if (
                                                      window.confirm(
                                                        "Are you sure you want to delete this item from the catalog?",
                                                      )
                                                    ) {
                                                      deleteFromCatalog(
                                                        catItem.baseId ?? catItem.id,
                                                      );
                                                    }
                                                  }}
                                                  className="px-3 py-2.5 text-[#000000] hover:text-tertiary transition-colors cursor-pointer"
                                                  title="Delete item"
                                                >
                                                  <Trash2 className="w-4 h-4" />
                                                </button>
                                              </div>
                                            </div>
                                            </Fragment>
                                          );
                                        })
                                      ) : (
                                        <div className="px-4 py-4 text-center">
                                          <div className="text-xs text-[#000000] font-semibold mb-2">
                                            No items match "{catalogSearch}"
                                          </div>
                                          <button
                                            onClick={() => {
                                              setNewCatName(catalogSearch);
                                              setCatalogTargetRowId(item.id);
                                              setShowCatalogModal(true);
                                              setActiveCatalogRowId(null);
                                            }}
                                            className="text-[10px] font-bold text-shop bg-[#2F6FED]/10 hover:bg-[#2F6FED]/20 px-3 py-1.5 rounded uppercase tracking-wider transition-colors cursor-pointer"
                                          >
                                            + Add to Catalog
                                          </button>
                                        </div>
                                      );
                                    })()}
                                  </div>
                                  <div className="flex items-center gap-2 border-t border-black/10 bg-white p-2">
                                    {catalogPicks.length > 0 && (
                                      <button
                                        type="button"
                                        onClick={() => setCatalogPicks([])}
                                        className="px-3 py-2 rounded-md text-[10px] font-bold uppercase tracking-wider text-black/60 hover:text-black cursor-pointer"
                                      >
                                        Clear
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      disabled={catalogPicks.length === 0}
                                      onClick={() => addCatalogPicks(item.id)}
                                      className="flex-1 rounded-md bg-[#1D4ED8] py-2 text-[10px] font-black uppercase tracking-wider text-white hover:bg-[#002A9A] disabled:cursor-not-allowed disabled:bg-gray-300 cursor-pointer"
                                    >
                                      {catalogPicks.length === 0
                                        ? "Tick products to add"
                                        : `Add ${catalogPicks.length} product${catalogPicks.length === 1 ? "" : "s"}`}
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>

                            {/* Price, Qty, and Trash (Grid on mobile to prevent overflow, grid on desktop) */}
                            <div className="col-span-6 grid grid-cols-[minmax(0,1fr)_auto_auto] sm:grid-cols-[minmax(0,1fr)_110px_80px] gap-2 sm:gap-4 w-full items-center">
                              {/* Price Input */}
                              <div className="flex items-center gap-1.5 sm:gap-2 sm:block min-w-0 w-full">
                                <span className="text-[10px] font-bold text-[#000000] uppercase sm:hidden shrink-0">
                                  Rate/Kg:
                                </span>
                                <input
                                  type="number"
                                  className="w-full min-w-0 text-center bg-white border border-black/10 focus:border-[#2F6FED] rounded-lg px-2 sm:px-3 py-2 text-xs font-semibold text-[#000000] focus:outline-none transition-colors"
                                  value={item.price || ""}
                                  onChange={(e) => {
                                    updateItem(
                                      item.id,
                                      "price",
                                      parseFloat(e.target.value) || 0,
                                    );
                                    if (item.customerRate) updateItem(item.id, "customerRate", false);
                                  }}
                                  onWheel={(e) => e.currentTarget.blur()}
                                  placeholder="0"
                                />
                                {item.customerRate && (
                                  <span className="mt-1 block text-center text-[9px] font-black uppercase tracking-wider text-emerald-700">
                                    Customer rate
                                  </span>
                                )}
                              </div>

                              {/* Quantity Counter */}
                              <div className="flex items-center justify-end gap-1.5 sm:gap-2 sm:block shrink-0">
                                <span className="text-[10px] font-bold text-[#000000] uppercase sm:hidden shrink-0">
                                  Kg:
                                </span>
                                <div className="flex items-center border border-black/10 bg-white rounded-lg overflow-hidden h-[36px] w-[110px] sm:w-full sm:max-w-[110px] shrink-0">
                                  <button
                                    className="w-7 h-full flex items-center justify-center text-[#000000] hover:bg-[#FFFFFF] hover:text-tertiary font-bold text-xs transition-colors cursor-pointer"
                                    onClick={() =>
                                      handleQtyChange(item.id, item.qty > 1 ? item.qty - 1 : item.qty)
                                    }
                                  >
                                    −
                                  </button>
                                  <div className="flex-1 min-w-0">
                                    <QtyInput value={item.qty} onChange={(n) => handleQtyChange(item.id, n)} />
                                  </div>
                                  <button
                                    className="w-7 h-full flex items-center justify-center text-[#000000] hover:bg-[#FFFFFF] hover:text-tertiary font-bold text-xs transition-colors cursor-pointer"
                                    onClick={() =>
                                      handleQtyChange(item.id, item.qty + 1)
                                    }
                                  >
                                    +
                                  </button>
                                </div>
                              </div>

                              {/* Trash Button */}
                              <div className="flex justify-end gap-1.5 shrink-0">
                                <button
                                  onClick={() => removeItem(item.id)}
                                  className="text-[#000000] hover:text-[#1E3A8A] hover:bg-[#F4F4F5] p-2 rounded-lg border border-black/10 hover:border-transparent transition-colors flex items-center justify-center cursor-pointer"
                                  title="Remove Item"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>{" "}
                {/* Right Column - Premium Light Order Panel */}
                <div className="w-full lg:w-[40%] xl:w-[35%] flex flex-col shrink-0 bg-white text-[#000000] border border-black/10 rounded-2xl shadow-sm lg:sticky lg:top-28 lg:self-start transition-all duration-500 hover:shadow-[0_8px_30px_rgb(0,0,0,0.06)] hover:-translate-y-1 overflow-hidden group">
                  <div className="p-4 sm:p-6 pb-4 border-b border-black/10 flex justify-between items-center bg-[#FFFFFF]">
                    <h2 className="text-base font-black flex items-center gap-3 text-[#000000] tracking-tight">
                      <ShoppingBag className="w-4 h-4 text-shop" />
                      Current Order
                    </h2>
                    <span
                      className={`flex items-center gap-2 bg-white border border-black/10 px-3 py-1 rounded-full font-bold text-[9px] ${isOnline ? "text-[#00A86B]" : "text-[#1E3A8A]"}`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${isOnline ? "bg-[#00A86B]" : "bg-[#1D4ED8]"}`}
                      ></span>
                      {isOnline ? "ONLINE ORDER" : "OFFLINE (POS)"}
                    </span>
                  </div>

                  <div className="p-4 sm:p-6 space-y-5">
                    {/* Customer Details Box */}
                    <div className="bg-[#FFFFFF]/40 border border-black/10 rounded-xl p-4 space-y-2.5">
                      <div className="flex justify-between items-center text-xs">
                        <span className="text-[#000000] font-semibold">
                          SOURCE
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[9px] font-bold tracking-widest border ${isOnline ? "border-[#00A86B] text-[#00A86B] bg-[#00A86B]/10" : "border-[#1D4ED8] text-[#1E3A8A] bg-[#1D4ED8]/10"}`}
                        >
                          {isOnline ? "ONLINE" : "OFFLINE"}
                        </span>
                      </div>
                      <div className="flex justify-between items-center text-xs">
                        <span className="text-[#000000] font-semibold">
                          CUSTOMER
                        </span>
                        <span className="font-bold text-[#000000] truncate max-w-[65%] text-right">
                          {customerName || "-"}
                        </span>
                      </div>
                      <div className="flex justify-between items-center text-xs">
                        <span className="text-[#000000] font-semibold">
                          PHONE
                        </span>
                        <span className="font-bold text-[#000000]">
                          {customerPhone || "-"}
                        </span>
                      </div>

                      {/* Items summary list inside customer details box */}
                      <div className="border-t border-black/10 pt-2.5 mt-2.5">
                        {items.filter((i) => i.name).length === 0 ? (
                          <div className="text-center py-2 text-[10px] text-[#000000] font-semibold italic">
                            No items added yet
                          </div>
                        ) : (
                          <div className="max-h-24 overflow-y-auto space-y-1.5 scrollbar-thin pr-1">
                            {items
                              .filter((i) => i.name)
                              .map((item) => (
                                <div
                                  key={item.id}
                                  className="flex justify-between items-center text-[10px]"
                                >
                                  <span className="text-[#000000] font-semibold">
                                    {item.qty}x {item.name}
                                  </span>
                                  <span className="font-bold text-shop">
                                    ₹{formatINR(item.price * item.qty)}
                                  </span>
                                </div>
                              ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Discounts section */}
                    <div className="space-y-4 pt-1">
                      {/* Manual Discount */}
                      <div>
                        <label className="block text-[10px] font-bold text-[#000000] uppercase tracking-[0.1em] mb-1.5">
                          Manual Discount
                        </label>
                        <div className="flex gap-2">
                          <select
                            value={discountType}
                            onChange={(e) => {
                              setDiscountType(
                                e.target.value as "fixed" | "percent",
                              );
                              setSelectedCoupon("none");
                            }}
                            className="bg-white border border-black/10 text-[#000000] rounded-lg px-3 py-2 text-xs font-bold focus:outline-none focus:border-[#2F6FED] cursor-pointer"
                          >
                            <option value="fixed">₹</option>
                            <option value="percent">%</option>
                          </select>
                          <input
                            type="number"
                            className="flex-1 text-right bg-white border border-black/10 rounded-lg px-3 py-2 text-xs font-bold text-[#000000] placeholder:text-[#000000] focus:outline-none focus:border-[#2F6FED] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none min-w-0"
                            value={discountValue || ""}
                            onWheel={(e) => e.currentTarget.blur()}
                            onChange={(e) => {
                              setDiscountValue(parseFloat(e.target.value) || 0);
                              setSelectedCoupon("none");
                            }}
                            placeholder="0"
                          />
                        </div>
                      </div>

                      {/* Coupon Discount Section */}
                      <div>
                        <label className="block text-[10px] font-bold text-[#000000] uppercase tracking-[0.1em] mb-1.5 flex items-center justify-between">
                          <span>Coupon Discount</span>
                          {appliedCoupon && (
                            <span className="text-shop font-black">{appliedCoupon.code} applied</span>
                          )}
                        </label>
                        {appliedCoupon ? (
                          <div className="flex items-center justify-between p-2 rounded-lg bg-white border border-[#2F6FED]/30 text-xs">
                            <span className="font-bold text-shop">{appliedCoupon.code} ({appliedCoupon.percentage}% off)</span>
                            <div className="flex items-center gap-2">
                              <span className="font-black text-[#111111]">-₹{appliedCoupon.discountAmount.toFixed(2)}</span>
                              <button
                                type="button"
                                onClick={handleRemoveCoupon}
                                className="text-gray-500 hover:text-red-600 font-bold px-1.5 py-0.5 rounded cursor-pointer"
                              >
                                ✕
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex gap-2">
                            <input
                              type="text"
                              value={couponCodeInput}
                              onChange={(e) => {
                                setCouponCodeInput(e.target.value.toUpperCase());
                                setCouponValidationMessage(null);
                              }}
                              placeholder="e.g. WELCOME10"
                              className="flex-1 uppercase font-bold tracking-wider bg-white border border-black/10 rounded-lg px-3 py-2 text-xs text-[#000000] placeholder:text-gray-400 focus:outline-none focus:border-[#2F6FED]"
                            />
                            <button
                              type="button"
                              onClick={handleApplyCoupon}
                              disabled={isValidatingCoupon || !couponCodeInput.trim()}
                              className="px-3.5 py-2 rounded-lg bg-[#1D4ED8] text-white text-xs font-bold uppercase tracking-wider hover:brightness-95 disabled:opacity-50 transition-all cursor-pointer"
                            >
                              {isValidatingCoupon ? "..." : "Apply"}
                            </button>
                          </div>
                        )}
                        {couponValidationMessage && (
                          <p className={`text-[10px] font-bold mt-1 ${couponValidationMessage.type === 'success' ? 'text-emerald-600' : 'text-red-600'}`}>
                            {couponValidationMessage.text}
                          </p>
                        )}
                      </div>

                      {/* Subtotal & Delivery Breakdown */}
                      <div className="space-y-2.5 pt-2 border-t border-black/10">
                        <div className="flex justify-between items-center text-xs font-semibold">
                          <span className="text-[#000000]">
                            Subtotal (
                            {items
                              .filter((i) => i.name)
                              .reduce((sum, i) => sum + i.qty, 0)}{" "}
                            items){" "}
                            {applyGST && (
                              <span className="text-[9px] font-bold text-[#3B4A6B] uppercase">
                                ({taxMode === "inclusive" ? "incl. GST" : "excl. GST"})
                              </span>
                            )}
                          </span>
                          <span className="font-bold text-[#000000] font-mono">
                            ₹
                            {subtotal.toLocaleString("en-IN", {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </span>
                        </div>
                        {appliedCoupon && (
                          <div className="flex justify-between items-center text-xs font-semibold text-shop">
                            <span>Coupon Discount ({appliedCoupon.code})</span>
                            <span className="font-bold font-mono">
                              -₹{appliedCoupon.discountAmount.toFixed(2)}
                            </span>
                          </div>
                        )}

                        <div className="flex justify-between items-center text-xs font-semibold">
                          <span className="text-[#000000]">Delivery</span>
                          <input
                            type="number"
                            className="w-20 text-right bg-white border border-black/10 rounded-lg px-2.5 py-1.5 text-xs font-bold text-[#000000] placeholder:text-[#000000] focus:outline-none focus:border-[#2F6FED]"
                            value={deliveryFee || ""}
                            onWheel={(e) => e.currentTarget.blur()}
                            onChange={(e) =>
                              setDeliveryFee(parseFloat(e.target.value) || 0)
                            }
                            placeholder="0"
                          />
                        </div>

                        {/* Bill Type: GST Invoice vs Non-GST Bill */}
                        <div className="pt-2 space-y-2.5">
                          <div className="flex items-center bg-[#FFFFFF] border border-black/10 rounded-full p-1 w-full">
                            <button
                              type="button"
                              onClick={() => setGstBill(false)}
                              className={`flex-1 py-1.5 rounded-full text-[10px] font-bold tracking-wider uppercase transition-all cursor-pointer ${!applyGST ? "bg-[#1D4ED8] text-white shadow-sm" : "text-[#000000]"}`}
                            >
                              Non-GST Bill
                            </button>
                            <button
                              type="button"
                              onClick={() => setGstBill(true)}
                              className={`flex-1 py-1.5 rounded-full text-[10px] font-bold tracking-wider uppercase transition-all cursor-pointer ${applyGST ? "bg-[#1D4ED8] text-white shadow-sm" : "text-[#000000]"}`}
                            >
                              GST Invoice
                            </button>
                          </div>

                          {applyGST && (
                            <div className="space-y-2 p-2.5 bg-gray-50/80 border border-black/10 rounded-xl">
                              {/* Tax Mode Selector */}
                              <div className="flex items-center bg-white border border-black/10 rounded-lg p-0.5 w-full gap-1">
                                <button
                                  type="button"
                                  onClick={() => setTaxMode("exclusive")}
                                  className={`flex-1 py-1 rounded-md text-[10px] font-bold tracking-wider uppercase transition-all cursor-pointer ${
                                    taxMode === "exclusive"
                                      ? "bg-[#1D4ED8] text-white shadow-xs"
                                      : "text-[#000000] hover:bg-black/5"
                                  }`}
                                >
                                  Exclusive (+GST)
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setTaxMode("inclusive")}
                                  className={`flex-1 py-1 rounded-md text-[10px] font-bold tracking-wider uppercase transition-all cursor-pointer ${
                                    taxMode === "inclusive"
                                      ? "bg-[#1D4ED8] text-white shadow-xs"
                                      : "text-[#000000] hover:bg-black/5"
                                  }`}
                                >
                                  Inclusive (Tax incl.)
                                </button>
                              </div>

                              <div className="flex justify-between items-center">
                                <span className="text-xs font-bold text-[#000000] uppercase tracking-wider">
                                  GST Rate
                                </span>
                                <div className="flex items-center gap-1">
                                  <input
                                    type="number"
                                    className="w-14 text-right bg-white border border-black/10 rounded-lg px-2 py-1 text-xs font-bold text-[#000000] focus:outline-none focus:border-[#2F6FED] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                    value={gstPercentage || ""}
                                    onChange={(e) =>
                                      setGstPercentage(
                                        parseFloat(e.target.value) || 0,
                                      )
                                    }
                                    placeholder="%"
                                  />
                                  <span className="text-xs font-bold text-[#000000]">
                                    %
                                  </span>
                                </div>
                              </div>

                              <div className="flex justify-between items-center text-xs text-gray-600">
                                <span>{taxMode === "inclusive" ? "Taxable Base Value" : "Taxable Amount (before GST)"}</span>
                                <span className="font-bold text-black font-mono">
                                  ₹{taxableAmount.toLocaleString("en-IN", {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2,
                                  })}
                                </span>
                              </div>

                              <div className="flex justify-between items-center text-xs font-semibold">
                                <span className="text-[#000000]">
                                  GST Total ({taxMode === "inclusive" ? `included @ ${gstPercentage || 0}%` : `+${gstPercentage || 0}% added`})
                                </span>
                                <span className="text-xs font-bold text-shop font-mono">
                                  ₹{gstAmount.toLocaleString("en-IN", {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2,
                                  })}
                                </span>
                              </div>

                              {gstPercentage > 0 && gstAmount > 0 && (
                                <div className="flex justify-between items-center text-[10px] font-semibold text-gray-500 pl-1 border-t border-black/5 pt-1">
                                  <span>
                                    CGST ({(gstPercentage / 2).toFixed(1)}%) ₹
                                    {cgstAmount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                  </span>
                                  <span className="font-mono">
                                    SGST ({(gstPercentage / 2).toFixed(1)}%) ₹
                                    {sgstAmount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                  </span>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Financial Option — payment method */}
                      <div className="pt-2 space-y-1.5">
                        <span className="block text-[9px] font-bold text-[#000000] uppercase tracking-wider">
                          Financial Option
                        </span>
                        <div className="grid grid-cols-4 gap-1.5">
                          {POS_PAYMENT_MODES.map((mode) => (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => {
                                if (mode === "CREDIT") {
                                  setShowAdvanceSaveModal(false);
                                  setAdvDeposit(0);
                                  setAdvDeliveryDate("");
                                  setAdvNotes("");
                                }
                                if (mode === "GPAY") setCashReceived(0);
                                setPaymentMode(mode);
                              }}
                              className={`py-1.5 rounded-lg text-[10px] font-bold tracking-wider uppercase transition-all cursor-pointer border ${
                                paymentMode === mode
                                  ? "bg-[#1D4ED8] text-white border-[#1D4ED8] shadow-sm"
                                  : "bg-white text-[#000000] border-black/10 hover:border-[#1D4ED8]"
                              }`}
                            >
                              {mode === "GPAY" ? "UPI" : mode === "SPLIT" ? "Split" : mode === "CREDIT" ? "Credit" : mode}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Grand Total */}
                      <div className="flex justify-between items-center text-sm font-bold pt-4 border-t border-black/10">
                        <span className="text-[#000000] uppercase tracking-wider">
                          Grand Total
                        </span>
                        <span className="text-xl text-shop font-black font-mono">
                          ₹
                          {grandTotal.toLocaleString("en-IN", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </span>
                      </div>

                      {/* Payment inputs — per selected method */}
                      {paymentMode === "CREDIT" ? (
                        <div className="mt-3 p-3 bg-amber-50/80 border border-amber-300 rounded-xl space-y-2">
                          <label className="block text-xs font-bold uppercase tracking-wider text-amber-900">
                            CREDIT SALE — DUE DATE <span className="text-red-500">*</span>
                          </label>
                          <DateParts
                            value={creditDueDate}
                            onChange={(v: string) => setCreditDueDate(v)}
                            min={new Date().toISOString().split("T")[0]}
                            className="w-full bg-white border border-amber-300 rounded-lg px-3 py-2 text-sm text-[#111111] font-medium focus:ring-2 focus:ring-[#2F6FED] focus:outline-none"
                            required
                          />
                          <p className="text-[11px] font-medium text-amber-800 leading-tight">
                            This sale is billed on credit. It shows as outstanding until marked paid, and you'll get an alert when the due date arrives.
                          </p>
                        </div>
                      ) : paymentMode === "SPLIT" ? (
                        <div className="bg-[#FFFFFF]/40 border border-black/10 rounded-xl p-4 mt-2 space-y-3">
                          <span className="block text-[9px] font-bold text-[#000000] uppercase tracking-wider">
                            Split Payment
                          </span>
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[10px] font-bold text-[#000000] mb-1.5">
                                Cash (₹)
                              </label>
                              <input
                                type="number"
                                className="w-full bg-white border border-black/10 focus:border-[#2F6FED] rounded-lg px-3 py-2 text-base font-bold text-[#000000] placeholder:text-[#000000] focus:outline-none transition-colors"
                                value={splitCash || ""}
                                onWheel={(e) => e.currentTarget.blur()}
                                onChange={(e) => {
                                  const v = parseFloat(e.target.value) || 0;
                                  setSplitCash(v);
                                  setSplitGpay(Math.max(0, Math.round((grandTotal - v) * 100) / 100));
                                }}
                                placeholder="0.00"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold text-[#000000] mb-1.5">
                                GPay (₹)
                              </label>
                              <input
                                type="number"
                                className="w-full bg-white border border-black/10 focus:border-[#2F6FED] rounded-lg px-3 py-2 text-base font-bold text-[#000000] placeholder:text-[#000000] focus:outline-none transition-colors"
                                value={splitGpay || ""}
                                onWheel={(e) => e.currentTarget.blur()}
                                onChange={(e) => {
                                  const v = parseFloat(e.target.value) || 0;
                                  setSplitGpay(v);
                                  setSplitCash(Math.max(0, Math.round((grandTotal - v) * 100) / 100));
                                }}
                                placeholder="0.00"
                              />
                            </div>
                          </div>
                          <div className="flex justify-between items-center text-xs pt-1 border-t border-black/10">
                            <span className="font-bold text-[#000000] uppercase tracking-[0.05em]">
                              Total Received
                            </span>
                            <span className="font-black text-sm text-shop font-mono">
                              ₹
                              {(splitCash + splitGpay).toLocaleString("en-IN", {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}
                            </span>
                          </div>
                          {splitCash + splitGpay < grandTotal ? (
                            <div className="flex justify-between items-center text-xs">
                              <span className="font-bold text-[#000000] uppercase tracking-[0.05em]">
                                Balance Remaining
                              </span>
                              <span className="font-black text-sm text-[#DC2626] font-mono">
                                ₹
                                {(grandTotal - (splitCash + splitGpay)).toLocaleString("en-IN", {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2,
                                })}
                              </span>
                            </div>
                          ) : (
                            <div className="flex justify-between items-center text-xs">
                              <span className="font-bold text-[#000000] uppercase tracking-[0.05em]">
                                Change to Return
                              </span>
                              <span className="font-black text-sm text-[#00A86B] font-mono">
                                ₹
                                {(splitCash + splitGpay - grandTotal).toLocaleString("en-IN", {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2,
                                })}
                              </span>
                            </div>
                          )}
                        </div>
                      ) : paymentMode === "GPAY" ? (
                        <UpiPaymentPanel
                          amount={grandTotal}
                          customerName={customerName}
                          customerPhone={customerPhone}
                          upiVia={upiVia}
                          onUpiViaChange={setUpiVia}
                          onOpenSettings={() => setActiveTab("store_settings")}
                        />
                      ) : (
                        <div className="bg-[#FFFFFF]/40 border border-black/10 rounded-xl p-4 mt-2">
                          <span className="block text-[9px] font-bold text-[#000000] uppercase tracking-wider mb-0.5">
                            {paymentMode === "CASH" ? "Cash Payment" : "GPay Payment"}
                          </span>
                          <label className="block text-[10px] font-bold text-[#000000] mb-2.5">
                            {paymentMode === "CASH" ? "Amount Received (₹)" : "GPay Amount (₹)"}
                          </label>
                          <input
                            type="number"
                            className="w-full bg-white border border-black/10 focus:border-[#2F6FED] rounded-lg px-3 py-2 text-base font-bold text-[#000000] placeholder:text-[#000000] focus:outline-none transition-colors"
                            value={cashReceived || ""}
                            onWheel={(e) => e.currentTarget.blur()}
                            onChange={(e) =>
                              setCashReceived(parseFloat(e.target.value) || 0)
                            }
                            placeholder="0.00"
                          />
                        </div>
                      )}

                      {/* Change Return — cash only */}
                      {paymentMode === "CASH" && cashReceived > 0 && (
                        <div className="flex justify-between items-center bg-white border border-black/10 rounded-lg p-3 text-xs">
                          <span className="font-bold text-[#000000] uppercase tracking-[0.05em]">
                            Change Return
                          </span>
                          <span
                            className={`font-black text-sm font-mono ${cashReceived >= grandTotal ? "text-[#00A86B]" : "text-[#1E3A8A]"}`}
                          >
                            ₹
                            {Math.max(
                              0,
                              cashReceived - grandTotal,
                            ).toLocaleString("en-IN", {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </span>
                        </div>
                      )}

                      {/* Complete Sale — saves the order to the database */}
                      <button
                        onClick={() => completeSale()}
                        disabled={isSubmittingOrder}
                        className={`w-full mt-2 bg-[#1D4ED8] hover:bg-[#1E3A8A] text-white py-3 rounded-lg font-black text-[11px] uppercase tracking-[0.1em] flex items-center justify-center gap-2 transition-all active:scale-[0.98] shadow-[0_4px_14px_rgba(63,63,70,0.35)] ${
                          isSubmittingOrder
                            ? "opacity-60 cursor-not-allowed"
                            : "cursor-pointer"
                        }`}
                      >
                        {isSubmittingOrder ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Processing Sale...</span>
                          </>
                        ) : (
                          <>
                            <Check className="w-4 h-4" />
                            <span>Complete Sale</span>
                          </>
                        )}
                      </button>

                      {/* Save as Advance Order — conditionally hidden when CREDIT financial option is selected */}
                      {paymentMode !== "CREDIT" && (
                        <button
                          onClick={openAdvanceSaveModal}
                          disabled={isSubmittingOrder}
                          className={`w-full mt-2 bg-white border-2 border-[#F59E0B] hover:bg-[#FEF3C7] text-[#B45309] py-3 rounded-lg font-black text-[10px] uppercase tracking-[0.1em] flex items-center justify-center gap-2 transition-all active:scale-[0.98] ${
                            isSubmittingOrder ? "opacity-60 cursor-not-allowed" : "cursor-pointer"
                          }`}
                        >
                          <Clock className="w-4 h-4" />
                          <span>Save as Advance Order</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

        {/* ── Save-as-Advance modal (opens from billing) ─────────── */}
        {showAdvanceSaveModal && (
          <div className="fixed inset-0 z-[400] flex items-center justify-center p-3 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-5 animate-in zoom-in-95 duration-200">
              <div className="flex justify-between items-center pb-3 border-b border-black/10">
                <div>
                  <h3 className="text-lg font-black text-[#000000] tracking-tight">Save as Advance Order</h3>
                  <p className="text-[10px] font-bold text-[#B45309] mt-0.5 uppercase tracking-wider">Not counted as revenue until fully paid</p>
                </div>
                <button onClick={() => setShowAdvanceSaveModal(false)} className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-[#1D4ED8] hover:border-[#1D4ED8] hover:text-white transition-colors cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="mt-4 space-y-4">
                <div className="bg-[#FEF3C7] border border-[#F59E0B]/40 rounded-lg p-3">
                  <div className="flex justify-between text-[10px] font-bold text-[#78350F] uppercase tracking-wider">
                    <span>Order Total</span>
                    <span>₹{formatINR(grandTotal)}</span>
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-[#000000] uppercase tracking-wider mb-1.5">Deposit Amount (₹) *</label>
                  <input
                    type="number"
                    value={advDeposit}
                    onChange={(e) => setAdvDeposit(e.target.value === "" ? "" : parseFloat(e.target.value))}
                    onWheel={(e) => e.currentTarget.blur()}
                    className="w-full bg-white border border-black/15 focus:border-[#F59E0B] rounded-lg px-3 py-2.5 text-sm font-bold text-black focus:outline-none"
                    placeholder="0.00"
                    autoFocus
                  />
                  {typeof advDeposit === "number" && advDeposit > 0 && (
                    <p className="mt-1.5 text-[10px] font-bold text-[#3B4A6B]">
                      Balance due: ₹{formatINR(Math.max(0, grandTotal - Number(advDeposit)))}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-[#000000] uppercase tracking-wider mb-1.5">Deposit Payment Mode</label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {ADV_PAYMENT_MODES.map((mode) => (
                      <button
                        key={mode}
                        onClick={() => setAdvDepositPaymentMode(mode)}
                        className={`py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wider border transition-all cursor-pointer ${
                          advDepositPaymentMode === mode ? "bg-[#1D4ED8] text-white border-[#1D4ED8]" : "bg-white text-black border-black/10 hover:border-[#1D4ED8]"
                        }`}
                      >
                        {mode === "GPAY" ? "GPay" : mode}
                      </button>
                    ))}
                  </div>
                  {advDepositPaymentMode === "SPLIT" && (
                    <div className="mt-2 space-y-1.5">
                      <div className="grid grid-cols-2 gap-2">
                        <input type="number" min="0" value={advSplitCash} onChange={(e) => {
                          const v = e.target.value;
                          setAdvSplitCash(v);
                          const left = Math.max(0, Math.round(((Number(advDeposit) || 0) - (Number(v) || 0)) * 100) / 100);
                          setAdvSplitGpay(v === "" ? "" : String(left));
                        }} placeholder="Cash ₹" className="border border-black/15 rounded-lg px-2 py-1.5 text-sm font-bold" />
                        <input type="number" min="0" value={advSplitGpay} onChange={(e) => {
                          const v = e.target.value;
                          setAdvSplitGpay(v);
                          const left = Math.max(0, Math.round(((Number(advDeposit) || 0) - (Number(v) || 0)) * 100) / 100);
                          setAdvSplitCash(v === "" ? "" : String(left));
                        }} placeholder="GPay ₹" className="border border-black/15 rounded-lg px-2 py-1.5 text-sm font-bold" />
                      </div>
                      {(() => {
                        const diff = Math.round(((Number(advDeposit) || 0) - ((Number(advSplitCash) || 0) + (Number(advSplitGpay) || 0))) * 100) / 100;
                        return (
                          <p className={`text-[10px] font-bold ${diff === 0 ? "text-emerald-600" : "text-rose-600"}`}>
                            {diff === 0 ? "Split matches the deposit" : diff > 0 ? `₹${formatINR(diff)} still short of the deposit` : `₹${formatINR(-diff)} more than the deposit`}
                          </p>
                        );
                      })()}
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-[#000000] uppercase tracking-wider mb-1.5">Expected Delivery Date</label>
                  <DateParts
                    value={advDeliveryDate}
                    onChange={(v: string) => setAdvDeliveryDate(v)}
                    className="w-full bg-white border border-black/15 focus:border-[#F59E0B] rounded-lg px-3 py-2 text-sm font-bold text-black focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-[#000000] uppercase tracking-wider mb-1.5">Notes (Optional)</label>
                  <textarea
                    value={advNotes}
                    onChange={(e) => setAdvNotes(e.target.value)}
                    className="w-full bg-white border border-black/15 focus:border-[#F59E0B] rounded-lg px-3 py-2 text-sm text-black focus:outline-none min-h-[60px] resize-none"
                    placeholder="e.g. Colour preference, follow-up needed..."
                  />
                </div>

                <button
                  onClick={saveAdvanceOrder}
                  disabled={isSavingAdvance}
                  className={`w-full py-3 rounded-lg font-black text-[11px] uppercase tracking-[0.1em] flex items-center justify-center gap-2 bg-[#F59E0B] hover:bg-[#D97706] text-white shadow-md transition-all ${
                    isSavingAdvance ? "opacity-60 cursor-not-allowed" : "cursor-pointer"
                  }`}
                >
                  {isSavingAdvance ? (<><Loader2 className="w-4 h-4 animate-spin" /><span>Saving...</span></>) : (<><Clock className="w-4 h-4" /><span>Confirm Advance Order</span></>)}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── Advance Order VIEW / RECEIVE-BALANCE dialog ────────── */}
        {selectedAdvance && advanceViewMode && (
          <div className="fixed inset-0 z-[400] flex items-center justify-center p-3 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg p-5 max-h-[92vh] overflow-y-auto animate-in zoom-in-95 duration-200">
              {advanceViewMode === "receive" ? (
                (() => {
                  const selTotals = calculateOrderTotals(selectedAdvance);
                  const storedTotal = selTotals.total;
                  const storedPaid = selTotals.paid;
                  const storedBalance = selTotals.balance;
                  const finalAmountToCollect = storedBalance;

                  return (
                    <div className="space-y-4">
                      {/* Header */}
                      <div className="flex justify-between items-start pb-3 border-b border-black/10">
                        <div>
                          <p className="text-sm font-mono font-black tracking-wider text-[#1E3A8A]">{selectedAdvance.id}</p>
                          <h3 className="text-xl font-black text-black tracking-tight mt-0.5">
                            Receive Remaining Payment
                          </h3>
                        </div>
                        <button
                          onClick={closeAdvanceDialog}
                          className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-[#1D4ED8] hover:border-[#1D4ED8] hover:text-white transition-colors cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      {/* Customer card */}
                      <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-[#3B4A6B]">CUSTOMER</p>
                        <p className="text-sm font-extrabold text-black mt-0.5">{selectedAdvance.customer_name || "Guest"}</p>
                        <p className="text-xs font-semibold text-slate-600 mt-0.5">{selectedAdvance.customer_phone || "—"}</p>
                      </div>

                      {/* Product card */}
                      <div className="bg-white border border-slate-200 rounded-xl p-3.5 divide-y divide-slate-100">
                        {selectedAdvance.items.map((it) => (
                          <div key={it.id} className="flex justify-between items-center py-1.5 first:pt-0 last:pb-0 text-xs">
                            <div>
                              <p className="text-sm font-extrabold text-black">{it.snapshot_name}</p>
                              <p className="text-xs text-slate-500 mt-0.5">
                                Qty: {it.quantity} × ₹{Number(it.snapshot_price).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </p>
                            </div>
                            <p className="text-sm font-extrabold text-black">
                              ₹{(Number(it.snapshot_price) * it.quantity).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </p>
                          </div>
                        ))}
                      </div>

                      {/* Three summary boxes in one row */}
                      <div className="grid grid-cols-3 gap-2.5 text-center mb-4">
                        <div className="bg-[#F8FAFC] border border-slate-200 rounded-xl p-2.5">
                          <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">TOTAL</p>
                          <p className="text-base font-black text-black mt-0.5">
                            ₹{storedTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </p>
                        </div>
                        <div className="bg-[#ECFDF5] border border-emerald-200 rounded-xl p-2.5">
                          <p className="text-[10px] font-bold text-emerald-600 uppercase tracking-wider">PAID</p>
                          <p className="text-base font-black text-emerald-700 mt-0.5">
                            ₹{storedPaid.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </p>
                        </div>
                        <div className="bg-[#FEF2F2] border border-rose-200 rounded-xl p-2.5">
                          <p className="text-[10px] font-bold text-rose-600 uppercase tracking-wider">BALANCE</p>
                          <p className="text-base font-black text-rose-600 mt-0.5">
                            ₹{storedBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </p>
                        </div>
                      </div>

                      {advancePaymentSummary(selectedAdvance).slice(0, 1).map((line, i) => (
                        <div key={i} className="bg-[#F0F9FF] border border-sky-200 rounded-xl px-3.5 py-2.5 text-xs font-bold text-sky-900">
                          {line}
                        </div>
                      ))}

                      {/* PAYMENT METHOD */}
                      <div>
                        <label className="block text-[11px] font-bold text-slate-800 tracking-wide uppercase mb-1.5">
                          PAYMENT METHOD
                        </label>
                        <div className="grid grid-cols-3 gap-2">
                          <button
                            type="button"
                            onClick={() => setReceivePaymentMode("CASH")}
                            className={`py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer ${
                              receivePaymentMode === "CASH"
                                ? "bg-[#334E68] text-white shadow-xs"
                                : "bg-white border border-slate-200 text-slate-700 hover:border-slate-400"
                            }`}
                          >
                            CASH
                          </button>
                          <button
                            type="button"
                            onClick={() => setReceivePaymentMode("GPAY")}
                            className={`py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer ${
                              receivePaymentMode === "GPAY"
                                ? "bg-[#334E68] text-white shadow-xs"
                                : "bg-white border border-slate-200 text-slate-700 hover:border-slate-400"
                            }`}
                          >
                            GPAY
                          </button>
                          <button
                            type="button"
                            onClick={() => setReceivePaymentMode("SPLIT")}
                            className={`py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer ${
                              receivePaymentMode === "SPLIT"
                                ? "bg-[#334E68] text-white shadow-xs"
                                : "bg-white border border-slate-200 text-slate-700 hover:border-slate-400"
                            }`}
                          >
                            SPLIT
                          </button>
                        </div>
                        {receivePaymentMode === "SPLIT" && (
                          <div className="mt-2 space-y-1.5">
                            <div className="grid grid-cols-2 gap-2">
                              <input type="number" min="0" value={recvSplitCash} onChange={(e) => {
                                const v = e.target.value;
                                setRecvSplitCash(v);
                                const left = Math.max(0, Math.round((finalAmountToCollect - (Number(v) || 0)) * 100) / 100);
                                setRecvSplitGpay(v === "" ? "" : String(left));
                              }} placeholder="Cash ₹" className="border border-slate-200 rounded-lg px-2 py-1.5 text-sm font-bold" />
                              <input type="number" min="0" value={recvSplitGpay} onChange={(e) => {
                                const v = e.target.value;
                                setRecvSplitGpay(v);
                                const left = Math.max(0, Math.round((finalAmountToCollect - (Number(v) || 0)) * 100) / 100);
                                setRecvSplitCash(v === "" ? "" : String(left));
                              }} placeholder="GPay ₹" className="border border-slate-200 rounded-lg px-2 py-1.5 text-sm font-bold" />
                            </div>
                            {(() => {
                              const diff = Math.round((finalAmountToCollect - ((Number(recvSplitCash) || 0) + (Number(recvSplitGpay) || 0))) * 100) / 100;
                              return (
                                <p className={`text-[11px] font-bold ${diff === 0 ? "text-emerald-600" : "text-rose-600"}`}>
                                  {diff === 0 ? "Split matches the balance" : diff > 0 ? `₹${formatINR(diff)} still short` : `₹${formatINR(-diff)} extra`}
                                </p>
                              );
                            })()}
                          </div>
                        )}
                      </div>

                      {/* FINAL AMOUNT TO COLLECT */}
                      <div className="bg-[#DCFCE7] border border-emerald-200 rounded-2xl p-4 text-center">
                        <p className="text-[11px] font-bold text-emerald-700 uppercase tracking-wider">
                          FINAL AMOUNT TO COLLECT
                        </p>
                        <p className="text-3xl font-black text-emerald-800 tracking-tight mt-1">
                          ₹{finalAmountToCollect.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </p>
                      </div>

                      {/* Yellow info note */}
                      <div className="bg-[#FEF9C3] border border-[#FDE047] rounded-xl p-3 text-xs text-[#854D0E] font-medium leading-relaxed">
                        Confirmation marks the order Completed, creates one official invoice, and recognizes the full ₹{storedTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} as revenue.
                      </div>

                      {/* CONFIRM FINAL PAYMENT button */}
                      <button
                        type="button"
                        onClick={confirmReceiveBalance}
                        disabled={isFinalizing}
                        className={`w-full py-3.5 rounded-xl font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 bg-[#10B981] hover:bg-[#059669] text-white shadow-md transition-all ${
                          isFinalizing ? "opacity-60 cursor-not-allowed" : "cursor-pointer"
                        }`}
                      >
                        {isFinalizing ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Processing...</span>
                          </>
                        ) : (
                          <>
                            <Check className="w-4 h-4" />
                            <span>CONFIRM FINAL PAYMENT</span>
                          </>
                        )}
                      </button>
                    </div>
                  );
                })()
              ) : (
                /* Advance Order Details (view mode) */
                <div className="space-y-3">
                  <div className="flex justify-between items-center pb-3 border-b border-black/10">
                    <div>
                      <p className="text-sm font-mono font-black tracking-wider text-[#1E3A8A]">{selectedAdvance.id}</p>
                      <h3 className="text-lg font-black text-[#000000] tracking-tight">Advance Order Details</h3>
                    </div>
                    <button onClick={closeAdvanceDialog} className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-[#1D4ED8] hover:border-[#1D4ED8] hover:text-white transition-colors cursor-pointer">
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="bg-[#F9FAFB] border border-black/10 rounded-lg p-3">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-[#3B4A6B]">Customer</p>
                    <p className="text-sm font-black text-black">{selectedAdvance.customer_name}</p>
                    <p className="text-[11px] font-bold text-[#3B4A6B]">{selectedAdvance.customer_phone}</p>
                    {selectedAdvance.customer_address && (
                      <p className="text-[11px] text-[#3B4A6B] mt-0.5">{selectedAdvance.customer_address}</p>
                    )}
                  </div>

                  <div className="border border-black/10 rounded-lg divide-y divide-black/5">
                    {selectedAdvance.items.map((it) => (
                      <div key={it.id} className="flex justify-between items-center p-2.5 text-xs">
                        <div>
                          <p className="font-bold text-black">{it.snapshot_name}</p>
                          <p className="text-[10px] text-[#3B4A6B]">{it.quantity} kg × ₹{Number(it.snapshot_price).toLocaleString(undefined, { minimumFractionDigits: 2 })}</p>
                        </div>
                        <p className="font-black text-black">₹{(Number(it.snapshot_price) * it.quantity).toLocaleString(undefined, { minimumFractionDigits: 2 })}</p>
                      </div>
                    ))}
                  </div>

                  {(() => {
                    const selTotals = calculateOrderTotals(selectedAdvance);
                    return (
                      <>
                        <div className="grid grid-cols-3 gap-2 text-center">
                          <div className="bg-[#F4F4F5] border border-black/10 rounded-lg p-2.5">
                            <p className="text-[9px] font-bold text-[#3B4A6B] uppercase tracking-wider">Total</p>
                            <p className="text-sm font-black text-black">₹{selTotals.total.toLocaleString(undefined, { minimumFractionDigits: 2 })}</p>
                          </div>
                          <div className="bg-[#DCFCE7] border border-[#16A34A]/30 rounded-lg p-2.5">
                            <p className="text-[9px] font-bold text-[#166534] uppercase tracking-wider">Paid</p>
                            <p className="text-sm font-black text-[#166534]">₹{selTotals.paid.toLocaleString(undefined, { minimumFractionDigits: 2 })}</p>
                          </div>
                          <div className="bg-[#FEE2E2] border border-[#DC2626]/30 rounded-lg p-2.5">
                            <p className="text-[9px] font-bold text-[#991B1B] uppercase tracking-wider">Balance</p>
                            <p className="text-sm font-black text-[#991B1B]">₹{selTotals.balance.toLocaleString(undefined, { minimumFractionDigits: 2 })}</p>
                          </div>
                        </div>

                        {(selTotals.gst > 0 || selTotals.deliveryFee > 0 || selTotals.discount > 0) && (
                          <div className="bg-[#F9FAFB] border border-black/10 rounded-lg p-2.5 text-[11px] space-y-1">
                            <div className="flex justify-between text-[#3B4A6B]">
                              <span>Subtotal</span>
                              <span>₹{selTotals.subtotal.toFixed(2)}</span>
                            </div>
                            {selTotals.discount > 0 && (
                              <div className="flex justify-between text-shop font-bold">
                                <span>{selTotals.discountType === "PERCENT" ? `Discount (${selTotals.discountValue}%)` : "Manual Discount"}</span>
                                <span>-₹{selTotals.discount.toFixed(2)}</span>
                              </div>
                            )}
                            {selTotals.gst > 0 && (
                              <div className="flex justify-between text-[#3B4A6B]">
                                <span>GST ({selTotals.gstRate}%)</span>
                                <span>+₹{selTotals.gst.toFixed(2)}</span>
                              </div>
                            )}
                            {selTotals.deliveryFee > 0 && (
                              <div className="flex justify-between text-[#3B4A6B]">
                                <span>Delivery</span>
                                <span>₹{selTotals.deliveryFee.toFixed(2)}</span>
                              </div>
                            )}
                          </div>
                        )}
                      </>
                    );
                  })()}

                  {/* Payment details: deposit method / split, balance method, balance due */}
                  <div className="bg-white border border-black/10 rounded-lg p-3 text-[11px] space-y-1">
                    <p className="text-[9px] font-black uppercase tracking-widest text-gray-500 mb-1">
                      Payment Details · {paymentModeLabel(selectedAdvance)}
                    </p>
                    {buildPaymentRows(selectedAdvance).map((r, i) => (
                      <div key={i} className="flex justify-between gap-3">
                        <span className="text-[#3B4A6B] font-semibold whitespace-pre">{r.label}</span>
                        <span className={`${r.strong ? "font-black" : "font-bold"} ${r.tone === "good" ? "text-emerald-600" : r.tone === "bad" ? "text-rose-600" : "text-black"}`}>{r.value}</span>
                      </div>
                    ))}
                  </div>

                  {selectedAdvance.delivery_date && (
                    <p className="text-[11px] font-bold text-[#3B4A6B]"><Calendar className="w-3 h-3 inline mr-1" />Delivery: {new Date(selectedAdvance.delivery_date).toLocaleDateString()}</p>
                  )}
                  {selectedAdvance.notes && (
                    <div className="bg-[#FEF9C3] border border-[#EAB308]/30 rounded-lg p-2.5 text-[11px] text-[#78350F]">
                      <span className="font-bold">Notes: </span>{selectedAdvance.notes}
                    </div>
                  )}

              </div>
            )}
          </div>
        </div>
      )}

        {/* ── Advance Orders tab ─────────────────────────────────── */}
        {activeTab === "advance" && (
          <div className="flex-1 flex flex-col max-w-[1400px] mx-auto w-full pb-8 pr-2 animate-in fade-in duration-300">
            {/* Header */}
            <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-4 mb-6">
              <div>
                <h2 className="text-[28px] font-black text-black tracking-tight leading-tight whitespace-nowrap">Advance Orders</h2>
                <p className="text-xs text-black/70 font-semibold mt-1">Manage deposits and collect balances</p>
              </div>

              <div className="flex flex-wrap 2xl:flex-nowrap items-center gap-2.5 w-full xl:w-auto xl:justify-end">
                <div className="flex flex-wrap 2xl:flex-nowrap items-center bg-white border border-black/10 rounded-2xl p-1.5 gap-0.5 shadow-xs max-w-full">
                  <span className="text-[9px] font-black text-black uppercase tracking-wider px-2">Period:</span>
                  {(["all", "today", "week", "month", "year"] as const).map((p) => {
                    const label = p === "all" ? "All Time" : p === "today" ? "Today" : p === "week" ? "This Week" : p === "month" ? "This Month" : "This Year";
                    const active = advPeriod === p;
                    return (
                      <button
                        key={p}
                        onClick={() => {
                          setAdvPeriod(p);
                          setAdvStartDate("");
                          setAdvEndDate("");
                        }}
                        className={`px-2.5 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider whitespace-nowrap transition-all cursor-pointer ${
                          active ? "bg-[#1D4ED8] text-white shadow-sm" : "text-black hover:bg-black/5"
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap 2xl:flex-nowrap items-center bg-white border border-black/10 rounded-2xl px-3 py-2 gap-3 shadow-xs">
                  <label className="flex items-center gap-1.5">
                    <span className="text-[9px] font-black uppercase tracking-wider text-black">From:</span>
                    <DateParts value={advStartDate} onChange={(v: string) => {
                        setAdvPeriod("custom");
                        setAdvStartDate(v);
                      }} />
                  </label>
                  <label className="flex items-center gap-1.5">
                    <span className="text-[9px] font-black uppercase tracking-wider text-black">To:</span>
                    <DateParts value={advEndDate} onChange={(v: string) => {
                        setAdvPeriod("custom");
                        setAdvEndDate(v);
                      }} />
                  </label>
                </div>

                <button
                  onClick={exportAdvanceCSV}
                  className="inline-flex shrink-0 whitespace-nowrap items-center gap-2 rounded-xl border-2 border-[#1D4ED8] bg-white px-4 py-2.5 text-[11px] font-black uppercase tracking-wider text-[#1D4ED8] hover:bg-[#1D4ED8]/10 transition-colors cursor-pointer"
                >
                  <Download className="w-4 h-4" /> Export CSV
                </button>
              </div>
            </div>

            {/* Summary cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
              {(() => {
                const periodOrders = advanceOrders.filter((a) => isDateInPeriod(a.created_at, advPeriod, advStartDate, advEndDate));
                const pending = periodOrders.filter((a) => a.status === "PENDING" || a.status === "READY");
                const outstanding = pending.reduce((acc, a) => acc + calculateOrderTotals(a).balance, 0);
                const ready = periodOrders.filter((a) => a.status === "READY").length;
                const completed = periodOrders.filter((a) => a.status === "COMPLETED").length;
                const cards = [
                  { label: "Outstanding Balance", value: `₹${outstanding.toLocaleString("en-IN", { minimumFractionDigits: 2 })}`, icon: <IndianRupee className="w-5 h-5 text-[#DC2626]" />, tile: "bg-[#FEE2E2]" },
                  { label: "Ready For Collection", value: String(ready), icon: <Package className="w-5 h-5 text-[#2563EB]" />, tile: "bg-[#DBEAFE]" },
                  { label: "Completed Deposits", value: String(completed), icon: <CheckCircle2 className="w-5 h-5 text-[#16A34A]" />, tile: "bg-[#DCFCE7]" },
                ];
                return cards.map((c) => (
                  <div key={c.label} className="bg-white border border-black/10 rounded-2xl px-4 py-4 shadow-sm flex justify-between items-center">
                    <div>
                      <p className="text-[10px] font-black text-[#1D4ED8] uppercase tracking-wider">{c.label}</p>
                      <p className="text-xl font-black text-black mt-1.5">{c.value}</p>
                    </div>
                    <div className={`w-10 h-10 rounded-lg border border-black/5 ${c.tile} flex items-center justify-center`}>{c.icon}</div>
                  </div>
                ));
              })()}
            </div>

            {/* Filters */}
            <div className="bg-white border border-black/10 rounded-2xl p-5 mb-5 shadow-sm grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <label className="block">
                <span className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">Search Deposit ID</span>
                <div className="relative">
                  <Search className="w-4 h-4 text-black/50 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={advSearchQuery}
                    onChange={(e) => setAdvSearchQuery(e.target.value)}
                    placeholder="e.g. DEP-..."
                    className="w-full bg-white border border-black/10 rounded-xl pl-9 pr-3 py-2.5 text-xs font-semibold focus:outline-none focus:border-[#2F6FED]"
                  />
                </div>
              </label>
              <label className="block">
                <span className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">Customer Name</span>
                <input
                  type="text"
                  value={advNameQuery}
                  onChange={(e) => setAdvNameQuery(e.target.value)}
                  placeholder="Search name..."
                  className="w-full bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-semibold focus:outline-none focus:border-[#2F6FED]"
                />
              </label>
              <label className="block">
                <span className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">Customer Phone</span>
                <input
                  type="tel"
                  value={advPhoneQuery}
                  onChange={(e) => setAdvPhoneQuery(e.target.value)}
                  placeholder="Search phone..."
                  className="w-full bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-semibold focus:outline-none focus:border-[#2F6FED]"
                />
              </label>
              <label className="block">
                <span className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">Order Status</span>
                <select
                  value={advStatusFilter}
                  onChange={(e) => setAdvStatusFilter(e.target.value as "ALL" | AdvanceOrderStatus)}
                  className="w-full bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-bold focus:outline-none focus:border-[#2F6FED] cursor-pointer"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="PENDING">Pending</option>
                  <option value="READY">Ready</option>
                  <option value="COMPLETED">Completed</option>
                  <option value="CANCELLED">Cancelled</option>
                </select>
              </label>
            </div>

            {/* Table */}
            <div className="bg-white border border-black/10 rounded-2xl overflow-hidden shadow-sm">
              <div className="hidden lg:grid grid-cols-[1.2fr_1fr_1.1fr_1fr_1fr_1fr_1.9fr] gap-3 px-4 py-4 border-b border-black/10 text-[11px] font-black uppercase tracking-wider text-black">
                <span>Deposit ID</span>
                <span>Date &amp; Time</span>
                <span>Customer Name</span>
                <span>Mobile Number</span>
                <span>Total Due</span>
                <span>Delivery</span>
                <span className="text-right">Status</span>
              </div>
              {filteredAdvanceOrders.length === 0 ? (
                <div className="p-10 text-center text-xs font-bold text-black/50">No advance orders match the current filters.</div>
              ) : (
                filteredAdvanceOrders.map((a) => {
                  // Paid/Balance stay static: ignore the COMPLETED auto-settle override
                  const rowTotals = calculateOrderTotals({ ...a, status: a.status === "COMPLETED" ? "PENDING" : a.status, credit_status: undefined } as any);
                  const created = new Date(a.created_at);
                  const statusCls =
                    a.status === "PENDING" ? "bg-[#FEF3C7] text-[#92400E] border-[#F59E0B]/40" :
                    a.status === "READY" ? "bg-[#DBEAFE] text-[#1E3A8A] border-[#2563EB]/40" :
                    a.status === "COMPLETED" ? "bg-[#DCFCE7] text-[#166534] border-[#16A34A]/40" :
                    "bg-[#F4F4F5] text-[#52525B] border-black/10";
                  return (
                    <div key={a.id} className="grid grid-cols-1 lg:grid-cols-[1.2fr_1fr_1.1fr_1fr_1fr_1fr_1.9fr] gap-3 px-4 py-4 border-b border-black/5 items-center text-xs hover:bg-[#F7F9FE]">
                      <div className="font-medium text-black break-all">{a.id}</div>
                      <div>
                        <p className="font-black text-black">{created.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</p>
                        <p className="text-[10px] font-semibold text-black/50">{created.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true })}</p>
                      </div>
                      <div className="font-bold text-black truncate">{a.customer_name || "Guest"}</div>
                      <div className="font-mono font-bold text-black">{a.customer_phone || "—"}</div>
                      <div>
                        <p className="text-sm font-black text-[#1D4ED8]">₹{rowTotals.total.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</p>
                        <p className="text-[10px] font-bold text-[#16A34A]">Paid ₹{rowTotals.paid.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</p>
                        <p className="text-[10px] font-bold text-[#DC2626]">Balance ₹{rowTotals.balance.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</p>
                      </div>
                      <div>
                        <DateParts
                          value={a.delivery_date ? String(a.delivery_date).slice(0, 10) : ""}
                          onChange={(v: string) => changeAdvanceDeliveryDate(a, v)}
                          title="Expected delivery date"
                          className="w-full max-w-[150px] bg-white border border-black/10 rounded-xl px-2.5 py-2 text-[11px] font-bold text-[#1D4ED8] focus:outline-none focus:border-shop cursor-pointer"
                        />
                      </div>
                      <div className="flex flex-col items-start lg:items-end gap-2">
                        <div className="flex items-center gap-2">
                          {a.status === "COMPLETED" && a.finalized_order_id && (
                            <span className="text-[9px] font-mono font-bold text-black/50">{a.finalized_order_id.replace(/^#/, "")}</span>
                          )}
                          <select
                            value={a.status}
                            disabled={a.status === "COMPLETED"}
                          onChange={async (e) => {
                            if (a.status === "COMPLETED") return; // frozen: Completed is final
                            const next = e.target.value as AdvanceOrderStatus;
                            if (next === "COMPLETED") {
                              // Route through the existing Receive Balance popup → confirmReceiveBalance,
                              // which settles the balance, opens the Bill popup and then locks the row.
                              openReceiveBalance(a);
                              return;
                            }
                            if (next === "CANCELLED") {
                              if (!confirm(`Cancel advance order ${a.id}? The deposit is treated as forfeit/refunded outside the system.`)) return;
                            }
                            try {
                              // Optimistically update advance orders state so outstanding balance decrements immediately
                              setAdvanceOrders((prev) =>
                                prev.map((item) => {
                                  if (item.id === a.id) {
                                    return { ...item, status: next };
                                  }
                                  return item;
                                })
                              );
                              await setAdvanceOrderStatus(a.id, next);
                              await fetchData();
                            } catch (err) {
                              console.error("Status update failed:", err);
                              alert("Could not update the order status.");
                            }
                          }}
                            className={`text-[10px] font-black uppercase tracking-wider border rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-[#2F6FED]/30 ${a.status === "COMPLETED" ? "cursor-not-allowed appearance-none" : "cursor-pointer"} ${statusCls}`}
                          >
                            <option value="PENDING">Pending</option>
                            <option value="READY">Ready</option>
                            <option value="COMPLETED">Completed</option>
                            <option value="CANCELLED">Cancelled</option>
                          </select>
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap lg:justify-end">
                        <button onClick={() => {
                          // Paid/Balance stay static: ignore the COMPLETED auto-settle override
                         const rowTotals = calculateOrderTotals({ ...a, status: a.status === "COMPLETED" ? "PENDING" : a.status, credit_status: undefined } as any);
                          shareAdvanceReceiptWhatsApp({
                            id: a.id,
                            customerName: a.customer_name,
                            customerPhone: a.customer_phone,
                            total: rowTotals.total,
                            deposit: rowTotals.paid,
                            balance: rowTotals.balance
                          });
                        }} title="Send on WhatsApp" className="flex items-center justify-center w-8 h-8 bg-[#10B981]/10 hover:bg-[#10B981]/20 text-[#10B981] rounded-lg transition-colors cursor-pointer shrink-0">
                          <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
                            <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51a12.8 12.8 0 0 0-.57-.012c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z" />
                          </svg>
                        </button>
                        <button onClick={() => {
                          if (a.status === "COMPLETED" && a.finalized_order_id) {
                            const clean = a.finalized_order_id.replace(/^#/, "");
                            const found = orders.find(o => o.id === a.finalized_order_id || o.id === clean || (o.id && o.id.includes(clean)));
                            setActiveInvoiceData(found ? normalizeOrder(found) : normalizeOrder(a));
                            setActiveInvoiceId(a.finalized_order_id);
                          } else {
                            setActiveInvoiceData(normalizeOrder(a));
                            setActiveInvoiceId(a.id);
                          }
                        }} title="Receipt" className="flex items-center justify-center w-8 h-8 bg-[#2F6FED]/15 hover:bg-[#2F6FED]/30 text-[#1E3A8A] rounded-lg transition-colors cursor-pointer shrink-0">
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                          </svg>
                        </button>
                          <button
                            onClick={() => setPrintModalData({ id: a.id, type: "advance" })}
                            title="Print receipt"
                            className="flex items-center justify-center w-8 h-8 bg-black/5 hover:bg-black/10 text-black rounded-lg transition-colors cursor-pointer shrink-0"
                          >
                            <Printer className="w-4 h-4" />
                          </button>
                          <button onClick={() => openAdvanceView(a)} title="View details" className="flex items-center justify-center w-8 h-8 bg-black/5 hover:bg-black/10 text-black rounded-lg transition-colors cursor-pointer shrink-0">
                            <Eye className="w-4 h-4" />
                          </button>
                          {a.status !== "COMPLETED" && a.status !== "CANCELLED" && (
                            <button onClick={() => openReceiveBalance(a)} title="Receive balance" className="flex items-center justify-center w-8 h-8 bg-[#10B981]/15 hover:bg-[#10B981]/25 text-[#059669] rounded-lg transition-colors cursor-pointer shrink-0">
                              <IndianRupee className="w-4 h-4" />
                            </button>
                          )}
                          {role === "admin" && (
                            <button onClick={() => doDeleteAdvance(a)} title="Delete" className="flex items-center justify-center w-8 h-8 bg-[#DC2626]/10 hover:bg-[#DC2626]/20 text-[#DC2626] rounded-lg transition-colors cursor-pointer shrink-0">
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {activeTab === "orders" && (
          <div className="flex-1 flex flex-col max-w-[1400px] mx-auto w-full pb-8 pr-2 animate-in fade-in duration-300">
            {/* Header Panel */}
            <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-4 mb-6">
              <div>
                <h2 className="text-[28px] font-black text-black tracking-tight leading-tight whitespace-nowrap">
                  Order History
                </h2>
                <p className="text-xs text-black/70 font-semibold mt-1">
                  Manage and track past invoices
                </p>
              </div>

              {orders.length > 0 && (
                <div className="flex flex-wrap 2xl:flex-nowrap items-center gap-2.5 w-full xl:w-auto xl:justify-end">
                  <div className="flex flex-wrap 2xl:flex-nowrap items-center bg-white border border-black/10 rounded-2xl p-1.5 gap-0.5 shadow-xs max-w-full">
                    <span className="text-[9px] font-black text-black uppercase tracking-wider px-2">
                      Period:
                    </span>
                    {(["all", "today", "week", "month", "year"] as const).map(
                      (p) => {
                        const displayLabel =
                          p === "all"
                            ? "All Time"
                            : p === "today"
                              ? "Today"
                              : p === "week"
                                ? "This Week"
                                : p === "month"
                                  ? "This Month"
                                  : "This Year";
                        const isActive = historyPeriod === p;
                        return (
                          <button
                            key={p}
                            onClick={() => {
                              setHistoryPeriod(p);
                              setHistoryStartDate("");
                              setHistoryEndDate("");
                            }}
                            className={`px-2.5 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider whitespace-nowrap transition-all cursor-pointer ${
                              isActive
                                ? "bg-[#1D4ED8] text-white shadow-sm"
                                : "text-[#000000] hover:bg-black/5"
                            }`}
                          >
                            {displayLabel}
                          </button>
                        );
                      },
                    )}
                  </div>

                  <div className="flex flex-wrap 2xl:flex-nowrap items-center bg-white border border-black/10 rounded-2xl px-3 py-2 gap-3 shadow-xs">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[9px] font-black uppercase tracking-wider text-black">
                        From:
                      </span>
                      <DateParts value={historyStartDate} onChange={(v: string) => {
                          setHistoryPeriod("custom");
                          setHistoryStartDate(v);
                        }} />
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[9px] font-black uppercase tracking-wider text-black">
                        To:
                      </span>
                      <DateParts value={historyEndDate} onChange={(v: string) => {
                          setHistoryPeriod("custom");
                          setHistoryEndDate(v);
                        }} />
                    </div>
                  </div>

                  <button
                    onClick={handleExportCSV}
                    className="inline-flex shrink-0 whitespace-nowrap items-center gap-2 rounded-xl border-2 border-[#1D4ED8] bg-white px-4 py-2.5 text-[11px] font-black uppercase tracking-wider text-[#1D4ED8] hover:bg-[#1D4ED8]/10 transition-colors cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    Export CSV
                  </button>
                </div>
              )}
            </div>

            {orders.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center border border-black/10 rounded-2xl bg-white shadow-sm py-12">
                <p className="text-[#000000] font-medium">
                  No past transactions yet.
                </p>
              </div>
            ) : (
              <>
                {/* Search and Filters Bar */}
                <div className="bg-white border border-black/10 rounded-2xl p-5 mb-5 shadow-sm">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 w-full">
                    <div>
                      <label className="block text-[9px] font-black text-black uppercase tracking-wider mb-1.5">
                        Search Order ID
                      </label>
                      <div className="relative">
                        <Search className="w-4 h-4 text-black/50 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          placeholder="e.g. INV-..."
                          className="w-full bg-white border border-black/10 focus:border-[#2F6FED] rounded-xl pl-9 pr-3 py-2.5 text-xs font-semibold text-[#000000] focus:outline-none"
                          value={orderSearchId}
                          onChange={(e) => setOrderSearchId(e.target.value)}
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[9px] font-black text-black uppercase tracking-wider mb-1.5">
                        Customer Name
                      </label>
                      <input
                        type="text"
                        placeholder="Search name..."
                        className="w-full bg-white border border-black/10 focus:border-[#2F6FED] rounded-xl px-3 py-2.5 text-xs font-semibold text-[#000000] focus:outline-none"
                        value={orderSearchName}
                        onChange={(e) => setOrderSearchName(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="block text-[9px] font-black text-black uppercase tracking-wider mb-1.5">
                        Customer Phone
                      </label>
                      <input
                        type="text"
                        placeholder="Search phone..."
                        className="w-full bg-white border border-black/10 focus:border-[#2F6FED] rounded-xl px-3 py-2.5 text-xs font-semibold text-[#000000] focus:outline-none"
                        value={orderSearchPhone}
                        onChange={(e) => setOrderSearchPhone(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="block text-[9px] font-black text-black uppercase tracking-wider mb-1.5">
                        Order Source
                      </label>
                      <select
                        className="w-full bg-white border border-black/10 focus:border-[#2F6FED] rounded-xl px-3 py-2.5 text-xs font-bold text-[#000000] focus:outline-none cursor-pointer"
                        value={orderFilterSource}
                        onChange={(e) => setOrderFilterSource(e.target.value)}
                      >
                        <option value="ALL">All Sources</option>
                        <option value="ONLINE">Online Orders</option>
                        <option value="OFFLINE">Offline (POS)</option>
                      </select>
                    </div>
                  </div>
                </div>

                {(() => {
                  const filteredOrders = historyFilteredOrders;

                  if (filteredOrders.length === 0) {
                    return (
                      <div className="flex-1 flex flex-col items-center justify-center border border-black/10 rounded-2xl bg-white shadow-sm py-12">
                        <p className="text-[#000000] font-semibold">
                          No transactions match your search filters.
                        </p>
                      </div>
                    );
                  }

                  return (
                    <div className="bg-white border border-black/10 rounded-2xl shadow-sm overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="bg-[#FFFFFF] border-b border-black/10 select-none">
                            <th className="px-4 py-4 text-[11px] font-black text-black uppercase tracking-wider">
                              Order ID
                            </th>
                            <th className="px-4 py-4 text-[11px] font-black text-black uppercase tracking-wider">
                              Date &amp; Time
                            </th>
                            <th className="px-4 py-4 text-[11px] font-black text-black uppercase tracking-wider">
                              Customer Name
                            </th>
                            <th className="px-4 py-4 text-[11px] font-black text-black uppercase tracking-wider">
                              Mobile Number
                            </th>
                            <th className="px-4 py-4 text-[11px] font-black text-black uppercase tracking-wider">
                              Source
                            </th>
                            <th className="px-4 py-4 text-[11px] font-black text-black uppercase tracking-wider">
                              Total Due
                            </th>
                            <th className="px-4 py-4 text-[11px] font-black text-black uppercase tracking-wider text-right">
                              Status
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredOrders.slice(0, historyVisible).map((order) => (
                            <tr
                              key={order.id}
                              className="border-b border-black/5 hover:bg-[#F7F9FE] transition-colors"
                            >
                              <td className="p-4 text-xs font-semibold text-[#000000]">
                                {order.invoiceNo || order.invoice_no || order.id}
                              </td>
                              <td className="p-4 text-xs font-bold text-[#000000] whitespace-nowrap">
                                {new Date(order.date).toLocaleDateString(
                                  "en-IN",
                                  {
                                    day: "2-digit",
                                    month: "short",
                                    year: "numeric",
                                  },
                                )}
                                <span className="block text-[10px] font-semibold text-black/60">
                                  {new Date(
                                    order.createdAt || order.date,
                                  ).toLocaleTimeString("en-IN", {
                                    hour: "2-digit",
                                    minute: "2-digit",
                                    timeZone: "Asia/Kolkata",
                                  })}
                                </span>
                              </td>
                              <td className="p-4 text-xs font-bold text-[#000000]">
                                {order.customerName}
                              </td>
                              <td className="p-4 text-xs font-mono font-bold text-[#000000]">
                                {order.customerPhone || "-"}
                              </td>
                              <td className="p-4">
                                <div className="flex flex-col items-start gap-1">
                                  <span
                                    className={`px-2 py-0.5 rounded text-[9px] font-bold tracking-widest border ${order.source === "ONLINE" ? "border-[#00A86B] text-[#00A86B] bg-[#00A86B]/10" : "border-[#1D4ED8] text-[#1E3A8A] bg-[#1D4ED8]/10"}`}
                                  >
                                    {order.source}
                                  </span>
                                  <span
                                    className={`px-2 py-0.5 rounded text-[9px] font-bold tracking-widest border ${order.isGst ? "border-[#1D4ED8] text-shop bg-[#2F6FED]/10" : "border-black/20 text-[#111827] bg-black/5"}`}
                                  >
                                    {order.isGst ? "GST" : "NON-GST"}
                                  </span>
                                </div>
                              </td>
                              <td className="p-4 text-sm font-black text-shop">
                                ₹{order.grandTotal.toLocaleString()}
                              </td>
                              <td className="p-4 text-right">
                                <div className="flex flex-row items-center justify-end gap-1.5">
                                  <span
                                    className={`px-3 py-1 rounded text-[10px] font-bold uppercase tracking-wider hidden lg:inline-block mr-1 ${
                                      String(order.status || "").toUpperCase() === "COMPLETED"
                                        ? "bg-[#10B981]/10 text-[#10B981]"
                                        : String(order.status || "").toUpperCase() === "PENDING"
                                          ? "bg-[#F59E0B]/10 text-[#D97706]"
                                          : "bg-[#DC2626]/10 text-[#DC2626]"
                                    }`}
                                  >
                                    {order.status}
                                  </span>
                                  <button
                                    onClick={() => resendWhatsApp(order)}
                                    title="Send on WhatsApp"
                                    aria-label="Send on WhatsApp"
                                    className="flex items-center justify-center w-8 h-8 bg-[#10B981]/10 hover:bg-[#10B981]/20 text-[#10B981] rounded-md transition-colors cursor-pointer"
                                  >
                                    <svg
                                      className="w-4 h-4"
                                      viewBox="0 0 24 24"
                                      fill="currentColor"
                                    >
                                      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51a12.8 12.8 0 0 0-.57-.012c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z" />
                                    </svg>
                                  </button>
                                  <button
                                    onClick={() => {
                                      setActiveInvoiceData(order);
                                      setActiveInvoiceId(order.invoiceNo || order.invoice_no || order.id);
                                    }}
                                    title="View invoice"
                                    aria-label="View invoice"
                                    className="flex items-center justify-center w-8 h-8 bg-[#2F6FED]/10 hover:bg-[#2F6FED]/20 text-shop rounded-md transition-colors cursor-pointer"
                                  >
                                    <svg
                                      className="w-4 h-4"
                                      fill="none"
                                      viewBox="0 0 24 24"
                                      stroke="currentColor"
                                    >
                                      <path
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                        strokeWidth={2}
                                        d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
                                      />
                                    </svg>
                                  </button>
                                  <button
                                    onClick={() => setSelectedOrder(order)}
                                    title="Order details"
                                    aria-label="Order details"
                                    className="flex items-center justify-center w-8 h-8 bg-black/5 hover:bg-black/10 text-[#000000] rounded-md transition-colors cursor-pointer"
                                  >
                                    <svg
                                      className="w-4 h-4"
                                      fill="none"
                                      viewBox="0 0 24 24"
                                      stroke="currentColor"
                                    >
                                      <path
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                        strokeWidth={2}
                                        d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                                      />
                                      <path
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                        strokeWidth={2}
                                        d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"
                                      />
                                    </svg>
                                  </button>
                                  {role === "admin" && (
                                    <button
                                      onClick={() =>
                                        handleDeleteOrder(order.id)
                                      }
                                      title="Delete order"
                                      aria-label="Delete order"
                                      className="flex items-center justify-center w-8 h-8 bg-[#DC2626]/10 hover:bg-[#DC2626]/20 text-[#DC2626] rounded-md transition-colors cursor-pointer"
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {filteredOrders.length > historyVisible && (
                        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-black/10 bg-[#FAFAFA]">
                          <span className="text-xs font-bold text-black/60">
                            Showing {Math.min(historyVisible, filteredOrders.length).toLocaleString("en-IN")} of {filteredOrders.length.toLocaleString("en-IN")} bills
                          </span>
                          <div className="flex gap-2">
                            <button
                              onClick={() => setHistoryVisible((v) => v + HISTORY_PAGE)}
                              className="px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E3A8A] text-white text-[11px] font-black uppercase tracking-wider cursor-pointer"
                            >
                              Show {HISTORY_PAGE} more
                            </button>
                            <button
                              onClick={() => setHistoryVisible(filteredOrders.length)}
                              className="px-4 py-2 rounded-lg border border-black/15 text-[11px] font-bold hover:bg-black/5 cursor-pointer"
                            >
                              Show all
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </>
            )}
          </div>
        )}

        {role === "admin" && activeTab === "analytics" && (
          <div className="flex-1 flex flex-col max-w-[1400px] min-w-0 mx-auto w-full pb-8 pr-2">
            {/* Header Panel */}
            <div className="mb-5">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div className="min-w-0">
                  <div>
                    <h2 className="text-[28px] font-black text-black tracking-tight leading-tight">
                      {analyticsGstFilter === "gst"
                        ? "GST Revenue"
                        : analyticsGstFilter === "nongst"
                          ? "Non-GST Revenue"
                          : "Revenue Analytics"}
                    </h2>
                    <p className="text-xs text-black/70 font-semibold mt-1">
                      {analyticsGstFilter === "gst"
                        ? "GST invoices only — taxable sales dashboard"
                        : analyticsGstFilter === "nongst"
                          ? "Non-GST bills only — retail sales dashboard"
                          : "All bills — full store & channel insights"}
                    </p>
                  </div>
                </div>
                <div className="inline-flex items-center gap-0.5 rounded-2xl border border-black/10 bg-white p-1.5 shadow-xs">
                  {(
                    [
                      ["all", "All Bills"],
                      ["gst", "GST Invoices"],
                      ["nongst", "Non-GST Bills"],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      onClick={() => setAnalyticsGstFilter(key)}
                      className={`px-3.5 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider whitespace-nowrap transition-all cursor-pointer ${
                        analyticsGstFilter === key
                          ? "bg-[#1D4ED8] text-white shadow-sm"
                          : "text-black hover:bg-black/5"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-3 mb-5">
              {/* Period Filters & Refresh Button */}
              <div className="flex flex-wrap items-center gap-3 w-full lg:w-auto">
                {analyticsSubTab !== "today" && (
                  <>
                    <div className="flex flex-wrap items-center bg-white border border-black/10 rounded-2xl p-1.5 gap-0.5 shadow-xs max-w-full">
                      <span className="text-[9px] font-black text-black uppercase tracking-wider px-2">
                        Period:
                      </span>
                      {(["all", "today", "week", "month", "year"] as const).map(
                        (p) => {
                          const displayLabel =
                            p === "all"
                              ? "All Time"
                              : p === "today"
                                ? "Today"
                                : p === "week"
                                  ? "This Week"
                                  : p === "month"
                                    ? "This Month"
                                    : "This Year";
                          const isActive = analyticsPeriod === p;
                          return (
                            <button
                              key={p}
                              onClick={() => {
                                setAnalyticsPeriod(p);
                                setAnalyticsStartDate("");
                                setAnalyticsEndDate("");
                              }}
                              className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider whitespace-nowrap transition-all cursor-pointer ${
                                isActive
                                  ? "bg-[#1D4ED8] text-white shadow-sm"
                                  : "text-[#000000] hover:bg-black/5"
                              }`}
                            >
                              {displayLabel}
                            </button>
                          );
                        },
                      )}
                    </div>

                    <div className="flex flex-wrap items-center border rounded-2xl px-3 py-2 gap-3 shadow-xs bg-white border-black/10 min-w-0">
                      <div className="flex items-center gap-1">
                        <span className="text-[9px] font-bold uppercase tracking-wider text-[#000000]">
                          From:
                        </span>
                        <DateParts value={analyticsStartDate} onChange={(v: string) => {
                            setAnalyticsPeriod("custom");
                            setAnalyticsStartDate(v);
                          }} />
                      </div>
                      <div className="flex items-center gap-1">
                        <span className="text-[9px] font-bold uppercase tracking-wider text-[#000000]">
                          To:
                        </span>
                        <DateParts value={analyticsEndDate} onChange={(v: string) => {
                            setAnalyticsPeriod("custom");
                            setAnalyticsEndDate(v);
                          }} />
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Sub Navigation Tabs */}
            <div className="inline-flex self-start items-center gap-0.5 rounded-2xl border border-black/10 bg-white p-1.5 shadow-xs mb-6 overflow-x-auto scrollbar-none max-w-full shrink-0">
              {(["revenue", "today", "products", "coupons"] as const).map(
                (tab) => {
                  const isActive = analyticsSubTab === tab;
                  const displayLabel =
                    tab === "today"
                      ? "Today's Sales"
                      : tab === "revenue"
                        ? "Revenue"
                        : tab === "products"
                          ? "Products"
                          : "Coupons";
                  return (
                    <button
                      key={tab}
                      onClick={() => setAnalyticsSubTab(tab)}
                      className={`px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider whitespace-nowrap transition-all cursor-pointer shrink-0 ${
                        isActive
                          ? "bg-[#1D4ED8] text-white shadow-sm"
                          : "text-black hover:bg-black/5"
                      }`}
                    >
                      {displayLabel}
                    </button>
                  );
                },
              )}
            </div>

            {/* Tab Contents */}
            {analyticsSubTab === "today" && (
              <>
                {/* Today's KPI Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-3 gap-4 mb-8">
                  <div className="bg-white border border-black/10 rounded-xl p-4 shadow-sm hover:shadow-md transition-all">
                    <div className="flex justify-between items-start mb-3">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#000000]">
                        Today's Revenue
                      </span>
                      <div className="w-6 h-6 rounded-full bg-[#10B981]/10 flex items-center justify-center">
                        <IndianRupee className="w-3 h-3 text-[#10B981] animate-pulse" />
                      </div>
                    </div>
                    <div className="text-xl font-black text-[#000000] mb-1">
                      ₹{todayRevenue.toLocaleString()}
                    </div>
                    <div className="text-[9px] text-[#000000] font-semibold">
                      Completed today
                    </div>
                  </div>

                  <div className="bg-white border border-black/10 rounded-xl p-4 shadow-sm hover:shadow-md transition-all">
                    <div className="flex justify-between items-start mb-3">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#000000]">
                        Today's Bills
                      </span>
                      <div className="w-6 h-6 rounded-full bg-tertiary/10 flex items-center justify-center">
                        <Trophy className="w-3 h-3 text-tertiary animate-swing" />
                      </div>
                    </div>
                    <div className="text-xl font-black text-[#000000] mb-1">
                      {todayOrdersCount}
                    </div>
                    <div className="text-[9px] text-[#000000] font-semibold">
                      Completed today
                    </div>
                  </div>

                  <div className="bg-white border border-black/10 rounded-xl p-4 shadow-sm hover:shadow-md transition-all">
                    <div className="flex justify-between items-start mb-3">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#000000]">
                        Today's Items Sold
                      </span>
                      <div className="w-6 h-6 rounded-full bg-[#4A7FA0]/10 flex items-center justify-center">
                        <Package className="w-3 h-3 text-[#4A7FA0] animate-pop" />
                      </div>
                    </div>
                    <div className="text-xl font-black text-[#000000] mb-1">
                      {todayItemsSold} pcs
                    </div>
                    <div className="text-[9px] text-[#000000] font-semibold">
                      Quantity sold today
                    </div>
                  </div>
                </div>

                {/* Today's Detailed Split */}
                <div className="flex flex-col lg:grid lg:grid-cols-12 gap-6 mb-8">
                  {/* Left Side: Today's Order Source & Leaderboard */}
                  <div className="col-span-8 w-full flex flex-col gap-6">
                    {/* Today's Transactions Table */}
                    <div className="bg-white border border-black/10 rounded-xl p-6 shadow-sm flex-1">
                      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-4">
                        <h3 className="font-bold text-[#000000] text-sm">
                          Today's Transactions
                        </h3>

                        {/* Contact Search Input */}
                        <div className="flex items-center border border-black/10 bg-white rounded-xl px-3 py-2 gap-2 shadow-xs w-full sm:w-auto focus-within:border-[#2F6FED] animate-in fade-in duration-200">
                          <Search className="w-3.5 h-3.5 text-[#000000]" />
                          <input
                            type="text"
                            placeholder="Search contact/invoice..."
                            className="text-xs font-semibold bg-transparent border-none outline-none focus:ring-0 text-[#000000] placeholder:text-[#000000]/50 w-full sm:w-[170px]"
                            value={analyticsSearchPhone}
                            onChange={(e) =>
                              setAnalyticsSearchPhone(e.target.value)
                            }
                          />
                        </div>
                      </div>
                      {todayOrders.length === 0 ? (
                        <div className="text-center text-[#000000] text-xs font-semibold py-12">
                          {analyticsSearchPhone
                            ? "No matching transactions found."
                            : "No orders placed today."}
                        </div>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse">
                            <thead>
                              <tr className="bg-[#FFFFFF] border-b border-black/10">
                                <th className="p-3 text-[10px] font-black text-black uppercase tracking-wider">
                                  Invoice ID
                                </th>
                                <th className="p-3 text-[10px] font-black text-black uppercase tracking-wider">
                                  Customer No
                                </th>
                                <th className="p-3 text-[10px] font-black text-black uppercase tracking-wider">
                                  Source
                                </th>
                                <th className="p-3 text-[10px] font-black text-black uppercase tracking-wider text-right">
                                  Items
                                </th>
                                <th className="p-3 text-[10px] font-black text-black uppercase tracking-wider text-right">
                                  Grand Total
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {todayOrders.map((order) => (
                                <tr
                                  key={order.id}
                                  className="border-b border-transparent hover:bg-[#FFFFFF]/50 transition-colors"
                                >
                                  <td className="p-3 text-xs font-semibold text-[#000000]">
                                    {order.invoiceNo || order.invoice_no || order.id}
                                  </td>
                                  <td className="p-3 text-xs font-mono font-bold text-[#000000]">
                                    {order.customerPhone || "-"}
                                  </td>
                                  <td className="p-3">
                                    <span
                                      className={`px-2 py-0.5 rounded text-[9px] font-bold tracking-widest border ${order.source === "ONLINE" ? "border-[#00A86B] text-[#00A86B] bg-[#00A86B]/10" : "border-[#1D4ED8] text-[#1E3A8A] bg-[#1D4ED8]/10"}`}
                                    >
                                      {order.source}
                                    </span>
                                  </td>
                                  <td className="p-3 text-xs font-semibold text-[#000000] text-right">
                                    {order.items.reduce(
                                      (sum, i) =>
                                        sum +
                                        (i.name && !i.name.startsWith("GST (")
                                          ? i.qty
                                          : 0),
                                      0,
                                    )}{" "}
                                    pcs
                                  </td>
                                  <td className="p-3 text-xs font-black text-shop text-right">
                                    ₹{order.grandTotal.toLocaleString()}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Right Side: Channel Split & Top items */}
                  <div className="col-span-4 w-full flex flex-col gap-6">
                    {/* Today's Channel Split Card */}
                    <div className="bg-white border border-black/10 rounded-xl p-6 shadow-sm">
                      <h3 className="font-bold text-[#000000] mb-4 text-sm">
                        Today's Channel Split
                      </h3>
                      {todayOrdersCount === 0 ? (
                        <div className="text-center text-[#000000] text-xs font-semibold py-6">
                          No sales today.
                        </div>
                      ) : (
                        <div className="space-y-4">
                          <div className="flex items-center gap-3">
                            <span className="text-[10px] font-bold text-[#1E3A8A] uppercase tracking-wider w-14">
                              Offline
                            </span>
                            <div className="flex-1 h-2.5 bg-[#F3F4F6] rounded-full overflow-hidden">
                              <div
                                className="h-full bg-[#1D4ED8] rounded-full transition-all duration-700"
                                style={{
                                  width: `${(todayOfflineOrdersCount / todayOrdersCount) * 100}%`,
                                }}
                              />
                            </div>
                            <span className="text-[11px] font-black text-[#000000] w-12 text-right">
                              ₹{todayOfflineRevenue.toLocaleString()}
                            </span>
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="text-[10px] font-bold text-[#00A86B] uppercase tracking-wider w-14">
                              Online
                            </span>
                            <div className="flex-1 h-2.5 bg-[#F3F4F6] rounded-full overflow-hidden">
                              <div
                                className="h-full bg-[#00A86B] rounded-full transition-all duration-700"
                                style={{
                                  width: `${(todayOnlineOrdersCount / todayOrdersCount) * 100}%`,
                                }}
                              />
                            </div>
                            <span className="text-[11px] font-black text-[#000000] w-12 text-right">
                              ₹{todayOnlineRevenue.toLocaleString()}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Today's Top Products Sold Card */}
                    <div className="bg-white border border-black/10 rounded-xl p-6 shadow-sm flex-1">
                      <h3 className="font-bold text-[#000000] text-sm mb-4">
                        Today's Top Items
                      </h3>
                      {todayTopItems.length === 0 ? (
                        <div className="text-center text-[#000000] text-xs font-semibold py-6">
                          No items sold today.
                        </div>
                      ) : (
                        <div className="space-y-4">
                          {todayTopItems.map((item, idx) => (
                            <div
                              key={item.name}
                              className="flex items-center gap-3"
                            >
                              <span className="text-[11px] font-black text-[#000000] w-4">
                                {idx + 1}
                              </span>
                              <div className="flex-1">
                                <div className="flex justify-between items-center mb-1">
                                  <span className="text-xs font-bold text-[#000000]">
                                    {item.name}
                                  </span>
                                  <span className="text-xs font-black text-shop">
                                    ₹{item.revenue.toLocaleString()}
                                  </span>
                                </div>
                                <div className="h-1.5 bg-[#F3F4F6] rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-[#1D4ED8] rounded-full transition-all duration-700"
                                    style={{
                                      width: `${(item.revenue / todayTopItems[0].revenue) * 100}%`,
                                    }}
                                  />
                                </div>
                              </div>
                              <span className="text-[10px] text-[#000000] font-semibold w-10 text-right">
                                {item.qty} pcs
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </>
            )}

            {analyticsSubTab === "revenue" && (
              <>
                {/* Profit Summary — ONLY visible when viewing All Bills */}
                {analyticsGstFilter === "all" && (
                  <div className="space-y-3 mb-6">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                      {/* Card 1: Net Earnings (GST + Non-GST - Expenses) */}
                      {(() => {
                        const netProfit =
                          gstRevenue + nonGstRevenue - analyticsExpensesTotal;
                        const positive = netProfit >= 0;
                        const accent = positive ? "#059669" : "#B91C1C";
                        return (
                          <div
                            className="rounded-2xl p-5 shadow-sm text-white hover:shadow-md transition-all"
                            style={{
                              background: `linear-gradient(135deg, ${accent}, #18181B)`,
                            }}
                          >
                            <div className="flex justify-between items-start mb-2">
                              <span className="text-[10px] font-bold uppercase tracking-wider text-white/90">
                                Net Earnings
                              </span>
                              <div className="w-8 h-8 rounded-full bg-white/15 flex items-center justify-center">
                                <PiggyBank className="w-4 h-4 text-white" />
                              </div>
                            </div>
                            <div className="text-2xl font-black text-white">
                              {positive ? "" : "− "}₹
                              {Math.abs(netProfit).toLocaleString("en-IN", {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}
                            </div>
                            <div className="text-[9px] text-white/95 font-black mt-1 tracking-wide">
                              GST + Non-GST − Expenses
                            </div>
                          </div>
                        );
                      })()}

                      {/* Card 2: GST Revenue */}
                      <div className="bg-white border border-[#2F6FED]/30 rounded-2xl p-5 shadow-sm hover:shadow-md transition-all">
                        <div className="flex justify-between items-start mb-2">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[#000000]">
                            GST Sales
                          </span>
                          <div className="w-8 h-8 rounded-full bg-[#2F6FED]/10 flex items-center justify-center">
                            <IndianRupee className="w-4 h-4 text-shop" />
                          </div>
                        </div>
                        <div className="text-2xl font-black text-shop">
                          ₹
                          {gstRevenue.toLocaleString("en-IN", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </div>
                        <div className="text-[9px] text-[#000000] font-semibold mt-1">
                          {gstOrdersCount} GST invoices
                        </div>
                      </div>

                      {/* Card 3: Non-GST Revenue */}
                      <div className="bg-white border border-[#059669]/30 rounded-2xl p-5 shadow-sm hover:shadow-md transition-all">
                        <div className="flex justify-between items-start mb-2">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[#000000]">
                            Non-GST Sales
                          </span>
                          <div className="w-8 h-8 rounded-full bg-[#059669]/10 flex items-center justify-center">
                            <TrendingUp className="w-4 h-4 text-[#059669]" />
                          </div>
                        </div>
                        <div className="text-2xl font-black text-[#059669]">
                          + ₹
                          {nonGstRevenue.toLocaleString("en-IN", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </div>
                        <div className="text-[9px] text-[#000000] font-semibold mt-1">
                          {nonGstOrdersCount} retail bills
                        </div>
                      </div>

                      {/* Card 4: Total Expenses */}
                      <div className="bg-white border border-[#B91C1C]/30 rounded-2xl p-5 shadow-sm hover:shadow-md transition-all">
                        <div className="flex justify-between items-start mb-2">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[#000000]">
                            Total Expenses
                          </span>
                          <div className="w-8 h-8 rounded-full bg-[#B91C1C]/10 flex items-center justify-center">
                            <TrendingDown className="w-4 h-4 text-[#B91C1C]" />
                          </div>
                        </div>
                        <div className="text-2xl font-black text-[#B91C1C]">
                          − ₹
                          {analyticsExpensesTotal.toLocaleString("en-IN", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </div>
                        <button
                          onClick={() => setActiveTab("expenses")}
                          className="text-[9px] text-[#B91C1C] font-bold mt-1 underline underline-offset-2 cursor-pointer hover:opacity-80 block"
                        >
                          Money out — Expense Tracker
                        </button>
                      </div>
                    </div>

                    {/* Formula Calculation Banner */}
                    <div className="bg-white border border-slate-200 rounded-xl px-4 py-2.5 shadow-xs flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-black uppercase tracking-wider text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-md">
                          Calculation Formula
                        </span>
                        <span className="text-slate-600 font-semibold">
                          GST (₹
                          {gstRevenue.toLocaleString("en-IN", {
                            minimumFractionDigits: 2,
                          })}
                          ) + Non-GST (₹
                          {nonGstRevenue.toLocaleString("en-IN", {
                            minimumFractionDigits: 2,
                          })}
                          ) − Expenses (₹
                          {analyticsExpensesTotal.toLocaleString("en-IN", {
                            minimumFractionDigits: 2,
                          })}
                          )
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 font-bold">
                        <span className="text-slate-500">= Net Profit:</span>
                        <span
                          className={`font-black font-mono text-sm ${
                            gstRevenue +
                              nonGstRevenue -
                              analyticsExpensesTotal >=
                            0
                              ? "text-emerald-600"
                              : "text-rose-600"
                          }`}
                        >
                          ₹
                          {(
                            gstRevenue +
                            nonGstRevenue -
                            analyticsExpensesTotal
                          ).toLocaleString("en-IN", {
                            minimumFractionDigits: 2,
                          })}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* Top 5x2 KPI Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
                  {/* Row 1 */}
                  <div className="bg-white border border-black/10 rounded-xl p-4 shadow-sm hover:shadow-md transition-all">
                    <div className="flex justify-between items-start mb-3">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#000000]">
                        Total Revenue
                      </span>
                      <div className="w-6 h-6 rounded-full bg-[#10B981]/10 flex items-center justify-center">
                        <IndianRupee className="w-3 h-3 text-[#10B981] animate-pulse" />
                      </div>
                    </div>
                    <div className="text-xl font-black text-[#000000] mb-1">
                      ₹
                      {totalRevenueAmount.toLocaleString("en-IN", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </div>
                    <div className="text-[9px] text-[#000000] font-semibold">
                      {analyticsGstFilter === "all"
                        ? `GST (₹${gstRevenue.toLocaleString("en-IN")}) + Non-GST (₹${nonGstRevenue.toLocaleString("en-IN")})`
                        : "POS + manual combined"}
                    </div>
                  </div>

                  <div className="bg-white border border-black/10 rounded-xl p-4 shadow-sm hover:shadow-md transition-all">
                    <div className="flex justify-between items-start mb-3">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#000000]">
                        Completed Bills
                      </span>
                      <div className="w-6 h-6 rounded-full bg-[#10B981]/10 flex items-center justify-center">
                        <Trophy className="w-3 h-3 text-[#10B981] animate-swing" />
                      </div>
                    </div>
                    <div className="text-xl font-black text-[#000000] mb-1">
                      {totalOrdersCount}
                    </div>
                    <div className="text-[9px] text-[#000000] font-semibold">
                      POS + manual bills
                    </div>
                  </div>

                  <div className="bg-white border border-black/10 rounded-xl p-4 shadow-sm hover:shadow-md transition-all">
                    <div className="flex justify-between items-start mb-3">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#000000]">
                        Offline Bills
                      </span>
                      <div className="w-6 h-6 rounded-full bg-[#06B6D4]/10 flex items-center justify-center">
                        <IndianRupee className="w-3 h-3 text-[#06B6D4] animate-bounce" />
                      </div>
                    </div>
                    <div className="text-xl font-black text-[#000000] mb-1">
                      ₹
                      {offlineRevenue.toLocaleString("en-IN", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </div>
                    <div className="text-[9px] text-[#000000] font-semibold">
                      Walk-in POS sales
                    </div>
                  </div>

                  <div className="bg-white border border-black/10 rounded-xl p-4 shadow-sm hover:shadow-md transition-all">
                    <div className="flex justify-between items-start mb-3">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#000000]">
                        Online Bills
                      </span>
                      <div className="w-6 h-6 rounded-full bg-[#3E6F8E]/10 flex items-center justify-center">
                        <IndianRupee className="w-3 h-3 text-[#3E6F8E] animate-float" />
                      </div>
                    </div>
                    <div className="text-xl font-black text-[#000000] mb-1">
                      ₹
                      {onlineRevenue.toLocaleString("en-IN", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </div>
                    <div className="text-[9px] text-[#000000] font-semibold">
                      Online POS sales
                    </div>
                  </div>
                </div>

                <div
                  className={`grid grid-cols-1 sm:grid-cols-2 ${
                    analyticsGstFilter === "all"
                      ? "lg:grid-cols-4"
                      : "lg:grid-cols-3"
                  } gap-4 mb-8`}
                >
                  {/* Row 2 */}
                  <div className="bg-white border border-black/10 rounded-xl p-4 shadow-sm hover:shadow-md transition-all">
                    <div className="flex justify-between items-start mb-3">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#000000]">
                        Total Offline Bills
                      </span>
                      <div className="w-6 h-6 rounded-full bg-[#1D4ED8]/10 flex items-center justify-center">
                        <ShoppingBag className="w-3 h-3 text-[#1E3A8A] animate-pulse" />
                      </div>
                    </div>
                    <div className="text-xl font-black text-[#000000] mb-1">
                      {offlineOrders}
                    </div>
                    <div className="text-[9px] text-[#000000] font-semibold">
                      Walk-in POS orders
                    </div>
                  </div>

                  <div className="bg-white border border-black/10 rounded-xl p-4 shadow-sm hover:shadow-md transition-all">
                    <div className="flex justify-between items-start mb-3">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#000000]">
                        Total Online Bills
                      </span>
                      <div className="w-6 h-6 rounded-full bg-[#3E6F8E]/10 flex items-center justify-center">
                        <Globe className="w-3 h-3 text-[#3E6F8E] animate-float" />
                      </div>
                    </div>
                    <div className="text-xl font-black text-[#000000] mb-1">
                      {onlineOrders}
                    </div>
                    <div className="text-[9px] text-[#000000] font-semibold">
                      Online channel orders
                    </div>
                  </div>

                  <div className="bg-white border border-black/10 rounded-xl p-4 shadow-sm hover:shadow-md transition-all">
                    <div className="flex justify-between items-start mb-3">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#000000]">
                        Total Items Sold
                      </span>
                      <div className="w-6 h-6 rounded-full bg-[#4A7FA0]/10 flex items-center justify-center">
                        <Package className="w-3 h-3 text-[#4A7FA0] animate-pop" />
                      </div>
                    </div>
                    <div className="text-xl font-black text-[#000000] mb-1">
                      {totalItemsSold}
                    </div>
                    <div className="text-[9px] text-[#000000] font-semibold">
                      From completed bills
                    </div>
                  </div>

                  {/* Top Product - only shown in All Bills; omitted in GST and Non-GST */}
                  {analyticsGstFilter === "all" && (
                    <div className="bg-white border border-black/10 rounded-xl p-4 shadow-sm hover:shadow-md transition-all">
                      <div className="flex justify-between items-start mb-3">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-[#000000]">
                          Top Product
                        </span>
                        <div className="w-6 h-6 rounded-full bg-[#EC4899]/10 flex items-center justify-center">
                          <Trophy className="w-3 h-3 text-[#EC4899] animate-pop" />
                        </div>
                      </div>
                      <div
                        className="text-xl font-black text-[#000000] mb-1 truncate"
                        title={topProduct}
                      >
                        {topProduct}
                      </div>
                      <div className="text-[9px] text-[#000000] font-semibold">
                        Most sold item
                      </div>
                    </div>
                  )}
                </div>

                {/* Money received by payment mode (split bills divided into Cash and GPay) */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-4">
                  {[
                    { key: "cash", label: "Cash", amount: payTotals.cash, note: `${payTotals.cashBills} bill${payTotals.cashBills === 1 ? "" : "s"}`, color: "#10B981" },
                    { key: "gpay", label: "GPay / UPI", amount: payTotals.gpay, note: `${payTotals.gpayBills} bill${payTotals.gpayBills === 1 ? "" : "s"}`, color: "#3E6F8E" },
                    {
                      key: "split",
                      label: "Split",
                      amount: payTotals.splitAmount,
                      note: `${payTotals.splitBills} bill${payTotals.splitBills === 1 ? "" : "s"} · Cash ₹${formatINR(payTotals.splitCash)} + GPay ₹${formatINR(payTotals.splitGpay)}`,
                      color: "#002A9A",
                    },
                  ].map((b) => (
                    <div key={b.key} className="bg-white border border-black/10 rounded-xl p-4 shadow-sm hover:shadow-md transition-all">
                      <div className="flex justify-between items-start mb-3">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-[#000000]">
                          {b.label} Received
                        </span>
                        <div className="w-6 h-6 rounded-full flex items-center justify-center" style={{ backgroundColor: `${b.color}1A` }}>
                          <IndianRupee className="w-3 h-3" style={{ color: b.color }} />
                        </div>
                      </div>
                      <div className="text-xl font-black text-[#000000] mb-1">
                        ₹
                        {b.amount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                      <div className="text-[9px] text-[#000000] font-semibold">{b.note}</div>
                    </div>
                  ))}
                </div>
                <p className="text-[10px] text-slate-500 font-semibold mb-4 px-1">
                  Split bills are already included in the Cash and GPay boxes (the Split box shows how much of them came from split payments).
                </p>

                {/* Credit and Advance orders */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-8">
                  <div className="bg-white border border-blue-200 rounded-xl p-4 shadow-sm">
                    <div className="flex justify-between items-start mb-3">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-blue-700">Credit Sales</span>
                      <div className="w-6 h-6 rounded-full bg-blue-50 flex items-center justify-center">
                        <IndianRupee className="w-3 h-3 text-blue-600" />
                      </div>
                    </div>
                    <div className="text-xl font-black text-rose-600 mb-1">
                      ₹{payTotals.credit.outstanding.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                    <div className="text-[9px] text-[#000000] font-semibold">
                      Outstanding · {payTotals.credit.outstandingBills} unpaid bill{payTotals.credit.outstandingBills === 1 ? "" : "s"}
                    </div>
                    <div className="mt-2 pt-2 border-t border-black/10 flex justify-between text-[10px] font-bold">
                      <span>Collected ({payTotals.credit.collectedBills})</span>
                      <span className="text-emerald-600">
                        ₹{payTotals.credit.collected.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div className="text-[9px] text-slate-500 font-semibold mt-1">Collected credit is in Cash / GPay by how it was paid.</div>
                  </div>

                  <div className="bg-white border border-amber-200 rounded-xl p-4 shadow-sm">
                    <div className="flex justify-between items-start mb-3">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-amber-700">Advance Orders</span>
                      <div className="w-6 h-6 rounded-full bg-amber-50 flex items-center justify-center">
                        <IndianRupee className="w-3 h-3 text-amber-600" />
                      </div>
                    </div>
                    <div className="text-xl font-black text-amber-700 mb-1">
                      ₹{payTotals.advance.pending.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                    <div className="text-[9px] text-[#000000] font-semibold">
                      Balance pending · {payTotals.advance.pendingBills} open order{payTotals.advance.pendingBills === 1 ? "" : "s"}
                    </div>
                    <div className="mt-2 pt-2 border-t border-black/10 flex justify-between text-[10px] font-bold">
                      <span>Deposits received ({payTotals.advance.depositBills})</span>
                      <span className="text-emerald-600">
                        ₹{payTotals.advance.deposits.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div className="text-[9px] text-slate-500 font-semibold mt-1">Deposits are in Cash / GPay; not revenue until the order is completed.</div>
                  </div>
                </div>

                {/* Main Charts & Breakdowns */}
                <div className="flex flex-col lg:grid lg:grid-cols-12 gap-6">
                  {/* Left Chart Column */}
                  <div className="col-span-8 w-full flex flex-col gap-6">
                    {/* Monthly Revenue Trend Chart */}
                    <div className="bg-white border border-black/10 rounded-xl p-6 shadow-sm hover:shadow-md transition-all flex flex-col min-h-[300px]">
                      <div className="flex justify-between items-center mb-6">
                        <div>
                          <h3 className="font-bold text-[#000000] text-sm mb-2 flex items-center">
                            Revenue Trend This Year{" "}
                            <span className="text-shop font-black ml-1.5">
                              {now.getFullYear()}
                            </span>
                          </h3>
                          <div className="flex items-center gap-3">
                            <span className="text-xl font-black text-[#000000]">
                              ₹{totalYearRevenue.toLocaleString()}
                            </span>
                            {avgMonthRevenue > 0 && (
                              <span className="bg-[#FFFFFF] border border-black/10 text-shop px-2 py-0.5 rounded text-[10px] font-bold">
                                Avg ₹
                                {Math.round(avgMonthRevenue).toLocaleString()}
                                /mo
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {orders.length === 0 ? (
                        <div className="flex-1 flex items-center justify-center text-[#000000] text-sm font-semibold">
                          Process orders to see yearly revenue trend.
                        </div>
                      ) : (
                        <div className="flex-1 overflow-x-auto scrollbar-thin pb-2">
                          <div className="flex items-end justify-between px-2 gap-1 relative mt-4 min-w-[500px] h-[170px] pt-10">
                            {monthNames.map((month, i) => (
                              <div
                                key={month}
                                className="flex flex-col items-center gap-1.5 w-full group/bar relative outline-none"
                                tabIndex={0}
                              >
                                {/* Monthly sales text on top for mobile/visibility */}
                                <span className="text-[8px] font-black text-shop h-3 flex items-end">
                                  {monthRevenue[i] > 0
                                    ? monthRevenue[i] >= 1000
                                      ? `₹${(monthRevenue[i] / 1000).toFixed(1)}k`
                                      : `₹${monthRevenue[i]}`
                                    : ""}
                                </span>

                                {/* Tooltip */}
                                <div className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 bg-[#1E3A8A] text-white text-[10px] font-bold px-2 py-1.5 rounded-lg opacity-0 group-hover/bar:opacity-100 group-focus/bar:opacity-100 transition-all duration-200 whitespace-nowrap pointer-events-none z-10 shadow-lg">
                                  <div className="text-[9px] text-white/70 font-semibold mb-0.5">
                                    {monthNames[i]}
                                  </div>
                                  ₹{(monthRevenue[i] || 0).toLocaleString()}
                                  <div className="absolute top-full left-1/2 -translate-x-1/2 border-4 border-transparent border-t-[#000000]"></div>
                                </div>
                                <div
                                  className="w-full max-w-[24px] bg-[#1D4ED8] rounded-t-sm transition-all duration-1000 group-hover/bar:bg-[#2F6FED] cursor-pointer min-h-[4px]"
                                  style={{
                                    height: `${Math.max(4, (monthRevenue[i] / maxMonthRevenue) * 100)}px`,
                                  }}
                                />
                                <span className="text-[10px] font-bold text-[#000000] uppercase">
                                  {month}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Weekly Revenue Bar Chart */}
                    <div className="bg-white border border-black/10 rounded-xl p-6 shadow-sm hover:shadow-md transition-all flex flex-col min-h-[250px]">
                      <div className="flex justify-between items-center mb-6">
                        <div>
                          <h3 className="font-bold text-[#000000] text-sm flex items-center">
                            Revenue This Week{" "}
                            <span className="text-shop font-black ml-1.5">
                              (Week {currentWeekNumber} of {now.getFullYear()})
                            </span>
                          </h3>
                          <p className="text-[10px] text-[#000000] font-semibold mt-1">
                            ₹
                            {weekRevenue
                              .reduce((a, b) => a + b, 0)
                              .toLocaleString()}{" "}
                            total
                          </p>
                        </div>
                      </div>

                      {orders.length === 0 ? (
                        <div className="flex-1 flex items-center justify-center text-[#000000] text-sm font-semibold">
                          Process orders to see weekly revenue.
                        </div>
                      ) : (
                        <div className="flex-1 flex items-end justify-between px-2 gap-2">
                          {dayNames.map((day, i) => (
                            <div
                              key={day}
                              className="flex flex-col items-center gap-3 w-full group/bar relative outline-none"
                              tabIndex={0}
                            >
                              <span className="text-[9px] font-black text-shop">
                                {weekRevenue[i] > 0
                                  ? `₹${weekRevenue[i] >= 1000 ? (weekRevenue[i] / 1000).toFixed(1) + "k" : weekRevenue[i]}`
                                  : ""}
                              </span>

                              {/* Tooltip for exact weekly revenue */}
                              <div className="absolute bottom-[52px] mb-2 left-1/2 -translate-x-1/2 bg-[#1E3A8A] text-white text-[10px] font-bold px-2 py-1.5 rounded-lg opacity-0 group-hover/bar:opacity-100 group-focus/bar:opacity-100 transition-all duration-200 whitespace-nowrap pointer-events-none z-10 shadow-lg">
                                <div className="text-[9px] text-white/70 font-semibold mb-0.5">
                                  {dayNames[i]}
                                </div>
                                ₹{(weekRevenue[i] || 0).toLocaleString()}
                                <div className="absolute top-full left-1/2 -translate-x-1/2 border-4 border-transparent border-t-[#000000]"></div>
                              </div>

                              <div className="w-full max-w-[20px] h-32 bg-[#F3F4F6] rounded-full relative overflow-hidden cursor-pointer">
                                <div
                                  className="absolute bottom-0 w-full bg-[#1D4ED8] rounded-full transition-all duration-1000 group-hover/bar:bg-[#6E9DB8]"
                                  style={{
                                    height: `${(weekRevenue[i] / maxWeekRevenue) * 100}%`,
                                  }}
                                />
                              </div>
                              <span className="text-[10px] font-bold text-[#000000] uppercase">
                                {day}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Right Column (Breakdowns) */}
                  <div className="col-span-4 w-full flex flex-col gap-6">
                    {/* Order Source Breakdown */}
                    <div className="bg-white border border-black/10 rounded-xl p-6 shadow-sm hover:shadow-md transition-all">
                      <h3 className="font-bold text-[#000000] mb-4 text-sm">
                        Order Source
                      </h3>
                      {totalOrdersCount === 0 ? (
                        <div className="text-center text-[#000000] text-sm font-semibold py-6">
                          No orders yet.
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center gap-3 mb-4">
                            <span className="text-[10px] font-bold text-[#1E3A8A] uppercase tracking-wider w-14">
                              Offline
                            </span>
                            <div className="flex-1 h-2.5 bg-[#F3F4F6] rounded-full overflow-hidden">
                              <div
                                className="h-full bg-[#1D4ED8] rounded-full transition-all duration-700"
                                style={{
                                  width: `${(offlineOrders / totalOrdersCount) * 100}%`,
                                }}
                              />
                            </div>
                            <span className="text-[11px] font-black text-[#000000] w-8 text-right">
                              {offlineOrders}
                            </span>
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="text-[10px] font-bold text-[#00A86B] uppercase tracking-wider w-14">
                              Online
                            </span>
                            <div className="flex-1 h-2.5 bg-[#F3F4F6] rounded-full overflow-hidden">
                              <div
                                className="h-full bg-[#00A86B] rounded-full transition-all duration-700"
                                style={{
                                  width: `${(onlineOrders / totalOrdersCount) * 100}%`,
                                }}
                              />
                            </div>
                            <span className="text-[11px] font-black text-[#000000] w-8 text-right">
                              {onlineOrders}
                            </span>
                          </div>
                        </>
                      )}
                    </div>

                    {/* Top Items by Revenue */}
                    <div className="bg-white border border-black/10 rounded-xl p-6 shadow-sm hover:shadow-md transition-all flex-1">
                      <h3 className="font-bold text-[#000000] text-sm mb-4">
                        Top Items by Revenue
                      </h3>
                      {topItems.length === 0 ? (
                        <div className="text-center text-[#000000] text-sm font-semibold py-6">
                          No items sold yet.
                        </div>
                      ) : (
                        <div className="space-y-4">
                          {topItems.map((item, idx) => (
                            <div
                              key={item.name}
                              className="flex items-center gap-3"
                            >
                              <span className="text-[11px] font-black text-[#000000] w-4">
                                {idx + 1}
                              </span>
                              <div className="flex-1">
                                <div className="flex justify-between items-center mb-1.5">
                                  <span className="text-xs font-bold text-[#000000]">
                                    {item.name}
                                  </span>
                                  <span className="text-xs font-black text-shop">
                                    ₹{item.revenue.toLocaleString()}
                                  </span>
                                </div>
                                <div className="h-1.5 bg-[#F3F4F6] rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-[#1D4ED8] rounded-full transition-all duration-700"
                                    style={{
                                      width: `${(item.revenue / topItems[0].revenue) * 100}%`,
                                    }}
                                  />
                                </div>
                              </div>
                              <span className="text-[10px] text-[#000000] font-semibold w-10 text-right">
                                {item.qty} pcs
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </>
            )}

            {analyticsSubTab === "products" && (
              <div className="bg-white border border-black/10 rounded-2xl p-5 shadow-sm">
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-4">
                  <div className="flex items-center gap-3 flex-wrap">
                    <h3 className="font-black text-black text-base">
                      Product Sales Leaderboard
                    </h3>
                    <button
                      onClick={exportProductsExcel}
                      className="text-[10px] font-black uppercase tracking-wider border-2 border-[#1D4ED8] text-[#1D4ED8] bg-white hover:bg-[#1D4ED8]/10 px-3 py-1.5 rounded-xl flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" /> Export Excel
                    </button>
                  </div>

                  {/* Product Search Input */}
                  <div className="flex items-center border border-black/10 bg-white rounded-xl px-3 py-2 gap-2 shadow-xs w-full sm:w-auto focus-within:border-[#2F6FED] animate-in fade-in duration-200">
                    <Search className="w-3.5 h-3.5 text-[#000000]" />
                    <input
                      type="text"
                      placeholder="Search product..."
                      className="text-xs font-semibold bg-transparent border-none outline-none focus:ring-0 text-[#000000] placeholder:text-[#000000]/50 w-full sm:w-[180px]"
                      value={productSearchQuery}
                      onChange={(e) => setProductSearchQuery(e.target.value)}
                    />
                  </div>
                </div>

                {Object.keys(itemSales).length === 0 ? (
                  <div className="text-center text-[#000000] text-sm font-semibold py-12">
                    No products sold in this period.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-[#FFFFFF] border-b border-black/10">
                          <th className="p-3 text-[10px] font-black text-black uppercase tracking-wider">
                            Rank
                          </th>
                          <th className="p-3 text-[10px] font-black text-black uppercase tracking-wider">
                            Product Name
                          </th>
                          <th className="p-3 text-[10px] font-black text-black uppercase tracking-wider text-right">
                            Qty Sold
                          </th>
                          <th className="p-3 text-[10px] font-black text-black uppercase tracking-wider text-right">
                            Revenue
                          </th>
                          <th className="p-3 text-[10px] font-black text-black uppercase tracking-wider">
                            Market Share
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {Object.values(itemSales).filter((item) =>
                          item.name
                            .toLowerCase()
                            .includes(productSearchQuery.toLowerCase()),
                        ).length === 0 ? (
                          <tr>
                            <td
                              colSpan={5}
                              className="text-center py-12 text-sm font-semibold text-[#000000]"
                            >
                              No matching products found.
                            </td>
                          </tr>
                        ) : (
                          Object.values(itemSales)
                            .filter((item) =>
                              item.name
                                .toLowerCase()
                                .includes(productSearchQuery.toLowerCase()),
                            )
                            .sort((a, b) => b.revenue - a.revenue)
                            .map((item, idx) => {
                              const share =
                                totalRevenueAmount > 0
                                  ? (item.revenue / totalRevenueAmount) * 100
                                  : 0;
                              return (
                                <tr
                                  key={item.name}
                                  className="border-b border-transparent hover:bg-[#FFFFFF]/50 transition-colors"
                                >
                                  <td className="p-3 text-xs font-black text-[#000000]">
                                    {idx + 1}
                                  </td>
                                  <td className="p-3 text-xs font-bold text-[#000000]">
                                    {item.name}
                                  </td>
                                  <td className="p-3 text-xs font-bold text-[#000000] text-right">
                                    {item.qty} pcs
                                  </td>
                                  <td className="p-3 text-xs font-black text-shop text-right">
                                    ₹{item.revenue.toLocaleString()}
                                  </td>
                                  <td className="p-3 w-1/4">
                                    <div className="flex items-center gap-3">
                                      <div className="flex-1 h-2 bg-[#F3F4F6] rounded-full overflow-hidden">
                                        <div
                                          className="h-full bg-gradient-to-r from-[#1D4ED8] to-[#2F6FED] rounded-full"
                                          style={{ width: `${share}%` }}
                                        />
                                      </div>
                                      <span className="text-[10px] font-bold text-[#000000] w-8">
                                        {share.toFixed(1)}%
                                      </span>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {analyticsSubTab === "coupons" && (
              <div className="flex flex-col lg:grid lg:grid-cols-3 gap-6">
                <div className="col-span-1 w-full bg-white border border-black/10 rounded-xl p-6 shadow-sm flex flex-col gap-6">
                  <h3 className="font-bold text-[#000000] text-sm">
                    Discount Summary
                  </h3>

                  <div className="p-4 bg-[#FFFFFF] border border-black/10 rounded-lg">
                    <div className="flex justify-between items-center mb-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#000000]">
                        Total Discounts Given
                      </span>
                      <Percent className="w-4 h-4 text-shop" />
                    </div>
                    <span className="text-2xl font-black text-shop">
                      ₹
                      {analyticsFilteredOrders
                        .reduce((acc, o) => acc + o.discount, 0)
                        .toLocaleString()}
                    </span>
                  </div>

                  <div className="p-4 bg-[#FFFFFF] border border-black/10 rounded-lg">
                    <div className="flex justify-between items-center mb-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#000000]">
                        Discounted Orders
                      </span>
                      <Calendar className="w-4 h-4 text-tertiary" />
                    </div>
                    <span className="text-2xl font-black text-[#000000]">
                      {
                        analyticsFilteredOrders.filter((o) => o.discount > 0)
                          .length
                      }
                    </span>
                  </div>

                  <div className="p-4 bg-[#FFFFFF] border border-black/10 rounded-lg">
                    <div className="flex justify-between items-center mb-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#000000]">
                        Avg Discount Per Order
                      </span>
                      <IndianRupee className="w-4 h-4 text-[#10B981]" />
                    </div>
                    <span className="text-2xl font-black text-[#000000]">
                      ₹
                      {Math.round(
                        analyticsFilteredOrders.filter((o) => o.discount > 0)
                          .length > 0
                          ? analyticsFilteredOrders.reduce(
                              (acc, o) => acc + o.discount,
                              0,
                            ) /
                              analyticsFilteredOrders.filter(
                                (o) => o.discount > 0,
                              ).length
                          : 0,
                      ).toLocaleString()}
                    </span>
                  </div>
                </div>

                <div className="col-span-2 w-full bg-white border border-black/10 rounded-xl p-6 shadow-sm">
                  <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-4">
                    <h3 className="font-bold text-[#000000] text-sm">
                      Promo Campaign Performance
                    </h3>

                    {/* Coupons Search Input */}
                    <div className="flex items-center border border-black/10 bg-white rounded-xl px-3 py-2 gap-2 shadow-xs w-full sm:w-auto focus-within:border-[#2F6FED] animate-in fade-in duration-200">
                      <Search className="w-3.5 h-3.5 text-[#000000]" />
                      <input
                        type="text"
                        placeholder="Search code/mobile/amount..."
                        className="text-xs font-semibold bg-transparent border-none outline-none focus:ring-0 text-[#000000] placeholder:text-[#000000]/50 w-full sm:w-[220px]"
                        value={couponSearchQuery}
                        onChange={(e) => setCouponSearchQuery(e.target.value)}
                      />
                    </div>
                  </div>

                  {analyticsFilteredOrders.filter((o) => o.discount > 0)
                    .length === 0 ? (
                    <div className="text-center text-[#000000] text-sm font-semibold py-12">
                      No promotional discounts given in this period.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="bg-[#FFFFFF] border-b border-black/10">
                            <th className="p-3 text-[10px] font-black text-black uppercase tracking-wider">
                              Transaction ID
                            </th>
                            <th className="p-3 text-[10px] font-black text-black uppercase tracking-wider">
                              Customer Mobile
                            </th>
                            <th className="p-3 text-[10px] font-black text-black uppercase tracking-wider text-right">
                              Order Total
                            </th>
                            <th className="p-3 text-[10px] font-black text-black uppercase tracking-wider text-right">
                              Discount Applied
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {analyticsFilteredOrders
                            .filter((o) => o.discount > 0)
                            .filter((o) => {
                              const q = couponSearchQuery.toLowerCase();
                              const couponCode =
                                getCouponCodeForOrder(o).toLowerCase();
                              return (
                                o.id.toLowerCase().includes(q) ||
                                couponCode.includes(q) ||
                                (o.customerPhone || "").includes(q) ||
                                o.discount.toString().includes(q) ||
                                o.grandTotal.toString().includes(q)
                              );
                            }).length === 0 ? (
                            <tr>
                              <td
                                colSpan={4}
                                className="text-center py-12 text-sm font-semibold text-[#000000]"
                              >
                                No matching coupon performance records found.
                              </td>
                            </tr>
                          ) : (
                            analyticsFilteredOrders
                              .filter((o) => o.discount > 0)
                              .filter((o) => {
                                const q = couponSearchQuery.toLowerCase();
                                const couponCode =
                                  getCouponCodeForOrder(o).toLowerCase();
                                return (
                                  o.id.toLowerCase().includes(q) ||
                                  couponCode.includes(q) ||
                                  (o.customerPhone || "").includes(q) ||
                                  o.discount.toString().includes(q) ||
                                  o.grandTotal.toString().includes(q)
                                );
                              })
                              .map((order) => (
                                <tr
                                  key={order.id}
                                  className="border-b border-transparent hover:bg-[#FFFFFF]/50 transition-colors"
                                >
                                  <td className="p-3 text-xs font-semibold text-[#000000]">
                                    {order.invoiceNo || order.invoice_no || order.id}
                                  </td>
                                  <td className="p-3 text-xs font-mono font-bold text-[#000000]">
                                    {order.customerPhone || "-"}
                                  </td>
                                  <td className="p-3 text-xs font-bold text-right text-[#000000]">
                                    ₹{order.grandTotal.toLocaleString()}
                                  </td>
                                  <td className="p-3 text-xs font-black text-[#1E3A8A] text-right">
                                    -₹{order.discount.toLocaleString()}
                                  </td>
                                </tr>
                              ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {role === "admin" && activeTab === "expenses" && (
          <div className="flex-1 flex flex-col max-w-[1400px] mx-auto w-full pb-8 pr-2 animate-in fade-in duration-300">
            {/* Header (matches Advance Orders) */}
            <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-4 mb-6">
              <div>
                <h2 className="text-[28px] font-black text-black tracking-tight leading-tight whitespace-nowrap">Expense Tracker</h2>
                <p className="text-xs text-black/70 font-semibold mt-1">Track shop spending against sales</p>
              </div>

              <div className="flex flex-wrap 2xl:flex-nowrap items-center gap-2.5 w-full xl:w-auto xl:justify-end">
                <div className="flex flex-wrap 2xl:flex-nowrap items-center bg-white border border-black/10 rounded-2xl p-1.5 gap-0.5 shadow-xs max-w-full">
                  <span className="text-[9px] font-black text-black uppercase tracking-wider px-2">Period:</span>
                  {(
                    [
                      ["all", "All Time"],
                      ["today", "Today"],
                      ["week", "This Week"],
                      ["month", "This Month"],
                      ["year", "This Year"],
                    ] as [PeriodKey, string][]
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      onClick={() => {
                        setExpensePeriod(key);
                        setExpenseStartDate("");
                        setExpenseEndDate("");
                      }}
                      className={`px-2.5 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider whitespace-nowrap transition-all cursor-pointer ${
                        expensePeriod === key ? "bg-[#1D4ED8] text-white shadow-sm" : "text-black hover:bg-black/5"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap 2xl:flex-nowrap items-center bg-white border border-black/10 rounded-2xl px-3 py-2 gap-3 shadow-xs">
                  <label className="flex items-center gap-1.5">
                    <span className="text-[9px] font-black uppercase tracking-wider text-black">From:</span>
                    <DateParts
                      value={expenseStartDate}
                      onChange={(v: string) => {
                        setExpensePeriod("custom");
                        setExpenseStartDate(v);
                      }}
                    />
                  </label>
                  <label className="flex items-center gap-1.5">
                    <span className="text-[9px] font-black uppercase tracking-wider text-black">To:</span>
                    <DateParts
                      value={expenseEndDate}
                      onChange={(v: string) => {
                        setExpensePeriod("custom");
                        setExpenseEndDate(v);
                      }}
                    />
                  </label>
                </div>

                <button
                  onClick={exportExpensesExcel}
                  disabled={expenseStats.count === 0}
                  className="inline-flex shrink-0 whitespace-nowrap items-center gap-2 rounded-xl border-2 border-[#1D4ED8] bg-white px-4 py-2.5 text-[11px] font-black uppercase tracking-wider text-[#1D4ED8] hover:bg-[#1D4ED8]/10 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  <Download className="w-4 h-4" /> Export Excel
                </button>
              </div>
            </div>

            {/* Summary cards (match Advance Orders) */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
              {[
                {
                  label: "Total Expenses",
                  value: `₹${expenseStats.total.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                  icon: <Coins className="w-5 h-5 text-[#DC2626]" />,
                  tile: "bg-[#FEE2E2]",
                },
                { label: "Entries", value: String(expenseStats.count), icon: <Receipt className="w-5 h-5 text-[#2563EB]" />, tile: "bg-[#DBEAFE]" },
                { label: "Top Category", value: expenseStats.topCategory, icon: <Tag className="w-5 h-5 text-[#16A34A]" />, tile: "bg-[#DCFCE7]" },
              ].map((c) => (
                <div key={c.label} className="bg-white border border-black/10 rounded-2xl px-4 py-4 shadow-sm flex justify-between items-center gap-3">
                  <div className="min-w-0">
                    <p className="text-[10px] font-black text-[#1D4ED8] uppercase tracking-wider">{c.label}</p>
                    <p className="text-xl font-black text-black mt-1.5 truncate">{c.value}</p>
                  </div>
                  <div className={`w-10 h-10 shrink-0 rounded-lg border border-black/5 ${c.tile} flex items-center justify-center`}>{c.icon}</div>
                </div>
              ))}
            </div>

            {/* Two-column: add form + category breakdown */}
            <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 mb-6">
              {/* Add expense form */}
              <div className="lg:col-span-2 bg-white border border-black/10 rounded-2xl p-5 shadow-sm h-fit">
                <h3 className="text-sm font-black text-[#000000] uppercase tracking-wider flex items-center gap-2 mb-4">
                  <span className="w-1.5 h-6 bg-[#1D4ED8] rounded-full" />
                  Add Expense
                </h3>
                <form onSubmit={handleAddExpense} className="space-y-3">
                  <div>
                    <label className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">
                      What for?
                    </label>
                    <input
                      type="text"
                      value={expTitle}
                      onChange={(e) => setExpTitle(e.target.value)}
                      placeholder="e.g. October shop rent"
                      className="w-full bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-semibold text-black focus:outline-none focus:border-[#2F6FED] placeholder:text-black/35 placeholder:font-normal"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">
                        Amount (₹)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={expAmount}
                        onChange={(e) =>
                          setExpAmount(
                            e.target.value === ""
                              ? ""
                              : parseFloat(e.target.value),
                          )
                        }
                        placeholder="0.00"
                        className="w-full bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-semibold text-black focus:outline-none focus:border-[#2F6FED] placeholder:text-black/35 placeholder:font-normal"
                      />
                    </div>
                    <div>
                      <label className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">
                        Date
                      </label>
                      <DateParts
                        value={expDate}
                        onChange={(v: string) => setExpDate(v)}
                        className="w-full bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-semibold text-black focus:outline-none focus:border-[#2F6FED]"
                      />
                    </div>
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-[9px] font-black uppercase tracking-wider text-black">
                        Category
                      </label>
                      <button
                        type="button"
                        onClick={() => setShowCategoryManager(true)}
                        className="text-[9px] font-black uppercase tracking-wider text-[#1D4ED8] hover:text-[#1E3A8A] cursor-pointer flex items-center gap-1"
                      >
                        <Pencil className="w-3 h-3" /> Manage
                      </button>
                    </div>
                    <select
                      value={expCategory}
                      onChange={(e) => setExpCategory(e.target.value)}
                      className="w-full bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-semibold text-black focus:outline-none focus:border-[#2F6FED] cursor-pointer"
                    >
                      {allExpenseCategories.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                      <option value="__custom__">+ Custom category…</option>
                    </select>
                  </div>
                  {expCategory === "__custom__" && (
                    <div>
                      <label className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">
                        Custom category name
                      </label>
                      <input
                        type="text"
                        value={expCustomCategory}
                        onChange={(e) => setExpCustomCategory(e.target.value)}
                        placeholder="e.g. Festival decorations"
                        className="w-full bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-semibold text-black focus:outline-none focus:border-[#2F6FED] placeholder:text-black/35 placeholder:font-normal"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">
                      Paid via
                    </label>
                    <select
                      value={expPaymentMode}
                      onChange={(e) => setExpPaymentMode(e.target.value)}
                      className="w-full bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-semibold text-black focus:outline-none focus:border-[#2F6FED] cursor-pointer"
                    >
                      {EXPENSE_PAYMENT_MODES.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">
                      Notes (optional)
                    </label>
                    <input
                      type="text"
                      value={expNotes}
                      onChange={(e) => setExpNotes(e.target.value)}
                      placeholder="Reference / supplier / bill no."
                      className="w-full bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-semibold text-black focus:outline-none focus:border-[#2F6FED] placeholder:text-black/35 placeholder:font-normal"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={isSavingExpense}
                    className="w-full mt-1 bg-[#1D4ED8] hover:bg-[#1E3A8A] disabled:opacity-60 text-white py-3 rounded-xl font-black text-[11px] uppercase tracking-[0.1em] flex items-center justify-center gap-2 transition-transform active:scale-[0.98] shadow-sm cursor-pointer"
                  >
                    {isSavingExpense ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Plus className="w-4 h-4" />
                    )}
                    {isSavingExpense ? "Saving…" : "Add Expense"}
                  </button>
                </form>
              </div>

              {/* Category breakdown */}
              <div className="lg:col-span-3 bg-white border border-black/10 rounded-2xl p-5 shadow-sm">
                <h3 className="text-sm font-black text-[#000000] uppercase tracking-wider flex items-center gap-2 mb-4">
                  <span className="w-1.5 h-6 bg-[#1D4ED8] rounded-full" />
                  Spend by Category
                </h3>
                {expenseStats.categoryBreakdown.length === 0 ? (
                  <div className="py-12 text-center">
                    <div className="w-14 h-14 rounded-full bg-tertiary/10 flex items-center justify-center mx-auto mb-4">
                      <PiggyBank className="w-7 h-7 text-tertiary" />
                    </div>
                    <p className="text-sm font-bold text-[#000000]">
                      No expenses in this period yet.
                    </p>
                    <p className="text-xs font-semibold text-[#000000]/60 mt-1">
                      Add your first expense to see the breakdown.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {expenseStats.categoryBreakdown.map((row) => {
                      const max = expenseStats.categoryBreakdown[0].amount || 1;
                      const pct = expenseStats.total
                        ? (row.amount / expenseStats.total) * 100
                        : 0;
                      return (
                        <div key={row.category}>
                          <div className="flex justify-between items-center mb-1">
                            <span className="text-xs font-bold text-[#000000] flex items-center gap-1.5">
                              <Tag className="w-3 h-3 text-tertiary" />
                              {row.category}
                            </span>
                            <span className="text-xs font-black text-[#000000]">
                              ₹
                              {row.amount.toLocaleString("en-IN", {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}
                              <span className="text-[10px] font-bold text-[#000000]/50 ml-1.5">
                                {pct.toFixed(0)}%
                              </span>
                            </span>
                          </div>
                          <div className="h-2.5 bg-black/5 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-[#3B4A6B] rounded-full transition-all duration-700"
                              style={{ width: `${(row.amount / max) * 100}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Expenses list */}
            <div className="bg-white border border-black/10 rounded-2xl shadow-sm overflow-hidden">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 p-4 border-b border-black/10">
                <h3 className="text-sm font-black text-[#000000] uppercase tracking-wider flex items-center gap-2">
                  <List className="w-4 h-4 text-shop" />
                  Expense Log
                </h3>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={expenseCategoryFilter}
                    onChange={(e) => setExpenseCategoryFilter(e.target.value)}
                    className="bg-[#FAFAFA] border border-black/10 rounded-lg px-3 py-2 text-xs font-bold text-[#000000] focus:outline-none focus:border-[#2F6FED] cursor-pointer"
                  >
                    <option value="ALL">All categories</option>
                    {expenseStats.allCategories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-black/30 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={expenseSearch}
                      onChange={(e) => setExpenseSearch(e.target.value)}
                      placeholder="Search expenses…"
                      className="bg-[#FAFAFA] border border-black/10 rounded-lg pl-8 pr-3 py-2 text-xs text-[#000000] focus:outline-none focus:border-[#2F6FED] placeholder:text-black/35 placeholder:font-normal w-44"
                    />
                  </div>
                </div>
              </div>

              {expenseStats.filtered.length === 0 ? (
                <div className="py-12 text-center">
                  <div className="w-14 h-14 rounded-full bg-tertiary/10 flex items-center justify-center mx-auto mb-4">
                    <Wallet className="w-7 h-7 text-tertiary" />
                  </div>
                  <p className="text-sm font-bold text-[#000000]">
                    No expenses found.
                  </p>
                  <p className="text-xs font-semibold text-[#000000]/60 mt-1">
                    Try a different period or add a new expense.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse min-w-[720px]">
                    <thead className="bg-[#FAFAFA] border-b border-black/10 select-none">
                      <tr>
                        <th className="p-3 text-[10px] font-black text-[#000000] uppercase tracking-wider">
                          Date
                        </th>
                        <th className="p-3 text-[10px] font-black text-[#000000] uppercase tracking-wider">
                          Expense
                        </th>
                        <th className="p-3 text-[10px] font-black text-[#000000] uppercase tracking-wider">
                          Category
                        </th>
                        <th className="p-3 text-[10px] font-black text-[#000000] uppercase tracking-wider">
                          Paid via
                        </th>
                        <th className="p-3 text-[10px] font-black text-[#000000] uppercase tracking-wider text-right">
                          Amount
                        </th>
                        <th className="p-3 text-[10px] font-black text-[#000000] uppercase tracking-wider text-center">
                          Action
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {expenseStats.filtered.map((e) => (
                        <tr
                          key={e.id}
                          className="border-b border-black/5 hover:bg-[#FAFAFA] transition-colors"
                        >
                          <td className="p-3 text-xs font-semibold text-[#000000] whitespace-nowrap">
                            {new Date(e.expense_date).toLocaleDateString("en-IN", {
                              day: "2-digit",
                              month: "short",
                              year: "numeric",
                            })}
                          </td>
                          <td className="p-3">
                            <p className="text-sm font-bold text-[#000000]">
                              {e.title}
                            </p>
                            {e.notes && (
                              <p className="text-[10px] text-[#000000]/50 font-semibold mt-0.5">
                                {e.notes}
                              </p>
                            )}
                          </td>
                          <td className="p-3">
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#000000] bg-black/5 border border-black/10 px-2 py-1 rounded-full uppercase tracking-wider">
                              <Tag className="w-2.5 h-2.5" />
                              {e.category}
                            </span>
                          </td>
                          <td className="p-3">
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#000000]/70">
                              <Banknote className="w-3 h-3" />
                              {e.payment_mode}
                            </span>
                          </td>
                          <td className="p-3 text-right text-sm font-black text-[#B91C1C] whitespace-nowrap">
                            − ₹
                            {e.amount.toLocaleString("en-IN", {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </td>
                          <td className="p-3 text-center">
                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openEditExpenseModal(e)}
                                aria-label="Edit expense"
                                title="Edit expense"
                                className="inline-flex items-center justify-center w-8 h-8 bg-blue-500/10 hover:bg-blue-500/20 text-blue-600 rounded-md transition-colors cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteExpense(e.id)}
                                aria-label="Delete expense"
                                title="Delete expense"
                                className="inline-flex items-center justify-center w-8 h-8 bg-[#B91C1C]/10 hover:bg-[#B91C1C]/20 text-[#B91C1C] rounded-md transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-[#FAFAFA] border-t border-black/10">
                        <td
                          colSpan={4}
                          className="p-3 text-[10px] font-black text-[#000000] uppercase tracking-wider text-right"
                        >
                          Total ({expensePeriod})
                        </td>
                        <td className="p-3 text-right text-sm font-black text-[#B91C1C] whitespace-nowrap">
                          − ₹
                          {expenseStats.total.toLocaleString("en-IN", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </td>
                        <td />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </div>

            {/* Edit Expense Modal */}
            {editingExpense && (
              <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
                <div className="bg-white rounded-3xl p-6 sm:p-8 max-w-lg w-full shadow-2xl border border-black/10 animate-in zoom-in-95 duration-200">
                  <div className="flex justify-between items-center mb-6 pb-4 border-b border-black/10">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-[#2F6FED]/10 flex items-center justify-center">
                        <Pencil className="w-4 h-4 text-shop" />
                      </div>
                      <div>
                        <h3 className="text-lg font-black text-[#000000]">
                          Edit Expense
                        </h3>
                        <p className="text-[11px] text-[#000000]/60 font-semibold">
                          Update details, category or amount
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditingExpense(null)}
                      className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-[#1D4ED8] hover:border-[#1D4ED8] hover:text-white transition-colors cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <form onSubmit={handleSaveEditExpense} className="space-y-4">
                    <div>
                      <label className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">
                        What for? <span className="text-shop">*</span>
                      </label>
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        placeholder="e.g. October shop rent"
                        required
                        className="w-full bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-semibold text-black focus:outline-none focus:border-[#2F6FED]"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">
                          Amount (₹) <span className="text-shop">*</span>
                        </label>
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={editAmount}
                          onChange={(e) =>
                            setEditAmount(
                              e.target.value === "" ? "" : parseFloat(e.target.value),
                            )
                          }
                          placeholder="0.00"
                          required
                          className="w-full bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-semibold text-black focus:outline-none focus:border-[#2F6FED]"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">
                          Date <span className="text-shop">*</span>
                        </label>
                        <DateParts
                          value={editDate}
                          onChange={(v: string) => setEditDate(v)}
                          required
                          className="w-full bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-semibold text-black focus:outline-none focus:border-[#2F6FED]"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">
                        Category
                      </label>
                      <select
                        value={editCategory}
                        onChange={(e) => setEditCategory(e.target.value)}
                        className="w-full bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-semibold text-black focus:outline-none focus:border-[#2F6FED] cursor-pointer"
                      >
                        {allExpenseCategories.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                        <option value="__custom__">+ Custom category…</option>
                      </select>
                    </div>

                    {editCategory === "__custom__" && (
                      <div>
                        <label className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">
                          Custom category name
                        </label>
                        <input
                          type="text"
                          value={editCustomCategory}
                          onChange={(e) => setEditCustomCategory(e.target.value)}
                          placeholder="e.g. Festival decorations"
                          className="w-full bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-semibold text-black focus:outline-none focus:border-[#2F6FED]"
                        />
                      </div>
                    )}

                    <div>
                      <label className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">
                        Paid via
                      </label>
                      <select
                        value={editPaymentMode}
                        onChange={(e) => setEditPaymentMode(e.target.value)}
                        className="w-full bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-semibold text-black focus:outline-none focus:border-[#2F6FED] cursor-pointer"
                      >
                        {EXPENSE_PAYMENT_MODES.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">
                        Notes (optional)
                      </label>
                      <input
                        type="text"
                        value={editNotes}
                        onChange={(e) => setEditNotes(e.target.value)}
                        placeholder="Reference / supplier / bill no."
                        className="w-full bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-semibold text-black focus:outline-none focus:border-[#2F6FED]"
                      />
                    </div>

                    <div className="flex items-center justify-end gap-3 pt-4 border-t border-black/10">
                      <button
                        type="button"
                        onClick={() => setEditingExpense(null)}
                        disabled={isSavingEditExpense}
                        className="px-5 py-2.5 rounded-xl border border-black/10 hover:bg-black/5 text-xs font-bold text-[#000000] transition-colors cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={isSavingEditExpense}
                        className="px-6 py-2.5 rounded-xl bg-[#1D4ED8] hover:bg-[#1E3A8A] disabled:opacity-60 text-white text-xs font-black uppercase tracking-wider flex items-center gap-2 transition-transform active:scale-98 shadow-sm cursor-pointer"
                      >
                        {isSavingEditExpense && <Loader2 className="w-4 h-4 animate-spin" />}
                        {isSavingEditExpense ? "Saving…" : "Save Changes"}
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            )}
          </div>
        )}

        {role === "admin" && activeTab === "inventory" && (() => {
          const stockable = inventoryProducts.filter((p) => p.itemType !== "service");
          const units = stockable.reduce((n, p) => n + Math.max(0, Number(p.stockQuantity ?? 0)), 0);
          const value = stockable.reduce((n, p) => n + productStockValue(p), 0);
          const cards = [
            { label: "Products", value: String(inventoryProducts.length), sub: `${categories.length} categories`, Icon: Boxes, tile: "bg-[#2F6FED]/15 text-[#1E3A8A]" },
            { label: "Kg In Stock", value: `${units.toLocaleString("en-IN", { maximumFractionDigits: 3 })} kg`, sub: "Across all products", Icon: Package, tile: "bg-[#DBEAFE] text-[#2563EB]" },
            { label: "Stock Value", value: `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`, sub: "At selling price", Icon: IndianRupee, tile: "bg-[#DCFCE7] text-[#16A34A]" },
            { label: "Need Restock", value: String(lowStockProducts.length), sub: outOfStockCount > 0 ? `${outOfStockCount} out of stock` : "Low or out of stock", Icon: AlertTriangle, tile: "bg-[#FEE2E2] text-[#DC2626]" },
          ];
          return (
            <div className="max-w-[1400px] mx-auto w-full pr-2 mb-5 space-y-4 animate-in fade-in duration-300">
              <div className="">
                <div className="flex flex-wrap items-end justify-between gap-4">
                  <div className="min-w-0">
                    <div>
                      <h2 className="text-[28px] font-black text-black tracking-tight leading-tight">Inventory</h2>
                      <p className="text-xs text-black/70 font-semibold mt-1">Products, stock levels and categories in one place.</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5 xl:justify-end">
                  <div className="inline-flex items-center gap-0.5 rounded-2xl border border-black/10 bg-white p-1.5 shadow-xs">
                    <span className="text-[9px] font-black text-black uppercase tracking-wider px-2">View:</span>
                    {([
                      ["products", "Products & Stock", Boxes],
                      ["movements", "Stock Movements", History],
                    ] as const).map(([key, label, Icon]) => (
                      <button
                        key={key}
                        onClick={() => setInventoryView(key)}
                        className={`flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[10px] font-black uppercase tracking-wider whitespace-nowrap transition-all cursor-pointer ${
                          inventoryView === key ? "bg-[#1D4ED8] text-white shadow-sm" : "text-black hover:bg-black/5"
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" /> {label}
                      </button>
                    ))}
                  </div>
                  {inventoryView === "products" && (
                    <>
                      <button
                        onClick={exportInventoryExcel}
                        className="inline-flex shrink-0 whitespace-nowrap items-center gap-2 rounded-xl border-2 border-[#1D4ED8] bg-white px-4 py-2.5 text-[11px] font-black uppercase tracking-wider text-[#1D4ED8] hover:bg-[#1D4ED8]/10 transition-colors cursor-pointer"
                      >
                        <Download className="w-4 h-4" /> Export Excel
                      </button>
                      <button
                        onClick={() => {
                          setBarcodeForProductId(null);
                          setShowBarcodeModal(true);
                        }}
                        className="inline-flex shrink-0 whitespace-nowrap items-center gap-2 rounded-xl border-2 border-black/10 bg-white px-4 py-2.5 text-[11px] font-black uppercase tracking-wider text-black hover:border-[#1D4ED8] hover:text-[#1D4ED8] transition-colors cursor-pointer"
                      >
                        <ScanBarcode className="w-4 h-4" /> Barcode
                      </button>
                      <button
                        onClick={() => {
                          setNewCategoryName("");
                          setEditingCategoryId(null);
                          setEditCategoryName("");
                          setShowCategoryModal(true);
                        }}
                        className="inline-flex shrink-0 whitespace-nowrap items-center gap-2 rounded-xl border-2 border-black/10 bg-white px-4 py-2.5 text-[11px] font-black uppercase tracking-wider text-black hover:border-[#1D4ED8] hover:text-[#1D4ED8] transition-colors cursor-pointer"
                      >
                        <Tag className="w-4 h-4" /> Categories
                      </button>
                      <button
                        onClick={() => setShowStockAlertSettings(true)}
                        className="inline-flex shrink-0 whitespace-nowrap items-center gap-2 rounded-xl border-2 border-black/10 bg-white px-4 py-2.5 text-[11px] font-black uppercase tracking-wider text-black hover:border-[#1D4ED8] hover:text-[#1D4ED8] transition-colors cursor-pointer"
                      >
                        <Bell className="w-4 h-4" /> Stock Alert
                      </button>
                      <button
                        onClick={() => {
                          resetCatalogForm();
                          setEditingCatalogId(null);
                          setCatalogTargetRowId(null);
                          setShowCatalogModal(true);
                        }}
                        className="inline-flex shrink-0 whitespace-nowrap items-center gap-2 rounded-xl border-2 border-[#1D4ED8] bg-[#1D4ED8] px-4 py-2.5 text-[11px] font-black uppercase tracking-wider text-white hover:bg-[#1E3A8A] hover:border-[#1E3A8A] transition-colors cursor-pointer"
                      >
                        <Plus className="w-4 h-4" /> Add Product
                      </button>
                    </>
                  )}
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                {cards.map((c) => (
                  <div key={c.label} className="flex items-center justify-between rounded-2xl border border-black/10 bg-white px-4 py-4 shadow-sm">
                    <div className="min-w-0">
                      <p className="text-[10px] font-black uppercase tracking-wider text-[#1D4ED8]">{c.label}</p>
                      <p className="mt-1.5 truncate text-xl font-black text-black">{c.value}</p>
                      <p className="text-[10px] font-semibold text-black/50">{c.sub}</p>
                    </div>
                    <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-black/5 ${c.tile}`}><c.Icon className="w-[18px] h-[18px]" /></div>
                  </div>
                ))}
              </div>
            </div>
          );
        })()}

        {role === "admin" && activeTab === "inventory" && inventoryView === "movements" && (
          <div className="flex-1 max-w-[1400px] mx-auto w-full pb-8 pr-2">
            <StockMovements
              products={catalog.filter((p) => p.itemType !== "service").map((p) => ({
                name: p.name,
                sku: p.sku,
                category: p.category,
                stock: Number(p.stockQuantity ?? 0),
                alertAt: p.lowStockAlert,
              }))}
            />
          </div>
        )}

        {role === "admin" && activeTab === "inventory" && inventoryView === "products" && (
          <div className="flex-1 flex flex-col max-w-[1400px] mx-auto w-full pb-8 pr-2 animate-in fade-in duration-300">
            <div className="flex flex-col gap-4 mb-5">
              {!shopPrefs.lowStockAlarm ? (
                <div className="flex items-center gap-2 rounded-2xl border border-black/10 bg-white px-4 py-2.5 text-xs font-semibold text-black/60">
                  <Bell className="w-4 h-4 text-gray-400" />
                  Stock alerts are switched off.
                  <button
                    type="button"
                    onClick={() => setShowStockAlertSettings(true)}
                    className="font-black text-[#1D4ED8] hover:text-[#1E3A8A] underline-offset-2 hover:underline cursor-pointer"
                  >
                    Turn them on
                  </button>
                </div>
              ) : lowStockProducts.length > 0 ? (
                <div className="rounded-2xl border border-[#F59E0B]/40 bg-gradient-to-r from-[#FEF3C7] to-white px-4 py-3 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#F59E0B] text-white"><AlertTriangle className="w-4 h-4" /></span>
                      <div>
                        <p className="text-sm font-black text-amber-900">
                          {lowStockProducts.length} product{lowStockProducts.length === 1 ? "" : "s"} need restocking
                          {outOfStockCount > 0 && <span className="text-red-700"> &middot; {outOfStockCount} out of stock</span>}
                        </p>
                        <p className="text-[11px] font-semibold text-amber-800">
                          {lowStockProducts.slice(0, 4).map((p) => `${p.name} (${p.stockQuantity ?? 0})`).join(", ")}
                          {lowStockProducts.length > 4 ? ` +${lowStockProducts.length - 4} more` : ""}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => setShowLowStockOnly((v) => !v)}
                        className="text-[10px] font-black uppercase tracking-wider px-3 py-2 rounded-xl bg-[#1D4ED8] text-white hover:bg-[#1E3A8A] hover:text-white transition-colors cursor-pointer"
                      >
                        {showLowStockOnly ? "Show all products" : "Show low stock only"}
                      </button>
                      {alarmDismissed && (
                        <button
                          onClick={() => setAlarmDismissed(false)}
                          className="text-[10px] font-black uppercase tracking-wider px-3 py-2 rounded-xl bg-white border border-black/10 text-black hover:bg-black/5 transition-colors cursor-pointer"
                        >
                          Re-arm alarm
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-800">
                  <Bell className="w-4 h-4" />
                  Stock alerts are on. Every product is above its alert limit.
                </div>
              )}
              <div className="bg-white border border-black/10 rounded-2xl p-5 shadow-sm grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <label className="block">
                  <span className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">Search Product</span>
                  <div className="relative">
                    <Search className="w-4 h-4 text-black/50 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder="Name, code or barcode..."
                      className="w-full bg-white border border-black/10 rounded-xl pl-9 pr-3 py-2.5 text-xs font-semibold focus:outline-none focus:border-[#2F6FED]"
                      value={inventorySearch}
                      onChange={(e) => setInventorySearch(e.target.value)}
                    />
                  </div>
                </label>
                <label className="block">
                  <span className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">Category</span>
                  <select value={inventoryCategoryFilter} onChange={(e) => setInventoryCategoryFilter(e.target.value)} className="w-full bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-bold focus:outline-none focus:border-[#2F6FED] cursor-pointer">
                    <option value="ALL">All Categories</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.name}>{c.name}</option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">Stock Status</span>
                  <select
                    value={showLowStockOnly ? "LOW" : inventoryStockFilter}
                    onChange={(e) => {
                      setShowLowStockOnly(false);
                      setInventoryStockFilter(e.target.value as "ALL" | "IN" | "LOW" | "OUT");
                    }}
                    className="w-full bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-bold focus:outline-none focus:border-[#2F6FED] cursor-pointer"
                  >
                    <option value="ALL">All Stock</option>
                    <option value="IN">In Stock</option>
                    <option value="LOW">Low Stock</option>
                    <option value="OUT">Out of Stock</option>
                  </select>
                </label>
                <label className="block">
                  <span className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">Shown In Billing</span>
                  <select value={inventoryVisibilityFilter} onChange={(e) => setInventoryVisibilityFilter(e.target.value as "ALL" | "SHOWN" | "HIDDEN")} className="w-full bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-bold focus:outline-none focus:border-[#2F6FED] cursor-pointer">
                    <option value="ALL">All Products</option>
                    <option value="SHOWN">Shown in Billing</option>
                    <option value="HIDDEN">Hidden in Billing</option>
                  </select>
                </label>
              </div>
            </div>

            {inventoryProducts.length === 0 ? (
              <div className="bg-white border border-black/10 rounded-2xl p-12 text-center shadow-sm">
                <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-[#DCE7FD] via-[#2F6FED] to-[#1D4ED8] flex items-center justify-center mx-auto mb-4 text-black">
                  <Boxes className="w-7 h-7" />
                </div>
                <p className="text-base font-bold text-[#000000]">
                  No products yet.
                </p>
                <p className="text-xs font-semibold text-[#000000]/60 mt-1 mb-4">
                  Add your first product to start managing your catalog.
                </p>
                {seedResult && (
                  <p className="text-xs font-semibold text-[#1E3A8A] bg-[#F0FDF4] border border-green-200 rounded-lg px-3 py-2 mb-3 max-w-sm mx-auto">{seedResult}</p>
                )}
                <div className="flex flex-wrap gap-2 justify-center">
                <button
                  onClick={() => {
                    resetCatalogForm();
                    setEditingCatalogId(null);
                    setCatalogTargetRowId(null);
                    setShowCatalogModal(true);
                  }}
                  className="text-[10px] font-black text-white bg-[#1D4ED8] hover:bg-[#1E3A8A] hover:text-white px-4 py-2.5 rounded-xl uppercase tracking-wider inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Add First Product
                </button>
                </div>
              </div>
            ) : (
              <div className="bg-white border border-black/10 rounded-2xl overflow-hidden shadow-sm">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse min-w-[1000px]">
                    <thead className="border-b border-black/10 select-none">
                      <tr>
                        {["Product", "Category", "Stock (Kg)", "Rate / Kg", "Stock Value", "Status"].map((h, i) => (
                          <th key={h} className={`px-4 py-4 text-[11px] font-black text-black uppercase tracking-wider ${i >= 2 && i <= 4 ? "text-right" : ""}`}>{h}</th>
                        ))}
                        <th className="px-4 py-4 text-[11px] font-black text-black uppercase tracking-wider text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/5">
                      {filteredInventory.map((p) => {
                        const isExpanded = expandedProductId === p.id;
                        return (
                          <React.Fragment key={p.id}>
                            {(() => {
                              const stock = Number(p.stockQuantity ?? 0);
                              const limit = stockLimitOf(p);
                              const low = p.variants && p.variants.length > 0 ? variantIsLow(p) : p.itemType !== "service" && stock <= limit;
                              const isService = p.itemType === "service";
                              const status = isService
                                ? { label: "Service", cls: "bg-[#F4F4F5] text-[#52525B] border-black/10" }
                                : stock <= 0
                                  ? { label: "Out of Stock", cls: "bg-[#FEE2E2] text-[#B91C1C] border-[#DC2626]/30" }
                                  : low
                                    ? { label: "Low Stock", cls: "bg-[#FEF3C7] text-[#92400E] border-[#F59E0B]/40" }
                                    : { label: "In Stock", cls: "bg-[#DCFCE7] text-[#166534] border-[#16A34A]/40" };
                              const barCls = stock <= 0 ? "bg-[#DC2626]" : low ? "bg-[#F59E0B]" : "bg-[#16A34A]";
                              const code = p.barcode || p.sku || "";
                              return (
                            <tr className="hover:bg-[#F7F9FE] transition-colors">
                              <td className="px-4 py-3.5">
                                <div className="flex items-center">
                                  <div className="min-w-0">
                                    <p className="truncate text-sm font-black text-black">{p.name}</p>
                                    {(() => {
                                      const hasVariants = !!(p.variants && p.variants.length > 0);
                                      const missing = hasVariants ? p.variants!.filter((v) => !(v.barcode || "").trim()).length : 0;
                                      const noCodePill = (text: string) => (
                                        <span className="mt-0.5 inline-flex items-center gap-1 rounded-md border border-[#F59E0B]/40 bg-[#FEF3C7] px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-[#92400E]">
                                          <ScanBarcode className="w-3 h-3" /> {text}
                                        </span>
                                      );
                                      if (hasVariants) {
                                        return (
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="font-mono text-[10px] font-bold text-black/45">
                                              {p.variants!.length} size{p.variants!.length === 1 ? "" : "s"} / colour{p.variants!.length === 1 ? "" : "s"}
                                            </span>
                                            {missing > 0 &&
                                              noCodePill(missing === p.variants!.length ? "Barcode not generated" : `${missing} without barcode`)}
                                          </div>
                                        );
                                      }
                                      return (p.barcode || "").trim() ? (
                                        <p className="truncate font-mono text-[10px] font-bold text-black/45">{p.barcode}</p>
                                      ) : (
                                        noCodePill("Barcode not generated")
                                      );
                                    })()}
                                    {p.variants && p.variants.length > 0 && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setExpandedProductId(isExpanded ? null : p.id);
                                        }}
                                        className="mt-1 inline-flex items-center gap-1 rounded-md border border-[#2F6FED]/40 bg-[#EEF4FF] px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-[#1E3A8A] hover:bg-[#DCE7FD] transition-colors cursor-pointer"
                                      >
                                        {isExpanded ? "Hide variants" : "Show variants"}
                                        <ChevronDown className={`w-3 h-3 transition-transform ${isExpanded ? "rotate-180" : ""}`} />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </td>
                              <td className="px-4 py-3.5">
                                <span className="inline-block rounded-lg border border-[#2F6FED]/40 bg-[#2F6FED]/10 px-2 py-1 text-[10px] font-black uppercase tracking-wider text-[#1E3A8A]">
                                  {p.category || "General"}
                                </span>
                              </td>
                              <td className="px-4 py-3.5 text-right">
                                {isService ? (
                                  <span className="text-xs font-bold text-black/40">—</span>
                                ) : p.variants && p.variants.length > 0 ? (
                                  <span title="See each grade / pack in the rows below" className="inline-block rounded-lg border border-[#2F6FED]/40 bg-[#EEF4FF] px-2 py-1 text-[10px] font-black uppercase tracking-wider text-[#1E3A8A]">Variant</span>
                                ) : (
                                  <div className="flex flex-col items-end">
                                    <span className={`inline-flex items-center gap-1.5 text-base font-black ${stock <= 0 ? "text-[#DC2626]" : low ? "text-[#B45309]" : "text-black"}`}>
                                      <span className={`h-2 w-2 rounded-full ${barCls}`} />
                                      {stock}
                                    </span>
                                    {limit > 0 && !(p.variants && p.variants.length > 0) && <span className="text-[9px] font-semibold text-black/40">Alert at {limit}</span>}
                                  </div>
                                )}
                              </td>
                              <td className="px-4 py-3.5 text-right">
                                {(() => {
                                  const fmt = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2 });
                                  const short = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
                                  const pr = productRange(p, "price");
                                  const co = productRange(p, "cost");
                                  if (p.variants && p.variants.length > 0) {
                                    return (
                                      <span
                                        title="Each size / colour has its own price: see the variant rows"
                                        className="inline-block rounded-lg border border-[#2F6FED]/40 bg-[#EEF4FF] px-2 py-1 text-[10px] font-black uppercase tracking-wider text-[#1E3A8A]"
                                      >
                                        Variant
                                      </span>
                                    );
                                  }
                                  return (
                                    <>
                                      <p className="text-sm font-black text-[#1D4ED8] whitespace-nowrap">
                                        {pr.min === pr.max ? `₹${fmt(pr.min)}` : `₹${short(pr.min)} – ₹${short(pr.max)}`}
                                      </p>
                                      <p className="text-[10px] font-bold text-[#002A9A] whitespace-nowrap">
                                        Wholesale {p.wholesalePrice != null ? `₹${fmt(p.wholesalePrice)}` : "same"}
                                      </p>
                                      <p className="text-[10px] font-bold text-black/45 whitespace-nowrap">
                                        Cost {co.min === co.max ? `₹${fmt(co.min)}` : `₹${short(co.min)} – ₹${short(co.max)}`}
                                      </p>
                                    </>
                                  );
                                })()}
                              </td>
                              <td className="px-4 py-3.5 text-right text-sm font-black text-black">
                                {p.variants && p.variants.length > 0
                                  ? <span title="See each grade / pack in the rows below" className="inline-block rounded-lg border border-[#2F6FED]/40 bg-[#EEF4FF] px-2 py-1 text-[10px] font-black uppercase tracking-wider text-[#1E3A8A]">Variant</span>
                                  : `₹${productStockValue(p).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`}
                              </td>
                              <td className="px-4 py-3.5">
                                <div className="flex flex-col items-start gap-1">
                                  <span className={`rounded-lg border px-2.5 py-1 text-[10px] font-black uppercase tracking-wider ${status.cls}`}>{status.label}</span>
                                  {p.showInBilling === false && (
                                    <span className="rounded-md bg-black/5 px-1.5 py-0.5 text-[8px] font-black uppercase tracking-wider text-black/50">Hidden in billing</span>
                                  )}
                                </div>
                              </td>
                              <td className="px-4 py-4 text-right">
                                <div
                                  className="flex justify-end gap-1.5"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <button
                                    onClick={() => {
                                      setAdjustVariantId(null);
                                      setAdjustProduct(p);
                                    }}
                                    title="Adjust stock"
                                    className="flex items-center justify-center w-8 h-8 rounded-lg transition-colors cursor-pointer bg-[#2F6FED]/15 hover:bg-[#2F6FED]/30 text-[#1E3A8A]"
                                  >
                                    <SlidersHorizontal className="w-4 h-4" />
                                  </button>
                                  <button
                                    onClick={() => setRatesForProduct(p)}
                                    title={`Customer-wise rates (${isWholesale ? "Wholesale" : "Retail"} counter)`}
                                    className="relative flex items-center justify-center w-8 h-8 rounded-lg transition-colors cursor-pointer bg-emerald-50 hover:bg-emerald-100 text-emerald-800"
                                  >
                                    <Users className="w-4 h-4" />
                                    {(() => {
                                      const n = customerRates.filter((r) => r.sale_channel === saleChannel && r.product_id === String(p.productId || p.id)).length;
                                      return n > 0 ? (
                                        <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-emerald-600 text-white text-[9px] font-black flex items-center justify-center">
                                          {n}
                                        </span>
                                      ) : null;
                                    })()}
                                  </button>
                                  <button
                                    onClick={() => {
                                      if (p.variants && p.variants.length > 0) {
                                        setExpandedProductId(p.id);
                                        return;
                                      }
                                      setBarcodeForProductId(String(p.id));
                                      setShowBarcodeModal(true);
                                    }}
                                    title={p.variants && p.variants.length > 0 ? "Each size / colour has its own barcode: open the list" : `Print barcode labels for the ${Number(p.stockQuantity ?? 0)} in stock`}
                                    className="flex items-center justify-center w-8 h-8 rounded-lg transition-colors cursor-pointer bg-black/5 hover:bg-black/10 text-black"
                                  >
                                    <ScanBarcode className="w-4 h-4" />
                                  </button>
                                  <button
                                    onClick={() => openEditCatalog(p)}
                                    title="Edit product"
                                    className="flex items-center justify-center w-8 h-8 rounded-lg transition-colors cursor-pointer bg-black/5 hover:bg-black/10 text-black"
                                  >
                                    <Pencil className="w-4 h-4" />
                                  </button>
                                  <button
                                    onClick={() => {
                                      if (
                                        window.confirm(
                                          `Delete "${p.name}" from inventory? This cannot be undone.`,
                                        )
                                      ) {
                                        deleteFromCatalog(p.id);
                                      }
                                    }}
                                    title="Delete product"
                                    className="flex items-center justify-center w-8 h-8 rounded-lg transition-colors cursor-pointer bg-[#FEE2E2] hover:bg-[#FECACA] text-[#DC2626]"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                              );
                            })()}
                            {isExpanded && p.variants && p.variants.length > 0 &&
                              p.variants.map((v, vi) => {
                                const vPrice = Number(v.price ?? p.price ?? 0);
                                const vCost = Number(v.cost ?? p.purchasePrice ?? 0);
                                const vLimit = Number(v.lowStockAlert) > 0 ? Number(v.lowStockAlert) : stockLimitOf(p);
                                const vLow = vLimit > 0 && v.stock > 0 && v.stock <= vLimit;
                                const vStatus =
                                  v.stock <= 0
                                    ? { label: "Out of Stock", cls: "bg-[#FEE2E2] text-[#B91C1C] border-[#DC2626]/30" }
                                    : vLow
                                      ? { label: "Low Stock", cls: "bg-[#FEF3C7] text-[#92400E] border-[#F59E0B]/40" }
                                      : { label: "In Stock", cls: "bg-[#DCFCE7] text-[#166534] border-[#16A34A]/40" };
                                const dot = v.stock <= 0 ? "bg-[#DC2626]" : vLow ? "bg-[#F59E0B]" : "bg-[#16A34A]";
                                const last = vi === p.variants!.length - 1;
                                return (
                                  <tr key={v.id} className="bg-[#F7F9FE]">
                                    <td className={`px-4 py-2.5 ${last ? "pb-3.5" : ""}`}>
                                      <div className="flex items-center gap-2.5 pl-3 border-l-2 border-[#2F6FED]/60">
                                        <div className="min-w-0">
                                          <p className="truncate text-xs font-black text-black">{v.name}</p>
                                          {v.barcode ? (
                                            <p className="truncate font-mono text-[10px] font-bold text-black/45">{v.barcode}</p>
                                          ) : (
                                            <span className="mt-0.5 inline-flex items-center gap-1 rounded-md border border-[#F59E0B]/40 bg-[#FEF3C7] px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-[#92400E]">
                                              <ScanBarcode className="w-3 h-3" /> Barcode not generated
                                            </span>
                                          )}
                                        </div>
                                      </div>
                                    </td>
                                    <td className="px-4 py-2.5">
                                      <span className="text-[9px] font-black uppercase tracking-wider text-black/35">Grade / Pack</span>
                                    </td>
                                    <td className="px-4 py-2.5 text-right">
                                      <div className="flex flex-col items-end">
                                        <span className={`inline-flex items-center gap-1.5 text-sm font-black ${v.stock <= 0 ? "text-[#DC2626]" : vLow ? "text-[#B45309]" : "text-black"}`}>
                                          <span className={`h-2 w-2 rounded-full ${dot}`} />
                                          {v.stock}
                                        </span>
                                        {vLimit > 0 && <span className="text-[9px] font-semibold text-black/40">Alert at {vLimit}</span>}
                                      </div>
                                    </td>
                                    <td className="px-4 py-2.5 text-right">
                                      <p className="text-xs font-black text-[#1D4ED8]">₹{vPrice.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</p>
                                      <p className="text-[10px] font-bold text-black/45">Cost ₹{vCost.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</p>
                                    </td>
                                    <td className="px-4 py-2.5 text-right text-xs font-black text-black">
                                      ₹{(Math.max(0, v.stock) * vPrice).toLocaleString("en-IN", { maximumFractionDigits: 0 })}
                                    </td>
                                    <td className="px-4 py-2.5">
                                      <span className={`rounded-lg border px-2 py-0.5 text-[9px] font-black uppercase tracking-wider ${vStatus.cls}`}>{vStatus.label}</span>
                                    </td>
                                    <td className="px-4 py-2.5 text-right">
                                      <div className="flex justify-end items-center gap-1.5">
                                      <button
                                        onClick={() => {
                                          setAdjustVariantId(v.id);
                                          setAdjustProduct(p);
                                        }}
                                        title={`Adjust stock for ${v.name}`}
                                        className="flex items-center justify-center w-8 h-8 rounded-lg transition-colors cursor-pointer bg-[#2F6FED]/15 hover:bg-[#2F6FED]/30 text-[#1E3A8A]"
                                      >
                                        <SlidersHorizontal className="w-4 h-4" />
                                      </button>
                                      <button
                                        onClick={() => {
                                          setBarcodeForProductId(`${p.id}::${v.id}`);
                                          setShowBarcodeModal(true);
                                        }}
                                        title={v.barcode ? `Print labels for the ${v.stock} in stock` : "Create a barcode and print labels"}
                                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-black/5 hover:bg-black/10 px-2.5 text-[10px] font-black uppercase tracking-wider text-black transition-colors cursor-pointer"
                                      >
                                        <ScanBarcode className="w-3.5 h-3.5" /> {v.barcode ? "Print" : "Create"}
                                      </button>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                          </React.Fragment>
                        );
                      })}
                      {filteredInventory.length === 0 && (
                        <tr>
                          <td
                            colSpan={7}
                            className="p-8 text-center text-xs font-semibold text-[#000000]/60"
                          >
                            No products match &quot;{inventorySearch}&quot;.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Order Details Modal */}
        {selectedOrder && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4">
            <div className="bg-[#FFFFFF] rounded-2xl shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]">
              {/* Modal Header */}
              <div className="p-6 border-b border-black/10 flex justify-between items-center bg-[#FFFFFF]">
                <div>
                  <h3 className="text-xl font-bold text-[#000000]">
                    Order Details
                  </h3>
                  <p className="text-sm font-mono font-black tracking-wider text-[#1E3A8A] mt-1">
                    {selectedOrder.invoiceNo || selectedOrder.invoice_no || selectedOrder.id}
                  </p>
                </div>
                <button
                  onClick={() => setSelectedOrder(null)}
                  className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-[#1D4ED8] hover:border-[#1D4ED8] hover:text-white transition-colors cursor-pointer"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Modal Body */}
              <div className="p-6 overflow-y-auto">
                <div className="grid grid-cols-2 gap-6 mb-8">
                  <div>
                    <div className="text-[10px] font-bold text-[#000000] uppercase tracking-wider mb-1">
                      Customer Name
                    </div>
                    <div className="text-sm font-semibold text-[#000000]">
                      {selectedOrder.customerName}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold text-[#000000] uppercase tracking-wider mb-1">
                      Contact Number
                    </div>
                    <div className="text-sm font-semibold text-[#000000]">
                      {selectedOrder.customerPhone || "N/A"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold text-[#000000] uppercase tracking-wider mb-1">
                      Address
                    </div>
                    <div className="text-sm font-semibold text-[#000000]">
                      {selectedOrder.customerAddress || "N/A"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold text-[#000000] uppercase tracking-wider mb-1">
                      Order Source
                    </div>
                    <div className="text-sm font-semibold text-[#000000]">
                      {selectedOrder.source}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold text-[#000000] uppercase tracking-wider mb-1">
                      Bill Type
                    </div>
                    <span
                      className={`inline-block text-[10px] font-black uppercase tracking-wider px-2 py-1 rounded ${selectedOrder.isGst ? "bg-[#2F6FED]/10 text-shop" : "bg-black/5 text-[#111827]"}`}
                    >
                      {selectedOrder.isGst ? "GST Invoice" : "Non-GST Bill"}
                    </span>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold text-[#000000] uppercase tracking-wider mb-1">
                      Date & Time
                    </div>
                    <div className="text-sm font-semibold text-[#000000]">
                      {new Date(selectedOrder.date).toLocaleString()}
                    </div>
                  </div>
                </div>

                <div className="mb-4 text-[11px] font-bold text-[#000000] uppercase tracking-[0.1em] border-b border-black/10 pb-2">
                  Order Items
                </div>
                <div className="space-y-3 mb-8">
                  {selectedOrder.items.map((item, idx) => (
                    <div
                      key={idx}
                      className="flex justify-between items-center"
                    >
                      <div>
                        <div className="text-sm font-bold text-[#000000]">
                          {item.name}
                        </div>
                        {item.desc && (
                          <div className="text-[10px] text-[#000000] font-medium">
                            {item.desc}
                          </div>
                        )}
                      </div>
                      <div className="text-right">
                        <div className="text-sm font-bold text-[#000000]">
                          ₹{(item.price * item.qty).toLocaleString()}
                        </div>
                        <div className="text-[10px] text-[#000000] font-medium">
                          {item.qty} x ₹{item.price.toLocaleString()}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="border-t border-black/10 pt-4 space-y-2">
                  {/* Full split-up, calculated the same way as the bill: discount, coupon, GST (included / added), delivery */}
                  {(() => {
                    const bt = getOrderTotals(selectedOrder);
                    const money = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
                    const line = (label: string, value: string, cls = "text-[#000000]") => (
                      <div key={label} className="flex justify-between text-sm">
                        <span className="text-[#000000] font-semibold">{label}</span>
                        <span className={`${cls} font-bold`}>{value}</span>
                      </div>
                    );
                    const excl = bt.taxMode === "exclusive";
                    return (
                      <>
                        {line("Subtotal", money(bt.subtotal))}
                        {bt.manualDiscount > 0 &&
                          line(`Manual Discount${bt.discountType === "PERCENT" && bt.discountValue > 0 ? ` (${bt.discountValue}%)` : ""}`, `-${money(bt.manualDiscount)}`, "text-shop")}
                        {bt.couponDiscount > 0 &&
                          line(`Coupon${(selectedOrder as any).coupon_code ? ` (${(selectedOrder as any).coupon_code})` : ""}`, `-${money(bt.couponDiscount)}`, "text-shop")}
                        {bt.gstAmount > 0 ? (
                          <>
                            {line(excl ? "Taxable Amount (before GST)" : "Taxable Amount", money(bt.taxableAmount))}
                            {line(`GST @ ${bt.gstPercent}% (${excl ? "added" : "included"})`, `${excl ? "+" : ""}${money(bt.gstAmount)}`)}
                            {line(`CGST @ ${bt.gstPercent / 2}%`, money(bt.cgst), "text-gray-600")}
                            {line(`SGST @ ${bt.gstPercent / 2}%`, money(bt.sgst), "text-gray-600")}
                          </>
                        ) : (
                          line("GST", "Non-GST bill", "text-gray-600")
                        )}
                        {bt.deliveryFee > 0 && line("Delivery Fee", `+${money(bt.deliveryFee)}`)}
                        <div className="flex justify-between text-lg pt-2 mt-2 border-t border-transparent">
                          <span className="text-[#000000] font-black uppercase tracking-tight">
                            Total{bt.gstAmount > 0 ? (excl ? " (GST added)" : " (incl. GST)") : ""}
                          </span>
                          <span className="text-shop font-black">{money(bt.grandTotal)}</span>
                        </div>
                      </>
                    );
                  })()}

                  {/* Payment split-up: method, cash/GPay split, advance / credit settlement, balance */}
                  <div className="mt-4 pt-3 border-t border-black/10 space-y-1.5">
                    <div className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1">
                      Payment Details
                    </div>
                    {buildPaymentRows(selectedOrder).map((r, i) => (
                      <div key={i} className="flex justify-between text-sm gap-3">
                        <span className="text-[#000000] font-semibold whitespace-pre">{r.label}</span>
                        <span
                          className={`${r.strong ? "font-black" : "font-bold"} ${
                            r.tone === "good" ? "text-emerald-600" : r.tone === "bad" ? "text-rose-600" : "text-[#000000]"
                          }`}
                        >
                          {r.value}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        <ExpenseCategoryManager
          open={showCategoryManager}
          categories={allExpenseCategories}
          usage={categoryUsage}
          saving={savingCategories}
          onClose={() => setShowCategoryManager(false)}
          onSave={applyCategoryChanges}
        />

        {/* Invoice Modal */}
        <InvoiceModal
          isOpen={Boolean(activeInvoiceId || activeInvoiceData)}
          onClose={() => {
            setActiveInvoiceId(null);
            setActiveInvoiceData(null);
          }}
          invoiceData={activeInvoiceData}
          invoiceId={activeInvoiceId}
        />

        {/* Print Settings Modal */}
        {/* STORE SETTINGS TAB */}
        {role === "admin" && activeTab === "store_settings" && (
          <div className="max-w-7xl mx-auto w-full">
            <StoreSettings
              key={saleChannel}
              channel={saleChannel}
              productsCount={catalog.length}
              categoriesList={categories.map((c: any) => {
                const n = c.name_en || c.name;
                return { name: n, count: catalog.filter((p: any) => p.category === n).length };
              })}
            />
          </div>
        )}

        {/* COUPONS TAB */}
        {role === "admin" && activeTab === "coupons" && (
          <div className="max-w-7xl mx-auto w-full pb-8">
            <Coupons key={saleChannel} channel={saleChannel} />
          </div>
        )}

        {/* BARCODE GENERATOR + off-tab scan prompt */}
        {showBarcodeModal && (
          <CreateBarcodeModal
            isOpen={showBarcodeModal}
            onClose={() => {
              setShowBarcodeModal(false);
              setBarcodeForProductId(null);
            }}
            preselectedProductId={barcodeForProductId ?? undefined}
            reprintStock={Boolean(barcodeForProductId)}
            products={catalog.flatMap((p) =>
              p.variants && p.variants.length > 0
                ? p.variants.map((v) => ({
                    id: `${p.id}::${v.id}`,
                    name: `${p.name} (${v.name})`,
                    price: Number(v.price ?? p.price) || 0,
                    cost_price: v.cost ?? p.purchasePrice,
                    barcode: v.barcode || undefined,
                    stock_quantity: v.stock,
                    category: p.category,
                    productId: String(p.id),
                    productName: p.name,
                    variantId: v.id,
                    variantName: v.name,
                  }))
                : [
                    {
                      id: String(p.id),
                      name: p.name,
                      price: Number(p.price) || 0,
                      cost_price: p.purchasePrice,
                      barcode: p.barcode,
                      stock_quantity: p.stockQuantity,
                      category: p.category,
                    },
                  ],
            )}
            onSuccess={() => void fetchData()}
          />
        )}
        <BarcodeRedirectDialog
          pendingBarcode={pendingBarcode}
          onCancel={() => setPendingBarcode(null)}
          onConfirm={(code) => {
            setPendingBarcode(null);
            setCompletedBillData(null);
            setActiveTab("billing");
            setExternalScannedCode(code);
          }}
        />

        {/* BIRTHDAYS TAB */}
        {role === "admin" && activeTab === "birthdays" && (
          <div className="max-w-7xl mx-auto w-full pb-8">
            <Birthdays key={saleChannel} channel={saleChannel} />
          </div>
        )}

        {/* OUTSTANDING CREDITS TAB */}
        {role === "admin" && activeTab === "customers" && (
          <div className="max-w-7xl mx-auto w-full pb-8 space-y-5">
            <div className="py-2 border-b border-black/10">
              <h2 className="flex items-center gap-2.5 text-[28px] md:text-3xl font-black text-[#111111] tracking-tight leading-tight">
                <span className="w-1.5 h-8 rounded-full bg-[#1D4ED8] flex-shrink-0 inline-block" />
                <span>{isWholesale ? "Wholesale" : "Retail"} Customers</span>
              </h2>
              <p className="text-sm font-medium text-gray-500 leading-snug mt-1 ml-4">
                Customer book, bill history, outstanding and customer-wise rates for the {isWholesale ? "Wholesale" : "Retail"} counter only.
              </p>
            </div>
            <CustomersCRM
              key={saleChannel}
              channel={saleChannel}
              orders={orders as any[]}
              advanceOrders={advanceOrders as any[]}
              products={channelCatalog
                .filter((c) => !c.variantName)
                .map((c) => ({ id: String(c.productId || c.id), name: c.name, price: Number(c.price) || 0 }))}
              rates={customerRates}
              onRatesChange={setCustomerRates}
              onViewInvoice={(invId) => {
                const clean = String(invId || '').replace(/^#/, '');
                const found = orders.find(o =>
                  o.id === invId ||
                  o.id === clean ||
                  o.invoiceNo === invId ||
                  o.invoiceNo === clean ||
                  o.invoice_no === invId ||
                  o.invoice_no === clean ||
                  (o.id && o.id.includes(clean))
                );
                if (found) {
                  setSelectedOrder(found);
                } else {
                  setActiveInvoiceData(null);
                  setActiveInvoiceId(invId);
                }
              }}
              onNewBill={(c) => {
                setCustomerName(c.name);
                setCustomerPhone(c.phone);
                setCustomerAddress(c.address);
                setPartyGstNo(c.partyGst);
                setCompletedBillData(null);
                setActiveTab("billing");
              }}
            />
          </div>
        )}

        {/* Customer-wise rates for one product (from Inventory) */}
        {ratesForProduct && (
          <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm" onClick={() => setRatesForProduct(null)}>
            <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
              <div className="mb-4 flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-lg font-black text-black">Customer-wise rates · {ratesForProduct.name}</h3>
                  <p className="text-xs text-black/55">
                    {isWholesale ? "Wholesale" : "Retail"} counter · list rate ₹
                    {Number(isWholesale ? ratesForProduct.wholesalePrice ?? ratesForProduct.price : ratesForProduct.price).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    /kg. A customer's rate is used automatically when you bill that mobile number. Switch counter in the sidebar to set the other counter's rates.
                  </p>
                </div>
                <button onClick={() => setRatesForProduct(null)} className="rounded-lg p-1.5 hover:bg-black/5 cursor-pointer" aria-label="Close">
                  <X className="h-5 w-5" />
                </button>
              </div>
              <CustomerRatesEditor
                channel={saleChannel}
                products={rateProducts}
                rates={customerRates}
                onRatesChange={setCustomerRates}
                productId={String(ratesForProduct.productId || ratesForProduct.id)}
                customers={rateCustomers}
              />
            </div>
          </div>
        )}

        {role === "admin" && activeTab === "outstanding_credits" && (
          <div className="max-w-7xl mx-auto w-full pb-8">
            <OutstandingCredits
              orders={orders as any}
              onViewInvoice={(invId) => {
                const clean = String(invId || '').replace(/^#/, '');
                const found = orders.find(o =>
                  o.id === invId ||
                  o.id === clean ||
                  o.invoiceNo === invId ||
                  o.invoiceNo === clean ||
                  o.invoice_no === invId ||
                  o.invoice_no === clean ||
                  (o.id && o.id.includes(clean))
                );
                // Same Order Details popup as the eye button in Order History.
                if (found) {
                  setSelectedOrder(found);
                } else {
                  setActiveInvoiceData(null);
                  setActiveInvoiceId(invId);
                }
              }}
              onPrintInvoice={(invId) => setPrintModalData({ id: invId, type: "invoice" })}
              onDeleteOrder={(orderId) => void handleDeleteOrder(orderId)}
              onOrdersUpdated={async () => {
                await fetchData();
              }}
            />
          </div>
        )}

        {/* Shared Print Settings Modal */}
        <PrintSettingsModal
          isOpen={Boolean(printModalData)}
          onClose={() => setPrintModalData(null)}
          order={orderToPrint}
        />

        {adjustProduct && (
        <StockAdjustmentModal
          key={`${adjustProduct.id}::${adjustVariantId ?? ""}`}
          isOpen={!!adjustProduct}
          product={adjustProduct}
          initialVariantId={adjustVariantId}
          onClose={() => {
            setAdjustProduct(null);
            setAdjustVariantId(null);
          }}
          onSuccess={() => void fetchData()}
        />
        )}
        {showStockAlertSettings && <StockAlertSettingsModal onClose={() => setShowStockAlertSettings(false)} />}
        {/* The low-stock alarm (pop-up and sound) only runs on the Inventory page. */}
        <LowStockAlarmModal
          items={activeTab === "inventory" ? lowStockItems : []}
          sound={shopPrefs.alarmSound}
          onAcknowledge={() => setAlarmDismissed(true)}
        />

        <AppFooter className="!pt-4" />
      </main>
    </div>
  );
}
