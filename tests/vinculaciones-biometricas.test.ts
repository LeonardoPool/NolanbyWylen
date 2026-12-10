import test, { describe, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as nodeModule from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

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

type QueryResponse = { data: unknown; error: { code?: string; message?: string } | null };

interface MockQueryCapture {
  table: string;
  op: "select" | "insert" | "update";
  payload?: unknown;
  filters: Array<{ col: string; val: unknown }>;
}

interface MockRpcCapture {
  fn: string;
  args: Record<string, unknown>;
}

interface TestHarnessState {
  authUser: { id: string } | null;
  authError: { message: string } | null;
  perfilRow: { rol: "ADMINISTRADOR" | "SUPERVISOR"; activo: boolean } | null;
  perfilError: { code?: string; message?: string } | null;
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

const TEST_STATE: TestHarnessState = {
  authUser: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
  authError: null,
  perfilRow: { rol: "ADMINISTRADOR", activo: true },
  perfilError: null,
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
      return { data: TEST_STATE.perfilRow, error: TEST_STATE.perfilError };
    }
    TEST_STATE.captures.push({
      ...capture,
      filters: [...capture.filters],
    });
    const handler = TEST_STATE.tableHandlers[table];
    if (handler) {
      return handler(capture);
    }
    return { data: [], error: null };
  };

  const builder = {
    select() {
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
      capture.filters.push({ col, val });
      return builder;
    },
    order() {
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

(globalThis as Record<string, unknown>).__NOLAN_VB_TEST_HARNESS__ = {
  revalidatePath(p: string) {
    TEST_STATE.revalidatedPaths.push(p);
  },
  async createClient() {
    return {
      auth: {
        async getUser() {
          return {
            data: { user: TEST_STATE.authUser },
            error: TEST_STATE.authError,
          };
        },
      },
      from(table: string) {
        return createQueryBuilder(table, true);
      },
    };
  },
  createAdminClient() {
    return {
      from(table: string) {
        return createQueryBuilder(table, false);
      },
      async rpc(fn: string, args: Record<string, unknown>) {
        TEST_STATE.rpcCaptures.push({ fn, args });
        return TEST_STATE.rpcHandler(fn, args);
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
      return { url: "mock:next-cache", shortCircuit: true };
    }
    if (specifier === "@/lib/supabase/server") {
      return { url: "mock:supabase-server", shortCircuit: true };
    }
    if (specifier === "@/lib/supabase/admin") {
      return { url: "mock:supabase-admin", shortCircuit: true };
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
    if (url === "mock:next-cache") {
      return {
        format: "module",
        source:
          "export const revalidatePath = (...args) => globalThis.__NOLAN_VB_TEST_HARNESS__.revalidatePath(...args);",
        shortCircuit: true,
      };
    }
    if (url === "mock:supabase-server") {
      return {
        format: "module",
        source:
          "export const createClient = () => globalThis.__NOLAN_VB_TEST_HARNESS__.createClient();",
        shortCircuit: true,
      };
    }
    if (url === "mock:supabase-admin") {
      return {
        format: "module",
        source:
          "export const createAdminClient = () => globalThis.__NOLAN_VB_TEST_HARNESS__.createAdminClient();",
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});

const {
  codigoBiometricoLiteralSchema,
  crearVinculacionBiometricaSchema,
  desactivarVinculacionBiometricaSchema,
  reemplazarVinculacionBiometricaSchema,
  detectarSimilaresConCerosIniciales,
} = await import("../lib/validaciones/vinculaciones-biometricas.schema");

const {
  obtenerEstadoModuloDispositivos,
  crearVinculacionBiometrica,
  desactivarVinculacionBiometrica,
  reemplazarVinculacionBiometrica,
} = await import("../features/dispositivos/actions");

const ADMIN_UUID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const EMP_UUID = "11111111-1111-4111-8111-111111111111";
const DISP_UUID = "22222222-2222-4222-8222-222222222222";
const VINC_UUID = "33333333-3333-4333-8333-333333333333";
const NEW_VINC_UUID = "44444444-4444-4444-8444-444444444444";

const SQL_PATH = path.join(
  ROOT_DIR,
  "supabase",
  "migrations",
  "20261208000004_vinculaciones_biometricas.sql"
);

function resetHarness() {
  TEST_STATE.authUser = { id: ADMIN_UUID };
  TEST_STATE.authError = null;
  TEST_STATE.perfilRow = { rol: "ADMINISTRADOR", activo: true };
  TEST_STATE.perfilError = null;
  TEST_STATE.tableHandlers = {};
  TEST_STATE.rpcHandler = () => ({ data: null, error: null });
  TEST_STATE.captures = [];
  TEST_STATE.rpcCaptures = [];
  TEST_STATE.revalidatedPaths = [];
}

describe("F2 / F2.2 — Vinculaciones biométricas: validación literal, SQL y endurecimiento", () => {
  beforeEach(() => {
    resetHarness();
  });

  test("1. Preserva PIN literal como texto sin normalizar 001, 01 y 1 (Zod + Server Actions)", async () => {
    const r001 = codigoBiometricoLiteralSchema.safeParse("001");
    const r01 = codigoBiometricoLiteralSchema.safeParse("01");
    const r1 = codigoBiometricoLiteralSchema.safeParse("1");

    assert.equal(r001.success, true);
    assert.equal(r01.success, true);
    assert.equal(r1.success, true);

    assert.strictEqual(r001.data, "001");
    assert.strictEqual(r01.data, "01");
    assert.strictEqual(r1.data, "1");
    assert.notStrictEqual(r001.data, r01.data);
    assert.notStrictEqual(r01.data, r1.data);
    assert.notStrictEqual(r001.data, r1.data);

    // Verificar preservación exacta en creación hacia BD para "001", "01" y "1"
    for (const pinLiteral of ["001", "01", "1"]) {
      resetHarness();
      TEST_STATE.tableHandlers.empleados = () => ({
        data: {
          id: EMP_UUID,
          numero_empleado: "001",
          nombre: "Propietario",
          apellidos: "Sistema",
          activo: true,
        },
        error: null,
      });
      TEST_STATE.tableHandlers.dispositivos = () => ({
        data: {
          id: DISP_UUID,
          identificador_serie: "FQQ2251500481",
          nombre: "M2-LR Principal",
          activo: true,
        },
        error: null,
      });
      TEST_STATE.tableHandlers.vinculaciones_biometricas = (cap) => {
        if (cap.op === "select") return { data: null, error: null };
        return {
          data: {
            id: VINC_UUID,
            empleado_id: EMP_UUID,
            dispositivo_id: DISP_UUID,
            codigo_biometrico: pinLiteral,
            activo: true,
            fecha_vinculacion: "2026-12-08T15:00:00Z",
            observaciones: null,
          },
          error: null,
        };
      };

      const res = await crearVinculacionBiometrica({
        empleadoId: EMP_UUID,
        dispositivoId: DISP_UUID,
        codigoBiometrico: pinLiteral,
        confirmacionFisica: true,
      });

      assert.equal(res.success, true);
      const insertCapture = TEST_STATE.captures.find(
        (c) => c.table === "vinculaciones_biometricas" && c.op === "insert"
      );
      assert.ok(insertCapture);
      assert.strictEqual(
        (insertCapture.payload as { codigo_biometrico: string }).codigo_biometrico,
        pinLiteral
      );
    }
  });

  test("2. Rechaza PIN vacío, espacios, prefijos sintéticos EMP_/FACE_ y longitud > 50", () => {
    const invalidos = [
      "",
      " ",
      " 1",
      "1 ",
      "1 2",
      "1\t2",
      "EMP_01",
      "emp_001",
      "FACE_12AB34",
      "face_test",
      "1".repeat(51),
    ];

    for (const candidato of invalidos) {
      const res = codigoBiometricoLiteralSchema.safeParse(candidato);
      assert.equal(
        res.success,
        false,
        `El valor inválido "${candidato}" debería ser rechazado`
      );
    }

    // Longitud exactamente 50 debe ser aceptada
    const limiteExacto = codigoBiometricoLiteralSchema.safeParse("0".repeat(50));
    assert.equal(limiteExacto.success, true);
  });

  test("3. Exige confirmación física explícita y motivo de baja >= 5 caracteres", () => {
    const sinConfirmacion = crearVinculacionBiometricaSchema.safeParse({
      empleadoId: EMP_UUID,
      dispositivoId: DISP_UUID,
      codigoBiometrico: "1",
      confirmacionFisica: false,
      observaciones: "Verificado en reloj",
    });
    assert.equal(sinConfirmacion.success, false);

    const validoCrear = crearVinculacionBiometricaSchema.safeParse({
      empleadoId: EMP_UUID,
      dispositivoId: DISP_UUID,
      codigoBiometrico: "1",
      confirmacionFisica: true,
      observaciones: "  Verificado en menú del M2-LR  ",
    });
    assert.equal(validoCrear.success, true);
    if (validoCrear.success) {
      assert.strictEqual(validoCrear.data.codigoBiometrico, "1");
      assert.strictEqual(
        validoCrear.data.observaciones,
        "Verificado en menú del M2-LR"
      );
    }

    const motivoCorto = desactivarVinculacionBiometricaSchema.safeParse({
      vinculacionId: VINC_UUID,
      motivoBaja: "err",
    });
    assert.equal(motivoCorto.success, false);

    const bajaValida = desactivarVinculacionBiometricaSchema.safeParse({
      vinculacionId: VINC_UUID,
      motivoBaja: "Corrección por cambio de PIN en equipo físico",
    });
    assert.equal(bajaValida.success, true);

    const reemplazoSinConfirmacion = reemplazarVinculacionBiometricaSchema.safeParse({
      vinculacionId: VINC_UUID,
      motivoBaja: "Reasignación autorizada",
      nuevoCodigoBiometrico: "01",
      confirmacionFisica: false,
    });
    assert.equal(reemplazoSinConfirmacion.success, false);

    const reemplazoValido = reemplazarVinculacionBiometricaSchema.safeParse({
      vinculacionId: VINC_UUID,
      motivoBaja: "Reasignación autorizada en ZKTeco",
      nuevoCodigoBiometrico: "01",
      confirmacionFisica: true,
    });
    assert.equal(reemplazoValido.success, true);
    if (reemplazoValido.success) {
      assert.strictEqual(reemplazoValido.data.nuevoCodigoBiometrico, "01");
    }
  });

  test("4. Detecta advertencias visuales de ceros iniciales sin equiparar valores literales", () => {
    assert.deepEqual(
      detectarSimilaresConCerosIniciales("1", ["001", "01", "2", "1"]),
      ["001", "01"]
    );
    assert.deepEqual(
      detectarSimilaresConCerosIniciales("001", ["1", "001", "10"]),
      ["1"]
    );
    assert.deepEqual(
      detectarSimilaresConCerosIniciales("A01", ["001", "1"]),
      []
    );
  });

  test("5. [M1] La fecha de baja se determina exclusivamente en PostgreSQL (sin reloj de Node/Vercel)", async () => {
    TEST_STATE.tableHandlers.vinculaciones_biometricas = (cap) => {
      if (cap.op === "select") {
        return {
          data: {
            id: VINC_UUID,
            empleado_id: EMP_UUID,
            dispositivo_id: DISP_UUID,
            codigo_biometrico: "1",
            activo: true,
            fecha_vinculacion: "2026-12-08T15:00:00Z",
          },
          error: null,
        };
      }
      return {
        data: {
          id: VINC_UUID,
          activo: false,
          fecha_desactivacion: "2026-12-08T15:00:05Z",
          desactivado_por_perfil_id: ADMIN_UUID,
          motivo_baja: "Cambio físico de equipo",
        },
        error: null,
      };
    };

    const res = await desactivarVinculacionBiometrica({
      vinculacionId: VINC_UUID,
      motivoBaja: "Cambio físico de equipo",
    });

    assert.equal(res.success, true);
    const updateCapture = TEST_STATE.captures.find(
      (c) => c.table === "vinculaciones_biometricas" && c.op === "update"
    );
    assert.ok(updateCapture, "Debe ejecutar UPDATE en vinculaciones_biometricas");
    const payload = updateCapture.payload as Record<string, unknown>;
    assert.equal("fecha_desactivacion" in payload, false, "Node no debe enviar fecha_desactivacion");
    assert.equal("updated_at" in payload, false, "Node no debe enviar updated_at");
    assert.deepEqual(payload, {
      activo: false,
      desactivado_por_perfil_id: ADMIN_UUID,
      motivo_baja: "Cambio físico de equipo",
    });

    // Confirmar en SQL que tr_vb_proteger_historial asigna GREATEST(pg_catalog.now(), OLD.fecha_vinculacion)
    const sql = fs.readFileSync(SQL_PATH, "utf8");
    assert.equal(
      sql.includes("NEW.fecha_desactivacion := GREATEST(pg_catalog.now(), OLD.fecha_vinculacion);"),
      true,
      "El trigger BEFORE UPDATE debe fijar fecha_desactivacion en PostgreSQL >= fecha_vinculacion"
    );
    assert.equal(
      sql.includes("NEW.updated_at := NEW.fecha_desactivacion;"),
      true,
      "El trigger BEFORE UPDATE debe alinear updated_at con fecha_desactivacion"
    );
  });

  test("6. [M1] Auditoría atómica en PostgreSQL sin duplicados y con rollback ante fallo de auditoría", async () => {
    const sql = fs.readFileSync(SQL_PATH, "utf8");
    const actionsSrc = fs.readFileSync(
      path.join(ROOT_DIR, "features", "dispositivos", "actions.ts"),
      "utf8"
    );

    // Las Server Actions de vinculaciones (F2) no deben escribir en registros_auditoria fuera de transacción ni absorber errores con try/catch
    const finBloqueF2 = actionsSrc.indexOf("// F7.4a — Acciones administrativas");
    const bloqueVinculaciones = finBloqueF2 > 0 ? actionsSrc.slice(0, finBloqueF2) : actionsSrc;
    assert.equal(
      bloqueVinculaciones.includes("registros_auditoria"),
      false,
      "Las acciones de vinculaciones en actions.ts no deben realizar escrituras no atómicas a registros_auditoria"
    );
    assert.equal(
      actionsSrc.includes("registrarAuditoriaVinculacion"),
      false,
      "registrarAuditoriaVinculacion con try/catch silencioso debe eliminarse"
    );

    // En SQL debe existir el trigger AFTER INSERT OR UPDATE con auditoría atómica y sin bloque EXCEPTION
    assert.equal(sql.includes("CREATE OR REPLACE FUNCTION public.auditar_operacion_vinculacion_biometrica()"), true);
    assert.equal(sql.includes("CREATE TRIGGER tr_vb_auditar_operacion"), true);
    assert.equal(sql.includes("AFTER INSERT OR UPDATE ON public.vinculaciones_biometricas"), true);
    assert.equal(sql.includes("'VINCULACION_BIOMETRICA_CREADA'"), true);
    assert.equal(sql.includes("'VINCULACION_BIOMETRICA_DESACTIVADA'"), true);
    assert.equal(sql.includes("'VINCULACION_BIOMETRICA_REEMPLAZADA'"), true);

    // F2.5: Auditoría incondicional — prohibido cualquier mecanismo de supresión mediante set_config / GUC
    assert.equal(
      sql.includes("vb_auditoria_en_rpc"),
      false,
      "No debe existir la variable de supresión nolan.vb_auditoria_en_rpc"
    );
    const inicioAud = sql.indexOf("CREATE OR REPLACE FUNCTION public.auditar_operacion_vinculacion_biometrica()");
    const finAud = sql.indexOf("CREATE TRIGGER tr_vb_auditar_operacion", inicioAud);
    const cuerpoAud = sql.slice(inicioAud, finAud);
    assert.equal(
      cuerpoAud.includes("current_setting"),
      false,
      "El trigger de auditoría no debe depender de variables de sesión para omitirse"
    );
    const inicioRpcAud = sql.indexOf("CREATE OR REPLACE FUNCTION public.reemplazar_vinculacion_biometrica(");
    const finRpcAud = sql.indexOf("REVOKE ALL ON FUNCTION public.reemplazar_vinculacion_biometrica", inicioRpcAud);
    const cuerpoRpcAud = sql.slice(inicioRpcAud, finRpcAud);
    assert.equal(
      cuerpoRpcAud.includes("set_config"),
      false,
      "La RPC de reemplazo no debe usar set_config para suprimir auditoría"
    );

    // Ninguna función/trigger de auditoría o reemplazo debe contener EXCEPTION WHEN (fallo de auditoría => ROLLBACK)
    assert.equal(
      /\bEXCEPTION\s+WHEN\b/i.test(sql),
      false,
      "No debe existir EXCEPTION WHEN que absorba errores de auditoría e impida el rollback"
    );

    // Si PostgreSQL aborta por fallo en auditoría durante INSERT o UPDATE, la Server Action devuelve error (nunca success: true)
    TEST_STATE.tableHandlers.empleados = () => ({
      data: {
        id: EMP_UUID,
        numero_empleado: "001",
        nombre: "Propietario",
        apellidos: "Sistema",
        activo: true,
      },
      error: null,
    });
    TEST_STATE.tableHandlers.dispositivos = () => ({
      data: {
        id: DISP_UUID,
        identificador_serie: "FQQ2251500481",
        nombre: "M2-LR",
        activo: true,
      },
      error: null,
    });
    TEST_STATE.tableHandlers.vinculaciones_biometricas = (cap) => {
      if (cap.op === "select") return { data: null, error: null };
      return {
        data: null,
        error: {
          code: "42501",
          message: "permission denied for table registros_auditoria",
        },
      };
    };

    const resCrearFalloAuditoria = await crearVinculacionBiometrica({
      empleadoId: EMP_UUID,
      dispositivoId: DISP_UUID,
      codigoBiometrico: "1",
      confirmacionFisica: true,
    });
    assert.equal(resCrearFalloAuditoria.success, false);
    assert.ok(resCrearFalloAuditoria.error);
    assert.equal(
      TEST_STATE.captures.some((c) => c.table === "registros_auditoria"),
      false
    );
    assert.equal(TEST_STATE.revalidatedPaths.length, 0);
  });

  test("7. [M2] No se crean vinculaciones para empleados o dispositivos inactivos (Actions + tr_vb_validar_alta)", async () => {
    // Caso A: empleado inactivo rechazado en crearVinculacionBiometrica
    TEST_STATE.tableHandlers.empleados = () => ({
      data: {
        id: EMP_UUID,
        numero_empleado: "05",
        nombre: "Ana",
        apellidos: "Pérez",
        activo: false,
      },
      error: null,
    });
    TEST_STATE.tableHandlers.dispositivos = () => ({
      data: {
        id: DISP_UUID,
        identificador_serie: "FQQ2251500481",
        nombre: "M2-LR",
        activo: true,
      },
      error: null,
    });

    const resEmpInactivo = await crearVinculacionBiometrica({
      empleadoId: EMP_UUID,
      dispositivoId: DISP_UUID,
      codigoBiometrico: "5",
      confirmacionFisica: true,
    });
    assert.equal(resEmpInactivo.success, false);
    assert.match(resEmpInactivo.error ?? "", /empleado inactivo/i);
    assert.equal(
      TEST_STATE.captures.some(
        (c) => c.table === "vinculaciones_biometricas" && c.op === "insert"
      ),
      false
    );

    // Caso B: dispositivo inactivo rechazado en crearVinculacionBiometrica
    resetHarness();
    TEST_STATE.tableHandlers.empleados = () => ({
      data: {
        id: EMP_UUID,
        numero_empleado: "05",
        nombre: "Ana",
        apellidos: "Pérez",
        activo: true,
      },
      error: null,
    });
    TEST_STATE.tableHandlers.dispositivos = () => ({
      data: {
        id: DISP_UUID,
        identificador_serie: "FQQ2251500481",
        nombre: "M2-LR",
        activo: false,
      },
      error: null,
    });

    const resDispInactivo = await crearVinculacionBiometrica({
      empleadoId: EMP_UUID,
      dispositivoId: DISP_UUID,
      codigoBiometrico: "5",
      confirmacionFisica: true,
    });
    assert.equal(resDispInactivo.success, false);
    assert.match(resDispInactivo.error ?? "", /dispositivo inactivo/i);

    // Caso C: verificación directa en el trigger SQL tr_vb_validar_alta (defensa en profundidad)
    const sql = fs.readFileSync(SQL_PATH, "utf8");
    const inicioTrigger = sql.indexOf(
      "CREATE OR REPLACE FUNCTION public.validar_alta_vinculacion_biometrica()"
    );
    const finTrigger = sql.indexOf("CREATE TRIGGER tr_vb_validar_alta", inicioTrigger);
    assert.notEqual(inicioTrigger, -1);
    assert.notEqual(finTrigger, -1);
    const cuerpoTrigger = sql.slice(inicioTrigger, finTrigger);

    assert.equal(cuerpoTrigger.includes("FROM public.perfiles AS pf"), true);
    assert.equal(cuerpoTrigger.includes("pf.rol = 'ADMINISTRADOR'"), true);
    assert.equal(cuerpoTrigger.includes("pf.activo = true"), true);
    assert.equal(cuerpoTrigger.includes("FROM public.empleados AS emp"), true);
    assert.equal(cuerpoTrigger.includes("emp.id = NEW.empleado_id"), true);
    assert.equal(cuerpoTrigger.includes("emp.activo = true"), true);
    assert.equal(cuerpoTrigger.includes("EMPLEADO_INACTIVO_O_INEXISTENTE"), true);
    assert.equal(cuerpoTrigger.includes("FROM public.dispositivos AS disp"), true);
    assert.equal(cuerpoTrigger.includes("disp.id = NEW.dispositivo_id"), true);
    assert.equal(cuerpoTrigger.includes("disp.activo = true"), true);
    assert.equal(cuerpoTrigger.includes("DISPOSITIVO_INACTIVO_O_INEXISTENTE"), true);
  });

  test("8. [B2] El índice único parcial uq_vb_reemplazada_por impide dos reemplazos apuntando al mismo registro", async () => {
    const sql = fs.readFileSync(SQL_PATH, "utf8");

    assert.equal(
      sql.includes("CREATE UNIQUE INDEX IF NOT EXISTS uq_vb_reemplazada_por"),
      true,
      "Debe existir índice UNIQUE parcial uq_vb_reemplazada_por"
    );
    assert.equal(
      sql.includes("ON public.vinculaciones_biometricas (reemplazada_por_id)\n    WHERE reemplazada_por_id IS NOT NULL;"),
      true,
      "El índice único debe ser parcial con WHERE reemplazada_por_id IS NOT NULL"
    );
    assert.equal(
      sql.includes("CREATE INDEX IF NOT EXISTS idx_vb_reemplazada_por"),
      false,
      "No debe permanecer el índice no único antiguo"
    );

    // Verificar mapeo explícito si Postgres reporta violación 23505 en uq_vb_reemplazada_por
    TEST_STATE.rpcHandler = () => ({
      data: null,
      error: {
        code: "23505",
        message: 'duplicate key value violates unique constraint "uq_vb_reemplazada_por"',
      },
    });

    const res = await reemplazarVinculacionBiometrica({
      vinculacionId: VINC_UUID,
      motivoBaja: "Reemplazo de prueba integridad",
      nuevoCodigoBiometrico: "02",
      confirmacionFisica: true,
    });
    assert.equal(res.success, false);
    assert.match(res.error ?? "", /cadena de reemplazo/i);
  });

  test("9. [B1] La RPC ausente (PGRST202 / 42883 / could not find the function) se identifica como migración pendiente sin ocultar otros errores", async () => {
    const erroresMigracion = [
      { code: "PGRST202", message: "Could not find the function public.reemplazar_vinculacion_biometrica" },
      { code: "42883", message: "function public.reemplazar_vinculacion_biometrica does not exist" },
      { code: "XX000", message: "Could not find the function in schema cache" },
    ];

    for (const errSimulado of erroresMigracion) {
      resetHarness();
      TEST_STATE.rpcHandler = () => ({ data: null, error: errSimulado });

      const res = await reemplazarVinculacionBiometrica({
        vinculacionId: VINC_UUID,
        motivoBaja: "Corrección de PIN",
        nuevoCodigoBiometrico: "02",
        confirmacionFisica: true,
      });

      assert.equal(res.success, false);
      assert.match(
        res.error ?? "",
        /aún no ha sido aplicada en Supabase/i,
        `Error ${errSimulado.code} debe identificarse como migración pendiente`
      );
    }

    // Error diferente (ej. timeout 57014) NO debe ocultarse como migración pendiente
    resetHarness();
    TEST_STATE.rpcHandler = () => ({
      data: null,
      error: { code: "57014", message: "canceling statement due to statement timeout" },
    });

    const resOtroError = await reemplazarVinculacionBiometrica({
      vinculacionId: VINC_UUID,
      motivoBaja: "Corrección de PIN",
      nuevoCodigoBiometrico: "02",
      confirmacionFisica: true,
    });

    assert.equal(resOtroError.success, false);
    assert.equal(
      /aún no ha sido aplicada/i.test(resOtroError.error ?? ""),
      false,
      "Un error ajeno a migración no debe clasificarse como migración pendiente"
    );
  });

  test("10. [B3] Los errores de consultas auxiliares (empleados, dispositivos, perfiles) se propagan sin enmascararse como listas vacías", async () => {
    const casos: Array<{
      tablaFallida: "dispositivos" | "empleados" | "perfiles";
      textoEsperado: RegExp;
    }> = [
      { tablaFallida: "dispositivos", textoEsperado: /dispositivos biométricos/i },
      { tablaFallida: "empleados", textoEsperado: /catálogo de empleados/i },
      { tablaFallida: "perfiles", textoEsperado: /perfiles administrativos/i },
    ];

    for (const caso of casos) {
      resetHarness();
      TEST_STATE.tableHandlers.dispositivos = () =>
        caso.tablaFallida === "dispositivos"
          ? { data: null, error: { code: "57014", message: "timeout dispositivos" } }
          : { data: [], error: null };
      TEST_STATE.tableHandlers.empleados = () =>
        caso.tablaFallida === "empleados"
          ? { data: null, error: { code: "57014", message: "timeout empleados" } }
          : { data: [], error: null };
      TEST_STATE.tableHandlers.perfiles = () =>
        caso.tablaFallida === "perfiles"
          ? { data: null, error: { code: "57014", message: "timeout perfiles" } }
          : { data: [], error: null };
      TEST_STATE.tableHandlers.vinculaciones_biometricas = () => ({
        data: [],
        error: null,
      });

      const estado = await obtenerEstadoModuloDispositivos();
      assert.equal(estado.autorizado, true);
      assert.ok(
        estado.error,
        `Un fallo en ${caso.tablaFallida} debe propagar estado.error`
      );
      assert.match(estado.error, caso.textoEsperado);
    }

    // Confirmar que cuando solo falta la tabla vinculaciones_biometricas se marca migracionPendiente sin error falso
    resetHarness();
    TEST_STATE.tableHandlers.dispositivos = () => ({ data: [], error: null });
    TEST_STATE.tableHandlers.empleados = () => ({ data: [], error: null });
    TEST_STATE.tableHandlers.perfiles = () => ({ data: [], error: null });
    TEST_STATE.tableHandlers.vinculaciones_biometricas = () => ({
      data: null,
      error: { code: "42P01", message: 'relation "public.vinculaciones_biometricas" does not exist' },
    });

    const estadoMigracionPendiente = await obtenerEstadoModuloDispositivos();
    assert.equal(estadoMigracionPendiente.autorizado, true);
    assert.equal(estadoMigracionPendiente.migracionPendiente, true);
    assert.equal(estadoMigracionPendiente.error, undefined);
  });

  test("11. [B3] La RPC y las validaciones rechazan PIN superiores a 50 caracteres", async () => {
    const pin51 = "9".repeat(51);

    // Zod rechaza antes de invocar RPC
    const resZod = await reemplazarVinculacionBiometrica({
      vinculacionId: VINC_UUID,
      motivoBaja: "Reemplazo con PIN excedido",
      nuevoCodigoBiometrico: pin51,
      confirmacionFisica: true,
    });
    assert.equal(resZod.success, false);
    assert.match(resZod.error ?? "", /50 caracteres/i);
    assert.equal(TEST_STATE.rpcCaptures.length, 0);

    // En la RPC SQL debe existir validación explícita > 50 caracteres antes de tocar filas
    const sql = fs.readFileSync(SQL_PATH, "utf8");
    const inicioRpc = sql.indexOf(
      "CREATE OR REPLACE FUNCTION public.reemplazar_vinculacion_biometrica("
    );
    const lockSelect = sql.indexOf("FOR UPDATE;", inicioRpc);
    assert.notEqual(inicioRpc, -1);
    assert.notEqual(lockSelect, -1);
    const validacionPreviaRpc = sql.slice(inicioRpc, lockSelect);

    assert.equal(
      validacionPreviaRpc.includes("pg_catalog.char_length(p_nuevo_codigo_biometrico) > 50"),
      true,
      "La RPC debe validar explícitamente char_length(p_nuevo_codigo_biometrico) > 50 antes de bloquear/modificar filas"
    );
    assert.equal(
      sql.includes("pg_catalog.char_length(codigo_biometrico) BETWEEN 1 AND 50"),
      true,
      "chk_vb_codigo_formato debe reforzar el límite explícito de 1 a 50 caracteres"
    );

    // Reemplazo exitoso con PIN literal de 50 caracteres exactos
    const pin50 = "0".repeat(49) + "1";
    TEST_STATE.rpcHandler = () => ({
      data: [{ vinculacion_anterior_id: VINC_UUID, nueva_vinculacion_id: NEW_VINC_UUID }],
      error: null,
    });
    const resOk50 = await reemplazarVinculacionBiometrica({
      vinculacionId: VINC_UUID,
      motivoBaja: "PIN literal de 50 caracteres",
      nuevoCodigoBiometrico: pin50,
      confirmacionFisica: true,
    });
    assert.equal(resOk50.success, true);
    assert.strictEqual(
      TEST_STATE.rpcCaptures[0]?.args.p_nuevo_codigo_biometrico,
      pin50
    );
  });

  test("12. Auditoría estática integral de seguridad e integridad (SQL + actions.ts)", () => {
    const sql = fs.readFileSync(SQL_PATH, "utf8");

    for (const token of [
      "CREATE TABLE IF NOT EXISTS public.vinculaciones_biometricas",
      "chk_vb_codigo_formato",
      "^(EMP_|FACE_)",
      "chk_vb_estado_coherencia",
      "chk_vb_fechas_orden",
      "chk_vb_no_auto_reemplazo",
      "uq_vb_dispositivo_codigo_activo",
      "uq_vb_empleado_dispositivo_activo",
      "uq_vb_reemplazada_por",
      "WHERE activo = true",
      "tr_vb_validar_alta",
      "tr_vb_proteger_historial",
      "tr_vb_prohibir_delete",
      "tr_vb_auditar_operacion",
      "ENABLE ROW LEVEL SECURITY",
      "REVOKE ALL ON public.vinculaciones_biometricas FROM PUBLIC, anon, authenticated",
      "vb_admin_select",
      "public.es_administrador()",
      "SET search_path = pg_catalog, pg_temp",
      "reemplazar_vinculacion_biometrica",
    ]) {
      assert.equal(sql.includes(token), true, `Falta control obligatorio en SQL: ${token}`);
    }

    // No altera T1, T2, empleados ni asistencias
    assert.equal(sql.includes("ALTER TABLE public.empleados"), false);
    assert.equal(sql.includes("ALTER TABLE public.asistencias"), false);
    assert.equal(sql.includes("ingestar_evento_biometrico_crudo"), false);
    assert.equal(sql.includes("proyectar_evento_biometrico"), false);

    // Auditoría sobre actions.ts
    const actionsPath = path.join(ROOT_DIR, "features", "dispositivos", "actions.ts");
    const src = fs.readFileSync(actionsPath, "utf8");
    const sinComentarios = src
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");

    assert.equal(src.startsWith('"use server";'), true);
    assert.equal(sinComentarios.includes("token_hash"), false);
    assert.equal(src.includes("ingestar_evento_biometrico_crudo"), false);
    assert.equal(src.includes('.from("empleados")\n    .update'), false);
    assert.equal(src.includes('.from("asistencias")'), false);

    // Ninguna acción de vinculaciones (F2) invoca T2 ni resolución de eventos
    const finBloqueVinculaciones = src.indexOf("// F7.4a — Acciones administrativas");
    const bloqueF2 = finBloqueVinculaciones > 0 ? src.slice(0, finBloqueVinculaciones) : src;
    assert.equal(bloqueF2.includes("proyectar_evento_biometrico"), false);
    assert.equal(bloqueF2.includes("resolver_evento_biometrico_admin"), false);

    for (const fnName of [
      "crearVinculacionBiometrica",
      "desactivarVinculacionBiometrica",
      "reemplazarVinculacionBiometrica",
      "consultarEventosBiometricosPendientes",
      "reprocesarEventosBiometricos",
      "resolverEventoBiometricoAdmin",
    ]) {
      const idx = src.indexOf(`export async function ${fnName}`);
      assert.notEqual(idx, -1, `Falta exportar ${fnName}`);
      const snippet = src.slice(idx, idx + 350);
      assert.equal(
        snippet.includes("verificarAdministrador()"),
        true,
        `${fnName} debe invocar verificarAdministrador() al inicio`
      );
    }
  });
});
