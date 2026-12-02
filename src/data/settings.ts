import { DEFAULT_ROLES } from "./roles";
import type { RoleConfig } from "./roles";

export interface PrinterSettings {
  printerName: string;
  paperWidth: number;
  copies: number;
  autoPrint: boolean;
  receiptLogo: string;
  showTax: boolean;
  showCashier: boolean;
  showDate: boolean;
  showTime: boolean;
  showChange: boolean;
  footerText: string;
}

export interface SalarySlipSettings {
  paperSize: string;
  showName: boolean;
  showPosition: boolean;
  showDate: boolean;
  showLocation: boolean;
  showAttendance: boolean;
  showSales: boolean;
  showTarget: boolean;
  showBonus: boolean;
  showAcknowledge: boolean;
}

export interface BrandSettings {
  logo: string;
  name: string;
  tagline: string;
  loadingImage: string;
  loadingDescription: string;
}

export interface BarcodeSettings {
  mode: "camera" | "keyboard";
  beep: boolean;
  vibrate: boolean;
  stripPrefix: string;
  stripSuffix: string;
  enterEndsScan: boolean;
}

export type PaymentMethodKind = "cash" | "card";

export interface PaymentMethodOption {
  id: string;
  label: string;
  kind: PaymentMethodKind;
  enabled: boolean;
}

export interface TaxSettings {
  enabled: boolean;
  rate: number;
  label: string;
}

export interface RoundingSettings {
  enabled: boolean;
  step: number;
}

export interface PaymentSettings {
  methods: PaymentMethodOption[];
  tax: TaxSettings;
  rounding: RoundingSettings;
}

export interface AppSettings {
  printer: PrinterSettings;
  salarySlip: SalarySlipSettings;
  brand: BrandSettings;
  roles: Record<string, RoleConfig>;
  barcode: BarcodeSettings;
  payments: PaymentSettings;
  sizes: string[];
  banks: string[];
}

export const defaultSettings: AppSettings = {
  printer: { printerName: "Printer Thermal", paperWidth: 80, copies: 1, autoPrint: false, receiptLogo: "", showTax: true, showCashier: true, showDate: true, showTime: true, showChange: true, footerText: "Terima kasih telah berbelanja!\nwww.nandsboutique.id" },
  salarySlip: { paperSize: "A4", showName: true, showPosition: true, showDate: true, showLocation: true, showAttendance: true, showSales: true, showTarget: true, showBonus: true, showAcknowledge: true },
  brand: { logo: "", name: "NANDS BOUTIQUE", tagline: "Point of Sale System", loadingImage: "loadingscreen.png", loadingDescription: "sabar guys loading dulu" },
  roles: DEFAULT_ROLES,
  barcode: { mode: "camera", beep: true, vibrate: false, stripPrefix: "", stripSuffix: "", enterEndsScan: true },
  payments: {
    methods: [
      { id: "cash", label: "Tunai", kind: "cash", enabled: true },
      { id: "debit", label: "Kartu Debit", kind: "card", enabled: true },
      { id: "qris", label: "QRIS", kind: "card", enabled: true },
    ],
    tax: { enabled: true, rate: 10, label: "Pajak 10%" },
    rounding: { enabled: false, step: 500 },
  },
  sizes: ["XS", "S", "M", "L", "XL", "XXL"],
  banks: ["BCA", "BRI", "Mandiri", "BNI", "BSI"],
};

export function normalizeBrandSettings(brand: Partial<BrandSettings> | null | undefined): BrandSettings {
  const normalized = {
    logo: brand?.logo ?? defaultSettings.brand.logo,
    name: brand?.name ?? defaultSettings.brand.name,
    tagline: brand?.tagline ?? defaultSettings.brand.tagline,
    loadingImage: brand?.loadingImage ?? defaultSettings.brand.loadingImage,
    loadingDescription: brand?.loadingDescription ?? defaultSettings.brand.loadingDescription,
  };
  if (["logo.jpg", "./logo.jpg", "/logo.jpg"].includes(normalized.logo)) normalized.logo = "";
  return normalized;
}