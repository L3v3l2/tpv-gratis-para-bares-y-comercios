import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronUp, Download, Pencil, Plus } from "lucide-react";
import { api, type ApiResponse } from "./api";

import {
  centsToInput,
  ConfirmButton,
  dayStartMs,
  errMessage,
  Field,
  fmtEUR,
  fmtSignedEUR,
  inputCls,
  Modal,
  monthKeyOf,
  parseMoneyToCents,
  saleNetCents,
  useApp,
  type Sale,
} from "./shared";
import { productMarginCents } from "./owner";

type RangeSales = ApiResponse<typeof api, "getSalesRange">["sales"];

function useRangeSales(fromMs: number, toMs: number) {
  const { token } = useApp();
  return useQuery({
    queryKey: ["sales-range", fromMs, toMs],
    queryFn: () => api.getSalesRange({ token, fromMs, toMs }),
    staleTime: 15000,
  });
}

function endOfDayMs(date: Date): number {
  const d = new Date(date);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

function presetRange(preset: string): { fromMs: number; toMs: number; label: string } {
  const now = new Date();
  if (preset === "hoy") {
    return { fromMs: dayStartMs(now), toMs: endOfDayMs(now), label: "Hoy" };
  }
  if (preset === "semana") {
    const from = new Date(now);
    from.setDate(from.getDate() - 6);
    return { fromMs: dayStartMs(from), toMs: endOfDayMs(now), label: "Últimos 7 días" };
  }
  if (preset === "mes") {
    const from = new Date(now.getFullYear(), now.getMonth(), 1);
    const to = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    return {
      fromMs: dayStartMs(from),
      toMs: endOfDayMs(to),
      label: now.toLocaleDateString("es-ES", { month: "long", year: "numeric" }),
    };
  }
  if (preset === "trimestre") {
    const q = Math.floor(now.getMonth() / 3);
    const from = new Date(now.getFullYear(), q * 3, 1);
    const to = new Date(now.getFullYear(), q * 3 + 3, 0);
    return {
      fromMs: dayStartMs(from),
      toMs: endOfDayMs(to),
      label: `Trimestre ${q + 1} de ${now.getFullYear()}`,
    };
  }
  return { fromMs: dayStartMs(now), toMs: endOfDayMs(now), label: "Hoy" };
}

function summarize(sales: RangeSales, vatRate: number) {
  const ok = sales.filter((s) => s.status === "ok");
  const gross = ok.reduce((acc, s) => acc + saleNetCents(s as Sale), 0);
  const cash = ok
    .filter((s) => s.payment === "cash")
    .reduce((acc, s) => acc + saleNetCents(s as Sale), 0);
  const returns = ok.reduce(
    (acc, s) => acc + s.items.reduce((a, i) => a + i.returnedQty * i.priceCents, 0),
    0,
  );
  const base = Math.round(gross / (1 + vatRate / 100));
  const byCategory = new Map<string, number>();
  const byDevice = new Map<string, number>();
  for (const s of ok) {
    byDevice.set(s.deviceName, (byDevice.get(s.deviceName) ?? 0) + saleNetCents(s as Sale));
    for (const i of s.items) {
      const units = i.qty - i.returnedQty;
      byCategory.set(i.category, (byCategory.get(i.category) ?? 0) + units * i.priceCents);
    }
  }
  return {
    gross,
    cash,
    card: gross - cash,
    count: ok.length,
    voided: sales.length - ok.length,
    returns,
    base,
    vat: gross - base,
    byCategory: [...byCategory.entries()].sort((a, b) => b[1] - a[1]),
    byDevice: [...byDevice.entries()].sort((a, b) => b[1] - a[1]),
  };
}

function downloadFile(name: string, content: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function SummaryBlock({
  title,
  fromMs,
  toMs,
}: {
  title: string;
  fromMs: number;
  toMs: number;
}) {
  const { state, toast } = useApp();
  const query = useRangeSales(fromMs, toMs);
  if (query.isPending)
    return <p className="py-6 text-center text-sm text-[var(--dim)]">Cargando ventas…</p>;
  if (query.error)
    return (
      <p className="py-6 text-center text-sm text-[var(--danger)]">{errMessage(query.error)}</p>
    );
  const sales = query.data.sales;
  const s = summarize(sales, state.business.vatRate);

  const downloadCsv = () => {
    const lines = ["Fecha;Hora;Caja;Mesa;Pago;Producto;Categoría;Unidades;Devueltas;Precio;Importe;Estado"];
    for (const sale of sales) {
      const d = new Date(sale.createdAtMs);
      for (const item of sale.items) {
        lines.push(
          [
            d.toLocaleDateString("es-ES"),
            d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" }),
            sale.deviceName,
            sale.tableName ?? "",
            sale.payment === "cash" ? "Efectivo" : "Tarjeta",
            item.name,
            item.category,
            String(item.qty),
            String(item.returnedQty),
            (item.priceCents / 100).toFixed(2).replace(".", ","),
            (((item.qty - item.returnedQty) * item.priceCents) / 100)
              .toFixed(2)
              .replace(".", ","),
            sale.status === "ok" ? "OK" : "Anulada",
          ].join(";"),
        );
      }
    }
    downloadFile(
      `ventas-${new Date(fromMs).toISOString().slice(0, 10)}.csv`,
      "﻿" + lines.join("\n"),
      "text/csv;charset=utf-8",
    );
    toast("CSV de ventas descargado.");
  };

  const rows: [string, string][] = [
    ["Ventas totales (con IVA)", fmtEUR(s.gross)],
    ["Base imponible", fmtEUR(s.base)],
    [`IVA (${state.business.vatRate} %)`, fmtEUR(s.vat)],
    ["Efectivo", fmtEUR(s.cash)],
    ["Tarjeta", fmtEUR(s.card)],
    ["Número de ventas", String(s.count)],
    ["Devoluciones", fmtEUR(s.returns)],
    ["Ventas anuladas", String(s.voided)],
  ];

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h2 className="mb-1 font-bold text-[var(--text)]">{title}</h2>
        <p className="mb-3 text-sm text-[var(--dim)]">
          {new Date(fromMs).toLocaleDateString("es-ES")} —{" "}
          {new Date(toMs).toLocaleDateString("es-ES")} · {state.business.name}
        </p>
        <dl className="divide-y divide-[var(--border)]">
          {rows.map(([label, value], i) => (
            <div key={label} className="flex justify-between py-2">
              <dt className={i === 0 ? "font-bold text-[var(--text)]" : "text-[var(--dim)]"}>
                {label}
              </dt>
              <dd className={i === 0 ? "text-xl font-extrabold text-[var(--text)]" : "font-semibold text-[var(--text)]"}>
                {value}
              </dd>
            </div>
          ))}
        </dl>
        <button
          type="button"
          onClick={downloadCsv}
          className="mt-3 flex items-center gap-1.5 rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-semibold text-[var(--text)]"
        >
          <Download size={16} /> Descargar ventas en CSV
        </button>
      </section>
      {s.byCategory.length > 0 ? (
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <h3 className="mb-2 font-bold text-[var(--text)]">Por categoría</h3>
          <ul className="divide-y divide-[var(--border)]">
            {s.byCategory.map(([name, total]) => (
              <li key={name} className="flex justify-between py-1.5">
                <span className="text-[var(--text)]">{name}</span>
                <span className="font-semibold text-[var(--text)]">{fmtEUR(total)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {s.byDevice.length > 1 ? (
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <h3 className="mb-2 font-bold text-[var(--text)]">Por caja</h3>
          <ul className="divide-y divide-[var(--border)]">
            {s.byDevice.map(([name, total]) => (
              <li key={name} className="flex justify-between py-1.5">
                <span className="text-[var(--text)]">{name}</span>
                <span className="font-semibold text-[var(--text)]">{fmtEUR(total)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function FacturaCliente() {
  const { state, toast } = useApp();
  const [customer, setCustomer] = useState("");
  const [taxId, setTaxId] = useState("");
  const [address, setAddress] = useState("");
  const [preset, setPreset] = useState("mes");
  const range = presetRange(preset);
  const query = useRangeSales(range.fromMs, range.toMs);
  const sales = query.data?.sales ?? [];
  const s = summarize(sales, state.business.vatRate);

  const lines = useMemo(() => {
    const map = new Map<string, { name: string; units: number; priceCents: number }>();
    for (const sale of sales) {
      if (sale.status !== "ok") continue;
      for (const item of sale.items) {
        const units = item.qty - item.returnedQty;
        if (units <= 0) continue;
        const key = `${item.name}|${item.priceCents}`;
        const prev = map.get(key) ?? { name: item.name, units: 0, priceCents: item.priceCents };
        prev.units += units;
        map.set(key, prev);
      }
    }
    return [...map.values()].sort((a, b) => b.units * b.priceCents - a.units * a.priceCents);
  }, [sales]);

  const downloadInvoice = () => {
    if (!customer.trim()) {
      toast("Pon el nombre del cliente para la factura.", "error");
      return;
    }
    const rows = lines
      .map(
        (l) =>
          `<tr><td>${l.name}</td><td style="text-align:right">${l.units}</td><td style="text-align:right">${fmtEUR(l.priceCents)}</td><td style="text-align:right">${fmtEUR(l.units * l.priceCents)}</td></tr>`,
      )
      .join("");
    const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Factura ${state.business.name}</title><style>body{font-family:system-ui,sans-serif;margin:40px;color:#26282c}table{width:100%;border-collapse:collapse;margin:20px 0}th,td{border-bottom:1px solid #ddd;padding:8px;text-align:left}.tot{text-align:right;font-size:18px}</style></head><body>
<h1>${state.business.name}</h1>
<p>Factura de ventas · ${range.label} (${new Date(range.fromMs).toLocaleDateString("es-ES")} — ${new Date(range.toMs).toLocaleDateString("es-ES")})</p>
<p><strong>Cliente:</strong> ${customer}${taxId ? `<br><strong>NIF/CIF:</strong> ${taxId}` : ""}${address ? `<br>${address}` : ""}</p>
<table><thead><tr><th>Concepto</th><th style="text-align:right">Uds.</th><th style="text-align:right">Precio</th><th style="text-align:right">Importe</th></tr></thead><tbody>${rows}</tbody></table>
<p class="tot">Base imponible: ${fmtEUR(s.base)}<br>IVA (${state.business.vatRate} %): ${fmtEUR(s.vat)}<br><strong>Total: ${fmtEUR(s.gross)}</strong></p>
</body></html>`;
    downloadFile(`factura-${customer.trim().replace(/\s+/g, "-")}.html`, html, "text/html");
    toast("Factura descargada. Ábrela en el navegador para imprimirla o guardarla en PDF.");
  };

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h2 className="mb-3 font-bold text-[var(--text)]">Factura a cliente</h2>
        <div className="space-y-3">
          <Field label="Nombre o razón social del cliente">
            <input
              aria-label="Nombre del cliente"
              value={customer}
              onChange={(e) => setCustomer(e.target.value)}
              className={inputCls}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="NIF/CIF (opcional)">
              <input
                aria-label="NIF o CIF del cliente"
                value={taxId}
                onChange={(e) => setTaxId(e.target.value)}
                className={inputCls}
              />
            </Field>
            <Field label="Dirección (opcional)">
              <input
                aria-label="Dirección del cliente"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className={inputCls}
              />
            </Field>
          </div>
          <Field label="Periodo de ventas que incluye">
            <select
              aria-label="Periodo de la factura"
              value={preset}
              onChange={(e) => setPreset(e.target.value)}
              className={inputCls}
            >
              <option value="hoy">Hoy</option>
              <option value="semana">Últimos 7 días</option>
              <option value="mes">Este mes</option>
              <option value="trimestre">Este trimestre</option>
            </select>
          </Field>
        </div>
        <div className="mt-4 rounded-xl bg-[var(--surface-alt)] p-3 text-sm text-[var(--text)]">
          <p>
            {range.label}: <strong>{fmtEUR(s.gross)}</strong> en {lines.length} conceptos (
            {s.count} ventas). Base {fmtEUR(s.base)} + IVA {state.business.vatRate} %{" "}
            {fmtEUR(s.vat)}.
          </p>
        </div>
        <button
          type="button"
          onClick={downloadInvoice}
          className="mt-3 flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2.5 font-bold text-[var(--on-accent)]"
        >
          <Download size={16} /> Descargar factura
        </button>
      </section>
    </div>
  );
}

export function FacturacionSection() {
  const [tab, setTab] = useState<"z" | "rango" | "mes" | "trimestre" | "factura">("z");
  const today = new Date();
  const [fromDate, setFromDate] = useState(
    new Date(today.getTime() - 6 * 86400000).toISOString().slice(0, 10),
  );
  const [toDate, setToDate] = useState(today.toISOString().slice(0, 10));

  const tabs: { id: typeof tab; label: string }[] = [
    { id: "z", label: "Cierre Z" },
    { id: "rango", label: "Rango" },
    { id: "mes", label: "Mes" },
    { id: "trimestre", label: "Trimestre" },
    { id: "factura", label: "Factura cliente" },
  ];

  const rangoFrom = dayStartMs(new Date(`${fromDate}T00:00:00`));
  const rangoTo = endOfDayMs(new Date(`${toDate}T00:00:00`));

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Facturación">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`rounded-full px-3.5 py-2 text-sm font-bold ${
              tab === t.id
                ? "bg-[var(--text)] text-[var(--bg)]"
                : "border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === "z" ? (
        <SummaryBlock
          title="Cierre Z de hoy"
          fromMs={presetRange("hoy").fromMs}
          toMs={presetRange("hoy").toMs}
        />
      ) : null}
      {tab === "rango" ? (
        <div className="space-y-4">
          <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Desde">
                <input
                  aria-label="Fecha desde"
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className={inputCls}
                />
              </Field>
              <Field label="Hasta">
                <input
                  aria-label="Fecha hasta"
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className={inputCls}
                />
              </Field>
            </div>
          </section>
          {rangoTo >= rangoFrom ? (
            <SummaryBlock title="Ventas del rango" fromMs={rangoFrom} toMs={rangoTo} />
          ) : (
            <p className="text-sm text-[var(--danger)]">
              La fecha «hasta» tiene que ser igual o posterior a «desde».
            </p>
          )}
        </div>
      ) : null}
      {tab === "mes" ? (
        <SummaryBlock
          title={`Mes: ${presetRange("mes").label}`}
          fromMs={presetRange("mes").fromMs}
          toMs={presetRange("mes").toMs}
        />
      ) : null}
      {tab === "trimestre" ? (
        <SummaryBlock
          title={presetRange("trimestre").label}
          fromMs={presetRange("trimestre").fromMs}
          toMs={presetRange("trimestre").toMs}
        />
      ) : null}
      {tab === "factura" ? <FacturaCliente /> : null}
    </div>
  );
}

interface ProductStats {
  productId: number | null;
  name: string;
  category: string;
  priceCents: number;
  costCents: number;
  costApprox: boolean;
  sold: number;
  revenue: number;
  profit: number;
  marginPerUnit: number;
}

export function GananciasSection() {
  const { state, token, toast, refresh } = useApp();
  const [preset, setPreset] = useState("mes");
  const range = presetRange(preset);
  const query = useRangeSales(range.fromMs, range.toMs);
  const sales = query.data?.sales ?? [];
  const [sortBy, setSortBy] = useState<"profit" | "sold" | "margin">("profit");
  const [showAll, setShowAll] = useState(false);
  const [openRanking, setOpenRanking] = useState<string | null>(null);
  const [expenseDraft, setExpenseDraft] = useState<{
    id: number | null;
    name: string;
    amount: string;
    monthly: boolean;
  } | null>(null);
  const [editingCost, setEditingCost] = useState<{ productId: number; value: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);

  const days = Math.max(1, Math.round((range.toMs - range.fromMs) / 86400000));

  const stats = useMemo<ProductStats[]>(() => {
    const map = new Map<string, ProductStats>();
    for (const p of state.products) {
      const { margin, approx } = productMarginCents(p);
      map.set(`p${p.id}`, {
        productId: p.id,
        name: p.name,
        category: p.category,
        priceCents: p.priceCents,
        costCents: p.priceCents - margin,
        costApprox: approx,
        sold: 0,
        revenue: 0,
        profit: 0,
        marginPerUnit: margin,
      });
    }
    for (const sale of sales) {
      if (sale.status !== "ok") continue;
      for (const item of sale.items) {
        const units = item.qty - item.returnedQty;
        if (units === 0) continue;
        const key = item.productId != null ? `p${item.productId}` : `n${item.name}`;
        let entry = map.get(key);
        if (!entry) {
          const cost = item.costCents ?? Math.round(item.priceCents * 0.4);
          entry = {
            productId: item.productId,
            name: item.name,
            category: item.category,
            priceCents: item.priceCents,
            costCents: cost,
            costApprox: item.costCents == null,
            sold: 0,
            revenue: 0,
            profit: 0,
            marginPerUnit: item.priceCents - cost,
          };
          map.set(key, entry);
        }
        const unitCost = item.costCents ?? entry.costCents;
        entry.sold += units;
        entry.revenue += units * item.priceCents;
        entry.profit += units * (item.priceCents - unitCost);
      }
    }
    return [...map.values()];
  }, [state.products, sales]);

  const revenue = stats.reduce((acc, s) => acc + s.revenue, 0);
  const grossProfit = stats.reduce((acc, s) => acc + s.profit, 0);
  const costOfSold = revenue - grossProfit;

  const rangeMonths = useMemo(() => {
    const months = new Set<string>();
    const cursor = new Date(range.fromMs);
    while (cursor.getTime() <= range.toMs) {
      months.add(monthKeyOf(cursor));
      cursor.setMonth(cursor.getMonth() + 1);
    }
    return months;
  }, [range.fromMs, range.toMs]);

  const expensesTotal = state.expenses.reduce((acc, e) => {
    if (e.monthly) return acc + Math.round((e.amountCents * days) / 30.44);
    if (e.monthKey && rangeMonths.has(e.monthKey)) return acc + e.amountCents;
    return acc;
  }, 0);

  const netProfit = grossProfit - expensesTotal;
  const dailyNet = Math.round(netProfit / days);
  const dailyRevenue = Math.round(revenue / days);

  const byCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of stats) map.set(s.category, (map.get(s.category) ?? 0) + s.profit);
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [stats]);
  const maxCategory = Math.max(1, ...byCategory.map(([, v]) => Math.abs(v)));

  const sortedStats = [...stats].sort((a, b) =>
    sortBy === "profit"
      ? b.profit - a.profit
      : sortBy === "sold"
        ? b.sold - a.sold
        : b.marginPerUnit - a.marginPerUnit,
  );
  const visibleStats = showAll ? sortedStats : sortedStats.slice(0, 10);

  const rankings: { id: string; label: string; rows: ProductStats[]; value: (s: ProductStats) => string }[] = [
    {
      id: "top-sold",
      label: "Los 10 más vendidos",
      rows: [...stats].sort((a, b) => b.sold - a.sold).slice(0, 10),
      value: (s) => `${s.sold} uds.`,
    },
    {
      id: "least-sold",
      label: "Los 10 menos vendidos",
      rows: [...stats].sort((a, b) => a.sold - b.sold).slice(0, 10),
      value: (s) => `${s.sold} uds.`,
    },
    {
      id: "top-margin",
      label: "Los 10 que más margen dan",
      rows: [...stats].sort((a, b) => b.marginPerUnit - a.marginPerUnit).slice(0, 10),
      value: (s) => `${fmtSignedEUR(s.marginPerUnit)} por unidad${s.costApprox ? " (aprox.)" : ""}`,
    },
    {
      id: "least-margin",
      label: "Los 10 que menos margen dan",
      rows: [...stats].sort((a, b) => a.marginPerUnit - b.marginPerUnit).slice(0, 10),
      value: (s) => `${fmtSignedEUR(s.marginPerUnit)} por unidad${s.costApprox ? " (aprox.)" : ""}`,
    },
  ];

  const saveCost = async (entry: ProductStats) => {
    if (!editingCost || entry.productId == null || busy) return;
    const cents = parseMoneyToCents(editingCost.value);
    if (cents == null || cents < 0) {
      toast("Pon el coste por unidad, por ejemplo 0,80.", "error");
      return;
    }
    const product = state.products.find((p) => p.id === entry.productId);
    if (!product) return;
    setBusy(true);
    try {
      await api.upsertProduct({
        token,
        id: product.id,
        name: product.name,
        category: product.category,
        priceCents: product.priceCents,
        costCents: cents,
        stock: product.stock,
        lowStock: product.lowStock,
      });
      toast(`Coste de ${product.name}: ${fmtEUR(cents)} por unidad.`);
      setEditingCost(null);
      refresh();
    } catch (error) {
      toast(errMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  const saveExpense = async () => {
    if (!expenseDraft || busy) return;
    const cents = parseMoneyToCents(expenseDraft.amount);
    if (!expenseDraft.name.trim()) return toast("El gasto necesita un nombre.", "error");
    if (cents == null || cents < 0) return toast("Pon el importe del gasto.", "error");
    setBusy(true);
    try {
      await api.upsertExpense({
        token,
        id: expenseDraft.id,
        name: expenseDraft.name.trim(),
        amountCents: cents,
        monthly: expenseDraft.monthly,
        monthKey: expenseDraft.monthly ? null : monthKeyOf(new Date()),
      });
      toast("Gasto guardado.");
      setExpenseDraft(null);
      refresh();
    } catch (error) {
      toast(errMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Periodo de ganancias">
        {[
          ["hoy", "Hoy"],
          ["semana", "Semana"],
          ["mes", "Mes"],
          ["trimestre", "Trimestre"],
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={preset === id}
            onClick={() => setPreset(id ?? "mes")}
            className={`rounded-full px-3.5 py-2 text-sm font-bold ${
              preset === id
                ? "bg-[var(--text)] text-[var(--bg)]"
                : "border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <p className="text-sm font-medium text-[var(--dim)]">
          Ganancia neta · {range.label}
        </p>
        <p
          className={`mt-1 text-5xl font-extrabold ${
            netProfit >= 0 ? "text-[var(--ok)]" : "text-[var(--danger)]"
          }`}
        >
          {fmtSignedEUR(netProfit)}
        </p>
        <div className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div>
            <p className="text-[var(--dim)]">Ventas</p>
            <p className="text-lg font-bold text-[var(--text)]">{fmtEUR(revenue)}</p>
          </div>
          <div>
            <p className="text-[var(--dim)]">Coste de lo vendido</p>
            <p className="text-lg font-bold text-[var(--text)]">{fmtEUR(costOfSold)}</p>
          </div>
          <div>
            <p className="text-[var(--dim)]">Margen bruto</p>
            <p className="text-lg font-bold text-[var(--text)]">{fmtSignedEUR(grossProfit)}</p>
          </div>
          <div>
            <p className="text-[var(--dim)]">Gastos del periodo</p>
            <p className="text-lg font-bold text-[var(--text)]">{fmtEUR(expensesTotal)}</p>
          </div>
        </div>
        <p className="mt-3 text-xs text-[var(--dim)]">
          Donde un producto no tiene coste puesto se estima como el 40 % del precio y se marca
          «aprox.». Los gastos mensuales se prorratean por los días del periodo.
        </p>
      </section>

      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h2 className="mb-2 font-bold text-[var(--text)]">Estimaciones</h2>
        <dl className="divide-y divide-[var(--border)] text-sm">
          <div className="flex justify-between py-2">
            <dt className="text-[var(--dim)]">Ventas medias al día</dt>
            <dd className="font-semibold text-[var(--text)]">{fmtEUR(dailyRevenue)}</dd>
          </div>
          <div className="flex justify-between py-2">
            <dt className="text-[var(--dim)]">Ganancia neta media al día</dt>
            <dd className="font-semibold text-[var(--text)]">{fmtSignedEUR(dailyNet)}</dd>
          </div>
          <div className="flex justify-between py-2">
            <dt className="text-[var(--dim)]">Si sigue así, en un mes</dt>
            <dd className="font-semibold text-[var(--text)]">{fmtSignedEUR(dailyNet * 30)}</dd>
          </div>
          <div className="flex justify-between py-2">
            <dt className="text-[var(--dim)]">Si sigue así, en un año</dt>
            <dd className="font-semibold text-[var(--text)]">{fmtSignedEUR(dailyNet * 365)}</dd>
          </div>
        </dl>
      </section>

      {byCategory.length > 0 ? (
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <h2 className="mb-3 font-bold text-[var(--text)]">Beneficio por categoría</h2>
          <ul className="space-y-2">
            {byCategory.map(([name, value]) => (
              <li key={name}>
                <div className="mb-1 flex justify-between text-sm">
                  <span className="text-[var(--text)]">{name}</span>
                  <span className="font-semibold text-[var(--text)]">{fmtSignedEUR(value)}</span>
                </div>
                <div className="h-2.5 overflow-hidden rounded-full bg-[var(--surface-alt)]">
                  <div
                    className={`h-full rounded-full ${value >= 0 ? "bg-[var(--ok)]" : "bg-[var(--danger)]"}`}
                    style={{ width: `${Math.max(2, (Math.abs(value) / maxCategory) * 100)}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h2 className="mb-2 font-bold text-[var(--text)]">Clasificaciones</h2>
        <div className="space-y-2">
          {rankings.map((ranking) => {
            const open = openRanking === ranking.id;
            return (
              <div key={ranking.id} className="overflow-hidden rounded-xl border border-[var(--border)]">
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => setOpenRanking(open ? null : ranking.id)}
                  className="flex w-full items-center justify-between px-3 py-3 text-left font-semibold text-[var(--text)]"
                >
                  {ranking.label}
                  {open ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
                </button>
                {open ? (
                  <ol className="border-t border-[var(--border)] px-3 py-2">
                    {ranking.rows.map((row, i) => (
                      <li key={`${row.name}-${i}`} className="flex justify-between py-1 text-sm">
                        <span className="text-[var(--text)]">
                          {i + 1}. {row.name}
                        </span>
                        <span className="font-semibold text-[var(--text)]">
                          {ranking.value(row)}
                        </span>
                      </li>
                    ))}
                    {ranking.rows.length === 0 ? (
                      <li className="py-1 text-sm text-[var(--dim)]">Sin productos todavía.</li>
                    ) : null}
                  </ol>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>

      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-[var(--text)]">Productos en el periodo</h2>
          <div className="flex gap-1" role="group" aria-label="Ordenar productos">
            {(
              [
                ["profit", "Beneficio"],
                ["sold", "Vendidos"],
                ["margin", "Margen"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={sortBy === id}
                onClick={() => setSortBy(id)}
                className={`rounded-full px-3 py-1.5 text-sm font-bold ${
                  sortBy === id
                    ? "bg-[var(--text)] text-[var(--bg)]"
                    : "bg-[var(--surface-alt)] text-[var(--text)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <ul className="divide-y divide-[var(--border)]">
          {visibleStats.map((entry) => (
            <li key={`${entry.productId ?? entry.name}`} className="py-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-medium text-[var(--text)]">{entry.name}</p>
                  <p className="text-sm text-[var(--dim)]">
                    {entry.category} · precio {fmtEUR(entry.priceCents)} · margen{" "}
                    {fmtSignedEUR(entry.marginPerUnit)} por unidad
                    {entry.costApprox ? " (aprox.)" : ""}
                  </p>
                  <p className="text-sm text-[var(--dim)]">
                    Vendidos {entry.sold} · ingresos {fmtEUR(entry.revenue)}
                  </p>
                </div>
                <p
                  className={`text-lg font-extrabold ${
                    entry.profit >= 0 ? "text-[var(--ok)]" : "text-[var(--danger)]"
                  }`}
                >
                  {fmtSignedEUR(entry.profit)}
                </p>
              </div>
              {entry.productId != null ? (
                editingCost?.productId === entry.productId ? (
                  <div className="mt-2 flex gap-2">
                    <input
                      aria-label={`Coste por unidad de ${entry.name} en euros`}
                      inputMode="decimal"
                      value={editingCost.value}
                      onChange={(e) =>
                        setEditingCost({ productId: entry.productId ?? 0, value: e.target.value })
                      }
                      className={inputCls}
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void saveCost(entry)}
                      className="shrink-0 rounded-xl bg-[var(--accent)] px-4 font-bold text-[var(--on-accent)] disabled:opacity-50"
                    >
                      Guardar coste
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      setEditingCost({
                        productId: entry.productId ?? 0,
                        value: centsToInput(entry.costApprox ? null : entry.costCents),
                      })
                    }
                    className="mt-1.5 flex items-center gap-1 text-sm font-semibold text-[var(--accent)]"
                  >
                    <Pencil size={13} /> Coste: {fmtEUR(entry.costCents)}
                    {entry.costApprox ? " aprox." : ""} · editar
                  </button>
                )
              ) : null}
            </li>
          ))}
          {visibleStats.length === 0 ? (
            <li className="py-4 text-center text-sm text-[var(--dim)]">
              Sin productos todavía. Añádelos en Productos.
            </li>
          ) : null}
        </ul>
        {sortedStats.length > 10 ? (
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            className="mt-2 w-full rounded-xl bg-[var(--surface-alt)] py-2.5 text-sm font-bold text-[var(--text)]"
          >
            {showAll ? "Ver solo los 10 primeros" : `Ver todos (${sortedStats.length})`}
          </button>
        ) : null}
      </section>

      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-bold text-[var(--text)]">Gastos</h2>
          <button
            type="button"
            onClick={() => setExpenseDraft({ id: null, name: "", amount: "", monthly: true })}
            className="flex items-center gap-1 rounded-full bg-[var(--accent)] px-3 py-2 text-sm font-bold text-[var(--on-accent)]"
          >
            <Plus size={15} /> Añadir gasto
          </button>
        </div>
        <p className="mb-3 text-sm text-[var(--dim)]">
          Alquiler, personal, luz… Los mensuales se repiten cada mes y se prorratean en el
          periodo; los de un mes concreto cuentan enteros en ese mes.
        </p>
        <ul className="divide-y divide-[var(--border)]">
          {state.expenses.map((expense) => (
            <li key={expense.id} className="flex items-center gap-2 py-2.5">
              <span className="flex-1">
                <span className="block font-medium text-[var(--text)]">{expense.name}</span>
                <span className="block text-sm text-[var(--dim)]">
                  {expense.monthly ? "Cada mes" : `Mes ${expense.monthKey ?? ""}`}
                </span>
              </span>
              <span className="font-bold text-[var(--text)]">{fmtEUR(expense.amountCents)}</span>
              <button
                type="button"
                aria-label={`Editar gasto ${expense.name}`}
                onClick={() =>
                  setExpenseDraft({
                    id: expense.id,
                    name: expense.name,
                    amount: centsToInput(expense.amountCents),
                    monthly: expense.monthly,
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
                      await api.deleteExpense({ token, id: expense.id });
                      toast("Gasto eliminado.");
                      refresh();
                    } catch (error) {
                      toast(errMessage(error), "error");
                    }
                  })();
                }}
              />
            </li>
          ))}
          {state.expenses.length === 0 ? (
            <li className="py-3 text-sm text-[var(--dim)]">
              Sin gastos apuntados: la ganancia neta es solo el margen de lo vendido.
            </li>
          ) : null}
        </ul>
      </section>

      {expenseDraft ? (
        <Modal
          title={expenseDraft.id != null ? "Editar gasto" : "Añadir gasto"}
          onClose={() => setExpenseDraft(null)}
        >
          <div className="space-y-3">
            <Field label="Nombre (ej. Alquiler, Personal, Luz)">
              <input
                maxLength={80} required
                aria-label="Nombre del gasto"
                value={expenseDraft.name}
                onChange={(e) => setExpenseDraft({ ...expenseDraft, name: e.target.value })}
                className={inputCls}
              />
            </Field>
            <Field label="Importe (€)">
              <input
                aria-label="Importe del gasto en euros"
                inputMode="decimal"
                value={expenseDraft.amount}
                onChange={(e) => setExpenseDraft({ ...expenseDraft, amount: e.target.value })}
                className={inputCls}
                placeholder="800"
              />
            </Field>
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Repetición del gasto">
              <button
                type="button"
                aria-pressed={expenseDraft.monthly}
                onClick={() => setExpenseDraft({ ...expenseDraft, monthly: true })}
                className={`rounded-xl py-3 font-bold ${
                  expenseDraft.monthly
                    ? "bg-[var(--accent)] text-[var(--on-accent)]"
                    : "bg-[var(--surface-alt)] text-[var(--text)]"
                }`}
              >
                Cada mes
              </button>
              <button
                type="button"
                aria-pressed={!expenseDraft.monthly}
                onClick={() => setExpenseDraft({ ...expenseDraft, monthly: false })}
                className={`rounded-xl py-3 font-bold ${
                  !expenseDraft.monthly
                    ? "bg-[var(--accent)] text-[var(--on-accent)]"
                    : "bg-[var(--surface-alt)] text-[var(--text)]"
                }`}
              >
                Solo este mes
              </button>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void saveExpense()}
              className="w-full rounded-2xl bg-[var(--accent)] py-3.5 font-bold text-[var(--on-accent)] disabled:opacity-50"
            >
              Guardar gasto
            </button>
          </div>
        </Modal>
      ) : null}
      {query.isPending ? (
        <p className="text-center text-sm text-[var(--dim)]">Cargando ventas del periodo…</p>
      ) : null}
    </div>
  );
}
