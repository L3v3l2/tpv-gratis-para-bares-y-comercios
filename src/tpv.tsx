import { useEffect, useMemo, useState } from "react";
import {
  Banknote,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Minus,
  PauseCircle,
  Plus,
  Search,
  Trash2,
  TriangleAlert,
  Undo2,
  UserPlus,
} from "lucide-react";
import { api } from "./api";

import {
  categoryIcon,
  centsToInput,
  ConfirmButton,
  errMessage,
  fmtEUR,
  inputCls,
  Modal,
  parseMoneyToCents,
  saleNetCents,
  useApp,
  type Product,
  type QueuedSale,
  type TableInfo,
} from "./shared";

export interface CartLine {
  productId: number;
  name: string;
  category: string;
  priceCents: number;
  costCents: number | null;
  qty: number;
}

interface HeldTicket {
  id: string;
  label: string;
  lines: CartLine[];
  createdAtMs: number;
}

const HELD_KEY = "tpv-held-tickets";

function loadHeld(): HeldTicket[] {
  try {
    const raw = localStorage.getItem(HELD_KEY);
    return raw ? (JSON.parse(raw) as HeldTicket[]) : [];
  } catch {
    return [];
  }
}

function ProductGrid({
  onPick,
  compact = false,
}: {
  onPick: (p: Product) => void;
  compact?: boolean;
}) {
  const { state } = useApp();
  const categories = useMemo(
    () => [...new Set(state.products.map((p) => p.category))],
    [state.products],
  );
  const [category, setCategory] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const activeCategory = category && categories.includes(category) ? category : categories[0];
  const visible = state.products.filter((p) => {
    if (search.trim()) return p.name.toLowerCase().includes(search.trim().toLowerCase());
    return p.category === activeCategory;
  });

  if (state.products.length === 0) {
    return (
      <div className="rounded-2xl bg-[var(--surface)] p-6 text-center text-[var(--dim)]">
        <p className="font-semibold text-[var(--text)]">Todavía no hay productos</p>
        <p className="mt-1 text-sm">
          Un dueño puede añadirlos a mano o importarlos desde un Excel en su vista, en Productos.
        </p>
      </div>
    );
  }

  return (
    <div>
      <div className="relative mb-3">
        <Search
          size={18}
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]"
        />
        <input
          aria-label="Buscar producto"
          placeholder="Buscar producto…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className={`${inputCls} pl-10`}
        />
      </div>
      {!search.trim() && categories.length > 1 ? (
        <div className="mb-3 flex flex-wrap gap-2">
          {categories.map((c) => {
            const Icon = categoryIcon(c);
            const active = c === activeCategory;
            return (
              <button
                key={c}
                type="button"
                onClick={() => setCategory(c)}
                className={`flex items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-semibold ${
                  active
                    ? "bg-[var(--text)] text-[var(--bg)]"
                    : "bg-[var(--surface)] text-[var(--text)] border border-[var(--border)]"
                }`}
              >
                <Icon size={16} />
                {c}
              </button>
            );
          })}
        </div>
      ) : null}
      <div
        className={`grid gap-2 ${compact ? "grid-cols-3 sm:grid-cols-4" : "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4"}`}
      >
        {visible.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => onPick(p)}
            className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 text-left active:bg-[var(--surface-alt)]"
          >
            <span className="block font-semibold leading-snug text-[var(--text)]">{p.name}</span>
            <span className="mt-1 flex items-baseline justify-between">
              <span className="text-lg font-bold text-[var(--text)]">{fmtEUR(p.priceCents)}</span>
              <span
                className={`text-xs font-medium ${
                  p.stock <= p.lowStock ? "text-[var(--warn)]" : "text-[var(--dim)]"
                }`}
              >
                {p.stock} uds.
              </span>
            </span>
          </button>
        ))}
        {visible.length === 0 ? (
          <p className="col-span-full py-6 text-center text-sm text-[var(--dim)]">
            Ningún producto coincide.
          </p>
        ) : null}
      </div>
    </div>
  );
}

function LowStockStrip() {
  const { state } = useApp();
  const [open, setOpen] = useState(false);
  const low = state.products.filter((p) => p.stock <= p.lowStock);
  if (low.length === 0) return null;
  return (
    <div className="fixed inset-x-0 bottom-[4.25rem] z-30 px-3 pb-safe">
      <div className="mx-auto max-w-3xl overflow-hidden rounded-xl border border-[var(--warn)] bg-[var(--warn-bg)] shadow">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-semibold text-[var(--warn)]"
        >
          <TriangleAlert size={16} />
          <span className="flex-1">
            Stock bajo: {low.length} {low.length === 1 ? "producto" : "productos"}
          </span>
          {open ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
        </button>
        {open ? (
          <ul className="max-h-40 overflow-y-auto px-3 pb-2 text-sm text-[var(--text)]">
            {low.map((p) => (
              <li key={p.id} className="flex justify-between py-0.5">
                <span>{p.name}</span>
                <span className="font-semibold">
                  {p.stock} uds. (aviso a {p.lowStock})
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

export function CobrarSection() {
  const { state, token, online, enqueueSale, toast, refresh } = useApp();
  const [cart, setCart] = useState<CartLine[]>([]);
  const [held, setHeld] = useState<HeldTicket[]>(loadHeld);
  const [charging, setCharging] = useState(false);
  const [showHeld, setShowHeld] = useState(false);

  useEffect(() => {
    localStorage.setItem(HELD_KEY, JSON.stringify(held));
  }, [held]);

  const total = cart.reduce((acc, l) => acc + l.priceCents * l.qty, 0);

  const addToCart = (p: Product) => {
    setCart((prev) => {
      const existing = prev.find((l) => l.productId === p.id);
      if (existing) {
        return prev.map((l) => (l.productId === p.id ? { ...l, qty: l.qty + 1 } : l));
      }
      return [
        ...prev,
        {
          productId: p.id,
          name: p.name,
          category: p.category,
          priceCents: p.priceCents,
          costCents: p.costCents,
          qty: 1,
        },
      ];
    });
  };

  const changeQty = (productId: number, delta: number) => {
    setCart((prev) =>
      prev
        .map((l) => (l.productId === productId ? { ...l, qty: l.qty + delta } : l))
        .filter((l) => l.qty > 0),
    );
  };

  const holdCurrent = () => {
    if (cart.length === 0) return;
    const ticket: HeldTicket = {
      id: crypto.randomUUID(),
      label: `Ticket ${held.length + 1} · ${fmtEUR(total)}`,
      lines: cart,
      createdAtMs: Date.now(),
    };
    setHeld((prev) => [...prev, ticket]);
    setCart([]);
    toast("Ticket en espera. Atiende al siguiente cliente.");
  };

  const resume = (ticket: HeldTicket) => {
    if (cart.length > 0) {
      const current: HeldTicket = {
        id: crypto.randomUUID(),
        label: `Ticket en espera · ${fmtEUR(total)}`,
        lines: cart,
        createdAtMs: Date.now(),
      };
      setHeld((prev) => [...prev.filter((h) => h.id !== ticket.id), current]);
    } else {
      setHeld((prev) => prev.filter((h) => h.id !== ticket.id));
    }
    setCart(ticket.lines);
    setShowHeld(false);
  };

  const charge = async (payment: "cash" | "card") => {
    if (cart.length === 0 || charging) return;
    const sale: QueuedSale = {
      clientKey: crypto.randomUUID(),
      payment,
      createdAtMs: Date.now(),
      items: cart.map((l) => ({
        productId: l.productId,
        name: l.name,
        category: l.category,
        priceCents: l.priceCents,
        costCents: l.costCents,
        qty: l.qty,
      })),
    };
    if (!online) {
      enqueueSale(sale);
      setCart([]);
      toast("Sin conexión: venta guardada en cola, se enviará al volver internet.");
      return;
    }
    setCharging(true);
    try {
      await api.createSale({
        token,
        items: sale.items,
        payment,
        clientKey: sale.clientKey,
        createdAtMs: sale.createdAtMs,
      });
      setCart([]);
      toast(
        payment === "cash"
          ? `Cobrado en efectivo: ${fmtEUR(total)}`
          : `Cobrado con tarjeta: ${fmtEUR(total)}`,
      );
      refresh();
    } catch (error) {
      const message = errMessage(error);
      if (/fetch|network|conexi|failed/i.test(message) || !navigator.onLine) {
        enqueueSale(sale);
        setCart([]);
        toast("Sin conexión: venta guardada en cola, se enviará al volver internet.");
      } else {
        toast(message, "error");
      }
    } finally {
      setCharging(false);
    }
  };

  return (
    <div className="pb-16">
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-sm text-[var(--dim)]">
          En caja:{" "}
          <strong className="text-base text-[var(--text)]">{fmtEUR(state.enCajaCents)}</strong>
        </p>
        <div className="flex gap-2">
          {held.length > 0 ? (
            <button
              type="button"
              onClick={() => setShowHeld(true)}
              className="flex items-center gap-1.5 rounded-full bg-[var(--surface)] border border-[var(--border)] px-3 py-2 text-sm font-semibold text-[var(--text)]"
            >
              <PauseCircle size={16} /> En espera ({held.length})
            </button>
          ) : null}
          <button
            type="button"
            onClick={holdCurrent}
            disabled={cart.length === 0}
            className="flex items-center gap-1.5 rounded-full bg-[var(--surface)] border border-[var(--border)] px-3 py-2 text-sm font-semibold text-[var(--text)] disabled:opacity-40"
          >
            <UserPlus size={16} /> Cliente nuevo
          </button>
        </div>
      </div>

      <ProductGrid onPick={addToCart} />

      {cart.length > 0 ? (
        <section
          aria-label="Ticket actual"
          className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"
        >
          <h2 className="mb-2 font-bold text-[var(--text)]">Ticket</h2>
          <ul className="divide-y divide-[var(--border)]">
            {cart.map((line) => (
              <li key={line.productId} className="flex items-center gap-2 py-2">
                <div className="flex-1">
                  <p className="font-medium text-[var(--text)]">{line.name}</p>
                  <p className="text-sm text-[var(--dim)]">
                    {fmtEUR(line.priceCents)} × {line.qty}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label={`Quitar uno de ${line.name}`}
                    onClick={() => changeQty(line.productId, -1)}
                    className="rounded-full bg-[var(--surface-alt)] p-2 text-[var(--text)]"
                  >
                    <Minus size={16} />
                  </button>
                  <span className="w-8 text-center font-bold text-[var(--text)]">{line.qty}</span>
                  <button
                    type="button"
                    aria-label={`Añadir uno de ${line.name}`}
                    onClick={() => changeQty(line.productId, 1)}
                    className="rounded-full bg-[var(--surface-alt)] p-2 text-[var(--text)]"
                  >
                    <Plus size={16} />
                  </button>
                </div>
                <span className="w-20 text-right font-bold text-[var(--text)]">
                  {fmtEUR(line.priceCents * line.qty)}
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex items-baseline justify-between border-t border-[var(--border)] pt-3">
            <span className="font-semibold text-[var(--text)]">Total</span>
            <span className="text-3xl font-extrabold text-[var(--text)]">{fmtEUR(total)}</span>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={charging}
              onClick={() => void charge("cash")}
              className="flex items-center justify-center gap-2 rounded-2xl bg-[var(--text)] px-4 py-4 text-base font-bold text-[var(--bg)] disabled:opacity-50"
            >
              <Banknote size={20} /> Efectivo
            </button>
            <button
              type="button"
              disabled={charging}
              onClick={() => void charge("card")}
              className="flex items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] px-4 py-4 text-base font-bold text-[var(--on-accent)] disabled:opacity-50"
            >
              <CreditCard size={20} /> Tarjeta
            </button>
          </div>
          <button
            type="button"
            onClick={() => setCart([])}
            className="mt-2 w-full rounded-xl py-2 text-sm font-medium text-[var(--dim)]"
          >
            Vaciar ticket
          </button>
        </section>
      ) : null}

      {showHeld ? (
        <Modal title="Tickets en espera" onClose={() => setShowHeld(false)}>
          <ul className="space-y-2">
            {held.map((ticket) => (
              <li
                key={ticket.id}
                className="flex items-center gap-2 rounded-xl border border-[var(--border)] p-3"
              >
                <div className="flex-1">
                  <p className="font-semibold text-[var(--text)]">{ticket.label}</p>
                  <p className="text-sm text-[var(--dim)]">
                    {ticket.lines.map((l) => `${l.qty}× ${l.name}`).join(", ")}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => resume(ticket)}
                  className="rounded-xl bg-[var(--accent)] px-3 py-2 text-sm font-bold text-[var(--on-accent)]"
                >
                  Retomar
                </button>
                <button
                  type="button"
                  aria-label={`Descartar ${ticket.label}`}
                  onClick={() => setHeld((prev) => prev.filter((h) => h.id !== ticket.id))}
                  className="rounded-xl bg-[var(--surface-alt)] p-2 text-[var(--text)]"
                >
                  <Trash2 size={16} />
                </button>
              </li>
            ))}
          </ul>
        </Modal>
      ) : null}
      <LowStockStrip />
    </div>
  );
}

export function MesasSection() {
  const { state, token, online, toast, refresh } = useApp();
  const [openTableId, setOpenTableId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const openTable = state.tables.find((t) => t.id === openTableId) ?? null;

  const guardOnline = (): boolean => {
    if (!online) {
      toast("Sin conexión las mesas no se tocan. Cobra desde la pestaña Cobrar.", "error");
      return false;
    }
    return true;
  };

  const addItem = async (table: TableInfo, product: Product) => {
    if (!guardOnline() || busy) return;
    setBusy(true);
    try {
      await api.tableAddItem({ token, tableId: table.id, productId: product.id, qty: 1 });
      refresh();
    } catch (error) {
      toast(errMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  const removeItem = async (itemId: number) => {
    if (!guardOnline() || busy) return;
    setBusy(true);
    try {
      await api.tableRemoveItem({ token, itemId, qty: 1 });
      refresh();
    } catch (error) {
      toast(errMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  const chargeTable = async (table: TableInfo, payment: "cash" | "card") => {
    if (!guardOnline() || busy) return;
    setBusy(true);
    try {
      await api.tableCharge({
        token,
        tableId: table.id,
        payment,
        clientKey: crypto.randomUUID(),
      });
      toast(`Mesa ${table.name} cobrada en ${payment === "cash" ? "efectivo" : "tarjeta"}.`);
      setOpenTableId(null);
      refresh();
    } catch (error) {
      toast(errMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  if (state.tables.length === 0) {
    return (
      <div className="rounded-2xl bg-[var(--surface)] p-6 text-center text-[var(--dim)]">
        <p className="font-semibold text-[var(--text)]">No hay mesas</p>
        <p className="mt-1 text-sm">
          Las mesas son opcionales: un dueño puede crearlas desde su vista, en Mesas.
        </p>
      </div>
    );
  }

  if (openTable) {
    const total = openTable.items.reduce((acc, i) => acc + i.priceCents * i.qty, 0);
    return (
      <div className="pb-16">
        <button
          type="button"
          onClick={() => setOpenTableId(null)}
          className="mb-3 rounded-full bg-[var(--surface)] border border-[var(--border)] px-3 py-2 text-sm font-semibold text-[var(--text)]"
        >
          ← Todas las mesas
        </button>
        <h2 className="mb-3 text-xl font-extrabold text-[var(--text)]">{openTable.name}</h2>
        {openTable.items.length > 0 ? (
          <section
            aria-label={`Cuenta de ${openTable.name}`}
            className="mb-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"
          >
            <ul className="divide-y divide-[var(--border)]">
              {openTable.items.map((item) => (
                <li key={item.id} className="flex items-center gap-2 py-2">
                  <div className="flex-1">
                    <p className="font-medium text-[var(--text)]">{item.name}</p>
                    <p className="text-sm text-[var(--dim)]">
                      {fmtEUR(item.priceCents)} × {item.qty}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Quitar uno de ${item.name} de la mesa`}
                    disabled={busy}
                    onClick={() => void removeItem(item.id)}
                    className="rounded-full bg-[var(--surface-alt)] p-2 text-[var(--text)]"
                  >
                    <Minus size={16} />
                  </button>
                  <span className="w-20 text-right font-bold text-[var(--text)]">
                    {fmtEUR(item.priceCents * item.qty)}
                  </span>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex items-baseline justify-between border-t border-[var(--border)] pt-3">
              <span className="font-semibold text-[var(--text)]">Total mesa</span>
              <span className="text-3xl font-extrabold text-[var(--text)]">{fmtEUR(total)}</span>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void chargeTable(openTable, "cash")}
                className="flex items-center justify-center gap-2 rounded-2xl bg-[var(--text)] px-4 py-4 font-bold text-[var(--bg)] disabled:opacity-50"
              >
                <Banknote size={20} /> Efectivo
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void chargeTable(openTable, "card")}
                className="flex items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] px-4 py-4 font-bold text-[var(--on-accent)] disabled:opacity-50"
              >
                <CreditCard size={20} /> Tarjeta
              </button>
            </div>
          </section>
        ) : (
          <p className="mb-4 rounded-2xl bg-[var(--surface)] p-4 text-sm text-[var(--dim)]">
            Cuenta vacía. Toca productos para añadir consumiciones.
          </p>
        )}
        <ProductGrid compact onPick={(p) => void addItem(openTable, p)} />
        <LowStockStrip />
      </div>
    );
  }

  return (
    <div className="pb-16">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {state.tables.map((table) => {
          const total = table.items.reduce((acc, i) => acc + i.priceCents * i.qty, 0);
          const units = table.items.reduce((acc, i) => acc + i.qty, 0);
          return (
            <button
              key={table.id}
              type="button"
              disabled={table.outOfService}
              onClick={() => setOpenTableId(table.id)}
              className={`rounded-2xl border p-4 text-left ${
                table.outOfService
                  ? "border-[var(--border)] bg-[var(--surface-alt)] opacity-60"
                  : units > 0
                    ? "border-[var(--accent)] bg-[var(--surface)]"
                    : "border-[var(--border)] bg-[var(--surface)]"
              }`}
            >
              <span className="block text-lg font-bold text-[var(--text)]">{table.name}</span>
              <span className="mt-1 block text-sm text-[var(--dim)]">
                {table.outOfService
                  ? "Fuera de servicio"
                  : units > 0
                    ? `${units} consumiciones · ${fmtEUR(total)}`
                    : "Libre"}
              </span>
            </button>
          );
        })}
      </div>
      <LowStockStrip />
    </div>
  );
}

export function ReposicionSection() {
  const { state, token, toast, refresh } = useApp();
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Product | null>(null);
  const [qty, setQty] = useState("12");
  const [busy, setBusy] = useState(false);

  const visible = state.products.filter(
    (p) =>
      !search.trim() ||
      p.name.toLowerCase().includes(search.trim().toLowerCase()) ||
      p.category.toLowerCase().includes(search.trim().toLowerCase()),
  );

  const restock = async () => {
    if (!selected || busy) return;
    const amount = Number(qty);
    if (!Number.isInteger(amount) || amount <= 0) {
      toast("Pon cuántas unidades entran, un número entero mayor que cero.", "error");
      return;
    }
    setBusy(true);
    try {
      await api.restock({ token, productId: selected.id, qty: amount });
      toast(`${selected.name}: +${amount} uds. de stock.`);
      setSelected(null);
      refresh();
    } catch (error) {
      toast(errMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <p className="mb-3 text-sm text-[var(--dim)]">
        Reposición sin PIN: toca un producto y suma las unidades que han entrado.
      </p>
      <div className="relative mb-3">
        <Search
          size={18}
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]"
        />
        <input
          aria-label="Buscar producto para reponer"
          placeholder="Buscar producto…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className={`${inputCls} pl-10`}
        />
      </div>
      <ul className="divide-y divide-[var(--border)] rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
        {visible.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              onClick={() => {
                setSelected(p);
                setQty("12");
              }}
              className="flex w-full items-center gap-3 px-4 py-3 text-left"
            >
              <span className="flex-1">
                <span className="block font-medium text-[var(--text)]">{p.name}</span>
                <span className="block text-sm text-[var(--dim)]">{p.category}</span>
              </span>
              <span
                className={`font-bold ${p.stock <= p.lowStock ? "text-[var(--warn)]" : "text-[var(--text)]"}`}
              >
                {p.stock} uds.
              </span>
              <Plus size={18} className="text-[var(--dim)]" />
            </button>
          </li>
        ))}
        {visible.length === 0 ? (
          <li className="px-4 py-6 text-center text-sm text-[var(--dim)]">
            Ningún producto coincide.
          </li>
        ) : null}
      </ul>
      {selected ? (
        <Modal title={`Reponer ${selected.name}`} onClose={() => setSelected(null)}>
          <p className="mb-3 text-sm text-[var(--dim)]">
            Stock actual: <strong className="text-[var(--text)]">{selected.stock} uds.</strong>
          </p>
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-[var(--text)]">
              Unidades que entran
            </span>
            <input
              min={1} max={99999} required
              aria-label="Unidades que entran"
              inputMode="numeric"
              value={qty}
              onChange={(e) => setQty(e.target.value.replace(/[^\d]/g, ""))}
              className={inputCls}
            />
          </label>
          <div className="mt-3 flex flex-wrap gap-2">
            {[1, 6, 12, 24].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setQty(String(n))}
                className="rounded-full bg-[var(--surface-alt)] px-3 py-2 text-sm font-semibold text-[var(--text)]"
              >
                +{n}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void restock()}
            className="mt-4 w-full rounded-2xl bg-[var(--accent)] py-3.5 font-bold text-[var(--on-accent)] disabled:opacity-50"
          >
            Sumar al stock
          </button>
        </Modal>
      ) : null}
    </div>
  );
}

export function VentasHoySection() {
  const { state, token, toast, refresh } = useApp();
  const [openId, setOpenId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const returnOne = async (saleItemId: number, name: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await api.returnItem({ token, saleItemId, qty: 1 });
      toast(`Devuelto: 1× ${name}. La unidad vuelve al stock.`);
      refresh();
    } catch (error) {
      toast(errMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  const voidSale = async (saleId: number) => {
    if (busy) return;
    setBusy(true);
    try {
      await api.voidSale({ token, saleId });
      toast("Venta anulada. Queda marcada, no borrada.");
      refresh();
    } catch (error) {
      toast(errMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  if (state.todaySales.length === 0) {
    return (
      <div className="rounded-2xl bg-[var(--surface)] p-6 text-center text-[var(--dim)]">
        <p className="font-semibold text-[var(--text)]">Hoy todavía no hay ventas</p>
        <p className="mt-1 text-sm">Cuando cobres, las ventas del día saldrán aquí para poder devolver o anular.</p>
      </div>
    );
  }

  return (
    <ul className="space-y-2">
      {state.todaySales.map((sale) => {
        const open = openId === sale.id;
        const time = new Date(sale.createdAtMs).toLocaleTimeString("es-ES", {
          hour: "2-digit",
          minute: "2-digit",
        });
        return (
          <li
            key={sale.id}
            className={`rounded-2xl border border-[var(--border)] bg-[var(--surface)] ${
              sale.status === "voided" ? "opacity-60" : ""
            }`}
          >
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpenId(open ? null : sale.id)}
              className="flex w-full items-center gap-3 px-4 py-3 text-left"
            >
              <span className="flex-1">
                <span className="block font-semibold text-[var(--text)]">
                  {time} · {sale.payment === "cash" ? "Efectivo" : "Tarjeta"}
                  {sale.tableName ? ` · ${sale.tableName}` : ""}
                  {sale.status === "voided" ? " · ANULADA" : ""}
                </span>
                <span className="block text-sm text-[var(--dim)]">
                  {sale.deviceName} · {sale.items.reduce((a, i) => a + i.qty, 0)} artículos
                </span>
              </span>
              <span className="text-lg font-bold text-[var(--text)]">
                {fmtEUR(saleNetCents(sale))}
              </span>
              {open ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
            </button>
            {open ? (
              <div className="border-t border-[var(--border)] px-4 py-3">
                <ul className="space-y-2">
                  {sale.items.map((item) => (
                    <li key={item.id} className="flex items-center gap-2">
                      <span className="flex-1 text-[var(--text)]">
                        {item.qty}× {item.name}
                        {item.returnedQty > 0 ? (
                          <span className="text-sm text-[var(--warn)]">
                            {" "}
                            ({item.returnedQty} devuelto{item.returnedQty > 1 ? "s" : ""})
                          </span>
                        ) : null}
                      </span>
                      <span className="font-medium text-[var(--text)]">
                        {fmtEUR(item.priceCents * item.qty)}
                      </span>
                      {sale.status === "ok" && item.returnedQty < item.qty ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void returnOne(item.id, item.name)}
                          className="flex items-center gap-1 rounded-xl bg-[var(--surface-alt)] px-2.5 py-2 text-sm font-semibold text-[var(--text)]"
                        >
                          <Undo2 size={14} /> Devolver 1
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {sale.status === "ok" ? (
                  <ConfirmButton
                    label="Anular venta entera"
                    confirmLabel="Pulsa otra vez para anular"
                    onConfirm={() => void voidSale(sale.id)}
                    className="mt-3"
                  />
                ) : null}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export function CajaSection({ ownerControls = false }: { ownerControls?: boolean }) {
  const { state, token, toast, refresh } = useApp();
  const [counted, setCounted] = useState("");
  const [fund, setFund] = useState(centsToInput(state.business.cashFundCents));
  const [moveAmount, setMoveAmount] = useState("");
  const [moveNote, setMoveNote] = useState("");
  const [moveKind, setMoveKind] = useState<"in" | "out">("in");
  const [busy, setBusy] = useState(false);
  const [closeResult, setCloseResult] = useState<string | null>(null);

  const todayCash = state.todaySales
    .filter((s) => s.payment === "cash")
    .reduce((acc, s) => acc + saleNetCents(s), 0);
  const todayCard = state.todaySales
    .filter((s) => s.payment === "card")
    .reduce((acc, s) => acc + saleNetCents(s), 0);

  const doClose = async () => {
    const cents = parseMoneyToCents(counted);
    if (cents == null || cents < 0) {
      toast("Pon cuánto dinero has contado en el cajón, por ejemplo 214,50.", "error");
      return;
    }
    setBusy(true);
    try {
      const result = await api.closeCash({ token, countedCents: cents });
      const diff = result.differenceCents;
      setCloseResult(
        diff === 0
          ? `Cierre cuadrado: esperado ${fmtEUR(result.expectedCents)}, contado ${fmtEUR(cents)}.`
          : diff > 0
            ? `Sobran ${fmtEUR(diff)}: esperado ${fmtEUR(result.expectedCents)}, contado ${fmtEUR(cents)}.`
            : `Faltan ${fmtEUR(Math.abs(diff))}: esperado ${fmtEUR(result.expectedCents)}, contado ${fmtEUR(cents)}.`,
      );
      setCounted("");
      refresh();
    } catch (error) {
      toast(errMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  const saveFund = async () => {
    const cents = parseMoneyToCents(fund);
    if (cents == null || cents < 0) {
      toast("Pon el fondo inicial, por ejemplo 100.", "error");
      return;
    }
    setBusy(true);
    try {
      await api.setFund({ token, amountCents: cents });
      toast(`Fondo inicial fijado en ${fmtEUR(cents)}.`);
      refresh();
    } catch (error) {
      toast(errMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  const doMovement = async () => {
    const cents = parseMoneyToCents(moveAmount);
    if (cents == null || cents <= 0) {
      toast("Pon el importe del movimiento, por ejemplo 500.", "error");
      return;
    }
    setBusy(true);
    try {
      await api.cashMovement({
        token,
        kind: moveKind,
        amountCents: cents,
        note: moveNote.trim(),
      });
      toast(
        moveKind === "in"
          ? `Ingreso registrado: ${fmtEUR(cents)}.`
          : `Retirada registrada: ${fmtEUR(cents)}.`,
      );
      setMoveAmount("");
      setMoveNote("");
      refresh();
    } catch (error) {
      toast(errMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <section className="rounded-2xl bg-[var(--text)] p-5 text-[var(--bg)]">
        <p className="text-sm font-medium opacity-80">En caja ahora mismo</p>
        <p className="mt-1 text-4xl font-extrabold">{fmtEUR(state.enCajaCents)}</p>
        <div className="mt-3 grid grid-cols-3 gap-2 text-sm">
          <div>
            <p className="opacity-80">Fondo inicial</p>
            <p className="font-bold">{fmtEUR(state.business.cashFundCents)}</p>
          </div>
          <div>
            <p className="opacity-80">Efectivo hoy</p>
            <p className="font-bold">{fmtEUR(todayCash)}</p>
          </div>
          <div>
            <p className="opacity-80">Tarjeta hoy</p>
            <p className="font-bold">{fmtEUR(todayCard)}</p>
          </div>
        </div>
        <p className="mt-2 text-xs opacity-70">La tarjeta suma a las ventas, pero no al cajón.</p>
      </section>

      {ownerControls ? (
        <>
          <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <h2 className="mb-3 font-bold text-[var(--text)]">Movimiento de caja</h2>
            <div className="mb-3 grid grid-cols-2 gap-2" role="group" aria-label="Tipo de movimiento">
              <button
                type="button"
                aria-pressed={moveKind === "in"}
                onClick={() => setMoveKind("in")}
                className={`rounded-xl py-3 font-bold ${
                  moveKind === "in"
                    ? "bg-[var(--accent)] text-[var(--on-accent)]"
                    : "bg-[var(--surface-alt)] text-[var(--text)]"
                }`}
              >
                Ingreso
              </button>
              <button
                type="button"
                aria-pressed={moveKind === "out"}
                onClick={() => setMoveKind("out")}
                className={`rounded-xl py-3 font-bold ${
                  moveKind === "out"
                    ? "bg-[#f04438] text-white"
                    : "bg-[var(--surface-alt)] text-[var(--text)]"
                }`}
              >
                Retirada
              </button>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                aria-label="Importe del movimiento en euros"
                placeholder="Importe € (ej. 500)"
                inputMode="decimal"
                value={moveAmount}
                onChange={(e) => setMoveAmount(e.target.value)}
                className={inputCls}
              />
              <input
                maxLength={120}
                aria-label="Nota del movimiento"
                placeholder="Nota (ej. me lo llevo al banco)"
                value={moveNote}
                onChange={(e) => setMoveNote(e.target.value)}
                className={inputCls}
              />
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void doMovement()}
              className="mt-3 w-full rounded-2xl bg-[var(--text)] py-3 font-bold text-[var(--bg)] disabled:opacity-50"
            >
              Registrar {moveKind === "in" ? "ingreso" : "retirada"}
            </button>
          </section>

          <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <h2 className="mb-2 font-bold text-[var(--text)]">Fondo inicial</h2>
            <div className="flex gap-2">
              <input
                aria-label="Fondo inicial en euros"
                inputMode="decimal"
                value={fund}
                onChange={(e) => setFund(e.target.value)}
                className={inputCls}
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => void saveFund()}
                className="shrink-0 rounded-xl bg-[var(--accent)] px-4 font-bold text-[var(--on-accent)] disabled:opacity-50"
              >
                Fijar
              </button>
            </div>
          </section>
        </>
      ) : null}

      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h2 className="mb-2 font-bold text-[var(--text)]">Cierre de caja</h2>
        <p className="mb-3 text-sm text-[var(--dim)]">
          Cuenta el dinero del cajón y compáralo con lo que debe haber ({fmtEUR(state.enCajaCents)}
          ). Lo contado queda como fondo del día siguiente.
        </p>
        <div className="flex gap-2">
          <input
            aria-label="Dinero contado en el cajón en euros"
            placeholder="Contado €"
            inputMode="decimal"
            value={counted}
            onChange={(e) => setCounted(e.target.value)}
            className={inputCls}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => void doClose()}
            className="shrink-0 rounded-xl bg-[var(--accent)] px-4 font-bold text-[var(--on-accent)] disabled:opacity-50"
          >
            Cerrar caja
          </button>
        </div>
        {closeResult ? (
          <p role="status" className="mt-3 rounded-xl bg-[var(--surface-alt)] p-3 text-sm font-medium text-[var(--text)]">
            {closeResult}
          </p>
        ) : null}
      </section>

      {state.movements.length > 0 ? (
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <h2 className="mb-2 font-bold text-[var(--text)]">Movimientos recientes</h2>
          <ul className="divide-y divide-[var(--border)]">
            {state.movements.slice(0, 20).map((m) => (
              <li key={m.id} className="flex items-center gap-2 py-2 text-sm">
                <span className="flex-1">
                  <span className="block font-medium text-[var(--text)]">
                    {m.kind === "in"
                      ? "Ingreso"
                      : m.kind === "out"
                        ? "Retirada"
                        : m.kind === "fund"
                          ? "Fondo inicial"
                          : "Cierre de caja"}
                    {m.note && m.kind !== "fund" && m.kind !== "close" ? ` · ${m.note}` : ""}
                  </span>
                  <span className="block text-[var(--dim)]">
                    {new Date(m.createdAtMs).toLocaleString("es-ES", {
                      day: "2-digit",
                      month: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}{" "}
                    · {m.deviceName}
                    {m.kind === "close" && m.expectedCents != null
                      ? ` · esperado ${fmtEUR(m.expectedCents)}`
                      : ""}
                  </span>
                </span>
                <span
                  className={`font-bold ${m.kind === "out" ? "text-[var(--danger)]" : "text-[var(--text)]"}`}
                >
                  {m.kind === "out" ? "−" : ""}
                  {fmtEUR(m.amountCents)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
