import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Armchair,
  Banknote,
  BarChart3,
  CloudOff,
  LayoutGrid,
  Lock,
  Menu,
  Package,
  ReceiptText,
  RefreshCw,
  Settings,
  ShoppingCart,
  Store,
  TrendingUp,
  X,
} from "lucide-react";
import { api } from "./api";

import {
  AppProvider,
  dayStartMs,
  errMessage,
  Field,
  inputCls,
  Stepper,
  useOnline,
  type QueuedSale,
  type State,
} from "./shared";
import { CajaSection, CobrarSection, MesasSection, ReposicionSection, VentasHoySection } from "./tpv";
import { GestionSection, MesasGestionSection, ProductosSection, ResumenSection } from "./owner";
import { FacturacionSection, GananciasSection } from "./finanzas";

interface LocalDevice {
  token: string;
  role: "owner" | "tpv";
  name: string;
}

const DEVICE_KEY = "tpv-device";
const QUEUE_KEY = "tpv-offline-queue";
const SNAPSHOT_KEY = "tpv-state-snapshot";
const UNLOCK_KEY = "tpv-unlocked";

function loadDevice(): LocalDevice | null {
  try {
    const raw = localStorage.getItem(DEVICE_KEY);
    return raw ? (JSON.parse(raw) as LocalDevice) : null;
  } catch {
    return null;
  }
}

function loadQueue(): QueuedSale[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    return raw ? (JSON.parse(raw) as QueuedSale[]) : [];
  } catch {
    return [];
  }
}

function CodeInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <input
      aria-label={label}
      inputMode="numeric"
      autoComplete="off"
      placeholder="••••••"
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
      className={`${inputCls} text-center text-2xl font-bold tracking-[0.4em]`}
    />
  );
}

function SetupScreen({ onDone }: { onDone: (device: LocalDevice) => void }) {
  const [businessName, setBusinessName] = useState("");
  const [tpvSlots, setTpvSlots] = useState(1);
  const [ownerSlots, setOwnerSlots] = useState(1);
  const [ownerPin, setOwnerPin] = useState("");
  const [tpvCode, setTpvCode] = useState("");
  const [deviceName, setDeviceName] = useState("Móvil del dueño");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const ready =
    businessName.trim().length > 0 &&
    ownerPin.length === 6 &&
    tpvCode.length === 6 &&
    deviceName.trim().length > 0;

  const submit = async () => {
    if (!ready || busy) return;
    if (ownerPin === tpvCode) {
      setError("El PIN de dueño y el código del TPV tienen que ser distintos.");
      return;
    }
    setBusy(true);
    setError("");
    const token = crypto.randomUUID() + crypto.randomUUID();
    try {
      await api.setup({
        businessName: businessName.trim(),
        tpvSlots,
        ownerSlots,
        ownerPin,
        tpvCode,
        deviceName: deviceName.trim(),
        token,
      });
      onDone({ token, role: "owner", name: deviceName.trim() });
    } catch (e) {
      setError(errMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-dvh">
        <main className="mx-auto w-full max-w-xl px-4 pb-6 pt-safe">
      <div className="py-8 text-center">
        <Store className="mx-auto mb-3 text-[var(--dim)]" size={40} />
        <h1 className="text-2xl font-extrabold text-[var(--text)]">Configura tu negocio</h1>
        <p className="mx-auto mt-2 max-w-md text-sm text-[var(--dim)]">
          Sin administradores ni cuotas: tú decides cuántos TPV y cuántos dueños tendrá tu negocio,
          y lo gestionas todo desde tu vista de dueño. Podrás cambiarlo cuando quieras.
        </p>
      </div>
      <div className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <Field label="¿Cómo se llama tu negocio?">
          <input
            maxLength={80} required
            aria-label="Nombre de tu negocio"
            value={businessName}
            onChange={(e) => setBusinessName(e.target.value)}
            className={inputCls}
            placeholder="Ej. Bar La Plaza"
          />
        </Field>
        <Stepper label="¿Cuántos TPV tendrás?" value={tpvSlots} onChange={setTpvSlots} />
        <Stepper label="¿Cuántos dueños sois?" value={ownerSlots} onChange={setOwnerSlots} />
        <Field label="Crea tu PIN de dueño (6 dígitos)">
          <CodeInput label="PIN de dueño de 6 dígitos" value={ownerPin} onChange={setOwnerPin} />
        </Field>
        <Field label="Crea el código de acceso del TPV (6 dígitos, distinto del PIN)">
          <CodeInput label="Código del TPV de 6 dígitos" value={tpvCode} onChange={setTpvCode} />
        </Field>
        <Field label="Nombre de este aparato (será el primer dueño)">
          <input
            maxLength={60} required
            aria-label="Nombre de este aparato"
            value={deviceName}
            onChange={(e) => setDeviceName(e.target.value)}
            className={inputCls}
          />
        </Field>
        {error ? (
          <p role="alert" className="rounded-xl bg-[var(--warn-bg)] p-3 text-sm font-medium text-[var(--warn)]">
            {error}
          </p>
        ) : null}
        <button
          type="button"
          disabled={!ready || busy}
          onClick={() => void submit()}
          className={`w-full rounded-2xl py-4 text-base font-bold ${
            ready
              ? "bg-[var(--accent)] text-[var(--on-accent)]"
              : "bg-[var(--surface-alt)] text-[var(--dim)]"
          } disabled:opacity-60`}
        >
          Crear mi negocio
        </button>
        <p className="text-center text-xs text-[var(--dim)]">
          Apunta bien los dos códigos: con ellos se enlazan los demás aparatos abriendo esta misma
          dirección.
        </p>
      </div>
        </main>
      </div>
  );
}

function RegisterScreen({
  businessName,
  onDone,
}: {
  businessName: string;
  onDone: (device: LocalDevice) => void;
}) {
  const [role, setRole] = useState<"owner" | "tpv">("tpv");
  const [code, setCode] = useState("");
  const [deviceName, setDeviceName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const ready = code.length === 6 && deviceName.trim().length > 0;

  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    const token = crypto.randomUUID() + crypto.randomUUID();
    try {
      const result = await api.registerDevice({
        role,
        code,
        deviceName: deviceName.trim(),
        token,
      });
      onDone({ token, role: result.role, name: result.deviceName });
    } catch (e) {
      setError(errMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-dvh">
        <main className="mx-auto w-full max-w-xl px-4 pb-6 pt-safe">
      <div className="py-8 text-center">
        <Store className="mx-auto mb-3 text-[var(--dim)]" size={40} />
        <h1 className="text-2xl font-extrabold text-[var(--text)]">{businessName}</h1>
        <p className="mt-2 text-sm text-[var(--dim)]">¿Quieres un Dueño o un TPV en este aparato?</p>
      </div>
      <div className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Rol de este aparato">
          <button
            type="button"
            aria-pressed={role === "tpv"}
            onClick={() => setRole("tpv")}
            className={`rounded-2xl px-4 py-4 font-bold ${
              role === "tpv"
                ? "bg-[var(--text)] text-[var(--bg)]"
                : "bg-[var(--surface-alt)] text-[var(--text)]"
            }`}
          >
            TPV
            <span className="block text-xs font-medium opacity-80">Para cobrar en barra</span>
          </button>
          <button
            type="button"
            aria-pressed={role === "owner"}
            onClick={() => setRole("owner")}
            className={`rounded-2xl px-4 py-4 font-bold ${
              role === "owner"
                ? "bg-[var(--text)] text-[var(--bg)]"
                : "bg-[var(--surface-alt)] text-[var(--text)]"
            }`}
          >
            Dueño
            <span className="block text-xs font-medium opacity-80">Para gestionar todo</span>
          </button>
        </div>
        <Field label={role === "owner" ? "PIN de dueño (6 dígitos)" : "Código del TPV (6 dígitos)"}>
          <CodeInput
            label={role === "owner" ? "PIN de dueño" : "Código del TPV"}
            value={code}
            onChange={setCode}
          />
        </Field>
        <Field
          label={
            role === "owner"
              ? "Nombre de este aparato (ej. Móvil de Ana)"
              : "Nombre de este TPV (ej. Barra, Interior, Terraza)"
          }
        >
          <input
            maxLength={60} required
            aria-label="Nombre de este aparato"
            value={deviceName}
            onChange={(e) => setDeviceName(e.target.value)}
            className={inputCls}
            placeholder={role === "owner" ? "Móvil del dueño" : "TPV Barra"}
          />
        </Field>
        {error ? (
          <p role="alert" className="rounded-xl bg-[var(--warn-bg)] p-3 text-sm font-medium text-[var(--warn)]">
            {error}
          </p>
        ) : null}
        <button
          type="button"
          disabled={!ready || busy}
          onClick={() => void submit()}
          className={`w-full rounded-2xl py-4 text-base font-bold ${
            ready
              ? "bg-[var(--accent)] text-[var(--on-accent)]"
              : "bg-[var(--surface-alt)] text-[var(--dim)]"
          } disabled:opacity-60`}
        >
          Enlazar este aparato
        </button>
        <p className="text-center text-xs text-[var(--dim)]">
          Ocupará un hueco de {role === "owner" ? "dueño" : "TPV"} de los que ha configurado el
          dueño. Si no quedan huecos, un dueño puede ampliarlos o liberar un aparato.
        </p>
      </div>
        </main>
      </div>
  );
}

function UnlockScreen({
  businessName,
  device,
  onUnlock,
  onForget,
}: {
  businessName: string;
  device: LocalDevice;
  onUnlock: () => void;
  onForget: () => void;
}) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const ready = code.length === 6;

  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    try {
      await api.verifyCode({ token: device.token, code });
      onUnlock();
    } catch (e) {
      const message = errMessage(e);
      if (message.includes("no está enlazado")) {
        onForget();
      } else {
        setError(message);
        setCode("");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-dvh">
        <main className="mx-auto w-full max-w-xl px-4 pb-6 pt-safe">
      <div className="py-10 text-center">
        <Lock className="mx-auto mb-3 text-[var(--dim)]" size={36} />
        <h1 className="text-2xl font-extrabold text-[var(--text)]">{businessName}</h1>
        <p className="mt-2 text-sm text-[var(--dim)]">
          {device.name} · {device.role === "owner" ? "Dueño" : "TPV"}
        </p>
      </div>
      <div className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <Field label={device.role === "owner" ? "Tu PIN de dueño" : "Código del TPV"}>
          <CodeInput
            label={device.role === "owner" ? "PIN de dueño" : "Código del TPV"}
            value={code}
            onChange={setCode}
          />
        </Field>
        {error ? (
          <p role="alert" className="rounded-xl bg-[var(--warn-bg)] p-3 text-sm font-medium text-[var(--warn)]">
            {error}
          </p>
        ) : null}
        <button
          type="button"
          disabled={!ready || busy}
          onClick={() => void submit()}
          className={`w-full rounded-2xl py-4 text-base font-bold ${
            ready
              ? "bg-[var(--accent)] text-[var(--on-accent)]"
              : "bg-[var(--surface-alt)] text-[var(--dim)]"
          } disabled:opacity-60`}
        >
          Entrar
        </button>
        <button
          type="button"
          onClick={onForget}
          className="w-full py-1 text-center text-sm font-medium text-[var(--dim)]"
        >
          Registrar este aparato con otro rol
        </button>
      </div>
        </main>
      </div>
  );
}

type Section =
  | "resumen"
  | "cobrar"
  | "mesas"
  | "reponer"
  | "ventas"
  | "caja"
  | "productos"
  | "mesas-gestion"
  | "facturacion"
  | "ganancias"
  | "gestion";

function MainScreen({ device, onForget }: { device: LocalDevice; onForget: () => void }) {
  const online = useOnline();
  const queryClient = useQueryClient();
  const [queue, setQueue] = useState<QueuedSale[]>(loadQueue);
  const [section, setSection] = useState<Section>(device.role === "owner" ? "resumen" : "cobrar");
  const [moreOpen, setMoreOpen] = useState(false);
  const flushing = useRef(false);

  const stateQuery = useQuery({
    queryKey: ["state", device.token],
    queryFn: () => api.getState({ token: device.token, dayStartMs: dayStartMs() }),
    refetchInterval: online ? 15000 : false,
    initialData: () => {
      try {
        const raw = localStorage.getItem(SNAPSHOT_KEY);
        if (!raw) return undefined;
        const parsed = JSON.parse(raw) as { token: string; state: State };
        return parsed.token === device.token ? parsed.state : undefined;
      } catch {
        return undefined;
      }
    },
  });

  const costsQuery = useQuery({
    queryKey: ["product-costs", device.token],
    queryFn: () => api.getProductCosts({ token: device.token }),
    enabled: device.role === "owner",
    refetchInterval: online ? 15000 : false,
  });

  useEffect(() => {
    if (stateQuery.data) {
      localStorage.setItem(
        SNAPSHOT_KEY,
        JSON.stringify({ token: device.token, state: stateQuery.data }),
      );
    }
  }, [stateQuery.data, device.token]);

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["state", device.token] });
    void queryClient.invalidateQueries({ queryKey: ["sales-range"] });
    void queryClient.invalidateQueries({ queryKey: ["product-costs", device.token] });
  }, [queryClient, device.token]);

  const enqueueSale = useCallback((sale: QueuedSale) => {
    setQueue((prev) => {
      const next = [...prev, sale];
      localStorage.setItem(QUEUE_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  useEffect(() => {
    if (!online || queue.length === 0 || flushing.current) return;
    flushing.current = true;
    void (async () => {
      let remaining = [...queue];
      for (const sale of queue) {
        try {
          await api.createSale({
            token: device.token,
            items: sale.items,
            payment: sale.payment,
            clientKey: sale.clientKey,
            createdAtMs: sale.createdAtMs,
          });
          remaining = remaining.filter((s) => s.clientKey !== sale.clientKey);
          localStorage.setItem(QUEUE_KEY, JSON.stringify(remaining));
          setQueue(remaining);
        } catch {
          break;
        }
      }
      flushing.current = false;
      refresh();
    })();
  }, [online, queue, device.token, refresh]);

  if (stateQuery.isPending && !stateQuery.data) {
    return (
      <main className="flex min-h-dvh items-center justify-center px-4">
        <p className="text-sm text-[var(--dim)]">Abriendo tu TPV…</p>
      </main>
    );
  }

  if (!stateQuery.data) {
    const message = errMessage(stateQuery.error);
    const unlinked = message.includes("no está enlazado");
    return (
      <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col items-center justify-center px-4 text-center">
        <CloudOff className="mb-3 text-[var(--dim)]" size={36} />
        <h1 className="text-xl font-bold text-[var(--text)]">
          {unlinked ? "Este aparato ya no está enlazado" : "No se ha podido cargar"}
        </h1>
        <p className="mt-2 text-sm text-[var(--dim)]">
          {unlinked
            ? "Un dueño lo ha liberado. Puedes volver a registrarlo si quedan huecos."
            : message}
        </p>
        {unlinked ? (
          <button
            type="button"
            onClick={onForget}
            className="mt-4 rounded-2xl bg-[var(--accent)] px-5 py-3 font-bold text-[var(--on-accent)]"
          >
            Registrar de nuevo
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void stateQuery.refetch()}
            className="mt-4 flex items-center gap-2 rounded-2xl bg-[var(--accent)] px-5 py-3 font-bold text-[var(--on-accent)]"
          >
            <RefreshCw size={17} /> Reintentar
          </button>
        )}
      </main>
    );
  }

  const rawState = stateQuery.data;
  const isOwner = rawState.me.role === "owner";
  const costById = new Map((costsQuery.data?.costs ?? []).map((c) => [c.id, c.costCents]));
  const state: State = {
    ...rawState,
    products: rawState.products.map((p) => ({
      ...p,
      costCents: isOwner ? (costById.get(p.id) ?? null) : null,
    })),
  };

  const tpvTabs: { id: Section; label: string; icon: typeof ShoppingCart }[] = [
    { id: "cobrar", label: "Cobrar", icon: ShoppingCart },
    { id: "mesas", label: "Mesas", icon: Armchair },
    { id: "reponer", label: "Reponer", icon: Package },
    { id: "ventas", label: "Ventas", icon: ReceiptText },
    { id: "caja", label: "Caja", icon: Banknote },
  ];
  const ownerTabs: { id: Section; label: string; icon: typeof ShoppingCart }[] = [
    { id: "resumen", label: "Resumen", icon: BarChart3 },
    { id: "cobrar", label: "Cobrar", icon: ShoppingCart },
    { id: "productos", label: "Productos", icon: LayoutGrid },
    { id: "ganancias", label: "Ganancias", icon: TrendingUp },
  ];
  const moreItems: { id: Section; label: string; icon: typeof ShoppingCart }[] = [
    { id: "mesas", label: "Mesas (cobrar cuentas)", icon: Armchair },
    { id: "mesas-gestion", label: "Mesas (gestión del dueño)", icon: Settings },
    { id: "facturacion", label: "Facturación", icon: ReceiptText },
    { id: "caja", label: "Caja y movimientos", icon: Banknote },
    { id: "ventas", label: "Ventas de hoy y devoluciones", icon: ReceiptText },
    { id: "gestion", label: "Negocio, dispositivos y códigos", icon: Settings },
  ];
  const tabs = isOwner ? ownerTabs : tpvTabs;
  const moreActive = isOwner && moreItems.some((i) => i.id === section);

  return (
    <AppProvider
      value={{ token: device.token, state, online, queue, enqueueSale, refresh }}
    >
      <div className="min-h-dvh bg-[var(--bg)]">
        {!online ? (
          <div
            role="alert"
            className="bg-[var(--danger)] px-4 py-2 pt-safe text-center text-sm font-bold text-white"
          >
            No está en línea
            {queue.length > 0
              ? ` · ${queue.length} venta${queue.length > 1 ? "s" : ""} en cola, se enviará${queue.length > 1 ? "n" : ""} al volver internet`
              : " · puedes seguir cobrando, las ventas se guardan en cola"}
          </div>
        ) : queue.length > 0 ? (
          <div className="bg-[var(--warn-bg)] px-4 py-2 pt-safe text-center text-sm font-semibold text-[var(--warn)]">
            Sincronizando {queue.length} venta{queue.length > 1 ? "s" : ""} de la cola…
          </div>
        ) : null}
        <header
          className={`sticky top-0 z-20 border-b border-[var(--border)] bg-[var(--bg)]/95 backdrop-blur ${
            online && queue.length === 0 ? "pt-safe" : ""
          }`}
        >
          <div className="mx-auto flex w-full max-w-5xl items-center gap-3 px-4 py-3">
            <div className="flex-1">
              <p className="text-lg font-extrabold leading-tight text-[var(--text)]">
                {state.business.name}
              </p>
              <p className="text-xs text-[var(--dim)]">
                {state.me.name} · {isOwner ? "Dueño" : "TPV"}
                {online ? "" : " · sin conexión"}
              </p>
            </div>
            <button
              type="button"
              aria-label="Actualizar datos"
              onClick={refresh}
              className="rounded-full bg-[var(--surface)] border border-[var(--border)] p-2.5 text-[var(--text)]"
            >
              <RefreshCw size={17} className={stateQuery.isFetching ? "animate-spin" : ""} />
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-5xl px-4 pb-28 pt-4">
          {section === "resumen" && isOwner ? <ResumenSection /> : null}
          {section === "cobrar" ? <CobrarSection /> : null}
          {section === "mesas" ? <MesasSection /> : null}
          {section === "reponer" ? <ReposicionSection /> : null}
          {section === "ventas" ? <VentasHoySection /> : null}
          {section === "caja" ? <CajaSection ownerControls={isOwner} /> : null}
          {section === "productos" && isOwner ? <ProductosSection /> : null}
          {section === "mesas-gestion" && isOwner ? <MesasGestionSection /> : null}
          {section === "facturacion" && isOwner ? <FacturacionSection /> : null}
          {section === "ganancias" && isOwner ? <GananciasSection /> : null}
          {section === "gestion" && isOwner ? <GestionSection /> : null}
        </main>

        <nav
          aria-label="Secciones"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border)] bg-[var(--surface)] pb-safe"
        >
          <div className="mx-auto flex w-full max-w-5xl">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const active = section === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => setSection(tab.id)}
                  className={`flex flex-1 flex-col items-center gap-0.5 py-2.5 text-xs font-semibold ${
                    active ? "text-[var(--accent)]" : "text-[var(--dim)]"
                  }`}
                >
                  <Icon size={21} />
                  {tab.label}
                </button>
              );
            })}
            {isOwner ? (
              <button
                type="button"
                aria-current={moreActive ? "page" : undefined}
                onClick={() => setMoreOpen(true)}
                className={`flex flex-1 flex-col items-center gap-0.5 py-2.5 text-xs font-semibold ${
                  moreActive ? "text-[var(--accent)]" : "text-[var(--dim)]"
                }`}
              >
                <Menu size={21} />
                Más
              </button>
            ) : null}
          </div>
        </nav>

        {moreOpen ? (
          <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/50">
            <div className="w-full max-w-lg rounded-t-2xl bg-[var(--surface)] p-5 pb-safe">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-lg font-bold text-[var(--text)]">Más opciones</h2>
                <button
                  type="button"
                  aria-label="Cerrar menú"
                  onClick={() => setMoreOpen(false)}
                  className="rounded-full bg-[var(--surface-alt)] p-2 text-[var(--text)]"
                >
                  <X size={18} />
                </button>
              </div>
              <ul className="space-y-1">
                {moreItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSection(item.id);
                          setMoreOpen(false);
                        }}
                        className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left font-semibold ${
                          section === item.id
                            ? "bg-[var(--surface-alt)] text-[var(--accent)]"
                            : "text-[var(--text)]"
                        }`}
                      >
                        <Icon size={19} />
                        {item.label}
                      </button>
                    </li>
                  );
                })}
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      sessionStorage.removeItem(UNLOCK_KEY);
                      window.location.reload();
                    }}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left font-semibold text-[var(--text)]"
                  >
                    <Lock size={19} />
                    Bloquear con PIN
                  </button>
                </li>
              </ul>
            </div>
          </div>
        ) : null}
      </div>
    </AppProvider>
  );
}

export function App() {
  const queryClient = useQueryClient();
  const [device, setDevice] = useState<LocalDevice | null>(loadDevice);
  const [unlocked, setUnlocked] = useState(
    () => sessionStorage.getItem(UNLOCK_KEY) === "1",
  );
  const bootstrap = useQuery({
    queryKey: ["bootstrap"],
    queryFn: () => api.bootstrap({}),
  });

  const saveDevice = (next: LocalDevice) => {
    void queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
    localStorage.setItem(DEVICE_KEY, JSON.stringify(next));
    sessionStorage.setItem(UNLOCK_KEY, "1");
    setDevice(next);
    setUnlocked(true);
  };

  const forgetDevice = () => {
    localStorage.removeItem(DEVICE_KEY);
    localStorage.removeItem(SNAPSHOT_KEY);
    sessionStorage.removeItem(UNLOCK_KEY);
    setDevice(null);
    setUnlocked(false);
  };

  if (bootstrap.isPending) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[var(--bg)] px-4">
        <p className="text-sm text-[var(--dim)]">Abriendo tu TPV…</p>
      </div>
    );
  }

  if (bootstrap.error) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-[var(--bg)] px-4 text-center">
        <CloudOff className="mb-3 text-[var(--dim)]" size={36} />
        <h1 className="text-xl font-bold text-[var(--text)]">No está en línea</h1>
        <p className="mt-2 max-w-sm text-sm text-[var(--dim)]">
          Para abrir el TPV por primera vez hace falta conexión. Si este aparato ya estaba
          enlazado, reintenta cuando vuelva internet.
        </p>
        <button
          type="button"
          onClick={() => void bootstrap.refetch()}
          className="mt-4 flex items-center gap-2 rounded-2xl bg-[var(--accent)] px-5 py-3 font-bold text-[var(--on-accent)]"
        >
          <RefreshCw size={17} /> Reintentar
        </button>
      </div>
    );
  }

  const configured = bootstrap.data.configured;
  const businessName = bootstrap.data.businessName ?? "Tu negocio";

  return (
    <div className="min-h-dvh bg-[var(--bg)]">
      {device && unlocked ? (
        <MainScreen device={device} onForget={forgetDevice} />
      ) : !configured ? (
        <SetupScreen onDone={saveDevice} />
      ) : !device ? (
        <RegisterScreen businessName={businessName} onDone={saveDevice} />
      ) : !unlocked ? (
        <UnlockScreen
          businessName={businessName}
          device={device}
          onUnlock={() => {
            sessionStorage.setItem(UNLOCK_KEY, "1");
            setUnlocked(true);
          }}
          onForget={forgetDevice}
        />
      ) : null}
    </div>
  );
}
