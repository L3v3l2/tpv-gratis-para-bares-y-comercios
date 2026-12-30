import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Beer,
  CakeSlice,
  Coffee,
  Cookie,
  CupSoda,
  IceCreamCone,
  Martini,
  Milk,
  Package,
  Pizza,
  Sandwich,
  ShoppingBasket,
  UtensilsCrossed,
  Wine,
  X,
  type LucideIcon,
} from "lucide-react";
import type { ApiResponse } from "./api";
import { api } from "./api";

type RawState = ApiResponse<typeof api, "getState">;
export type Product = RawState["products"][number] & { costCents: number | null };
export type State = Omit<RawState, "products"> & { products: Product[] };
export type Sale = State["todaySales"][number];
export type SaleItem = Sale["items"][number];
export type TableInfo = State["tables"][number];
export type DeviceInfo = State["devices"][number];

export interface QueuedSale {
  clientKey: string;
  payment: "cash" | "card";
  createdAtMs: number;
  items: {
    productId: number | null;
    name: string;
    category: string;
    priceCents: number;
    costCents: number | null;
    qty: number;
  }[];
}

interface AppCtx {
  token: string;
  state: State;
  online: boolean;
  queue: QueuedSale[];
  enqueueSale: (sale: QueuedSale) => void;
  toast: (message: string, kind?: "ok" | "error") => void;
  refresh: () => void;
}

const Ctx = createContext<AppCtx | null>(null);

export function useApp(): AppCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useApp fuera de proveedor");
  return ctx;
}

interface Toast {
  id: number;
  message: string;
  kind: "ok" | "error";
}

export function AppProvider({
  value,
  children,
}: {
  value: Omit<AppCtx, "toast">;
  children: ReactNode;
}) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);
  const toast = useCallback((message: string, kind: "ok" | "error" = "ok") => {
    const id = nextId.current++;
    setToasts((prev) => [...prev.slice(-3), { id, message, kind }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5000);
  }, []);
  return (
    <Ctx.Provider value={{ ...value, toast }}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 top-0 z-50 flex flex-col items-center gap-2 px-4 pt-safe">
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            className={`pointer-events-auto mt-2 flex w-full max-w-md items-start gap-2 rounded-xl px-4 py-3 text-sm font-medium shadow-lg ${
              t.kind === "error"
                ? "bg-[var(--danger)] text-white"
                : "bg-[var(--text)] text-[var(--bg)]"
            }`}
          >
            <span className="flex-1">{t.message}</span>
            <button
              type="button"
              aria-label="Cerrar aviso"
              className="shrink-0 rounded p-0.5"
              onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
            >
              <X size={16} />
            </button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

const eur = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" });

export function fmtEUR(cents: number): string {
  return eur.format(cents / 100);
}

export function fmtSignedEUR(cents: number): string {
  if (cents > 0) return `+${eur.format(cents / 100)}`;
  if (cents < 0) return `−${eur.format(Math.abs(cents) / 100)}`;
  return eur.format(0);
}

/** "12,50" / "12.50" / "1.234,56" -> céntimos; null si no es un importe. */
export function parseMoneyToCents(raw: string): number | null {
  const s = raw.trim().replace(/\s|€/g, "");
  if (!s) return null;
  let normalized: string;
  if (s.includes(",")) {
    normalized = s.replace(/\./g, "").replace(",", ".");
  } else {
    normalized = s;
  }
  const value = Number(normalized);
  if (!Number.isFinite(value)) return null;
  return Math.round(value * 100);
}

export function centsToInput(cents: number | null): string {
  if (cents == null) return "";
  return (cents / 100).toFixed(2).replace(".", ",");
}

export function saleNetCents(sale: Sale): number {
  if (sale.status === "voided") return 0;
  const returned = sale.items.reduce((acc, i) => acc + i.returnedQty * i.priceCents, 0);
  return sale.totalCents - returned;
}

export function categoryIcon(category: string): LucideIcon {
  const c = category.toLowerCase();
  if (/caf[eé]|infusi|t[eé]\b/.test(c)) return Coffee;
  if (/cerveza|caña|birra/.test(c)) return Beer;
  if (/vino|champ|sidra/.test(c)) return Wine;
  if (/cubata|c[oó]ctel|combinado|licor|ginebra|whisky|ron\b|vodka/.test(c)) return Martini;
  if (/refresco|zumo|agua|bebida|soda/.test(c)) return CupSoda;
  if (/leche|batido/.test(c)) return Milk;
  if (/pizza/.test(c)) return Pizza;
  if (/bocadillo|s[aá]ndwich|hamburguesa/.test(c)) return Sandwich;
  if (/postre|tarta|dulce/.test(c)) return CakeSlice;
  if (/helado/.test(c)) return IceCreamCone;
  if (/snack|aperitivo|patata|fruto/.test(c)) return Cookie;
  if (/comida|plato|cocina|men[uú]/.test(c)) return UtensilsCrossed;
  if (/tienda|alimentaci|ultramarino/.test(c)) return ShoppingBasket;
  return Package;
}

export function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}

export function Field({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-[var(--text)]">{label}</span>
      {children}
      {error ? <span className="mt-1 block text-sm text-[var(--danger)]">{error}</span> : null}
    </label>
  );
}

export const inputCls =
  "w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]";

export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 sm:items-center">
      <div className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-[var(--surface)] p-5 pb-safe sm:rounded-2xl">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-[var(--text)]">{title}</h2>
          <button
            type="button"
            aria-label="Cerrar"
            onClick={onClose}
            className="rounded-full bg-[var(--surface-alt)] p-2 text-[var(--text)]"
          >
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Stepper({
  label,
  value,
  onChange,
  min = 1,
  max = 50,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-sm font-medium text-[var(--text)]">{label}</span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label={`Quitar uno: ${label}`}
          disabled={value <= min}
          onClick={() => onChange(Math.max(min, value - 1))}
          className="h-10 w-10 rounded-full bg-[var(--surface-alt)] text-xl font-bold text-[var(--text)] disabled:opacity-40"
        >
          −
        </button>
        <span className="w-10 text-center text-lg font-bold text-[var(--text)]">{value}</span>
        <button
          type="button"
          aria-label={`Añadir uno: ${label}`}
          disabled={value >= max}
          onClick={() => onChange(Math.min(max, value + 1))}
          className="h-10 w-10 rounded-full bg-[var(--surface-alt)] text-xl font-bold text-[var(--text)] disabled:opacity-40"
        >
          +
        </button>
      </div>
    </div>
  );
}

export function ConfirmButton({
  label,
  confirmLabel,
  onConfirm,
  danger = true,
  className = "",
}: {
  label: string;
  confirmLabel: string;
  onConfirm: () => void;
  danger?: boolean;
  className?: string;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(false), 4000);
    return () => window.clearTimeout(t);
  }, [armed]);
  return (
    <button
      type="button"
      onClick={() => {
        if (armed) {
          setArmed(false);
          onConfirm();
        } else {
          setArmed(true);
        }
      }}
      className={`rounded-xl px-3 py-2 text-sm font-semibold ${
        armed
          ? danger
            ? "bg-[var(--danger)] text-white"
            : "bg-[var(--accent)] text-[var(--on-accent)]"
          : "bg-[var(--surface-alt)] text-[var(--text)]"
      } ${className}`}
    >
      {armed ? confirmLabel : label}
    </button>
  );
}

export function dayStartMs(date = new Date()): number {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function monthKeyOf(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

export function errMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Algo ha fallado. Inténtalo otra vez.";
}
