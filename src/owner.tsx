import { useMemo, useRef, useState } from "react";
import readXlsxFile from "read-excel-file";
import {
  Download,
  FileSpreadsheet,
  Pencil,
  Plus,
  Smartphone, Upload
} from "lucide-react";
import { api } from "./api";
import {
  categoryIcon,
  centsToInput,
  ConfirmButton,
  errMessage,
  Field,
  fmtEUR,
  fmtSignedEUR,
  inputCls,
  Modal,
  parseMoneyToCents,
  saleNetCents,
  Stepper,
  useApp,
  type Product,
} from "./shared";


export function ResumenSection() {
  const { state } = useApp();
  const [mode, setMode] = useState<"bruto" | "neto">("bruto");
  const gross = state.todaySales.reduce((acc, s) => acc + saleNetCents(s), 0);
  const costOfSold = state.todaySales.reduce((acc, s) => {
    if (s.status === "voided") return acc;
    return (
      acc +
      s.items.reduce((a, i) => {
        const units = i.qty - i.returnedQty;
        const product = state.products.find((p) => p.id === i.productId);
        const cost = product?.costCents ?? Math.round(i.priceCents * 0.4);
        return a + cost * units;
      }, 0)
    );
  }, 0);
  const shown = mode === "bruto" ? gross : gross - costOfSold;
  const cash = state.todaySales
    .filter((s) => s.payment === "cash")
    .reduce((acc, s) => acc + saleNetCents(s), 0);
  const card = gross - cash;
  const byDevice = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of state.todaySales) {
      map.set(s.deviceName, (map.get(s.deviceName) ?? 0) + saleNetCents(s));
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [state.todaySales]);
  const low = state.products.filter((p) => p.stock <= p.lowStock);

  return (
    <div className="space-y-4">
      <section className="rounded-2xl bg-[var(--text)] p-5 text-[var(--bg)]">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-sm font-medium opacity-80">Ventas totales de hoy</p>
            <p className="mt-1 text-5xl font-extrabold">{fmtEUR(shown)}</p>
            <p className="mt-1 text-sm opacity-80">
              {mode === "bruto"
                ? "Todo lo vendido hoy, descontando devoluciones."
                : "Restando el coste de lo vendido (aprox. donde no hay coste)."}
            </p>
          </div>
          <div className="flex shrink-0 rounded-full bg-white/15 p-1" role="group" aria-label="Bruto o neto">
            {(["bruto", "neto"] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                onClick={() => setMode(m)}
                className={`rounded-full px-3 py-1.5 text-sm font-bold capitalize ${
                  mode === m ? "bg-[var(--bg)] text-[var(--text)]" : "text-[var(--bg)]"
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2 text-sm">
          <div>
            <p className="opacity-80">Efectivo</p>
            <p className="text-lg font-bold">{fmtEUR(cash)}</p>
          </div>
          <div>
            <p className="opacity-80">Tarjeta</p>
            <p className="text-lg font-bold">{fmtEUR(card)}</p>
          </div>
          <div>
            <p className="opacity-80">Ventas</p>
            <p className="text-lg font-bold">
              {state.todaySales.filter((s) => s.status === "ok").length}
            </p>
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <p className="text-sm font-medium text-[var(--dim)]">En caja ahora mismo</p>
        <p className="mt-1 text-3xl font-extrabold text-[var(--text)]">
          {fmtEUR(state.enCajaCents)}
        </p>
        <p className="mt-1 text-sm text-[var(--dim)]">
          Fondo inicial {fmtEUR(state.business.cashFundCents)} + efectivo cobrado − retiradas. La
          tarjeta no suma al cajón.
        </p>
      </section>

      {byDevice.length > 0 ? (
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <h2 className="mb-2 font-bold text-[var(--text)]">Ventas de hoy por caja</h2>
          <ul className="divide-y divide-[var(--border)]">
            {byDevice.map(([name, total]) => (
              <li key={name} className="flex justify-between py-2">
                <span className="text-[var(--text)]">{name}</span>
                <span className="font-bold text-[var(--text)]">{fmtEUR(total)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {low.length > 0 ? (
        <section className="rounded-2xl border border-[var(--warn)] bg-[var(--warn-bg)] p-4">
          <h2 className="mb-2 font-bold text-[var(--warn)]">Stock bajo ({low.length})</h2>
          <ul className="text-sm text-[var(--text)]">
            {low.slice(0, 10).map((p) => (
              <li key={p.id} className="flex justify-between py-0.5">
                <span>{p.name}</span>
                <span className="font-semibold">{p.stock} uds.</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

export function GestionSection() {
  const { state, token, toast, refresh } = useApp();
  const [name, setName] = useState(state.business.name);
  const [vat, setVat] = useState(String(state.business.vatRate));
  const [newPin, setNewPin] = useState("");
  const [newCode, setNewCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null);

  const tpvLinked = state.devices.filter((d) => d.role === "tpv");
  const ownerLinked = state.devices.filter((d) => d.role === "owner");

  const run = async (fn: () => Promise<unknown>, success: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      toast(success);
      refresh();
    } catch (error) {
      toast(errMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  const deviceList = (role: "owner" | "tpv") => {
    const list = role === "owner" ? ownerLinked : tpvLinked;
    const slots = role === "owner" ? state.business.ownerSlots : state.business.tpvSlots;
    return (
      <div>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="font-semibold text-[var(--text)]">
            {role === "owner" ? "Dueños" : "TPV"}: {list.length} de {slots} enlazados
            {slots - list.length > 0
              ? ` · ${slots - list.length} hueco${slots - list.length > 1 ? "s" : ""} libre${slots - list.length > 1 ? "s" : ""}`
              : " · sin huecos libres"}
          </h3>
        </div>
        <Stepper
          label={role === "owner" ? "Huecos de dueño" : "Huecos de TPV"}
          value={slots}
          onChange={(v) =>
            void run(
              () =>
                api.updateBusiness(
                  role === "owner" ? { token, ownerSlots: v } : { token, tpvSlots: v },
                ),
              role === "owner"
                ? `Huecos de dueño: ${v}.`
                : `Huecos de TPV: ${v}.`,
            )
          }
        />
        <ul className="mt-3 space-y-2">
          {list.map((d) => (
            <li
              key={d.id}
              className="flex items-center gap-2 rounded-xl border border-[var(--border)] px-3 py-2"
            >
              <Smartphone size={18} className="shrink-0 text-[var(--dim)]" />
              <span className="flex-1">
                <span className="block font-medium text-[var(--text)]">
                  {d.name}
                  {d.id === state.me.id ? " (este aparato)" : ""}
                </span>
                <span className="block text-xs text-[var(--dim)]">
                  Enlazado el{" "}
                  {new Date(d.createdAtMs).toLocaleDateString("es-ES")} · última vez{" "}
                  {new Date(d.lastSeenAtMs).toLocaleString("es-ES", {
                    day: "2-digit",
                    month: "2-digit",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </span>
              <button
                type="button"
                aria-label={`Renombrar ${d.name}`}
                onClick={() => setRenaming({ id: d.id, name: d.name })}
                className="rounded-lg bg-[var(--surface-alt)] p-2 text-[var(--text)]"
              >
                <Pencil size={15} />
              </button>
              {d.id !== state.me.id ? (
                <ConfirmButton
                  label="Liberar"
                  confirmLabel="¿Liberar?"
                  onConfirm={() =>
                    void run(
                      () => api.unlinkDevice({ token, deviceId: d.id }),
                      `${d.name} liberado. Su hueco queda libre.`,
                    )
                  }
                />
              ) : null}
            </li>
          ))}
          {list.length === 0 ? (
            <li className="text-sm text-[var(--dim)]">
              Ningún aparato enlazado todavía. Abre esta misma dirección en el aparato y elige su
              rol con su código.
            </li>
          ) : null}
        </ul>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h2 className="mb-3 font-bold text-[var(--text)]">Tu negocio</h2>
        <div className="space-y-3">
          <Field label="Nombre del negocio">
            <input
              maxLength={80} required
              aria-label="Nombre del negocio"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={inputCls}
            />
          </Field>
          <Field label="IVA de tus precios (%)">
            <input
              aria-label="IVA en porcentaje"
              inputMode="numeric"
              value={vat}
              onChange={(e) => setVat(e.target.value.replace(/[^\d]/g, ""))}
              className={inputCls}
            />
          </Field>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (!name.trim()) {
                toast("El negocio necesita un nombre.", "error");
                return;
              }
              void run(
                () =>
                  api.updateBusiness({
                    token,
                    name: name.trim(),
                    vatRate: Math.min(100, Number(vat) || 0),
                  }),
                "Negocio actualizado.",
              );
            }}
            className="w-full rounded-2xl bg-[var(--accent)] py-3 font-bold text-[var(--on-accent)] disabled:opacity-50"
          >
            Guardar negocio
          </button>
        </div>
      </section>

      <section className="space-y-5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <div>
          <h2 className="font-bold text-[var(--text)]">Dispositivos</h2>
          <p className="mt-1 text-sm text-[var(--dim)]">
            Tú decides cuántos TPV y cuántos dueños puede tener tu negocio. Para enlazar un aparato
            nuevo, abre esta misma dirección en él, elige Dueño o TPV y pon su código.
          </p>
        </div>
        {deviceList("tpv")}
        <hr className="border-[var(--border)]" />
        {deviceList("owner")}
      </section>

      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h2 className="mb-1 font-bold text-[var(--text)]">Códigos de acceso</h2>
        <p className="mb-3 text-sm text-[var(--dim)]">
          Deja en blanco el que no quieras cambiar. Los dos tienen que ser de 6 dígitos y
          distintos.
        </p>
        <div className="space-y-3">
          <Field label="Nuevo PIN de dueño (6 dígitos)">
            <input
              aria-label="Nuevo PIN de dueño"
              inputMode="numeric"
              autoComplete="off"
              placeholder="••••••"
              value={newPin}
              onChange={(e) => setNewPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
              className={inputCls}
            />
          </Field>
          <Field label="Nuevo código de TPV (6 dígitos)">
            <input
              aria-label="Nuevo código de TPV"
              inputMode="numeric"
              autoComplete="off"
              placeholder="••••••"
              value={newCode}
              onChange={(e) => setNewCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              className={inputCls}
            />
          </Field>
          <button
            type="button"
            disabled={busy || (newPin.length === 0 && newCode.length === 0)}
            onClick={() => {
              if ((newPin && newPin.length !== 6) || (newCode && newCode.length !== 6)) {
                toast("Los códigos tienen que tener exactamente 6 dígitos.", "error");
                return;
              }
              void run(
                () =>
                  api.changeCodes({
                    token,
                    ...(newPin ? { ownerPin: newPin } : {}),
                    ...(newCode ? { tpvCode: newCode } : {}),
                  }),
                "Códigos actualizados. Apúntalos en un sitio seguro.",
              ).then(() => {
                setNewPin("");
                setNewCode("");
              });
            }}
            className="w-full rounded-2xl bg-[var(--text)] py-3 font-bold text-[var(--bg)] disabled:opacity-50"
          >
            Cambiar códigos
          </button>
        </div>
      </section>

      {renaming ? (
        <Modal title="Renombrar aparato" onClose={() => setRenaming(null)}>
          <Field label="Nombre (ej. Interior, Terraza, Barra)">
            <input
              maxLength={60} required
              aria-label="Nombre del aparato"
              value={renaming.name}
              onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
              className={inputCls}
            />
          </Field>
          <button
            type="button"
            disabled={busy || !renaming.name.trim()}
            onClick={() =>
              void run(
                () =>
                  api.renameDevice({ token, deviceId: renaming.id, name: renaming.name.trim() }),
                "Aparato renombrado.",
              ).then(() => setRenaming(null))
            }
            className="mt-4 w-full rounded-2xl bg-[var(--accent)] py-3 font-bold text-[var(--on-accent)] disabled:opacity-50"
          >
            Guardar nombre
          </button>
        </Modal>
      ) : null}
    </div>
  );
}

interface ProductDraft {
  id: number | null;
  name: string;
  category: string;
  price: string;
  cost: string;
  stock: string;
  lowStock: string;
}

const emptyDraft: ProductDraft = {
  id: null,
  name: "",
  category: "",
  price: "",
  cost: "",
  stock: "0",
  lowStock: "5",
};

interface ImportRow {
  name: string;
  category: string;
  priceCents: number;
  costCents: number | null;
  stock: number;
  lowStock: number;
}

function cellMoney(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.round(value * 100);
  if (typeof value === "string") return parseMoneyToCents(value);
  return null;
}

function cellInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.round(value);
  if (typeof value === "string") {
    const n = Number(value.replace(",", "."));
    return Number.isFinite(n) ? Math.round(n) : null;
  }
  return null;
}


function parseCsv(text: string): unknown[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const firstLine = clean.split(/\r?\n/)[0] ?? "";
  const delimiter = firstLine.split(";").length >= firstLine.split(",").length ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i] ?? "";
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && clean[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  return rows;
}

function parseSheetRows(rows: unknown[][]): ImportRow[] {
  if (rows.length === 0) return [];
  const header = (rows[0] ?? []).map((c) => String(c ?? "").toLowerCase().trim());
  const find = (keys: string[]) =>
    header.findIndex((h) => keys.some((k) => h.includes(k)));
  const colName = find(["nombre", "producto", "artículo", "articulo", "descripción", "descripcion"]);
  const hasHeader = colName >= 0;
  const cols = hasHeader
    ? {
        name: colName,
        category: find(["categor", "familia", "grupo", "sección", "seccion"]),
        price: find(["precio", "pvp", "importe"]),
        cost: find(["coste", "costo", "compra"]),
        stock: find(["stock", "existencia", "unidades", "cantidad"]),
        low: find(["aviso", "mínimo", "minimo", "alerta"]),
      }
    : { name: 0, category: 1, price: 2, cost: -1, stock: 3, low: -1 };
  const dataRows = hasHeader ? rows.slice(1) : rows;
  const out: ImportRow[] = [];
  for (const row of dataRows) {
    const name = String(row[cols.name] ?? "").trim();
    if (!name) continue;
    const category =
      cols.category >= 0 ? String(row[cols.category] ?? "").trim() || "General" : "General";
    out.push({
      name,
      category,
      priceCents: (cols.price >= 0 ? cellMoney(row[cols.price]) : null) ?? 0,
      costCents: cols.cost >= 0 ? cellMoney(row[cols.cost]) : null,
      stock: (cols.stock >= 0 ? cellInt(row[cols.stock]) : null) ?? 0,
      lowStock: (cols.low >= 0 ? cellInt(row[cols.low]) : null) ?? 5,
    });
  }
  return out;
}

export function ProductosSection() {
  const { state, token, toast, refresh } = useApp();
  const [draft, setDraft] = useState<ProductDraft | null>(null);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [importRows, setImportRows] = useState<ImportRow[] | null>(null);
  const [importMode, setImportMode] = useState<"merge" | "replace">("merge");
  const fileRef = useRef<HTMLInputElement>(null);

  const categories = useMemo(
    () => [...new Set(state.products.map((p) => p.category))],
    [state.products],
  );
  const visible = state.products.filter(
    (p) =>
      !search.trim() ||
      p.name.toLowerCase().includes(search.trim().toLowerCase()) ||
      p.category.toLowerCase().includes(search.trim().toLowerCase()),
  );

  const saveDraft = async () => {
    if (!draft || busy) return;
    const price = parseMoneyToCents(draft.price);
    if (!draft.name.trim()) return toast("El producto necesita un nombre.", "error");
    if (price == null || price < 0)
      return toast("Pon el precio, por ejemplo 2,50.", "error");
    const cost = draft.cost.trim() ? parseMoneyToCents(draft.cost) : null;
    if (draft.cost.trim() && (cost == null || cost < 0))
      return toast("El coste no se entiende; ponlo como 0,80 o déjalo vacío.", "error");
    setBusy(true);
    try {
      const result = await api.upsertProduct({
        token,
        id: draft.id,
        name: draft.name.trim(),
        category: draft.category.trim() || "General",
        priceCents: price,
        costCents: cost,
        stock: Number(draft.stock) || 0,
        lowStock: Number(draft.lowStock) || 0,
      });
      toast(
        result.created
          ? `Producto añadido: ${draft.name.trim()}.`
          : `Producto guardado: ${draft.name.trim()} (sin duplicar).`,
      );
      setDraft(null);
      refresh();
    } catch (error) {
      toast(errMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  const onFile = async (file: File) => {
    try {
      if (file.name.toLowerCase().endsWith(".json")) {
        const parsed = JSON.parse(await file.text()) as { products?: ImportRow[] };
        if (!Array.isArray(parsed.products) || parsed.products.length === 0)
          throw new Error("Esa copia no contiene productos.");
        setImportRows(parsed.products);
        setImportMode("replace");
        return;
      }
      let rows: unknown[][];
      if (file.name.toLowerCase().endsWith(".csv")) {
        rows = parseCsv(await file.text());
      } else {
        rows = (await readXlsxFile(file)) as unknown[][];
      }
      const parsed = parseSheetRows(rows);
      if (parsed.length === 0)
        throw new Error(
          "No se han encontrado productos. La primera fila debería llevar títulos como Nombre, Categoría, Precio, Stock.",
        );
      setImportRows(parsed);
      setImportMode("merge");
    } catch (error) {
      toast(errMessage(error), "error");
    }
  };

  const confirmImport = async () => {
    if (!importRows || busy) return;
    setBusy(true);
    try {
      const result = await api.importProducts({ token, mode: importMode, items: importRows });
      toast(
        `Importación hecha: ${result.created} productos nuevos y ${result.updated} actualizados, sin duplicar.`,
      );
      setImportRows(null);
      refresh();
    } catch (error) {
      toast(errMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  const exportBackup = () => {
    const data = {
      negocio: state.business.name,
      fecha: new Date().toISOString(),
      products: state.products.map((p) => ({
        name: p.name,
        category: p.category,
        priceCents: p.priceCents,
        costCents: p.costCents,
        stock: p.stock,
        lowStock: p.lowStock,
      })),
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `copia-catalogo-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast("Copia del catálogo descargada. Puedes restaurarla importándola aquí.");
  };

  const importCategories = importRows
    ? [...new Set(importRows.map((r) => r.category))]
    : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setDraft({ ...emptyDraft })}
          className="flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2.5 font-bold text-[var(--on-accent)]"
        >
          <Plus size={17} /> Añadir producto
        </button>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 font-semibold text-[var(--text)]"
        >
          <FileSpreadsheet size={17} /> Importar Excel/CSV
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".xlsx,.csv,.json"
          aria-label="Archivo Excel, CSV o copia del catálogo"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void onFile(file);
            e.target.value = "";
          }}
        />
        <button
          type="button"
          onClick={exportBackup}
          disabled={state.products.length === 0}
          className="flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 font-semibold text-[var(--text)] disabled:opacity-40"
        >
          <Download size={17} /> Copia del catálogo
        </button>
      </div>

      <input
        aria-label="Buscar en el catálogo"
        placeholder="Buscar producto o categoría…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className={inputCls}
      />

      {categories.map((category) => {
        const items = visible.filter((p) => p.category === category);
        if (items.length === 0) return null;
        const Icon = categoryIcon(category);
        return (
          <section key={category}>
            <h2 className="mb-2 flex items-center gap-2 font-bold text-[var(--text)]">
              <Icon size={18} /> {category}
              <span className="text-sm font-medium text-[var(--dim)]">({items.length})</span>
            </h2>
            <ul className="divide-y divide-[var(--border)] rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
              {items.map((p) => (
                <li key={p.id} className="flex items-center gap-2 px-4 py-3">
                  <span className="flex-1">
                    <span className="block font-medium text-[var(--text)]">{p.name}</span>
                    <span className="block text-sm text-[var(--dim)]">
                      {fmtEUR(p.priceCents)}
                      {p.costCents != null
                        ? ` · coste ${fmtEUR(p.costCents)} · margen ${fmtSignedEUR(p.priceCents - p.costCents)}/ud.`
                        : " · sin coste"}
                      {" · "}
                      <span className={p.stock <= p.lowStock ? "font-semibold text-[var(--warn)]" : ""}>
                        {p.stock} uds.
                      </span>
                    </span>
                  </span>
                  <button
                    type="button"
                    aria-label={`Editar ${p.name}`}
                    onClick={() =>
                      setDraft({
                        id: p.id,
                        name: p.name,
                        category: p.category,
                        price: centsToInput(p.priceCents),
                        cost: centsToInput(p.costCents),
                        stock: String(p.stock),
                        lowStock: String(p.lowStock),
                      })
                    }
                    className="rounded-lg bg-[var(--surface-alt)] p-2 text-[var(--text)]"
                  >
                    <Pencil size={15} />
                  </button>
                  <ConfirmButton
                    label="Quitar"
                    confirmLabel="¿Quitar?"
                    onConfirm={() => {
                      void (async () => {
                        try {
                          await api.deleteProduct({ token, id: p.id });
                          toast(`${p.name} retirado del catálogo.`);
                          refresh();
                        } catch (error) {
                          toast(errMessage(error), "error");
                        }
                      })();
                    }}
                  />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {state.products.length === 0 ? (
        <div className="rounded-2xl bg-[var(--surface)] p-6 text-center text-[var(--dim)]">
          <Upload className="mx-auto mb-2" size={24} />
          <p className="font-semibold text-[var(--text)]">Sube tu stock para empezar</p>
          <p className="mt-1 text-sm">
            Importa tu Excel con columnas Nombre, Categoría, Precio, Coste y Stock, o añade
            productos a mano uno a uno.
          </p>
        </div>
      ) : null}

      {draft ? (
        <Modal
          title={draft.id != null ? "Editar producto" : "Añadir producto"}
          onClose={() => setDraft(null)}
        >
          <div className="space-y-3">
            <Field label="Nombre">
              <input
                maxLength={120} required
                aria-label="Nombre del producto"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                className={inputCls}
                placeholder="Ej. Caña"
              />
            </Field>
            <Field label="Categoría">
              <input
                maxLength={60} required
                aria-label="Categoría del producto"
                value={draft.category}
                onChange={(e) => setDraft({ ...draft, category: e.target.value })}
                className={inputCls}
                placeholder="Ej. Cervezas"
                list="categorias-existentes"
              />
              <datalist id="categorias-existentes">
                {categories.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Precio (€)">
                <input
                  aria-label="Precio en euros"
                  inputMode="decimal"
                  value={draft.price}
                  onChange={(e) => setDraft({ ...draft, price: e.target.value })}
                  className={inputCls}
                  placeholder="2,50"
                />
              </Field>
              <Field label="Coste (€, opcional)">
                <input
                  aria-label="Coste en euros"
                  inputMode="decimal"
                  value={draft.cost}
                  onChange={(e) => setDraft({ ...draft, cost: e.target.value })}
                  className={inputCls}
                  placeholder="0,80"
                />
              </Field>
              <Field label="Stock inicial (uds.)">
                <input
                  min={-99999} max={999999} required
                  aria-label="Stock en unidades"
                  inputMode="numeric"
                  value={draft.stock}
                  onChange={(e) =>
                    setDraft({ ...draft, stock: e.target.value.replace(/[^\d-]/g, "") })
                  }
                  className={inputCls}
                />
              </Field>
              <Field label="Aviso de stock bajo (uds.)">
                <input
                  min={0} max={99999} required
                  aria-label="Aviso de stock bajo en unidades"
                  inputMode="numeric"
                  value={draft.lowStock}
                  onChange={(e) =>
                    setDraft({ ...draft, lowStock: e.target.value.replace(/\D/g, "") })
                  }
                  className={inputCls}
                />
              </Field>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void saveDraft()}
              className="w-full rounded-2xl bg-[var(--accent)] py-3.5 font-bold text-[var(--on-accent)] disabled:opacity-50"
            >
              Guardar producto
            </button>
          </div>
        </Modal>
      ) : null}

      {importRows ? (
        <Modal title="Vista previa de la importación" onClose={() => setImportRows(null)}>
          <p className="mb-2 text-sm text-[var(--dim)]">
            {importRows.length} productos en {importCategories.length} categorías (
            {importCategories.join(", ")}). Los que ya existan con el mismo nombre y categoría se
            actualizan, sin duplicar.
          </p>
          <div className="mb-3 grid grid-cols-2 gap-2" role="group" aria-label="Modo de importación">
            <button
              type="button"
              aria-pressed={importMode === "merge"}
              onClick={() => setImportMode("merge")}
              className={`rounded-xl px-3 py-2.5 text-sm font-bold ${
                importMode === "merge"
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "bg-[var(--surface-alt)] text-[var(--text)]"
              }`}
            >
              Añadir y actualizar
            </button>
            <button
              type="button"
              aria-pressed={importMode === "replace"}
              onClick={() => setImportMode("replace")}
              className={`rounded-xl px-3 py-2.5 text-sm font-bold ${
                importMode === "replace"
                  ? "bg-[var(--danger)] text-white"
                  : "bg-[var(--surface-alt)] text-[var(--text)]"
              }`}
            >
              Sustituir catálogo
            </button>
          </div>
          <div className="max-h-64 overflow-y-auto rounded-xl border border-[var(--border)]">
            <table className="w-full text-left text-sm">
              <thead className="bg-[var(--surface-alt)] text-[var(--text)]">
                <tr>
                  <th className="px-3 py-2">Producto</th>
                  <th className="px-3 py-2">Categoría</th>
                  <th className="px-3 py-2 text-right">Precio</th>
                  <th className="px-3 py-2 text-right">Stock</th>
                </tr>
              </thead>
              <tbody className="text-[var(--text)]">
                {importRows.slice(0, 50).map((r, i) => (
                  <tr key={`${r.name}-${i}`} className="border-t border-[var(--border)]">
                    <td className="px-3 py-1.5">{r.name}</td>
                    <td className="px-3 py-1.5">{r.category}</td>
                    <td className="px-3 py-1.5 text-right">{fmtEUR(r.priceCents)}</td>
                    <td className="px-3 py-1.5 text-right">{r.stock}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {importRows.length > 50 ? (
              <p className="px-3 py-2 text-xs text-[var(--dim)]">
                …y {importRows.length - 50} productos más.
              </p>
            ) : null}
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void confirmImport()}
            className="mt-4 w-full rounded-2xl bg-[var(--accent)] py-3.5 font-bold text-[var(--on-accent)] disabled:opacity-50"
          >
            Importar {importRows.length} productos
          </button>
        </Modal>
      ) : null}
    </div>
  );
}

export function MesasGestionSection() {
  const { state, token, toast, refresh } = useApp();
  const [bulkCount, setBulkCount] = useState("6");
  const [bulkPrefix, setBulkPrefix] = useState("Mesa");
  const [singleName, setSingleName] = useState("");
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>, success: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      toast(success);
      refresh();
    } catch (error) {
      toast(errMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  const addBulk = () => {
    const count = Number(bulkCount);
    if (!Number.isInteger(count) || count < 1 || count > 200) {
      toast("Pon cuántas mesas quieres crear, entre 1 y 200.", "error");
      return;
    }
    const start = state.tables.length + 1;
    const names = Array.from({ length: count }, (_, i) => `${bulkPrefix.trim() || "Mesa"} ${start + i}`);
    void run(() => api.addTables({ token, names }), `${count} mesas creadas.`);
  };

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h2 className="mb-1 font-bold text-[var(--text)]">Mesas (opcionales)</h2>
        <p className="mb-3 text-sm text-[var(--dim)]">
          Solo tú gestionas las mesas. El camarero abre la cuenta, añade consumiciones y cobra al
          final.
        </p>
        <div className="grid gap-2 sm:grid-cols-3">
          <input
            aria-label="Prefijo de las mesas"
            value={bulkPrefix}
            onChange={(e) => setBulkPrefix(e.target.value)}
            className={inputCls}
            placeholder="Mesa"
          />
          <input
            aria-label="Cuántas mesas crear de golpe"
            inputMode="numeric"
            value={bulkCount}
            onChange={(e) => setBulkCount(e.target.value.replace(/\D/g, ""))}
            className={inputCls}
            placeholder="Cuántas"
          />
          <button
            type="button"
            disabled={busy}
            onClick={addBulk}
            className="rounded-xl bg-[var(--accent)] px-4 font-bold text-[var(--on-accent)] disabled:opacity-50"
          >
            Crear de golpe
          </button>
        </div>
        <div className="mt-2 flex gap-2">
          <input
            aria-label="Nombre de la mesa nueva"
            value={singleName}
            onChange={(e) => setSingleName(e.target.value)}
            className={inputCls}
            placeholder="O una a una: ej. Terraza 1"
          />
          <button
            type="button"
            disabled={busy || !singleName.trim()}
            onClick={() =>
              void run(
                () => api.addTables({ token, names: [singleName.trim()] }),
                `Mesa «${singleName.trim()}» creada.`,
              ).then(() => setSingleName(""))
            }
            className="shrink-0 rounded-xl bg-[var(--text)] px-4 font-bold text-[var(--bg)] disabled:opacity-50"
          >
            Añadir
          </button>
        </div>
      </section>

      {state.tables.length > 0 ? (
        <ul className="divide-y divide-[var(--border)] rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
          {state.tables.map((table) => {
            const total = table.items.reduce((acc, i) => acc + i.priceCents * i.qty, 0);
            return (
              <li key={table.id} className="flex flex-wrap items-center gap-2 px-4 py-3">
                <span className="min-w-32 flex-1">
                  <span className="block font-medium text-[var(--text)]">{table.name}</span>
                  <span className="block text-sm text-[var(--dim)]">
                    {table.outOfService
                      ? "Fuera de servicio"
                      : table.items.length > 0
                        ? `Cuenta abierta · ${fmtEUR(total)}`
                        : "Libre"}
                  </span>
                </span>
                <button
                  type="button"
                  aria-label={`Renombrar ${table.name}`}
                  onClick={() => setRenaming({ id: table.id, name: table.name })}
                  className="rounded-lg bg-[var(--surface-alt)] p-2 text-[var(--text)]"
                >
                  <Pencil size={15} />
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void run(
                      () =>
                        api.updateTable({
                          token,
                          id: table.id,
                          outOfService: !table.outOfService,
                        }),
                      table.outOfService
                        ? `${table.name} vuelve a estar en servicio.`
                        : `${table.name} guardada fuera de servicio.`,
                    )
                  }
                  className="rounded-xl bg-[var(--surface-alt)] px-3 py-2 text-sm font-semibold text-[var(--text)]"
                >
                  {table.outOfService ? "Poner en servicio" : "Fuera de servicio"}
                </button>
                <ConfirmButton
                  label="Eliminar"
                  confirmLabel={
                    table.items.length > 0 ? "¿Eliminar con su cuenta?" : "¿Eliminar mesa?"
                  }
                  onConfirm={() =>
                    void run(
                      () => api.deleteTable({ token, id: table.id }),
                      `${table.name} eliminada.`,
                    )
                  }
                />
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="rounded-2xl bg-[var(--surface)] p-6 text-center text-sm text-[var(--dim)]">
          Sin mesas, el TPV funciona cobrando directamente. Crea mesas solo si tu negocio las usa.
        </p>
      )}

      {renaming ? (
        <Modal title="Renombrar mesa" onClose={() => setRenaming(null)}>
          <Field label="Nombre de la mesa">
            <input
              maxLength={40} required
              aria-label="Nombre de la mesa"
              value={renaming.name}
              onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
              className={inputCls}
            />
          </Field>
          <button
            type="button"
            disabled={busy || !renaming.name.trim()}
            onClick={() =>
              void run(
                () => api.updateTable({ token, id: renaming.id, name: renaming.name.trim() }),
                "Mesa renombrada.",
              ).then(() => setRenaming(null))
            }
            className="mt-4 w-full rounded-2xl bg-[var(--accent)] py-3 font-bold text-[var(--on-accent)] disabled:opacity-50"
          >
            Guardar nombre
          </button>
        </Modal>
      ) : null}
    </div>
  );
}

export function productMarginCents(p: Product): { margin: number; approx: boolean } {
  if (p.costCents != null) return { margin: p.priceCents - p.costCents, approx: false };
  return { margin: p.priceCents - Math.round(p.priceCents * 0.4), approx: true };
}
