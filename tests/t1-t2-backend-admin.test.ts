import test, { describe, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import * as nodeModule from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import type {
  AdmsIngestaDeps,
  AdmsStructuredLogEntry,
} from "../lib/checador/adms-ingesta-handler";
import type { AdmsIngestaPayload } from "../lib/validaciones/adms-ingesta.schema";

type ResolveHookContext = { parentURL?: string };
type ResolveHookResult = { url: string; shortCircuit?: boolean };
type NextResolveFn = (
  specifier: string,
  context: ResolveHookContext
) => ResolveHookResult;
type LoadHookContext = { format?: string | null };
type LoadHookResult = { format: string; source: string; shortCircuit?: boolean };
type NextLoadFn = (url: string, context: LoadHookContext) => LoadHookResult;

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

type QueryResponse = {
  data: unknown;
  error: { code?: string; message?: string } | null;
  count?: number | null;
};

interface MockFilter {
  op: "eq" | "in" | "gte" | "lte";
  col: string;
  val: unknown;
}

interface MockQueryCapture {
  table: string;
  op: "select" | "insert" | "update";
  selectColumns?: string;
  payload?: unknown;
  filters: MockFilter[];
  range?: [number, number];
}

interface MockRpcCapture {
  fn: string;
  args: Record<string, unknown>;
}

interface HarnessState {
  authUser: { id: string } | null;
  authError: { message: string } | null;
  perfilRow: { rol: "ADMINISTRADOR" | "SUPERVISOR"; activo: boolean } | null;
  perfilError: { code?: string; message?: string } | null;
  adminClientCreations: number;
  tableHandlers: Record<
    string,
    (capture: MockQueryCapture) => QueryResponse | Promise<QueryResponse>
  >;
  rpcHandler: (
    fn: string,
    args: Record<string, unknown>
  ) => QueryResponse | Promise<QueryResponse>;
  captures: MockQueryCapture[];
  rpcCaptures: MockRpcCapture[];
  revalidatedPaths: string[];
}

const ADMIN_ID = "11111111-1111-4111-8111-111111111111";
const DISPOSITIVO_ID = "22222222-2222-4222-8222-222222222222";
const EMPLEADO_ID = "33333333-3333-4333-8333-333333333333";
const EVENTO_ID_1 = "44444444-4444-4444-8444-444444444401";
const EVENTO_ID_2 = "44444444-4444-4444-8444-444444444402";
const EVENTO_ID_3 = "44444444-4444-4444-8444-444444444403";
const EVENTO_ID_4 = "44444444-4444-4444-8444-444444444404";
const ASISTENCIA_ID = "55555555-5555-4555-8555-555555555555";
const PRECORTE_UUID = "17c848e9-bc3f-4ea2-b287-73792c761f33";
const PRECORTE_CLAVE = "FQQ2251500481|1|2026-12-08 08:34:52|255";

const STATE: HarnessState = {
  authUser: { id: ADMIN_ID },
  authError: null,
  perfilRow: { rol: "ADMINISTRADOR", activo: true },
  perfilError: null,
  adminClientCreations: 0,
  tableHandlers: {},
  rpcHandler: () => ({ data: null, error: null }),
  captures: [],
  rpcCaptures: [],
  revalidatedPaths: [],
};

function createQueryBuilder(table: string, isServerClient: boolean) {
  const capture: MockQueryCapture = {
    table,
    op: "select",
    filters: [],
  };

  const execute = async (): Promise<QueryResponse> => {
    if (isServerClient && table === "perfiles") {
      return { data: STATE.perfilRow, error: STATE.perfilError };
    }
    STATE.captures.push({
      ...capture,
      filters: [...capture.filters],
      range: capture.range ? [capture.range[0], capture.range[1]] : undefined,
    });
    const handler = STATE.tableHandlers[table];
    if (handler) {
      return handler(capture);
    }
    return { data: [], error: null, count: 0 };
  };

  const builder = {
    select(columns?: string) {
      capture.selectColumns = columns;
      return builder;
    },
    insert(payload: unknown) {
      capture.op = "insert";
      capture.payload = payload;
      return builder;
    },
    update(payload: unknown) {
      capture.op = "update";
      capture.payload = payload;
      return builder;
    },
    eq(col: string, val: unknown) {
      capture.filters.push({ op: "eq", col, val });
      return builder;
    },
    in(col: string, val: unknown) {
      capture.filters.push({ op: "in", col, val });
      return builder;
    },
    gte(col: string, val: unknown) {
      capture.filters.push({ op: "gte", col, val });
      return builder;
    },
    lte(col: string, val: unknown) {
      capture.filters.push({ op: "lte", col, val });
      return builder;
    },
    order() {
      return builder;
    },
    range(from: number, to: number) {
      capture.range = [from, to];
      return builder;
    },
    single() {
      return execute();
    },
    maybeSingle() {
      return execute();
    },
    then<TResult1 = QueryResponse, TResult2 = never>(
      onfulfilled?: ((value: QueryResponse) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ) {
      return execute().then(onfulfilled, onrejected);
    },
  };

  return builder;
}

(globalThis as Record<string, unknown>).__NOLAN_F74A_HARNESS__ = {
  revalidatePath(p: string) {
    STATE.revalidatedPaths.push(p);
  },
  async createClient() {
    return {
      auth: {
        async getUser() {
          return {
            data: { user: STATE.authUser },
            error: STATE.authError,
          };
        },
      },
      from(table: string) {
        return createQueryBuilder(table, true);
      },
    };
  },
  createAdminClient() {
    STATE.adminClientCreations += 1;
    return {
      from(table: string) {
        return createQueryBuilder(table, false);
      },
      async rpc(fn: string, args: Record<string, unknown>) {
        STATE.rpcCaptures.push({ fn, args });
        return STATE.rpcHandler(fn, args);
      },
    };
  },
};

const registerHooksFn = (
  nodeModule as unknown as {
    registerHooks?: (hooks: {
      resolve: (
        specifier: string,
        context: ResolveHookContext,
        nextResolve: NextResolveFn
      ) => ResolveHookResult;
      load: (url: string, context: LoadHookContext, nextLoad: NextLoadFn) => LoadHookResult;
    }) => void;
  }
).registerHooks;

registerHooksFn?.({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/cache") {
      return { url: "mock:f74a-next-cache", shortCircuit: true };
    }
    if (specifier === "next/headers") {
      return { url: "mock:f74a-next-headers", shortCircuit: true };
    }
    if (specifier === "@/lib/supabase/server") {
      return { url: "mock:f74a-supabase-server", shortCircuit: true };
    }
    if (specifier === "@/lib/supabase/admin") {
      return { url: "mock:f74a-supabase-admin", shortCircuit: true };
    }
    if (specifier.startsWith("@/")) {
      const target = path.resolve(ROOT_DIR, specifier.slice(2));
      const candidateTs = `${target}.ts`;
      if (fs.existsSync(candidateTs)) {
        return { url: pathToFileURL(candidateTs).href, shortCircuit: true };
      }
    }
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (
        (specifier.startsWith("./") || specifier.startsWith("../")) &&
        context.parentURL &&
        !specifier.endsWith(".ts") &&
        !specifier.endsWith(".js") &&
        !specifier.endsWith(".mjs")
      ) {
        const parentDir = path.dirname(fileURLToPath(context.parentURL));
        const candidateTs = path.resolve(parentDir, `${specifier}.ts`);
        if (fs.existsSync(candidateTs)) {
          return { url: pathToFileURL(candidateTs).href, shortCircuit: true };
        }
      }
      throw error;
    }
  },
  load(url, context, nextLoad) {
    if (url === "mock:f74a-next-cache") {
      return {
        format: "module",
        source: `export function revalidatePath(p) { globalThis.__NOLAN_F74A_HARNESS__.revalidatePath(p); }`,
        shortCircuit: true,
      };
    }
    if (url === "mock:f74a-next-headers") {
      return {
        format: "module",
        source: `export async function headers() { return new Headers({ "x-forwarded-for": "192.168.1.99" }); }`,
        shortCircuit: true,
      };
    }
    if (url === "mock:f74a-supabase-server") {
      return {
        format: "module",
        source: `export function createClient() { return globalThis.__NOLAN_F74A_HARNESS__.createClient(); }`,
        shortCircuit: true,
      };
    }
    if (url === "mock:f74a-supabase-admin") {
      return {
        format: "module",
        source: `export function createAdminClient() { return globalThis.__NOLAN_F74A_HARNESS__.createAdminClient(); }`,
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});

const { procesarIngestaAdms, esAutoProyeccionT2Habilitada } = await import(
  "../lib/checador/adms-ingesta-handler"
);
const { hashTokenSha256Hex } = await import("../lib/checador/adms-auth");
const {
  consultarEventosBiometricosPendientes,
  reprocesarEventosBiometricos,
  resolverEventoBiometricoAdmin,
} = await import("../features/dispositivos/actions");

const TEST_SN = "FQQ2251500481";
const TEST_TOKEN = "f74a_secret_token_a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4";
const TEST_TOKEN_HASH = hashTokenSha256Hex(TEST_TOKEN);
const TEST_SERVICE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.SUPER_SECRET_SERVICE_ROLE";
const TEST_UUID = "99999999-1111-4111-8111-111111111111";
const TEST_SHA256 = "0".repeat(64);
const FIXED_NOW_MS = Date.parse("2026-12-09T18:00:10.000Z");
const FIXED_TS_SEC = Math.floor(FIXED_NOW_MS / 1000);

function buildValidPayload(
  overrides: Partial<AdmsIngestaPayload> = {}
): AdmsIngestaPayload {
  return {
    p_origen_event_uuid: TEST_UUID,
    p_numero_serie: TEST_SN,
    p_codigo_biometrico_recibido: "1",
    p_codigo_estado_original: "0",
    p_estado_interpretado: "ENTRADA",
    p_fecha_hora_dispositivo: "2026-12-09 12:00:00",
    p_fecha_hora_utc: "2026-12-09T18:00:00+00:00",
    p_zona_horaria_referencia: "America/Merida",
    p_recibido_en_receptor_utc: "2026-12-09T18:00:02.000000+00:00",
    p_clave_marcaje: `${TEST_SN}|1|2026-12-09 12:00:00|0`,
    p_linea_original: "1\t2026-12-09 12:00:00\t0\t1",
    p_payload_original: { campos_extra: ["1"] },
    p_origen_mensaje_id: 20,
    p_origen_numero_linea: 1,
    p_origen_mensaje_sha256: TEST_SHA256,
    ...overrides,
  };
}

function buildIngestaRequest(payload: AdmsIngestaPayload = buildValidPayload()): Request {
  return new Request("https://nolanbywylen.vercel.app/api/checador/adms/ingesta", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${TEST_TOKEN}`,
      "x-device-sn": payload.p_numero_serie,
      "x-request-timestamp": String(FIXED_TS_SEC),
      "x-idempotency-key": payload.p_origen_event_uuid,
    },
    body: JSON.stringify(payload),
  });
}

function buildIngestaDeps(overrides: Partial<AdmsIngestaDeps> = {}) {
  const logs: Array<{ level: "info" | "warn" | "error"; entry: AdmsStructuredLogEntry }> = [];
  const t1Calls: AdmsIngestaPayload[] = [];
  const t2Calls: string[] = [];

  const deps: AdmsIngestaDeps = {
    nowMs: () => FIXED_NOW_MS,
    env: { NODE_ENV: "production" },
    log: (level, entry) => logs.push({ level, entry }),
    lookupDevice: async () => ({
      data: {
        id: DISPOSITIVO_ID,
        identificador_serie: TEST_SN,
        activo: true,
        token_hash: TEST_TOKEN_HASH,
      },
      error: null,
    }),
    invokeIngestaRpc: async (payload) => {
      t1Calls.push(payload);
      return {
        data: {
          evento_id: EVENTO_ID_1,
          estado_procesamiento: "RECIBIDO",
          asistencia_id: null,
          fue_reintento: false,
        },
        error: null,
      };
    },
    invokeProyectarRpc: async (eventoId) => {
      t2Calls.push(eventoId);
      return {
        data: {
          resultado: "PROJECTED",
          estado_procesamiento: "PROYECTADO",
          asistencia_id: ASISTENCIA_ID,
          motivo: null,
        },
        error: null,
      };
    },
    ...overrides,
  };

  return { deps, logs, t1Calls, t2Calls };
}

beforeEach(() => {
  STATE.authUser = { id: ADMIN_ID };
  STATE.authError = null;
  STATE.perfilRow = { rol: "ADMINISTRADOR", activo: true };
  STATE.perfilError = null;
  STATE.adminClientCreations = 0;
  STATE.tableHandlers = {};
  STATE.rpcHandler = () => ({ data: null, error: null });
  STATE.captures = [];
  STATE.rpcCaptures = [];
  STATE.revalidatedPaths = [];
});

describe("F7.4a — Integración backend T1/T2 (adms-ingesta-handler)", () => {
  test("1. T1 exitoso con flag T2 desactivado (valores distintos a 'true' exacto)", async () => {
    for (const rawValue of ["", "TRUE", "1", "yes", " true "]) {
      assert.equal(
        esAutoProyeccionT2Habilitada({ ADMS_T2_AUTO_PROJECT_ENABLED: rawValue }),
        false
      );
      const { deps, t1Calls, t2Calls } = buildIngestaDeps({
        env: { NODE_ENV: "production", ADMS_T2_AUTO_PROJECT_ENABLED: rawValue },
      });
      const res = await procesarIngestaAdms(buildIngestaRequest(), deps);
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), {
        ok: true,
        evento_id: EVENTO_ID_1,
        estado_procesamiento: "RECIBIDO",
        asistencia_id: null,
        fue_reintento: false,
      });
      assert.equal(t1Calls.length, 1);
      assert.equal(t2Calls.length, 0);
    }
  });

  test("2. T1 exitoso con variable ADMS_T2_AUTO_PROJECT_ENABLED ausente", async () => {
    assert.equal(esAutoProyeccionT2Habilitada({}), false);
    const { deps, t1Calls, t2Calls } = buildIngestaDeps({
      env: { NODE_ENV: "production" },
    });
    const res = await procesarIngestaAdms(buildIngestaRequest(), deps);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      ok: true,
      evento_id: EVENTO_ID_1,
      estado_procesamiento: "RECIBIDO",
      asistencia_id: null,
      fue_reintento: false,
    });
    assert.equal(t1Calls.length, 1);
    assert.equal(t2Calls.length, 0);
  });

  test("3. T1 exitoso con flag T2 igual a 'false'", async () => {
    const { deps, t1Calls, t2Calls } = buildIngestaDeps({
      env: { NODE_ENV: "production", ADMS_T2_AUTO_PROJECT_ENABLED: "false" },
    });
    const res = await procesarIngestaAdms(buildIngestaRequest(), deps);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      ok: true,
      evento_id: EVENTO_ID_1,
      estado_procesamiento: "RECIBIDO",
      asistencia_id: null,
      fue_reintento: false,
    });
    assert.equal(t1Calls.length, 1);
    assert.equal(t2Calls.length, 0);
  });

  test("4. T1 exitoso con flag T2 igual a 'true' y T2 proyectado", async () => {
    const { deps, logs, t1Calls, t2Calls } = buildIngestaDeps({
      env: { NODE_ENV: "production", ADMS_T2_AUTO_PROJECT_ENABLED: "true" },
    });
    const res = await procesarIngestaAdms(buildIngestaRequest(), deps);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      ok: true,
      evento_id: EVENTO_ID_1,
      estado_procesamiento: "PROYECTADO",
      asistencia_id: ASISTENCIA_ID,
      fue_reintento: false,
      t2_ejecutado: true,
      t2_resultado: "PROJECTED",
    });
    assert.equal(t1Calls.length, 1);
    assert.deepEqual(t2Calls, [EVENTO_ID_1]);
    assert.equal(logs[0]?.level, "info");
    assert.equal(logs[0]?.entry.t2_enabled, true);
    assert.equal(logs[0]?.entry.t2_outcome, "PROJECTED");
  });

  test("5. T1 exitoso con flag T2 igual a 'true' y T2 pendiente de revisión", async () => {
    const { deps, logs, t2Calls } = buildIngestaDeps({
      env: { NODE_ENV: "production", ADMS_T2_AUTO_PROJECT_ENABLED: "true" },
      invokeProyectarRpc: async (eventoId) => {
        t2Calls.push(eventoId);
        return {
          data: {
            resultado: "PENDIENTE_REVISION",
            estado_procesamiento: "PENDIENTE_REVISION",
            asistencia_id: null,
            motivo: "VINCULACION_BIOMETRICA_NO_ENCONTRADA: 1",
          },
          error: null,
        };
      },
    });
    const res = await procesarIngestaAdms(buildIngestaRequest(), deps);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      ok: true,
      evento_id: EVENTO_ID_1,
      estado_procesamiento: "PENDIENTE_REVISION",
      asistencia_id: null,
      fue_reintento: false,
      t2_ejecutado: true,
      t2_resultado: "PENDIENTE_REVISION",
    });
    assert.deepEqual(t2Calls, [EVENTO_ID_1]);
    assert.equal(logs[0]?.entry.t2_outcome, "PENDIENTE_REVISION");
  });

  test("6. T1 exitoso y T2 fallido (error RPC o excepción): HTTP 200 de T1 se conserva sin reintentos", async () => {
    // Caso 6a: T2 retorna error estructurado
    const cErr = buildIngestaDeps({
      env: { NODE_ENV: "production", ADMS_T2_AUTO_PROJECT_ENABLED: "true" },
      invokeProyectarRpc: async (eventoId) => {
        cErr.t2Calls.push(eventoId);
        return {
          data: null,
          error: {
            code: "40001",
            message: `serialization failure token=${TEST_TOKEN} key=${TEST_SERVICE_KEY}`,
          },
        };
      },
    });
    const resErr = await procesarIngestaAdms(buildIngestaRequest(), cErr.deps);
    assert.equal(resErr.status, 200);
    assert.deepEqual(await resErr.json(), {
      ok: true,
      evento_id: EVENTO_ID_1,
      estado_procesamiento: "RECIBIDO",
      asistencia_id: null,
      fue_reintento: false,
      t2_ejecutado: true,
      t2_resultado: "T2_ERROR",
    });
    assert.equal(cErr.t2Calls.length, 1);
    assert.equal(cErr.logs[0]?.level, "error");
    assert.equal(cErr.logs[0]?.entry.t2_outcome, "T2_ERROR");
    assert.equal(cErr.logs[0]?.entry.t2_pg_code, "40001");

    // Caso 6b: T2 lanza excepción no controlada
    const cThrow = buildIngestaDeps({
      env: { NODE_ENV: "production", ADMS_T2_AUTO_PROJECT_ENABLED: "true" },
      invokeProyectarRpc: async (eventoId) => {
        cThrow.t2Calls.push(eventoId);
        throw new Error(`boom ${TEST_SERVICE_KEY} ${TEST_TOKEN_HASH}`);
      },
    });
    const resThrow = await procesarIngestaAdms(buildIngestaRequest(), cThrow.deps);
    assert.equal(resThrow.status, 200);
    const bodyThrow = (await resThrow.json()) as Record<string, unknown>;
    assert.equal(bodyThrow.ok, true);
    assert.equal(bodyThrow.estado_procesamiento, "RECIBIDO");
    assert.equal(bodyThrow.t2_resultado, "T2_ERROR");
    assert.equal(cThrow.t2Calls.length, 1);
  });

  test("7. T1 fallido: T2 nunca se ejecuta (ni ante 422 ni ante 503)", async () => {
    for (const [pgCode, expectedStatus] of [
      ["23514", 422],
      ["08006", 503],
    ] as const) {
      const ctx = buildIngestaDeps({
        env: { NODE_ENV: "production", ADMS_T2_AUTO_PROJECT_ENABLED: "true" },
        invokeIngestaRpc: async () => ({
          data: null,
          error: { code: pgCode, message: "db failure" },
        }),
      });
      const res = await procesarIngestaAdms(buildIngestaRequest(), ctx.deps);
      assert.equal(res.status, expectedStatus);
      assert.equal(ctx.t2Calls.length, 0);
    }
  });

  test("8. Reintento de T1: conserva idempotencia y no duplica el evento", async () => {
    const vistos = new Map<string, string>();
    const ctx = buildIngestaDeps({
      env: { NODE_ENV: "production", ADMS_T2_AUTO_PROJECT_ENABLED: "false" },
      invokeIngestaRpc: async (payload) => {
        const previo = vistos.get(payload.p_origen_event_uuid);
        if (previo) {
          return {
            data: {
              evento_id: previo,
              estado_procesamiento: "RECIBIDO",
              asistencia_id: null,
              fue_reintento: true,
            },
            error: null,
          };
        }
        vistos.set(payload.p_origen_event_uuid, EVENTO_ID_1);
        return {
          data: {
            evento_id: EVENTO_ID_1,
            estado_procesamiento: "RECIBIDO",
            asistencia_id: null,
            fue_reintento: false,
          },
          error: null,
        };
      },
    });

    const r1 = await procesarIngestaAdms(buildIngestaRequest(), ctx.deps);
    const r2 = await procesarIngestaAdms(buildIngestaRequest(), ctx.deps);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    const b1 = (await r1.json()) as { evento_id: string; fue_reintento: boolean };
    const b2 = (await r2.json()) as { evento_id: string; fue_reintento: boolean };
    assert.equal(b1.fue_reintento, false);
    assert.equal(b2.fue_reintento, true);
    assert.equal(b2.evento_id, b1.evento_id);
    assert.equal(vistos.size, 1);
    assert.equal(ctx.t2Calls.length, 0);
  });
});

describe("F7.4a — Acciones administrativas de eventos biométricos", () => {
  test("9. La acción de consulta exige administrador antes de service_role y no expone token_hash", async () => {
    // Sin sesión
    STATE.authUser = null;
    const rNoAuth = await consultarEventosBiometricosPendientes();
    assert.equal(rNoAuth.success, false);
    assert.equal(STATE.adminClientCreations, 0);

    // SUPERVISOR rechazado
    STATE.authUser = { id: ADMIN_ID };
    STATE.perfilRow = { rol: "SUPERVISOR", activo: true };
    const rSup = await consultarEventosBiometricosPendientes();
    assert.equal(rSup.success, false);
    assert.equal(STATE.adminClientCreations, 0);

    // ADMINISTRADOR activo sí consulta paginado y sin token_hash
    STATE.perfilRow = { rol: "ADMINISTRADOR", activo: true };
    STATE.tableHandlers.eventos_biometricos_crudos = () => ({
      data: [
        {
          id: EVENTO_ID_1,
          origen_event_uuid: TEST_UUID,
          dispositivo_id: DISPOSITIVO_ID,
          numero_serie: TEST_SN,
          codigo_biometrico_recibido: "001",
          codigo_estado_original: "0",
          estado_interpretado: "ENTRADA",
          fecha_hora_dispositivo: "2026-12-09 12:00:00",
          fecha_hora_utc: "2026-12-09T18:00:00Z",
          zona_horaria_referencia: "America/Merida",
          recibido_en_receptor_utc: "2026-12-09T18:00:02Z",
          recibido_en_nolan_utc: "2026-12-09T18:00:03Z",
          es_duplicado_probable: false,
          duplicado_de_evento_id: null,
          empleado_id: null,
          vinculacion_biometrica_id: null,
          estado_procesamiento: "PENDIENTE_REVISION",
          motivo_revision: "VINCULACION_BIOMETRICA_NO_ENCONTRADA: 001",
          procesado_en: "2026-12-09T18:00:04Z",
          revisado_por_perfil_id: null,
          asistencia_id: null,
        },
      ],
      error: null,
      count: 1,
    });
    STATE.tableHandlers.dispositivos = () => ({
      data: [
        {
          id: DISPOSITIVO_ID,
          identificador_serie: TEST_SN,
          nombre: "ZKTeco Taller",
          modelo: "ZKTeco M2-LR",
          activo: true,
        },
      ],
      error: null,
    });

    const rOk = await consultarEventosBiometricosPendientes({
      pagina: 1,
      tamanoPagina: 10,
      estados: ["PENDIENTE_REVISION", "RECIBIDO"],
      dispositivoId: DISPOSITIVO_ID,
      fechaDesde: "2026-12-09",
      fechaHasta: "2026-12-09",
    });

    assert.equal(rOk.success, true);
    assert.equal(rOk.total, 1);
    assert.equal(rOk.totalPaginas, 1);
    assert.equal(rOk.eventos.length, 1);
    assert.equal(rOk.eventos[0]?.dispositivo?.nombre, "ZKTeco Taller");
    const dispCapture = STATE.captures.find((c) => c.table === "dispositivos");
    assert.ok(dispCapture?.selectColumns);
    assert.equal(dispCapture.selectColumns.includes("token_hash"), false);
  });

  test("10. La acción de reprocesamiento exige administrador antes de service_role", async () => {
    STATE.authUser = null;
    const rNoAuth = await reprocesarEventosBiometricos({ eventoIds: [EVENTO_ID_1] });
    assert.equal(rNoAuth.success, false);
    assert.equal(STATE.adminClientCreations, 0);
    assert.equal(STATE.rpcCaptures.length, 0);

    STATE.authUser = { id: ADMIN_ID };
    STATE.perfilRow = { rol: "SUPERVISOR", activo: true };
    const rSup = await reprocesarEventosBiometricos({ eventoIds: [EVENTO_ID_1] });
    assert.equal(rSup.success, false);
    assert.equal(STATE.adminClientCreations, 0);
    assert.equal(STATE.rpcCaptures.length, 0);
  });

  test("11. No se permite reprocesar más de 50 eventos por operación", async () => {
    const ids51 = Array.from(
      { length: 51 },
      (_, i) => `44444444-4444-4444-8444-${String(i + 1).padStart(12, "0")}`
    );
    const res51 = await reprocesarEventosBiometricos({ eventoIds: ids51 });
    assert.equal(res51.success, false);
    assert.match(res51.error ?? "", /máximo de 50/i);
    assert.equal(STATE.adminClientCreations, 0);
    assert.equal(STATE.rpcCaptures.length, 0);
  });

  test("12. No se permite reprocesar eventos ya proyectados", async () => {
    STATE.tableHandlers.eventos_biometricos_crudos = () => ({
      data: [
        {
          id: EVENTO_ID_1,
          origen_event_uuid: TEST_UUID,
          clave_marcaje: "SN|1|2026-12-09 12:00:00|0",
          estado_procesamiento: "PROYECTADO",
          asistencia_id: ASISTENCIA_ID,
          dispositivo_id: DISPOSITIVO_ID,
          codigo_biometrico_recibido: "1",
        },
      ],
      error: null,
    });
    STATE.tableHandlers.eventos_biometricos_precorte_conocidos = () => ({
      data: [],
      error: null,
    });
    STATE.tableHandlers.registros_auditoria = () => ({ data: null, error: null });

    const res = await reprocesarEventosBiometricos({ eventoIds: [EVENTO_ID_1] });
    assert.equal(res.success, true);
    assert.equal(res.resumen?.procesados, 0);
    assert.equal(res.resumen?.omitidos, 1);
    assert.equal(res.resultados?.[0]?.resultado, "OMITIDO_YA_PROYECTADO");
    assert.equal(STATE.rpcCaptures.length, 0);
  });

  test("13. Los eventos excluidos históricos y de precorte no se reprocesan", async () => {
    STATE.tableHandlers.eventos_biometricos_crudos = () => ({
      data: [
        {
          id: EVENTO_ID_1,
          origen_event_uuid: PRECORTE_UUID,
          clave_marcaje: "OTRA_CLAVE",
          estado_procesamiento: "RECIBIDO",
          asistencia_id: null,
          dispositivo_id: DISPOSITIVO_ID,
          codigo_biometrico_recibido: "1",
        },
        {
          id: EVENTO_ID_2,
          origen_event_uuid: "99999999-2222-4222-8222-222222222222",
          clave_marcaje: PRECORTE_CLAVE,
          estado_procesamiento: "RECIBIDO",
          asistencia_id: null,
          dispositivo_id: DISPOSITIVO_ID,
          codigo_biometrico_recibido: "1",
        },
        {
          id: EVENTO_ID_3,
          origen_event_uuid: "99999999-3333-4333-8333-333333333333",
          clave_marcaje: "SN|1|PREC|0",
          estado_procesamiento: "PRUEBA_PRECORTE",
          asistencia_id: null,
          dispositivo_id: DISPOSITIVO_ID,
          codigo_biometrico_recibido: "1",
        },
        {
          id: EVENTO_ID_4,
          origen_event_uuid: "99999999-4444-4444-8444-444444444444",
          clave_marcaje: "SN|1|VALID|0",
          estado_procesamiento: "RECIBIDO",
          asistencia_id: null,
          dispositivo_id: DISPOSITIVO_ID,
          codigo_biometrico_recibido: "1",
        },
      ],
      error: null,
    });
    STATE.tableHandlers.eventos_biometricos_precorte_conocidos = () => ({
      data: [{ origen_event_uuid: PRECORTE_UUID, clave_marcaje: PRECORTE_CLAVE }],
      error: null,
    });
    STATE.tableHandlers.registros_auditoria = () => ({ data: null, error: null });
    STATE.rpcHandler = (fn) => {
      assert.equal(fn, "proyectar_evento_biometrico");
      return {
        data: [
          {
            resultado: "PROJECTED",
            estado_procesamiento: "PROYECTADO",
            asistencia_id: ASISTENCIA_ID,
            motivo: null,
          },
        ],
        error: null,
      };
    };

    const res = await reprocesarEventosBiometricos({
      eventoIds: [EVENTO_ID_1, EVENTO_ID_2, EVENTO_ID_3, EVENTO_ID_4],
    });

    assert.equal(res.success, true);
    assert.equal(res.actorPerfilId, ADMIN_ID);
    assert.equal(res.resumen?.omitidos, 3);
    assert.equal(res.resumen?.procesados, 1);
    assert.equal(res.resumen?.proyectados, 1);
    assert.equal(res.resultados?.[0]?.resultado, "OMITIDO_EXCLUSION_HISTORICA");
    assert.equal(res.resultados?.[1]?.resultado, "OMITIDO_EXCLUSION_HISTORICA");
    assert.equal(res.resultados?.[2]?.resultado, "OMITIDO_ESTADO_TERMINAL");
    assert.equal(res.resultados?.[3]?.resultado, "PROJECTED");

    // Únicamente EVENTO_ID_4 invocó T2
    assert.equal(STATE.rpcCaptures.length, 1);
    assert.equal(STATE.rpcCaptures[0]?.args.p_evento_id, EVENTO_ID_4);

    // Auditoría administrativa del lote registra actor real
    const auditCapture = STATE.captures.find(
      (c) => c.table === "registros_auditoria" && c.op === "insert"
    );
    assert.ok(auditCapture);
    assert.equal((auditCapture.payload as { perfil_id: string }).perfil_id, ADMIN_ID);
  });

  test("14. La resolución administrativa exige admin, rechaza spoof de perfil, conserva trazabilidad y no crea vinculación automática", async () => {
    // 14a. SUPERVISOR rechazado
    STATE.perfilRow = { rol: "SUPERVISOR", activo: true };
    const rSup = await resolverEventoBiometricoAdmin({
      eventoId: EVENTO_ID_1,
      accion: "RECHAZAR",
      motivo: "Evento fuera de operación",
    });
    assert.equal(rSup.success, false);
    assert.equal(STATE.adminClientCreations, 0);

    // 14b. Cliente intenta inyectar perfilAdminId arbitrario -> rechazado por schema strict()
    STATE.perfilRow = { rol: "ADMINISTRADOR", activo: true };
    const rSpoof = await resolverEventoBiometricoAdmin({
      eventoId: EVENTO_ID_1,
      accion: "RECHAZAR",
      motivo: "Intento de suplantar perfil",
      // @ts-expect-error prueba negativa de suplantación de campo no permitido
      perfilAdminId: "99999999-9999-4999-8999-999999999999",
    });
    assert.equal(rSpoof.success, false);
    assert.equal(STATE.adminClientCreations, 0);

    // 14c. Motivo corto rechazado
    const rShort = await resolverEventoBiometricoAdmin({
      eventoId: EVENTO_ID_1,
      accion: "RECHAZAR",
      motivo: "abc",
    });
    assert.equal(rShort.success, false);
    assert.equal(STATE.adminClientCreations, 0);

    // 14d. APROBACION válida invoca RPC con auth.userId real, sin tocar vinculaciones_biometricas
    STATE.tableHandlers.eventos_biometricos_crudos = () => ({
      data: {
        id: EVENTO_ID_1,
        estado_procesamiento: "PENDIENTE_REVISION",
        empleado_id: null,
      },
      error: null,
    });
    STATE.rpcHandler = (fn, args) => {
      assert.equal(fn, "resolver_evento_biometrico_admin");
      assert.equal(args.p_evento_id, EVENTO_ID_1);
      assert.equal(args.p_perfil_admin_id, ADMIN_ID);
      assert.equal(args.p_accion, "APROBAR_PROYECCION");
      assert.equal(args.p_motivo, "Confirmado con supervisor de turno");
      assert.equal(args.p_empleado_override_id, EMPLEADO_ID);
      assert.equal(args.p_direccion_ip, "192.168.1.99");
      return {
        data: [
          {
            resultado: "BIOMETRIA_APROBAR_PROYECCION",
            estado_procesamiento: "PROYECTADO",
            asistencia_id: ASISTENCIA_ID,
          },
        ],
        error: null,
      };
    };

    const rOk = await resolverEventoBiometricoAdmin({
      eventoId: EVENTO_ID_1,
      accion: "APROBAR_PROYECCION",
      motivo: "  Confirmado con supervisor de turno  ",
      empleadoOverrideId: EMPLEADO_ID,
    });

    assert.equal(rOk.success, true);
    assert.equal(rOk.estadoProcesamiento, "PROYECTADO");
    assert.equal(rOk.asistenciaId, ASISTENCIA_ID);
    assert.equal(rOk.revisadoPorPerfilId, ADMIN_ID);
    // Jamás crea vinculación automática
    const vincWrites = STATE.captures.filter((c) => c.table === "vinculaciones_biometricas");
    assert.equal(vincWrites.length, 0);
  });

  test("15. Los PIN '1', '01' y '001' permanecen como cadenas literales en T1 y consulta", async () => {
    for (const pinLiteral of ["1", "01", "001"]) {
      // T1 handler
      const ctx = buildIngestaDeps({ env: { NODE_ENV: "production" } });
      const payload = buildValidPayload({ p_codigo_biometrico_recibido: pinLiteral });
      const res = await procesarIngestaAdms(buildIngestaRequest(payload), ctx.deps);
      assert.equal(res.status, 200);
      assert.strictEqual(ctx.t1Calls[0]?.p_codigo_biometrico_recibido, pinLiteral);

      // Consulta administrativa
      STATE.captures = [];
      STATE.tableHandlers.eventos_biometricos_crudos = () => ({
        data: [],
        error: null,
        count: 0,
      });
      const rConsulta = await consultarEventosBiometricosPendientes({
        codigoBiometrico: pinLiteral,
      });
      assert.equal(rConsulta.success, true);
      const evCap = STATE.captures.find((c) => c.table === "eventos_biometricos_crudos");
      const pinFilter = evCap?.filters.find(
        (f) => f.op === "eq" && f.col === "codigo_biometrico_recibido"
      );
      assert.strictEqual(pinFilter?.val, pinLiteral);
      assert.strictEqual(typeof pinFilter?.val, "string");
    }
  });

  test("16. No existe fallback a empleados.codigo_biometrico en backend ni en migración F7.3", async () => {
    // 16a. Consulta de evento con empleado_id=null y PIN="001" jamás consulta tabla empleados
    STATE.tableHandlers.eventos_biometricos_crudos = () => ({
      data: [
        {
          id: EVENTO_ID_1,
          origen_event_uuid: TEST_UUID,
          dispositivo_id: null,
          numero_serie: TEST_SN,
          codigo_biometrico_recibido: "001",
          codigo_estado_original: "0",
          estado_interpretado: "ENTRADA",
          fecha_hora_dispositivo: "2026-12-09 12:00:00",
          fecha_hora_utc: "2026-12-09T18:00:00Z",
          zona_horaria_referencia: "America/Merida",
          recibido_en_receptor_utc: "2026-12-09T18:00:02Z",
          recibido_en_nolan_utc: "2026-12-09T18:00:03Z",
          es_duplicado_probable: false,
          duplicado_de_evento_id: null,
          empleado_id: null,
          vinculacion_biometrica_id: null,
          estado_procesamiento: "RECIBIDO",
          motivo_revision: null,
          procesado_en: null,
          revisado_por_perfil_id: null,
          asistencia_id: null,
        },
      ],
      error: null,
      count: 1,
    });
    const rConsulta = await consultarEventosBiometricosPendientes();
    assert.equal(rConsulta.success, true);
    assert.equal(rConsulta.eventos[0]?.empleado, null);
    assert.equal(
      STATE.captures.some((c) => c.table === "empleados"),
      false
    );

    // 16b. Análisis estático: sin código ejecutable que haga fallback a empleados.codigo_biometrico
    const handlerSrc = fs.readFileSync(
      path.join(ROOT_DIR, "lib", "checador", "adms-ingesta-handler.ts"),
      "utf8"
    );
    const actionsSrc = fs.readFileSync(
      path.join(ROOT_DIR, "features", "dispositivos", "actions.ts"),
      "utf8"
    );
    const sinComentariosHandler = handlerSrc
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    const sinComentariosActions = actionsSrc
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");

    assert.equal(sinComentariosHandler.includes("empleados"), false);
    assert.equal(sinComentariosActions.includes("empleados.codigo_biometrico"), false);
  });

  test("17. Errores de T2 y acciones no filtran secretos ni afectan T1; F7.3 permanece intacta", async () => {
    // 17a. Error T2 con secretos inyectados -> ni body ni logs filtran secretos
    const ctx = buildIngestaDeps({
      env: { NODE_ENV: "production", ADMS_T2_AUTO_PROJECT_ENABLED: "true" },
      invokeProyectarRpc: async () => ({
        data: null,
        error: {
          code: "XX000",
          message: `FATAL bearer=${TEST_TOKEN} hash=${TEST_TOKEN_HASH} service=${TEST_SERVICE_KEY}`,
        },
      }),
    });
    const res = await procesarIngestaAdms(buildIngestaRequest(), ctx.deps);
    assert.equal(res.status, 200);
    const bodyText = await res.text();
    const logsText = JSON.stringify(ctx.logs);
    for (const secret of [TEST_TOKEN, TEST_TOKEN_HASH, TEST_SERVICE_KEY]) {
      assert.equal(bodyText.includes(secret), false, "Body filtró secreto");
      assert.equal(logsText.includes(secret), false, "Logs filtraron secreto");
    }

    // 17b. Error en resolverEventoBiometricoAdmin tampoco filtra detalles crudos
    STATE.tableHandlers.eventos_biometricos_crudos = () => ({
      data: {
        id: EVENTO_ID_1,
        estado_procesamiento: "PENDIENTE_REVISION",
        empleado_id: EMPLEADO_ID,
      },
      error: null,
    });
    STATE.rpcHandler = () => ({
      data: null,
      error: {
        code: "XX000",
        message: `raw db trace ${TEST_SERVICE_KEY}`,
      },
    });
    const rAdmErr = await resolverEventoBiometricoAdmin({
      eventoId: EVENTO_ID_1,
      accion: "RECHAZAR",
      motivo: "Rechazo de prueba controlada",
    });
    assert.equal(rAdmErr.success, false);
    assert.equal((rAdmErr.error ?? "").includes(TEST_SERVICE_KEY), false);

    // 17c. Migración F7.3 permanece exactamente intacta (SHA-256 aprobado en F7.3)
    const migPath = path.join(
      ROOT_DIR,
      "supabase",
      "migrations",
      "20261209000001_t2_vinculaciones_y_trazabilidad.sql"
    );
    const sha256 = crypto
      .createHash("sha256")
      .update(fs.readFileSync(migPath))
      .digest("hex")
      .toUpperCase();
    assert.equal(
      sha256,
      "808BC56AD0B6CED686D4992E9EDBB82796D0A2CBEE19F9E271B6E90338CD45A5"
    );
  });
});
