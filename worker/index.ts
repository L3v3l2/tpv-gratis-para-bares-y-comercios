// Servidor del TPV genérico: un Worker de Cloudflare con su base de datos D1.
// Cada negocio despliega su propia copia, así que esta base de datos guarda
// un único negocio: el suyo. La interfaz llama a POST /api con { action, args }.

interface D1Result<T> {
  results: T[];
  meta: { last_row_id: number; changes: number };
}

interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<D1Result<T>>;
  run(): Promise<D1Result<unknown>>;
}

interface D1Database {
  prepare(sql: string): D1Statement;
  batch(statements: D1Statement[]): Promise<D1Result<unknown>[]>;
}

interface Env {
  DB: D1Database;
  ASSETS: { fetch(request: Request): Promise<Response> };
}

type Args = Record<string, unknown>;

class UserError extends Error {}

function fail(message: string): never {
  throw new UserError(message);
}

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------- validación de entradas ----------

function reqString(args: Args, key: string, min: number, max: number): string {
  const value = args[key];
  if (typeof value !== "string") fail(`Falta el campo ${key}.`);
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max)
    fail(`El campo ${key} tiene que tener entre ${min} y ${max} caracteres.`);
  return trimmed;
}

function optString(args: Args, key: string, min: number, max: number): string | undefined {
  if (args[key] == null) return undefined;
  return reqString(args, key, min, max);
}

function reqInt(args: Args, key: string, min: number, max: number): number {
  const value = args[key];
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max)
    fail(`El campo ${key} tiene que ser un número entero entre ${min} y ${max}.`);
  return value;
}

function optInt(args: Args, key: string, min: number, max: number): number | undefined {
  if (args[key] == null) return undefined;
  return reqInt(args, key, min, max);
}

function nullableInt(args: Args, key: string, min: number, max: number): number | null {
  if (args[key] == null) return null;
  return reqInt(args, key, min, max);
}

function optBool(args: Args, key: string): boolean | undefined {
  if (args[key] == null) return undefined;
  if (typeof args[key] !== "boolean") fail(`El campo ${key} tiene que ser sí o no.`);
  return args[key];
}

function reqBool(args: Args, key: string): boolean {
  const value = optBool(args, key);
  if (value == null) fail(`Falta el campo ${key}.`);
  return value;
}

function token(args: Args): string {
  return reqString(args, "token", 8, 200);
}

function code(args: Args, key: string): string {
  const value = args[key];
  if (typeof value !== "string" || !/^\d{6}$/.test(value))
    fail("Tiene que ser un código de 6 dígitos.");
  return value;
}

function optCode(args: Args, key: string): string | undefined {
  if (args[key] == null) return undefined;
  return code(args, key);
}

// ---------- acceso a la base de datos ----------

function stmt(db: D1Database, sql: string, ...params: unknown[]): D1Statement {
  return db.prepare(sql).bind(...params);
}

async function all<T>(db: D1Database, sql: string, ...params: unknown[]): Promise<T[]> {
  const result = await stmt(db, sql, ...params).all<T>();
  return result.results;
}

async function first<T>(
  db: D1Database,
  sql: string,
  ...params: unknown[]
): Promise<T | null> {
  return stmt(db, sql, ...params).first<T>();
}

async function run(db: D1Database, sql: string, ...params: unknown[]): Promise<void> {
  await stmt(db, sql, ...params).run();
}

async function runBatch(db: D1Database, statements: D1Statement[]): Promise<void> {
  for (let i = 0; i < statements.length; i += 100) {
    const chunk = statements.slice(i, i + 100);
    if (chunk.length > 0) await db.batch(chunk);
  }
}

interface BusinessRow {
  id: number;
  name: string;
  tpv_slots: number;
  owner_slots: number;
  owner_pin_hash: string;
  tpv_code_hash: string;
  cash_fund_cents: number;
  vat_rate: number;
  created_at: number;
}

interface DeviceRow {
  id: number;
  role: "owner" | "tpv";
  name: string;
  token_hash: string;
  created_at: number;
  last_seen_at: number;
}

interface ProductRow {
  id: number;
  name: string;
  category: string;
  price_cents: number;
  cost_cents: number | null;
  stock: number;
  low_stock: number;
  active: number;
}

async function getBusiness(db: D1Database): Promise<BusinessRow | null> {
  return first<BusinessRow>(db, "SELECT * FROM business LIMIT 1");
}

async function requireBusiness(db: D1Database): Promise<BusinessRow> {
  const biz = await getBusiness(db);
  if (!biz) fail("El negocio todavía no está configurado.");
  return biz;
}

async function authDevice(db: D1Database, rawToken: string): Promise<DeviceRow> {
  const hash = await sha256(rawToken);
  const device = await first<DeviceRow>(
    db,
    "SELECT * FROM devices WHERE token_hash = ? LIMIT 1",
    hash,
  );
  if (!device) fail("Este aparato no está enlazado. Vuelve a registrarlo con su código.");
  const now = Date.now();
  if (now - device.last_seen_at > 60000) {
    await run(db, "UPDATE devices SET last_seen_at = ? WHERE id = ?", now, device.id);
    device.last_seen_at = now;
  }
  return device;
}

async function authOwner(db: D1Database, rawToken: string): Promise<DeviceRow> {
  const device = await authDevice(db, rawToken);
  if (device.role !== "owner") fail("Esto solo lo puede hacer un aparato de dueño.");
  return device;
}

async function computeEnCaja(db: D1Database, biz: BusinessRow): Promise<number> {
  const lastClose = await first<{ created_at: number }>(
    db,
    "SELECT created_at FROM cash_movements WHERE kind = 'close' ORDER BY id DESC LIMIT 1",
  );
  const since = lastClose ? lastClose.created_at : 0;
  const sales = await first<{ total: number | null }>(
    db,
    `SELECT COALESCE(SUM(s.total_cents), 0) -
            COALESCE((SELECT SUM(i.returned_qty * i.price_cents)
                      FROM sale_items i JOIN sales s2 ON s2.id = i.sale_id
                      WHERE s2.payment = 'cash' AND s2.status = 'ok' AND s2.created_at > ?), 0)
            AS total
     FROM sales s
     WHERE s.payment = 'cash' AND s.status = 'ok' AND s.created_at > ?`,
    since,
    since,
  );
  const movements = await first<{ total: number | null }>(
    db,
    `SELECT COALESCE(SUM(CASE WHEN kind = 'in' THEN amount_cents
                              WHEN kind = 'out' THEN -amount_cents ELSE 0 END), 0) AS total
     FROM cash_movements WHERE created_at > ?`,
    since,
  );
  return biz.cash_fund_cents + (sales?.total ?? 0) + (movements?.total ?? 0);
}

interface SaleItemInput {
  productId: number | null;
  name: string;
  category: string;
  priceCents: number;
  costCents: number | null;
  qty: number;
}

function parseSaleItems(raw: unknown): SaleItemInput[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 200)
    fail("La venta tiene que tener entre 1 y 200 líneas.");
  return raw.map((item) => {
    if (typeof item !== "object" || item == null) fail("Línea de venta no válida.");
    const args = item as Args;
    return {
      productId: nullableInt(args, "productId", 1, Number.MAX_SAFE_INTEGER),
      name: reqString(args, "name", 1, 120),
      category: reqString(args, "category", 1, 60),
      priceCents: reqInt(args, "priceCents", 0, 100000000),
      costCents: nullableInt(args, "costCents", 0, 100000000),
      qty: reqInt(args, "qty", 1, 9999),
    };
  });
}

async function createSale(
  db: D1Database,
  device: DeviceRow,
  input: {
    items: SaleItemInput[];
    payment: "cash" | "card";
    clientKey: string;
    tableName: string | null;
    createdAtMs?: number;
  },
): Promise<{ saleId: number; duplicate: boolean }> {
  const existing = await first<{ id: number }>(
    db,
    "SELECT id FROM sales WHERE client_key = ? LIMIT 1",
    input.clientKey,
  );
  if (existing) return { saleId: existing.id, duplicate: true };

  const totalCents = input.items.reduce((acc, it) => acc + it.priceCents * it.qty, 0);
  const createdAt = input.createdAtMs ?? Date.now();
  const sale = await first<{ id: number }>(
    db,
    `INSERT INTO sales (device_name, table_name, payment, total_cents, status, client_key, created_at)
     VALUES (?, ?, ?, ?, 'ok', ?, ?) RETURNING id`,
    device.name,
    input.tableName,
    input.payment,
    totalCents,
    input.clientKey,
    createdAt,
  );
  if (!sale) fail("No se pudo registrar la venta.");

  const catalog = await all<ProductRow>(db, "SELECT * FROM products");
  const costById = new Map(catalog.map((p) => [p.id, p.cost_cents]));
  const statements: D1Statement[] = [];
  for (const it of input.items) {
    statements.push(
      stmt(
        db,
        `INSERT INTO sale_items (sale_id, product_id, name, category, price_cents, cost_cents, qty, returned_qty)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0)`,
        sale.id,
        it.productId,
        it.name,
        it.category,
        it.priceCents,
        it.costCents ?? (it.productId != null ? (costById.get(it.productId) ?? null) : null),
        it.qty,
      ),
    );
    if (it.productId != null) {
      statements.push(
        stmt(db, "UPDATE products SET stock = stock - ? WHERE id = ?", it.qty, it.productId),
      );
    }
  }
  await runBatch(db, statements);
  return { saleId: sale.id, duplicate: false };
}

interface SaleRow {
  id: number;
  device_name: string;
  table_name: string | null;
  payment: "cash" | "card";
  total_cents: number;
  status: "ok" | "voided";
  created_at: number;
}

interface SaleItemRow {
  id: number;
  sale_id: number;
  product_id: number | null;
  name: string;
  category: string;
  price_cents: number;
  cost_cents: number | null;
  qty: number;
  returned_qty: number;
}

async function salesWithItems(db: D1Database, fromMs: number, toMs: number) {
  const rows = await all<SaleRow>(
    db,
    "SELECT * FROM sales WHERE created_at >= ? AND created_at <= ? ORDER BY created_at DESC",
    fromMs,
    toMs,
  );
  if (rows.length === 0) return [];
  const placeholders = rows.map(() => "?").join(", ");
  const items = await all<SaleItemRow>(
    db,
    `SELECT * FROM sale_items WHERE sale_id IN (${placeholders}) ORDER BY id ASC`,
    ...rows.map((r) => r.id),
  );
  const bySale = new Map<number, SaleItemRow[]>();
  for (const it of items) {
    const list = bySale.get(it.sale_id) ?? [];
    list.push(it);
    bySale.set(it.sale_id, list);
  }
  return rows.map((s) => ({
    id: s.id,
    deviceName: s.device_name,
    tableName: s.table_name,
    payment: s.payment,
    totalCents: s.total_cents,
    status: s.status,
    createdAtMs: s.created_at,
    items: (bySale.get(s.id) ?? []).map((it) => ({
      id: it.id,
      productId: it.product_id,
      name: it.name,
      category: it.category,
      priceCents: it.price_cents,
      costCents: it.cost_cents,
      qty: it.qty,
      returnedQty: it.returned_qty,
    })),
  }));
}

// ---------- acciones ----------

type Handler = (db: D1Database, args: Args) => Promise<unknown>;
const ok = { ok: true } as const;

const actions: Record<string, Handler> = {
  async bootstrap(db) {
    const biz = await getBusiness(db);
    return { configured: biz != null, businessName: biz?.name ?? null };
  },

  async setup(db, args) {
    if (await getBusiness(db)) fail("Este negocio ya está configurado.");
    const ownerPin = code(args, "ownerPin");
    const tpvCode = code(args, "tpvCode");
    if (ownerPin === tpvCode)
      fail("El PIN de dueño y el código del TPV tienen que ser distintos.");
    const now = Date.now();
    await runBatch(db, [
      stmt(
        db,
        `INSERT INTO business (id, name, tpv_slots, owner_slots, owner_pin_hash, tpv_code_hash, cash_fund_cents, vat_rate, created_at)
         VALUES (1, ?, ?, ?, ?, ?, 0, 10, ?)`,
        reqString(args, "businessName", 1, 80),
        reqInt(args, "tpvSlots", 1, 50),
        reqInt(args, "ownerSlots", 1, 50),
        await sha256(ownerPin),
        await sha256(tpvCode),
        now,
      ),
      stmt(
        db,
        "INSERT INTO devices (role, name, token_hash, created_at, last_seen_at) VALUES ('owner', ?, ?, ?, ?)",
        reqString(args, "deviceName", 1, 60),
        await sha256(token(args)),
        now,
        now,
      ),
    ]);
    return ok;
  },

  async registerDevice(db, args) {
    const biz = await requireBusiness(db);
    const role = args["role"];
    if (role !== "owner" && role !== "tpv") fail("El rol tiene que ser dueño o TPV.");
    const expected = role === "owner" ? biz.owner_pin_hash : biz.tpv_code_hash;
    if ((await sha256(code(args, "code"))) !== expected)
      fail(role === "owner" ? "El PIN de dueño no es correcto." : "El código del TPV no es correcto.");
    const tokenHash = await sha256(token(args));
    const same = await first<DeviceRow>(
      db,
      "SELECT * FROM devices WHERE token_hash = ? LIMIT 1",
      tokenHash,
    );
    if (same) return { role: same.role, deviceName: same.name };
    const linked = await all<{ id: number }>(
      db,
      "SELECT id FROM devices WHERE role = ?",
      role,
    );
    const slots = role === "owner" ? biz.owner_slots : biz.tpv_slots;
    if (linked.length >= slots)
      fail(
        role === "owner"
          ? `No quedan huecos de dueño libres (${linked.length} de ${slots}). Un dueño puede ampliarlos o liberar un aparato desde su vista.`
          : `No quedan huecos de TPV libres (${linked.length} de ${slots}). Un dueño puede ampliarlos o liberar un aparato desde su vista.`,
      );
    const deviceName = reqString(args, "deviceName", 1, 60);
    const now = Date.now();
    await run(
      db,
      "INSERT INTO devices (role, name, token_hash, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)",
      role,
      deviceName,
      tokenHash,
      now,
      now,
    );
    return { role, deviceName };
  },

  async verifyCode(db, args) {
    const biz = await requireBusiness(db);
    const device = await authDevice(db, token(args));
    const expected = device.role === "owner" ? biz.owner_pin_hash : biz.tpv_code_hash;
    if ((await sha256(code(args, "code"))) !== expected)
      fail(device.role === "owner" ? "El PIN no es correcto." : "El código no es correcto.");
    return { role: device.role, deviceName: device.name };
  },

  async getState(db, args) {
    const biz = await requireBusiness(db);
    const me = await authDevice(db, token(args));
    const dayStartMs = reqInt(args, "dayStartMs", 0, Number.MAX_SAFE_INTEGER);
    const devices = await all<DeviceRow>(db, "SELECT * FROM devices ORDER BY id ASC");
    const products = await all<ProductRow>(
      db,
      "SELECT * FROM products WHERE active = 1 ORDER BY category ASC, name ASC",
    );
    const tableRows = await all<{
      id: number;
      name: string;
      out_of_service: number;
    }>(db, "SELECT * FROM tables ORDER BY sort ASC, id ASC");
    const tableItems = await all<{
      id: number;
      table_id: number;
      product_id: number | null;
      name: string;
      price_cents: number;
      qty: number;
    }>(db, "SELECT * FROM table_items ORDER BY id ASC");
    const movements = await all<{
      id: number;
      kind: "in" | "out" | "fund" | "close";
      amount_cents: number;
      expected_cents: number | null;
      note: string;
      device_name: string;
      created_at: number;
    }>(db, "SELECT * FROM cash_movements ORDER BY id DESC LIMIT 100");
    const expenses =
      me.role === "owner"
        ? await all<{
            id: number;
            name: string;
            amount_cents: number;
            monthly: number;
            month_key: string | null;
          }>(db, "SELECT * FROM expenses ORDER BY id ASC")
        : [];
    const todaySales = (await salesWithItems(db, dayStartMs, Date.now() + 60000)).map(
      (sale) => ({
        ...sale,
        items: sale.items.map(({ costCents: _cost, ...item }) => item),
      }),
    );
    return {
      business: {
        name: biz.name,
        tpvSlots: biz.tpv_slots,
        ownerSlots: biz.owner_slots,
        cashFundCents: biz.cash_fund_cents,
        vatRate: biz.vat_rate,
      },
      me: { id: me.id, role: me.role, name: me.name },
      devices: devices.map((d) => ({
        id: d.id,
        role: d.role,
        name: d.name,
        createdAtMs: d.created_at,
        lastSeenAtMs: d.last_seen_at,
      })),
      products: products.map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category,
        priceCents: p.price_cents,
        stock: p.stock,
        lowStock: p.low_stock,
      })),
      tables: tableRows.map((t) => ({
        id: t.id,
        name: t.name,
        outOfService: t.out_of_service === 1,
        items: tableItems
          .filter((i) => i.table_id === t.id)
          .map((i) => ({
            id: i.id,
            productId: i.product_id,
            name: i.name,
            priceCents: i.price_cents,
            qty: i.qty,
          })),
      })),
      todaySales,
      movements: movements.map((m) => ({
        id: m.id,
        kind: m.kind,
        amountCents: m.amount_cents,
        expectedCents: m.expected_cents,
        note: m.note,
        deviceName: m.device_name,
        createdAtMs: m.created_at,
      })),
      expenses: expenses.map((e) => ({
        id: e.id,
        name: e.name,
        amountCents: e.amount_cents,
        monthly: e.monthly === 1,
        monthKey: e.month_key,
      })),
      enCajaCents: await computeEnCaja(db, biz),
    };
  },

  async updateBusiness(db, args) {
    await authOwner(db, token(args));
    const name = optString(args, "name", 1, 80);
    const tpvSlots = optInt(args, "tpvSlots", 1, 50);
    const ownerSlots = optInt(args, "ownerSlots", 1, 50);
    const vatRate = optInt(args, "vatRate", 0, 100);
    const devices = await all<DeviceRow>(db, "SELECT * FROM devices");
    const tpvLinked = devices.filter((d) => d.role === "tpv").length;
    const ownerLinked = devices.filter((d) => d.role === "owner").length;
    if (tpvSlots != null && tpvSlots < tpvLinked)
      fail(`Hay ${tpvLinked} TPV enlazados: libera alguno antes de bajar los huecos a ${tpvSlots}.`);
    if (ownerSlots != null && ownerSlots < ownerLinked)
      fail(
        `Hay ${ownerLinked} dueños enlazados: libera alguno antes de bajar los huecos a ${ownerSlots}.`,
      );
    const biz = await requireBusiness(db);
    await run(
      db,
      "UPDATE business SET name = ?, tpv_slots = ?, owner_slots = ?, vat_rate = ? WHERE id = 1",
      name ?? biz.name,
      tpvSlots ?? biz.tpv_slots,
      ownerSlots ?? biz.owner_slots,
      vatRate ?? biz.vat_rate,
    );
    return ok;
  },

  async changeCodes(db, args) {
    await authOwner(db, token(args));
    const biz = await requireBusiness(db);
    const ownerPin = optCode(args, "ownerPin");
    const tpvCode = optCode(args, "tpvCode");
    const newOwnerHash = ownerPin ? await sha256(ownerPin) : biz.owner_pin_hash;
    const newTpvHash = tpvCode ? await sha256(tpvCode) : biz.tpv_code_hash;
    if (newOwnerHash === newTpvHash)
      fail("El PIN de dueño y el código del TPV tienen que ser distintos.");
    await run(
      db,
      "UPDATE business SET owner_pin_hash = ?, tpv_code_hash = ? WHERE id = 1",
      newOwnerHash,
      newTpvHash,
    );
    return ok;
  },

  async unlinkDevice(db, args) {
    const me = await authOwner(db, token(args));
    const deviceId = reqInt(args, "deviceId", 1, Number.MAX_SAFE_INTEGER);
    if (deviceId === me.id)
      fail("No puedes liberar tu propio aparato desde aquí, te quedarías fuera.");
    await run(db, "DELETE FROM devices WHERE id = ?", deviceId);
    return ok;
  },

  async renameDevice(db, args) {
    await authOwner(db, token(args));
    await run(
      db,
      "UPDATE devices SET name = ? WHERE id = ?",
      reqString(args, "name", 1, 60),
      reqInt(args, "deviceId", 1, Number.MAX_SAFE_INTEGER),
    );
    return ok;
  },

  async upsertProduct(db, args) {
    await authOwner(db, token(args));
    const id = nullableInt(args, "id", 1, Number.MAX_SAFE_INTEGER);
    const values = {
      name: reqString(args, "name", 1, 120),
      category: reqString(args, "category", 1, 60),
      priceCents: reqInt(args, "priceCents", 0, 100000000),
      costCents: nullableInt(args, "costCents", 0, 100000000),
      stock: reqInt(args, "stock", -99999, 999999),
      lowStock: reqInt(args, "lowStock", 0, 99999),
    };
    const update = async (productId: number) => {
      await run(
        db,
        `UPDATE products SET name = ?, category = ?, price_cents = ?, cost_cents = ?,
         stock = ?, low_stock = ?, active = 1 WHERE id = ?`,
        values.name,
        values.category,
        values.priceCents,
        values.costCents,
        values.stock,
        values.lowStock,
        productId,
      );
    };
    if (id != null) {
      await update(id);
      return { id, created: false };
    }
    const allProducts = await all<ProductRow>(db, "SELECT * FROM products");
    const existing = allProducts.find(
      (p) =>
        p.name.trim().toLowerCase() === values.name.toLowerCase() &&
        p.category.trim().toLowerCase() === values.category.toLowerCase(),
    );
    if (existing) {
      await update(existing.id);
      return { id: existing.id, created: false };
    }
    const row = await first<{ id: number }>(
      db,
      `INSERT INTO products (name, category, price_cents, cost_cents, stock, low_stock, active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?) RETURNING id`,
      values.name,
      values.category,
      values.priceCents,
      values.costCents,
      values.stock,
      values.lowStock,
      Date.now(),
    );
    if (!row) fail("No se pudo guardar el producto.");
    return { id: row.id, created: true };
  },

  async deleteProduct(db, args) {
    await authOwner(db, token(args));
    await run(
      db,
      "UPDATE products SET active = 0 WHERE id = ?",
      reqInt(args, "id", 1, Number.MAX_SAFE_INTEGER),
    );
    return ok;
  },

  async restock(db, args) {
    await authDevice(db, token(args));
    await run(
      db,
      "UPDATE products SET stock = stock + ? WHERE id = ?",
      reqInt(args, "qty", 1, 99999),
      reqInt(args, "productId", 1, Number.MAX_SAFE_INTEGER),
    );
    return ok;
  },

  async importProducts(db, args) {
    await authOwner(db, token(args));
    const mode = args["mode"];
    if (mode !== "merge" && mode !== "replace") fail("Modo de importación no válido.");
    const rawItems = args["items"];
    if (!Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > 5000)
      fail("La importación tiene que traer entre 1 y 5000 productos.");
    const items = rawItems.map((item) => {
      if (typeof item !== "object" || item == null) fail("Producto no válido en la importación.");
      const a = item as Args;
      return {
        name: reqString(a, "name", 1, 120),
        category: reqString(a, "category", 1, 60),
        priceCents: reqInt(a, "priceCents", 0, 100000000),
        costCents: nullableInt(a, "costCents", 0, 100000000),
        stock: reqInt(a, "stock", -99999, 999999),
        lowStock: reqInt(a, "lowStock", 0, 99999),
      };
    });
    const statements: D1Statement[] = [];
    if (mode === "replace") statements.push(stmt(db, "UPDATE products SET active = 0"));
    const allProducts = await all<ProductRow>(db, "SELECT * FROM products");
    const byKey = new Map(
      allProducts.map((p) => [
        `${p.name.trim().toLowerCase()}|${p.category.trim().toLowerCase()}`,
        p,
      ]),
    );
    let created = 0;
    let updated = 0;
    const now = Date.now();
    for (const item of items) {
      const key = `${item.name.toLowerCase()}|${item.category.toLowerCase()}`;
      const existing = byKey.get(key);
      if (existing) {
        statements.push(
          stmt(
            db,
            `UPDATE products SET name = ?, category = ?, price_cents = ?, cost_cents = ?,
             stock = ?, low_stock = ?, active = 1 WHERE id = ?`,
            item.name,
            item.category,
            item.priceCents,
            item.costCents,
            item.stock,
            item.lowStock,
            existing.id,
          ),
        );
        updated += 1;
      } else {
        statements.push(
          stmt(
            db,
            `INSERT INTO products (name, category, price_cents, cost_cents, stock, low_stock, active, created_at)
             VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
            item.name,
            item.category,
            item.priceCents,
            item.costCents,
            item.stock,
            item.lowStock,
            now,
          ),
        );
        // Marca el hueco para no insertar dos veces el mismo producto en un lote.
        byKey.set(key, { id: -1 } as ProductRow);
        created += 1;
      }
    }
    await runBatch(db, statements);
    return { created, updated };
  },

  async addTables(db, args) {
    await authOwner(db, token(args));
    const rawNames = args["names"];
    if (!Array.isArray(rawNames) || rawNames.length < 1 || rawNames.length > 200)
      fail("Hay que indicar entre 1 y 200 mesas.");
    const names = rawNames.map((name) => {
      if (typeof name !== "string" || name.trim().length < 1 || name.trim().length > 40)
        fail("Nombre de mesa no válido.");
      return name.trim();
    });
    const existing = await all<{ sort: number }>(db, "SELECT sort FROM tables");
    let sort = existing.reduce((acc, t) => Math.max(acc, t.sort), 0);
    const statements = names.map((name) => {
      sort += 1;
      return stmt(
        db,
        "INSERT INTO tables (name, out_of_service, sort) VALUES (?, 0, ?)",
        name,
        sort,
      );
    });
    await runBatch(db, statements);
    return ok;
  },

  async updateTable(db, args) {
    await authOwner(db, token(args));
    const id = reqInt(args, "id", 1, Number.MAX_SAFE_INTEGER);
    const name = optString(args, "name", 1, 40);
    const outOfService = optBool(args, "outOfService");
    const current = await first<{ name: string; out_of_service: number }>(
      db,
      "SELECT name, out_of_service FROM tables WHERE id = ?",
      id,
    );
    if (!current) fail("Esa mesa ya no existe.");
    await run(
      db,
      "UPDATE tables SET name = ?, out_of_service = ? WHERE id = ?",
      name ?? current.name,
      outOfService == null ? current.out_of_service : outOfService ? 1 : 0,
      id,
    );
    return ok;
  },

  async deleteTable(db, args) {
    await authOwner(db, token(args));
    const id = reqInt(args, "id", 1, Number.MAX_SAFE_INTEGER);
    await runBatch(db, [
      stmt(db, "DELETE FROM table_items WHERE table_id = ?", id),
      stmt(db, "DELETE FROM tables WHERE id = ?", id),
    ]);
    return ok;
  },

  async tableAddItem(db, args) {
    await authDevice(db, token(args));
    const tableId = reqInt(args, "tableId", 1, Number.MAX_SAFE_INTEGER);
    const productId = reqInt(args, "productId", 1, Number.MAX_SAFE_INTEGER);
    const qty = reqInt(args, "qty", 1, 999);
    const product = await first<ProductRow>(
      db,
      "SELECT * FROM products WHERE id = ? LIMIT 1",
      productId,
    );
    if (!product) fail("Ese producto ya no existe.");
    const existing = await first<{ id: number; qty: number }>(
      db,
      "SELECT id, qty FROM table_items WHERE table_id = ? AND product_id = ? LIMIT 1",
      tableId,
      productId,
    );
    if (existing) {
      await run(
        db,
        "UPDATE table_items SET qty = ? WHERE id = ?",
        existing.qty + qty,
        existing.id,
      );
    } else {
      await run(
        db,
        `INSERT INTO table_items (table_id, product_id, name, price_cents, cost_cents, qty, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        tableId,
        product.id,
        product.name,
        product.price_cents,
        product.cost_cents,
        qty,
        Date.now(),
      );
    }
    return ok;
  },

  async tableRemoveItem(db, args) {
    await authDevice(db, token(args));
    const itemId = reqInt(args, "itemId", 1, Number.MAX_SAFE_INTEGER);
    const qty = args["qty"] == null ? 1 : reqInt(args, "qty", 1, 999);
    const item = await first<{ id: number; qty: number }>(
      db,
      "SELECT id, qty FROM table_items WHERE id = ? LIMIT 1",
      itemId,
    );
    if (!item) return ok;
    if (item.qty <= qty) {
      await run(db, "DELETE FROM table_items WHERE id = ?", item.id);
    } else {
      await run(db, "UPDATE table_items SET qty = ? WHERE id = ?", item.qty - qty, item.id);
    }
    return ok;
  },

  async tableCharge(db, args) {
    const device = await authDevice(db, token(args));
    const tableId = reqInt(args, "tableId", 1, Number.MAX_SAFE_INTEGER);
    const payment = args["payment"];
    if (payment !== "cash" && payment !== "card") fail("Forma de pago no válida.");
    const table = await first<{ id: number; name: string }>(
      db,
      "SELECT id, name FROM tables WHERE id = ? LIMIT 1",
      tableId,
    );
    if (!table) fail("Esa mesa ya no existe.");
    const items = await all<{
      product_id: number | null;
      name: string;
      price_cents: number;
      cost_cents: number | null;
      qty: number;
    }>(db, "SELECT * FROM table_items WHERE table_id = ?", tableId);
    if (items.length === 0) fail("La mesa no tiene consumiciones que cobrar.");
    const products = await all<ProductRow>(db, "SELECT * FROM products");
    const catById = new Map(products.map((p) => [p.id, p.category]));
    const { saleId } = await createSale(db, device, {
      items: items.map((i) => ({
        productId: i.product_id,
        name: i.name,
        category: (i.product_id != null && catById.get(i.product_id)) || "General",
        priceCents: i.price_cents,
        costCents: i.cost_cents,
        qty: i.qty,
      })),
      payment,
      clientKey: reqString(args, "clientKey", 8, 100),
      tableName: table.name,
    });
    await run(db, "DELETE FROM table_items WHERE table_id = ?", tableId);
    return { saleId };
  },

  async createSale(db, args) {
    const device = await authDevice(db, token(args));
    const payment = args["payment"];
    if (payment !== "cash" && payment !== "card") fail("Forma de pago no válida.");
    const createdAtMs = optInt(args, "createdAtMs", 0, Number.MAX_SAFE_INTEGER);
    return createSale(db, device, {
      items: parseSaleItems(args["items"]),
      payment,
      clientKey: reqString(args, "clientKey", 8, 100),
      tableName: null,
      createdAtMs:
        createdAtMs == null ? undefined : Math.min(createdAtMs, Date.now() + 60000),
    });
  },

  async returnItem(db, args) {
    await authDevice(db, token(args));
    const saleItemId = reqInt(args, "saleItemId", 1, Number.MAX_SAFE_INTEGER);
    const qty = reqInt(args, "qty", 1, 9999);
    const item = await first<SaleItemRow>(
      db,
      "SELECT * FROM sale_items WHERE id = ? LIMIT 1",
      saleItemId,
    );
    if (!item) fail("Esa línea de venta ya no existe.");
    const sale = await first<SaleRow>(
      db,
      "SELECT * FROM sales WHERE id = ? LIMIT 1",
      item.sale_id,
    );
    if (!sale || sale.status === "voided") fail("Esa venta ya está anulada.");
    const returnable = item.qty - item.returned_qty;
    if (qty > returnable)
      fail(`Solo quedan ${returnable} unidades por devolver de ${item.name}.`);
    const statements = [
      stmt(
        db,
        "UPDATE sale_items SET returned_qty = ? WHERE id = ?",
        item.returned_qty + qty,
        item.id,
      ),
    ];
    if (item.product_id != null) {
      statements.push(
        stmt(db, "UPDATE products SET stock = stock + ? WHERE id = ?", qty, item.product_id),
      );
    }
    await runBatch(db, statements);
    return ok;
  },

  async voidSale(db, args) {
    await authDevice(db, token(args));
    const saleId = reqInt(args, "saleId", 1, Number.MAX_SAFE_INTEGER);
    const sale = await first<SaleRow>(db, "SELECT * FROM sales WHERE id = ? LIMIT 1", saleId);
    if (!sale) fail("Esa venta ya no existe.");
    if (sale.status === "voided") fail("Esa venta ya está anulada.");
    const items = await all<SaleItemRow>(
      db,
      "SELECT * FROM sale_items WHERE sale_id = ?",
      sale.id,
    );
    const statements: D1Statement[] = [];
    for (const item of items) {
      const back = item.qty - item.returned_qty;
      if (item.product_id != null && back > 0) {
        statements.push(
          stmt(db, "UPDATE products SET stock = stock + ? WHERE id = ?", back, item.product_id),
        );
      }
    }
    statements.push(stmt(db, "UPDATE sales SET status = 'voided' WHERE id = ?", sale.id));
    await runBatch(db, statements);
    return ok;
  },

  async setFund(db, args) {
    const device = await authOwner(db, token(args));
    const amountCents = reqInt(args, "amountCents", 0, 100000000);
    await runBatch(db, [
      stmt(db, "UPDATE business SET cash_fund_cents = ? WHERE id = 1", amountCents),
      stmt(
        db,
        `INSERT INTO cash_movements (kind, amount_cents, expected_cents, note, device_name, created_at)
         VALUES ('fund', ?, NULL, 'Fondo inicial', ?, ?)`,
        amountCents,
        device.name,
        Date.now(),
      ),
    ]);
    return ok;
  },

  async cashMovement(db, args) {
    const device = await authOwner(db, token(args));
    const kind = args["kind"];
    if (kind !== "in" && kind !== "out") fail("Tipo de movimiento no válido.");
    await run(
      db,
      `INSERT INTO cash_movements (kind, amount_cents, expected_cents, note, device_name, created_at)
       VALUES (?, ?, NULL, ?, ?, ?)`,
      kind,
      reqInt(args, "amountCents", 1, 100000000),
      optString(args, "note", 0, 120) ?? "",
      device.name,
      Date.now(),
    );
    return ok;
  },

  async closeCash(db, args) {
    const device = await authDevice(db, token(args));
    const countedCents = reqInt(args, "countedCents", 0, 100000000);
    const biz = await requireBusiness(db);
    const expected = await computeEnCaja(db, biz);
    await runBatch(db, [
      stmt(
        db,
        `INSERT INTO cash_movements (kind, amount_cents, expected_cents, note, device_name, created_at)
         VALUES ('close', ?, ?, 'Cierre de caja', ?, ?)`,
        countedCents,
        expected,
        device.name,
        Date.now(),
      ),
      stmt(db, "UPDATE business SET cash_fund_cents = ? WHERE id = 1", countedCents),
    ]);
    return { expectedCents: expected, differenceCents: countedCents - expected };
  },

  async upsertExpense(db, args) {
    await authOwner(db, token(args));
    const id = nullableInt(args, "id", 1, Number.MAX_SAFE_INTEGER);
    const monthly = reqBool(args, "monthly");
    const monthKeyRaw = args["monthKey"];
    let monthKey: string | null = null;
    if (!monthly) {
      if (typeof monthKeyRaw !== "string" || !/^\d{4}-\d{2}$/.test(monthKeyRaw))
        fail("El mes del gasto tiene que tener formato AAAA-MM.");
      monthKey = monthKeyRaw;
    }
    const values = {
      name: reqString(args, "name", 1, 80),
      amountCents: reqInt(args, "amountCents", 0, 100000000),
    };
    if (id != null) {
      await run(
        db,
        "UPDATE expenses SET name = ?, amount_cents = ?, monthly = ?, month_key = ? WHERE id = ?",
        values.name,
        values.amountCents,
        monthly ? 1 : 0,
        monthKey,
        id,
      );
    } else {
      await run(
        db,
        `INSERT INTO expenses (name, amount_cents, monthly, month_key, created_at)
         VALUES (?, ?, ?, ?, ?)`,
        values.name,
        values.amountCents,
        monthly ? 1 : 0,
        monthKey,
        Date.now(),
      );
    }
    return ok;
  },

  async deleteExpense(db, args) {
    await authOwner(db, token(args));
    await run(
      db,
      "DELETE FROM expenses WHERE id = ?",
      reqInt(args, "id", 1, Number.MAX_SAFE_INTEGER),
    );
    return ok;
  },

  async getSalesRange(db, args) {
    await authOwner(db, token(args));
    const fromMs = reqInt(args, "fromMs", 0, Number.MAX_SAFE_INTEGER);
    const toMs = reqInt(args, "toMs", 0, Number.MAX_SAFE_INTEGER);
    return { sales: await salesWithItems(db, fromMs, toMs) };
  },

  async getProductCosts(db, args) {
    await authOwner(db, token(args));
    const products = await all<{ id: number; cost_cents: number | null }>(
      db,
      "SELECT id, cost_cents FROM products WHERE active = 1",
    );
    return { costs: products.map((p) => ({ id: p.id, costCents: p.cost_cents })) };
  },
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "same-origin",
    },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api/health") return json({ ok: true });
    if (url.pathname !== "/api") return env.ASSETS.fetch(request);
    if (request.method !== "POST") return json({ error: "Método no permitido." }, 405);
    try {
      const body = (await request.json()) as { action?: unknown; args?: unknown };
      const action = typeof body.action === "string" ? body.action : "";
      const handler = actions[action];
      if (!handler) return json({ error: "Acción no conocida." }, 400);
      const args =
        typeof body.args === "object" && body.args != null ? (body.args as Args) : {};
      const result = await handler(env.DB, args);
      return json({ result });
    } catch (error) {
      if (error instanceof UserError) return json({ error: error.message }, 400);
      console.error(error);
      return json({ error: "Ha ocurrido un error en el servidor. Reinténtalo." }, 500);
    }
  },
};
