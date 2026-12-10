import test, { describe, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import * as nodeModule from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { EventoBiometricoAdminItem } from "../features/dispositivos/actions";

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

interface MockCapture {
  table: string;
  op: "select" | "insert" | "update";
  selectColumns?: string;
  filters: Array<{ op: string; col: string; val: unknown }>;
  range?: [number, number];
}

const ADMIN_ID = "11111111-1111-4111-8111-111111111111";
const DISP_ID = "22222222-2222-4222-8222-222222222222";
const EMP_ID = "33333333-3333-4333-8333-333333333333";

const STATE = {
  authUser: { id: ADMIN_ID } as { id: string } | null,
  perfilRow: { rol: "ADMINISTRADOR" as "ADMINISTRADOR" | "SUPERVISOR", activo: true },
  captures: [] as MockCapture[],
  rpcCaptures: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  tableHandlers: {} as Record<string, (c: MockCapture) => QueryResponse>,
  rpcHandler: (() => ({ data: null, error: null })) as (
    fn: string,
    args: Record<string, unknown>
  ) => QueryResponse,
};

function createBuilder(table: string, isServer: boolean) {
  const cap: MockCapture = { table, op: "select", filters: [] };
  const exec = async (): Promise<QueryResponse> => {
    if (isServer && table === "perfiles") {
      return { data: STATE.perfilRow, error: null };
    }
    STATE.captures.push({
      ...cap,
      filters: [...cap.filters],
      range: cap.range ? [cap.range[0], cap.range[1]] : undefined,
    });
    const handler = STATE.tableHandlers[table];
    return handler ? handler(cap) : { data: [], error: null, count: 0 };
  };
  const b = {
    select(cols?: string) {
      cap.selectColumns = cols;
      return b;
    },
    insert() {
      cap.op = "insert";
      return b;
    },
    update() {
      cap.op = "update";
      return b;
    },
    eq(col: string, val: unknown) {
      cap.filters.push({ op: "eq", col, val });
      return b;
    },
    in(col: string, val: unknown) {
      cap.filters.push({ op: "in", col, val });
      return b;
    },
    gte(col: string, val: unknown) {
      cap.filters.push({ op: "gte", col, val });
      return b;
    },
    lte(col: string, val: unknown) {
      cap.filters.push({ op: "lte", col, val });
      return b;
    },
    order() {
      return b;
    },
    range(from: number, to: number) {
      cap.range = [from, to];
      return b;
    },
    single() {
      return exec();
    },
    maybeSingle() {
      return exec();
    },
    then<T1 = QueryResponse, T2 = never>(
      ok?: ((v: QueryResponse) => T1 | PromiseLike<T1>) | null,
      err?: ((r: unknown) => T2 | PromiseLike<T2>) | null
    ) {
      return exec().then(ok, err);
    },
  };
  return b;
}

(globalThis as Record<string, unknown>).__NOLAN_F74B_HARNESS__ = {
  revalidatePath() {},
  async createClient() {
    return {
      auth: {
        async getUser() {
          return { data: { user: STATE.authUser }, error: null };
        },
      },
      from(table: string) {
        return createBuilder(table, true);
      },
    };
  },
  createAdminClient() {
    return {
      from(table: string) {
        return createBuilder(table, false);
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
    if (specifier === "next/cache") return { url: "mock:f74b-next-cache", shortCircuit: true };
    if (specifier === "next/headers") return { url: "mock:f74b-next-headers", shortCircuit: true };
    if (specifier === "@/lib/supabase/server") return { url: "mock:f74b-sb-srv", shortCircuit: true };
    if (specifier === "@/lib/supabase/admin") return { url: "mock:f74b-sb-adm", shortCircuit: true };
    if (specifier.startsWith("@/")) {
      const candidateTs = `${path.resolve(ROOT_DIR, specifier.slice(2))}.ts`;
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
    if (url === "mock:f74b-next-cache") {
      return {
        format: "module",
        source: `export function revalidatePath() { globalThis.__NOLAN_F74B_HARNESS__.revalidatePath(); }`,
        shortCircuit: true,
      };
    }
    if (url === "mock:f74b-next-headers") {
      return {
        format: "module",
        source: `export async function headers() { return new Headers({ "x-forwarded-for": "192.168.1.77" }); }`,
        shortCircuit: true,
      };
    }
    if (url === "mock:f74b-sb-srv") {
      return {
        format: "module",
        source: `export function createClient() { return globalThis.__NOLAN_F74B_HARNESS__.createClient(); }`,
        shortCircuit: true,
      };
    }
    if (url === "mock:f74b-sb-adm") {
      return {
        format: "module",
        source: `export function createAdminClient() { return globalThis.__NOLAN_F74B_HARNESS__.createAdminClient(); }`,
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});

const helpers = await import("../features/dispositivos/eventos-bandeja-helpers");
const actions = await import("../features/dispositivos/actions");
const { esAutoProyeccionT2Habilitada } = await import(
  "../lib/checador/adms-ingesta-handler"
);

function makeEvento(
  overrides: Partial<EventoBiometricoAdminItem> = {}
): EventoBiometricoAdminItem {
  return {
    id: "44444444-4444-4444-8444-444444444401",
    origen_event_uuid: "99999999-1111-4111-8111-111111111111",
    dispositivo_id: DISP_ID,
    numero_serie: "FQQ2251500481",
    codigo_biometrico_recibido: "1",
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
    dispositivo: {
      id: DISP_ID,
      identificador_serie: "FQQ2251500481",
      nombre: "ZKTeco Taller",
      modelo: "ZKTeco M2-LR",
      activo: true,
    },
    empleado: null,
    ...overrides,
  };
}

const UI_FILES = [
  "features/dispositivos/components/bandeja-eventos-biometricos.tsx",
  "features/dispositivos/components/evento-detalle-dialog.tsx",
  "features/dispositivos/components/reprocesar-eventos-dialog.tsx",
  "features/dispositivos/components/resolver-evento-dialog.tsx",
  "features/dispositivos/components/dispositivos-vista.tsx",
];

beforeEach(() => {
  STATE.authUser = { id: ADMIN_ID };
  STATE.perfilRow = { rol: "ADMINISTRADOR", activo: true };
  STATE.captures = [];
  STATE.rpcCaptures = [];
  STATE.tableHandlers = {};
  STATE.rpcHandler = () => ({ data: null, error: null });
});

describe("F7.4b — Bandeja de eventos biométricos pendientes", () => {
  test("1. La bandeja consulta los eventos exclusivamente mediante consultarEventosBiometricosPendientes", async () => {
    const src = fs.readFileSync(
      path.join(ROOT_DIR, "features/dispositivos/components/bandeja-eventos-biometricos.tsx"),
      "utf8"
    );
    assert.equal(src.includes("consultarEventosBiometricosPendientes"), true);
    assert.equal(src.includes("createClient"), false);
    assert.equal(src.includes("createAdminClient"), false);
    assert.equal(src.includes(".rpc("), false);
    assert.equal(src.includes("fetch("), false);

    // Integración real helper -> Server Action
    const params = helpers.construirFiltrosConsultaEventos(
      helpers.FILTROS_BANDEJA_INICIALES,
      1,
      15
    );
    STATE.tableHandlers.eventos_biometricos_crudos = () => ({
      data: [makeEvento()],
      error: null,
      count: 1,
    });
    STATE.tableHandlers.dispositivos = () => ({
      data: [makeEvento().dispositivo],
      error: null,
    });
    const res = await actions.consultarEventosBiometricosPendientes(params);
    assert.equal(res.success, true);
    assert.equal(res.eventos.length, 1);
  });

  test("2. Los filtros conservan el PIN como string literal (helper + input de texto)", () => {
    const src = fs.readFileSync(
      path.join(ROOT_DIR, "features/dispositivos/components/bandeja-eventos-biometricos.tsx"),
      "utf8"
    );
    assert.equal(src.includes('id="filtro-ev-pin"'), true);
    assert.equal(src.includes('type="text"'), true);
    assert.equal(src.includes('type="number"'), false);

    const params = helpers.construirFiltrosConsultaEventos(
      { ...helpers.FILTROS_BANDEJA_INICIALES, codigoBiometrico: "001" },
      1,
      15
    );
    assert.strictEqual(params.codigoBiometrico, "001");
    assert.strictEqual(typeof params.codigoBiometrico, "string");
  });

  test("3. Los PIN '1', '01' y '001' nunca se mezclan en filtros ni consulta", async () => {
    const enviados: string[] = [];
    for (const pin of ["1", "01", "001"]) {
      STATE.captures = [];
      const params = helpers.construirFiltrosConsultaEventos(
        { ...helpers.FILTROS_BANDEJA_INICIALES, codigoBiometrico: pin },
        1,
        15
      );
      await actions.consultarEventosBiometricosPendientes(params);
      const evCap = STATE.captures.find((c) => c.table === "eventos_biometricos_crudos");
      const pinEq = evCap?.filters.find(
        (f) => f.op === "eq" && f.col === "codigo_biometrico_recibido"
      );
      assert.strictEqual(pinEq?.val, pin);
      enviados.push(String(pinEq?.val));
    }
    assert.deepEqual(enviados, ["1", "01", "001"]);
    assert.equal(new Set(enviados).size, 3);
  });

  test("4. La paginación real en servidor calcula rangos y páginas correctamente", async () => {
    STATE.tableHandlers.eventos_biometricos_crudos = () => ({
      data: [],
      error: null,
      count: 40,
    });

    for (const [pagina, rangoEsperado] of [
      [1, [0, 14]],
      [2, [15, 29]],
      [3, [30, 44]],
    ] as const) {
      STATE.captures = [];
      const params = helpers.construirFiltrosConsultaEventos(
        helpers.FILTROS_BANDEJA_INICIALES,
        pagina,
        15
      );
      const res = await actions.consultarEventosBiometricosPendientes(params);
      assert.equal(res.success, true);
      assert.equal(res.pagina, pagina);
      assert.equal(res.total, 40);
      assert.equal(res.totalPaginas, 3);
      const evCap = STATE.captures.find((c) => c.table === "eventos_biometricos_crudos");
      assert.deepEqual(evCap?.range, [...rangoEsperado]);
    }
  });

  test("5. Los eventos proyectados no ofrecen reprocesamiento", () => {
    const evProy = makeEvento({
      estado_procesamiento: "PROYECTADO",
      asistencia_id: "55555555-5555-4555-8555-555555555555",
    });
    const evConAsistencia = makeEvento({
      estado_procesamiento: "RECIBIDO",
      asistencia_id: "55555555-5555-4555-8555-555555555555",
    });

    assert.equal(helpers.esEventoElegibleReproceso(evProy, false), false);
    assert.equal(helpers.esEventoElegibleReproceso(evProy, true), false);
    assert.equal(helpers.esEventoElegibleReproceso(evConAsistencia, true), false);

    const mapa = new Map([[evProy.id, evProy]]);
    const valid = helpers.validarLoteReprocesoUi([evProy.id], mapa, true);
    assert.equal(valid.ok, false);
  });

  test("6. Los eventos históricos excluidos y precorte no ofrecen reprocesamiento ni resolución", () => {
    const historicos: EventoBiometricoAdminItem[] = [
      makeEvento({ estado_procesamiento: "PRUEBA_PRECORTE" }),
      makeEvento({
        estado_procesamiento: "RECIBIDO",
        motivo_revision: "EVENTO_PRUEBA_HISTORICA_UUID: prueba etapa 1",
      }),
      makeEvento({
        estado_procesamiento: "RECIBIDO",
        motivo_revision: "RETRANSMISION_PRUEBA_HISTORICA_CLAVE_MARCAJE: etapa 1",
      }),
      makeEvento({
        estado_procesamiento: "PENDIENTE_REVISION",
        motivo_revision: "EVENTO_ANTERIOR_A_INICIO_OPERACION",
      }),
      makeEvento({ estado_procesamiento: "DESCARTADO_DUPLICADO" }),
      makeEvento({ estado_procesamiento: "RECHAZADO" }),
    ];

    for (const ev of historicos) {
      assert.equal(helpers.esEventoElegibleReproceso(ev, true), false);
      assert.equal(helpers.esEventoElegibleResolucionAdmin(ev), false);
    }
  });

  test("7. PENDIENTE_REVISION permite resolución solo con motivo >= 5 chars + confirmación, sin empleado arbitrario", () => {
    const evSinEmp = makeEvento({
      estado_procesamiento: "PENDIENTE_REVISION",
      empleado_id: null,
      motivo_revision: "VINCULACION_BIOMETRICA_NO_ENCONTRADA: 99",
    });
    const evConEmp = makeEvento({
      estado_procesamiento: "PENDIENTE_REVISION",
      empleado_id: EMP_ID,
      motivo_revision: "MARCAJE_CONSECUTIVO_60S: asistencia_existente=...",
    });

    assert.equal(helpers.esEventoElegibleResolucionAdmin(evSinEmp), true);
    assert.equal(helpers.esEventoElegibleReproceso(evSinEmp, true), false);
    assert.equal(helpers.puedeAprobarProyeccionSinOverride(evSinEmp), false);
    assert.equal(helpers.puedeAprobarProyeccionSinOverride(evConEmp), true);

    // Motivo corto -> rechazado
    const rShort = helpers.construirPayloadResolucionAdmin({
      evento: evSinEmp,
      accion: "RECHAZAR",
      motivo: "1234",
      confirmado: true,
    });
    assert.equal(rShort.ok, false);

    // Sin confirmación -> rechazado
    const rNoConf = helpers.construirPayloadResolucionAdmin({
      evento: evSinEmp,
      accion: "RECHAZAR",
      motivo: "Motivo administrativo válido",
      confirmado: false,
    });
    assert.equal(rNoConf.ok, false);

    // APROBAR_PROYECCION sin empleado ya resuelto -> rechazado (no permite asignar arbitrariamente)
    const rNoEmpApprove = helpers.construirPayloadResolucionAdmin({
      evento: evSinEmp,
      accion: "APROBAR_PROYECCION",
      motivo: "Intento sin vinculación activa",
      confirmado: true,
    });
    assert.equal(rNoEmpApprove.ok, false);

    // RECHAZAR válido con motivo >= 5 + confirmación
    const rValid = helpers.construirPayloadResolucionAdmin({
      evento: evSinEmp,
      accion: "RECHAZAR",
      motivo: "PIN no corresponde a personal activo",
      confirmado: true,
    });
    assert.equal(rValid.ok, true);
    if (rValid.ok) {
      assert.equal(rValid.payload.empleadoOverrideId, null);
      assert.equal("perfilAdminId" in rValid.payload, false);
    }

    // Confirmación estática: el diálogo de resolución no ofrece selector de empleados ni crea vinculaciones
    const dialogSrc = fs.readFileSync(
      path.join(ROOT_DIR, "features/dispositivos/components/resolver-evento-dialog.tsx"),
      "utf8"
    );
    assert.equal(dialogSrc.includes("crearVinculacionBiometrica"), false);
    assert.equal(dialogSrc.includes("<select"), false);
  });

  test("8. PENDIENTE_CONFIGURACION no permite resolución administrativa ordinaria", () => {
    const evCfg = makeEvento({
      estado_procesamiento: "PENDIENTE_CONFIGURACION",
      motivo_revision: "TOLERANCIA_RELOJ_NO_CALIBRADA",
    });

    assert.equal(helpers.esEventoElegibleResolucionAdmin(evCfg), false);
    assert.equal(helpers.esEventoElegibleReproceso(evCfg, false), false);
    assert.equal(helpers.esEventoElegibleReproceso(evCfg, true), true);

    const check = helpers.construirPayloadResolucionAdmin({
      evento: evCfg,
      accion: "RECHAZAR",
      motivo: "Intento indebido sobre config",
      confirmado: true,
    });
    assert.equal(check.ok, false);
  });

  test("9. El reprocesamiento no supera 50 eventos por lote", () => {
    const mapa = new Map<string, EventoBiometricoAdminItem>();
    const ids51: string[] = [];
    for (let i = 1; i <= 51; i++) {
      const id = `44444444-4444-4444-8444-${String(i).padStart(12, "0")}`;
      ids51.push(id);
      mapa.set(id, makeEvento({ id, estado_procesamiento: "RECIBIDO" }));
    }

    const r51 = helpers.validarLoteReprocesoUi(ids51, mapa, false);
    assert.equal(r51.ok, false);

    const r50 = helpers.validarLoteReprocesoUi(ids51.slice(0, 50), mapa, false);
    assert.equal(r50.ok, true);
    if (r50.ok) {
      assert.equal(r50.eventoIds.length, 50);
    }
  });

  test("10. Las operaciones muestran el resultado real devuelto por el servidor (nunca éxito optimista)", async () => {
    const repSrc = fs.readFileSync(
      path.join(ROOT_DIR, "features/dispositivos/components/reprocesar-eventos-dialog.tsx"),
      "utf8"
    );
    const resSrc = fs.readFileSync(
      path.join(ROOT_DIR, "features/dispositivos/components/resolver-evento-dialog.tsx"),
      "utf8"
    );

    // Ambas esperan await de la acción del servidor y verifican `if (!res.success)` antes de mostrar éxito
    assert.equal(repSrc.includes("const res = await reprocesarEventosBiometricos"), true);
    assert.equal(repSrc.includes("if (!res.success)"), true);
    assert.equal(resSrc.includes("const res = await resolverEventoBiometricoAdmin"), true);
    assert.equal(resSrc.includes("if (!res.success)"), true);

    // Prueba de integración con respuesta real de reproceso
    const evId = "44444444-4444-4444-8444-444444444401";
    STATE.tableHandlers.eventos_biometricos_crudos = () => ({
      data: [
        {
          id: evId,
          origen_event_uuid: "99999999-1111-4111-8111-111111111111",
          clave_marcaje: "FQQ2251500481|1|LIVE|0",
          estado_procesamiento: "RECIBIDO",
          asistencia_id: null,
          dispositivo_id: DISP_ID,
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
    STATE.rpcHandler = () => ({
      data: [
        {
          resultado: "PENDIENTE_REVISION",
          estado_procesamiento: "PENDIENTE_REVISION",
          asistencia_id: null,
          motivo: "VINCULACION_BIOMETRICA_NO_ENCONTRADA: 1",
        },
      ],
      error: null,
    });

    const res = await actions.reprocesarEventosBiometricos({ eventoIds: [evId] });
    assert.equal(res.success, true);
    assert.equal(res.resumen?.pendientesRevision, 1);
    assert.equal(res.resumen?.proyectados, 0);
  });

  test("11. Los errores de consulta u operación no se presentan como exitosos", async () => {
    STATE.tableHandlers.eventos_biometricos_crudos = () => ({
      data: null,
      error: { code: "08006", message: "connection failure" },
    });
    const rErr = await actions.consultarEventosBiometricosPendientes();
    assert.equal(rErr.success, false);
    assert.equal(rErr.eventos.length, 0);
    assert.ok(rErr.error);

    const bandejaSrc = fs.readFileSync(
      path.join(ROOT_DIR, "features/dispositivos/components/bandeja-eventos-biometricos.tsx"),
      "utf8"
    );
    assert.equal(bandejaSrc.includes("if (!res.success)"), true);
    assert.equal(bandejaSrc.includes("setErrorConsulta"), true);
    assert.equal(bandejaSrc.includes("migracionPendiente"), true);
  });

  test("12. No se filtran secretos, token_hash ni SUPABASE_SERVICE_ROLE_KEY en la interfaz", () => {
    for (const relPath of UI_FILES) {
      const src = fs.readFileSync(path.join(ROOT_DIR, relPath), "utf8");
      const sinComentarios = src
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      assert.equal(sinComentarios.includes("token_hash"), false, `${relPath} menciona token_hash`);
      assert.equal(
        sinComentarios.includes("SUPABASE_SERVICE_ROLE_KEY"),
        false,
        `${relPath} menciona SUPABASE_SERVICE_ROLE_KEY`
      );
      assert.equal(
        sinComentarios.includes("createAdminClient"),
        false,
        `${relPath} instancia createAdminClient en navegador`
      );
    }
  });

  test("13. No se modifica el comportamiento de T1/T2 ni la migración F7.3", () => {
    assert.equal(esAutoProyeccionT2Habilitada({}), false);
    assert.equal(
      esAutoProyeccionT2Habilitada({ ADMS_T2_AUTO_PROJECT_ENABLED: "false" }),
      false
    );
    assert.equal(
      esAutoProyeccionT2Habilitada({ ADMS_T2_AUTO_PROJECT_ENABLED: "true" }),
      true
    );

    const migPath = path.join(
      ROOT_DIR,
      "supabase/migrations/20261209000001_t2_vinculaciones_y_trazabilidad.sql"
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

  test("14. La interfaz no activa procesamiento automático ni polling/workers", () => {
    for (const relPath of UI_FILES) {
      const src = fs.readFileSync(path.join(ROOT_DIR, relPath), "utf8");
      assert.equal(
        src.includes("ADMS_T2_AUTO_PROJECT_ENABLED"),
        false,
        `${relPath} no debe manipular flag T2`
      );
      assert.equal(
        src.includes("ADMS_SYNC_ENABLED"),
        false,
        `${relPath} no debe manipular ADMS_SYNC_ENABLED`
      );
      assert.equal(
        src.includes("setInterval("),
        false,
        `${relPath} no debe iniciar polling automático`
      );
    }
  });
});
