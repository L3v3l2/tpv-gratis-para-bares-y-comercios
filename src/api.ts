// Cliente de la API propia del TPV: un único POST a /api con { action, args }.
// El servidor (worker/index.ts) responde { result } o { error }.

export interface BootstrapResult {
  configured: boolean;
  businessName: string | null;
}

export interface OkResult {
  ok: true;
}

export interface DeviceResult {
  role: "owner" | "tpv";
  deviceName: string;
}

export interface SaleItemOut {
  id: number;
  productId: number | null;
  name: string;
  category: string;
  priceCents: number;
  qty: number;
  returnedQty: number;
}

export interface SaleOut {
  id: number;
  deviceName: string;
  tableName: string | null;
  payment: "cash" | "card";
  totalCents: number;
  status: "ok" | "voided";
  createdAtMs: number;
  items: SaleItemOut[];
}

export interface SaleWithCostsOut extends Omit<SaleOut, "items"> {
  items: (SaleItemOut & { costCents: number | null })[];
}

export interface StateResult {
  business: {
    name: string;
    tpvSlots: number;
    ownerSlots: number;
    cashFundCents: number;
    vatRate: number;
  };
  me: { id: number; role: "owner" | "tpv"; name: string };
  devices: {
    id: number;
    role: "owner" | "tpv";
    name: string;
    createdAtMs: number;
    lastSeenAtMs: number;
  }[];
  products: {
    id: number;
    name: string;
    category: string;
    priceCents: number;
    stock: number;
    lowStock: number;
  }[];
  tables: {
    id: number;
    name: string;
    outOfService: boolean;
    items: {
      id: number;
      productId: number | null;
      name: string;
      priceCents: number;
      qty: number;
    }[];
  }[];
  todaySales: SaleOut[];
  movements: {
    id: number;
    kind: "in" | "out" | "fund" | "close";
    amountCents: number;
    expectedCents: number | null;
    note: string;
    deviceName: string;
    createdAtMs: number;
  }[];
  expenses: {
    id: number;
    name: string;
    amountCents: number;
    monthly: boolean;
    monthKey: string | null;
  }[];
  enCajaCents: number;
}

type Args = Record<string, unknown>;

async function call<T>(action: string, args: Args): Promise<T> {
  let response: Response;
  try {
    response = await fetch("/api", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, args }),
    });
  } catch {
    throw new Error("Sin conexión con el servidor. Comprueba internet y reinténtalo.");
  }
  const data = (await response.json().catch(() => null)) as
    | { result: T }
    | { error: string }
    | null;
  if (!response.ok || !data || "error" in data) {
    throw new Error(
      data && "error" in data ? data.error : "El servidor no ha respondido bien. Reinténtalo.",
    );
  }
  return data.result;
}

export const api = {
  bootstrap: (args: Args) => call<BootstrapResult>("bootstrap", args),
  setup: (args: Args) => call<OkResult>("setup", args),
  registerDevice: (args: Args) => call<DeviceResult>("registerDevice", args),
  verifyCode: (args: Args) => call<DeviceResult>("verifyCode", args),
  getState: (args: Args) => call<StateResult>("getState", args),
  updateBusiness: (args: Args) => call<OkResult>("updateBusiness", args),
  changeCodes: (args: Args) => call<OkResult>("changeCodes", args),
  unlinkDevice: (args: Args) => call<OkResult>("unlinkDevice", args),
  renameDevice: (args: Args) => call<OkResult>("renameDevice", args),
  upsertProduct: (args: Args) =>
    call<{ id: number; created: boolean }>("upsertProduct", args),
  deleteProduct: (args: Args) => call<OkResult>("deleteProduct", args),
  restock: (args: Args) => call<OkResult>("restock", args),
  importProducts: (args: Args) =>
    call<{ created: number; updated: number }>("importProducts", args),
  addTables: (args: Args) => call<OkResult>("addTables", args),
  updateTable: (args: Args) => call<OkResult>("updateTable", args),
  deleteTable: (args: Args) => call<OkResult>("deleteTable", args),
  tableAddItem: (args: Args) => call<OkResult>("tableAddItem", args),
  tableRemoveItem: (args: Args) => call<OkResult>("tableRemoveItem", args),
  tableCharge: (args: Args) => call<{ saleId: number }>("tableCharge", args),
  createSale: (args: Args) =>
    call<{ saleId: number; duplicate: boolean }>("createSale", args),
  returnItem: (args: Args) => call<OkResult>("returnItem", args),
  voidSale: (args: Args) => call<OkResult>("voidSale", args),
  setFund: (args: Args) => call<OkResult>("setFund", args),
  cashMovement: (args: Args) => call<OkResult>("cashMovement", args),
  closeCash: (args: Args) =>
    call<{ expectedCents: number; differenceCents: number }>("closeCash", args),
  upsertExpense: (args: Args) => call<OkResult>("upsertExpense", args),
  deleteExpense: (args: Args) => call<OkResult>("deleteExpense", args),
  getSalesRange: (args: Args) =>
    call<{ sales: SaleWithCostsOut[] }>("getSalesRange", args),
  getProductCosts: (args: Args) =>
    call<{ costs: { id: number; costCents: number | null }[] }>("getProductCosts", args),
};

export type ApiResponse<T, K extends keyof T> =
  T[K] extends (...args: never[]) => Promise<infer R> ? R : never;
