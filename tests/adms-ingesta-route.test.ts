import test, { describe } from "node:test";
import assert from "node:assert/strict";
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
type NextResolveFn = (specifier: string, context: ResolveHookContext) => ResolveHookResult;

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const registerHooksFn = (
  nodeModule as unknown as {
    registerHooks?: (hooks: {
      resolve: (
        specifier: string,
        context: ResolveHookContext,
        nextResolve: NextResolveFn
      ) => ResolveHookResult;
    }) => void;
  }
).registerHooks;

registerHooksFn?.({
  resolve(specifier, context, nextResolve) {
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
          return {
            url: pathToFileURL(candidateTs).href,
            shortCircuit: true,
          };
        }
      }
      throw error;
    }
  },
});

const { procesarIngestaAdms } = await import("../lib/checador/adms-ingesta-handler");
const {
  hashTokenSha256Hex,
  extraerIpClienteConfiable,
  verificarHttpsSolicitud,
} = await import("../lib/checador/adms-auth");
const { ADMS_MAX_PAYLOAD_BYTES } = await import(
  "../lib/validaciones/adms-ingesta.schema"
);

const TEST_SN = "FQQ2251500481";
const TEST_TOKEN = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2";
const TEST_TOKEN_HASH = hashTokenSha256Hex(TEST_TOKEN);
const TEST_UUID = "99999999-1111-4111-8111-111111111111";
const TEST_SHA256 = "0".repeat(64);
const FIXED_NOW_MS = Date.parse("2026-12-08T14:00:10.000Z");
const FIXED_TS_SEC = Math.floor(FIXED_NOW_MS / 1000);

function buildValidPayload(
  overrides: Partial<AdmsIngestaPayload> = {}
): AdmsIngestaPayload {
  return {
    p_origen_event_uuid: TEST_UUID,
    p_numero_serie: TEST_SN,
    p_codigo_biometrico_recibido: "001",
    p_codigo_estado_original: "0",
    p_estado_interpretado: "ENTRADA",
    p_fecha_hora_dispositivo: "2026-12-08 08:00:00",
    p_fecha_hora_utc: "2026-12-08T14:00:00+00:00",
    p_zona_horaria_referencia: "America/Merida",
    p_recibido_en_receptor_utc: "2026-12-08T14:00:02.123456+00:00",
    p_clave_marcaje: `${TEST_SN}|001|2026-12-08 08:00:00|0`,
    p_linea_original: "001\t2026-12-08 08:00:00\t0\t1\t0\t0",
    p_payload_original: {
      campos_extra: ["1", "0", "0"],
      tiene_tab_final: false,
      desfase_reloj_segundos: -2,
      alerta_desfase_reloj: false,
    },
    p_origen_mensaje_id: 42,
    p_origen_numero_linea: 1,
    p_origen_mensaje_sha256: TEST_SHA256,
    ...overrides,
  };
}

function buildRequest(options: {
  url?: string;
  headers?: Record<string, string | undefined>;
  body?: string | Uint8Array | ReadableStream<Uint8Array>;
} = {}): Request {
  const url = options.url ?? "https://nolan.example.com/api/checador/adms/ingesta";
  const baseHeaders: Record<string, string> = {
    "content-type": "application/json",
    authorization: `Bearer ${TEST_TOKEN}`,
    "x-device-sn": TEST_SN,
    "x-request-timestamp": String(FIXED_TS_SEC),
    "x-idempotency-key": TEST_UUID,
  };

  if (options.headers) {
    for (const [key, val] of Object.entries(options.headers)) {
      if (val === undefined) {
        delete baseHeaders[key];
      } else {
        baseHeaders[key] = val;
      }
    }
  }

  const body = options.body ?? JSON.stringify(buildValidPayload());
  const init: RequestInit & { duplex?: "half" } = {
    method: "POST",
    headers: baseHeaders,
    body: body as BodyInit,
  };
  if (body instanceof ReadableStream) {
    init.duplex = "half";
  }
  return new Request(url, init);
}

function buildDeps(overrides: Partial<AdmsIngestaDeps> = {}): {
  deps: AdmsIngestaDeps;
  logs: Array<{ level: string; entry: AdmsStructuredLogEntry }>;
  rpcCalls: AdmsIngestaPayload[];
  lookupCalls: string[];
} {
  const logs: Array<{ level: string; entry: AdmsStructuredLogEntry }> = [];
  const rpcCalls: AdmsIngestaPayload[] = [];
  const lookupCalls: string[] = [];

  const deps: AdmsIngestaDeps = {
    nowMs: () => FIXED_NOW_MS,
    env: { NODE_ENV: "production", VERCEL: "1" },
    log: (level, entry) => logs.push({ level, entry }),
    lookupDevice: async (identificadorSerie) => {
      lookupCalls.push(identificadorSerie);
      if (identificadorSerie === TEST_SN) {
        return {
          data: {
            id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            identificador_serie: TEST_SN,
            activo: true,
            token_hash: TEST_TOKEN_HASH,
          },
          error: null,
        };
      }
      return { data: null, error: null };
    },
    invokeIngestaRpc: async (payload) => {
      rpcCalls.push(payload);
      return {
        data: {
          evento_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          estado_procesamiento: "RECIBIDO",
          asistencia_id: null,
          fue_reintento: false,
        },
        error: null,
      };
    },
    ...overrides,
  };

  return { deps, logs, rpcCalls, lookupCalls };
}

function buildPayloadDeExactamenteNBytes(targetBytes: number): string {
  const base = buildValidPayload({ p_payload_original: { pad: "" } });
  const overhead = Buffer.byteLength(JSON.stringify(base), "utf8");
  const needed = targetBytes - overhead;
  assert.ok(needed >= 0, "targetBytes debe ser mayor o igual al payload base");
  const exact = JSON.stringify(
    buildValidPayload({ p_payload_original: { pad: "a".repeat(needed) } })
  );
  assert.equal(Buffer.byteLength(exact, "utf8"), targetBytes);
  return exact;
}

describe("Entrega A — POST /api/checador/adms/ingesta (solo T1)", () => {
  test("HTTPS obligatorio: rechaza proxy no confiable y rechaza x-forwarded-proto con múltiples valores", async () => {
    // 1. HTTP sin entorno confiable + header falsificado x-forwarded-proto: https -> 403
    const spoofedReq = buildRequest({
      url: "http://nolan.example.com/api/checador/adms/ingesta",
      headers: {
        "x-forwarded-proto": "https",
        "x-forwarded-for": "1.2.3.4",
      },
    });
    const ctx1 = buildDeps({ env: { NODE_ENV: "production" } });
    const res1 = await procesarIngestaAdms(spoofedReq, ctx1.deps);
    assert.equal(res1.status, 403);
    assert.equal(((await res1.json()) as { code: string }).code, "HTTPS_REQUIRED");
    assert.equal(ctx1.rpcCalls.length, 0);
    assert.equal(ctx1.logs[0]?.entry.client_ip, "untrusted-proxy-context");

    // 2. Proxy confiable pero x-forwarded-proto con múltiples valores (https, http / http, https / https, https) -> 403
    for (const multiProto of ["https, http", "http, https", "https, https"]) {
      const multiReq = buildRequest({
        url: "http://internal.proxy.local/api/checador/adms/ingesta",
        headers: { "x-forwarded-proto": multiProto },
      });
      const ctxMulti = buildDeps({
        env: { NODE_ENV: "production", ADMS_TRUST_PROXY_HEADERS: "true" },
      });
      const resMulti = await procesarIngestaAdms(multiReq, ctxMulti.deps);
      assert.equal(resMulti.status, 403, `Debe rechazar x-forwarded-proto='${multiProto}'`);
      assert.equal(ctxMulti.rpcCalls.length, 0);
    }

    // 3. Proxy confiable con valor único normalizable " HTTPS " -> 200
    const normalizedProtoReq = buildRequest({
      url: "http://internal.vercel.local/api/checador/adms/ingesta",
      headers: {
        "x-forwarded-proto": " HTTPS ",
        "x-vercel-forwarded-for": "203.0.113.10",
      },
    });
    const ctxVercel = buildDeps({ env: { NODE_ENV: "production", VERCEL: "1" } });
    const resVercel = await procesarIngestaAdms(normalizedProtoReq, ctxVercel.deps);
    assert.equal(resVercel.status, 200);
    assert.equal(ctxVercel.logs[0]?.entry.client_ip, "203.0.113.10");

    // 4. Extracción de IP fuera de Vercel: prioriza x-real-ip y luego el salto más a la derecha de x-forwarded-for
    const proxyXffReq = buildRequest({
      headers: { "x-forwarded-for": "198.51.100.1, 203.0.113.99" },
    });
    assert.equal(
      extraerIpClienteConfiable(proxyXffReq, {
        NODE_ENV: "production",
        ADMS_TRUST_PROXY_HEADERS: "true",
      }),
      "203.0.113.99"
    );

    const proxyRealIpReq = buildRequest({
      headers: {
        "x-real-ip": "203.0.113.55",
        "x-forwarded-for": "198.51.100.1, 203.0.113.99",
      },
    });
    assert.equal(
      extraerIpClienteConfiable(proxyRealIpReq, {
        NODE_ENV: "production",
        ADMS_TRUST_PROXY_HEADERS: "true",
      }),
      "203.0.113.55"
    );

    // 5. Desarrollo local permite http://localhost pero rechaza http://externo
    assert.equal(
      verificarHttpsSolicitud(
        buildRequest({ url: "http://localhost:3000/api/checador/adms/ingesta" }),
        { NODE_ENV: "development" }
      ).ok,
      true
    );
    assert.equal(
      verificarHttpsSolicitud(
        buildRequest({ url: "http://nolan.example.com/api/checador/adms/ingesta" }),
        { NODE_ENV: "development" }
      ).ok,
      false
    );
  });

  test("Ingesta exitosa T1 envía exactamente los 15 parámetros, preserva PIN literal ('001'), soporta 'bearer' case-insensitive y no filtra secretos", async () => {
    const expectedPayload = buildValidPayload();
    const { deps, logs, rpcCalls, lookupCalls } = buildDeps();
    const res = await procesarIngestaAdms(
      buildRequest({
        headers: {
          authorization: `bearer ${TEST_TOKEN}`,
          "x-request-timestamp": String(FIXED_TS_SEC - 300), // frontera exacta -300 s
        },
        body: JSON.stringify(expectedPayload),
      }),
      deps
    );

    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.deepEqual(await res.json(), {
      ok: true,
      evento_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      estado_procesamiento: "RECIBIDO",
      asistencia_id: null,
      fue_reintento: false,
    });

    assert.deepEqual(lookupCalls, [TEST_SN]);
    assert.equal(rpcCalls.length, 1);
    assert.deepEqual(rpcCalls[0], expectedPayload);
    assert.equal(Object.keys(rpcCalls[0]!).length, 15);

    const serializedLogs = JSON.stringify(logs);
    assert.equal(serializedLogs.includes(TEST_TOKEN), false);
    assert.equal(serializedLogs.includes(TEST_TOKEN_HASH), false);
    assert.equal(logs[0]?.entry.outcome, "OK");
  });

  test("Parámetros opcionales omitidos se normalizan explícitamente a null al invocar la RPC", async () => {
    const rawWithoutOptionals: Record<string, unknown> = { ...buildValidPayload() };
    delete rawWithoutOptionals.p_origen_mensaje_id;
    delete rawWithoutOptionals.p_origen_numero_linea;
    delete rawWithoutOptionals.p_origen_mensaje_sha256;

    const { deps, rpcCalls } = buildDeps();
    const res = await procesarIngestaAdms(
      buildRequest({
        headers: { "x-request-timestamp": String(FIXED_TS_SEC + 300) }, // frontera exacta +300 s
        body: JSON.stringify(rawWithoutOptionals),
      }),
      deps
    );

    assert.equal(res.status, 200);
    assert.equal(rpcCalls.length, 1);
    assert.equal(rpcCalls[0]?.p_origen_mensaje_id, null);
    assert.equal(rpcCalls[0]?.p_origen_numero_linea, null);
    assert.equal(rpcCalls[0]?.p_origen_mensaje_sha256, null);
  });

  test("Preserva PIN '1' distinto de '001', admite código '255' como ESTADO_DESCONOCIDO y admite ERROR_PARSEO", async () => {
    const payload255 = buildValidPayload({
      p_codigo_biometrico_recibido: "1",
      p_codigo_estado_original: "255",
      p_estado_interpretado: "ESTADO_DESCONOCIDO",
      p_clave_marcaje: `${TEST_SN}|1|2026-12-08 08:34:52|255`,
    });
    const ctx1 = buildDeps();
    const res1 = await procesarIngestaAdms(
      buildRequest({ body: JSON.stringify(payload255) }),
      ctx1.deps
    );
    assert.equal(res1.status, 200);
    assert.equal(ctx1.rpcCalls[0]?.p_codigo_biometrico_recibido, "1");
    assert.equal(ctx1.rpcCalls[0]?.p_codigo_estado_original, "255");
    assert.equal(ctx1.rpcCalls[0]?.p_estado_interpretado, "ESTADO_DESCONOCIDO");

    const payloadParseErr = buildValidPayload({
      p_codigo_biometrico_recibido: null,
      p_codigo_estado_original: null,
      p_estado_interpretado: "ERROR_PARSEO",
      p_fecha_hora_dispositivo: null,
      p_fecha_hora_utc: null,
      p_clave_marcaje: null,
      p_linea_original: "linea_corrupta",
    });
    const ctx2 = buildDeps();
    const res2 = await procesarIngestaAdms(
      buildRequest({ body: JSON.stringify(payloadParseErr) }),
      ctx2.deps
    );
    assert.equal(res2.status, 200);
    assert.equal(ctx2.rpcCalls[0]?.p_estado_interpretado, "ERROR_PARSEO");
    assert.equal(ctx2.rpcCalls[0]?.p_fecha_hora_utc, null);
  });

  test("Rechaza fechas imposibles (2026-02-30, 2026-02-29), fechas sin offset y acepta año bisiesto válido", async () => {
    const invalidDates = [
      "2026-02-30T10:00:00+00:00",
      "2026-02-29T10:00:00Z",
      "2026-04-31T10:00:00-06:00",
      "2026-12-08T14:00:00", // sin offset
      "2026-12-08T25:00:00Z",
    ];

    for (const badDate of invalidDates) {
      const c1 = buildDeps();
      const r1 = await procesarIngestaAdms(
        buildRequest({
          body: JSON.stringify(buildValidPayload({ p_fecha_hora_utc: badDate })),
        }),
        c1.deps
      );
      assert.equal(r1.status, 422, `p_fecha_hora_utc='${badDate}' debe devolver 422`);
      assert.equal(c1.rpcCalls.length, 0);

      const c2 = buildDeps();
      const r2 = await procesarIngestaAdms(
        buildRequest({
          body: JSON.stringify(
            buildValidPayload({ p_recibido_en_receptor_utc: badDate })
          ),
        }),
        c2.deps
      );
      assert.equal(
        r2.status,
        422,
        `p_recibido_en_receptor_utc='${badDate}' debe devolver 422`
      );
      assert.equal(c2.rpcCalls.length, 0);
    }

    // Año bisiesto válido (2024-02-29) con offset explícito -> 200
    const cLeap = buildDeps();
    const rLeap = await procesarIngestaAdms(
      buildRequest({
        body: JSON.stringify(
          buildValidPayload({ p_fecha_hora_utc: "2024-02-29T10:00:00-06:00" })
        ),
      }),
      cLeap.deps
    );
    assert.equal(rLeap.status, 200);
  });

  test("Valida límites numéricos (INT32 en p_origen_numero_linea) y rechaza p_linea_original vacío", async () => {
    // 2_147_483_647 (INT32 max exacto) -> 200
    const cMaxOk = buildDeps();
    const rMaxOk = await procesarIngestaAdms(
      buildRequest({
        body: JSON.stringify(
          buildValidPayload({ p_origen_numero_linea: 2_147_483_647 })
        ),
      }),
      cMaxOk.deps
    );
    assert.equal(rMaxOk.status, 200);

    // 2_147_483_648 (desbordamiento INT32) -> 422
    const cOverflow = buildDeps();
    const rOverflow = await procesarIngestaAdms(
      buildRequest({
        body: JSON.stringify(
          buildValidPayload({ p_origen_numero_linea: 2_147_483_648 })
        ),
      }),
      cOverflow.deps
    );
    assert.equal(rOverflow.status, 422);
    assert.equal(cOverflow.rpcCalls.length, 0);

    // p_origen_mensaje_id <= 0 -> 422
    const cNegMsg = buildDeps();
    const rNegMsg = await procesarIngestaAdms(
      buildRequest({
        body: JSON.stringify(buildValidPayload({ p_origen_mensaje_id: 0 })),
      }),
      cNegMsg.deps
    );
    assert.equal(rNegMsg.status, 422);

    // p_linea_original vacío -> 422
    const cEmptyLine = buildDeps();
    const rEmptyLine = await procesarIngestaAdms(
      buildRequest({
        body: JSON.stringify(buildValidPayload({ p_linea_original: "" })),
      }),
      cEmptyLine.deps
    );
    assert.equal(rEmptyLine.status, 422);
  });

  test("Rechaza con 401 genérico auth inválida, hash almacenado corrupto y devuelve 503 si falla lookupDevice", async () => {
    const casos401: Array<{
      nombre: string;
      req: Request;
      depsOverride?: Partial<AdmsIngestaDeps>;
    }> = [
      {
        nombre: "Sin Authorization",
        req: buildRequest({ headers: { authorization: "" } }),
      },
      {
        nombre: "Token incorrecto",
        req: buildRequest({
          headers: { authorization: `Bearer ${"f".repeat(64)}` },
        }),
      },
      {
        nombre: "SN desconocido",
        req: buildRequest({ headers: { "x-device-sn": "SN-NO-EXISTE" } }),
      },
      {
        nombre: "SN UNKNOWN en header",
        req: buildRequest({ headers: { "x-device-sn": "UNKNOWN" } }),
      },
      {
        nombre: "Dispositivo inactivo",
        req: buildRequest(),
        depsOverride: {
          lookupDevice: async () => ({
            data: {
              id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              identificador_serie: TEST_SN,
              activo: false,
              token_hash: TEST_TOKEN_HASH,
            },
            error: null,
          }),
        },
      },
      {
        nombre: "token_hash almacenado inválido en BD",
        req: buildRequest(),
        depsOverride: {
          lookupDevice: async () => ({
            data: {
              id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              identificador_serie: TEST_SN,
              activo: true,
              token_hash: "hash-corrupto-no-hex",
            },
            error: null,
          }),
        },
      },
      {
        nombre: "Timestamp expirado (> 300s pasado)",
        req: buildRequest({
          headers: { "x-request-timestamp": String(FIXED_TS_SEC - 301) },
        }),
      },
      {
        nombre: "Timestamp adelantado (> 300s futuro)",
        req: buildRequest({
          headers: { "x-request-timestamp": String(FIXED_TS_SEC + 301) },
        }),
      },
    ];

    for (const caso of casos401) {
      const { deps, logs, rpcCalls } = buildDeps(caso.depsOverride);
      const res = await procesarIngestaAdms(caso.req, deps);
      assert.equal(res.status, 401, `Falló caso: ${caso.nombre}`);
      assert.deepEqual(await res.json(), {
        ok: false,
        code: "UNAUTHORIZED",
        error: "Credenciales inválidas",
      });
      assert.equal(rpcCalls.length, 0);
      assert.equal(JSON.stringify(logs).includes(TEST_TOKEN), false);
      assert.equal(JSON.stringify(logs).includes(TEST_TOKEN_HASH), false);
    }

    // Fallo de lookupDevice en Supabase -> 503 UPSTREAM_UNAVAILABLE
    const ctxLookupErr = buildDeps({
      lookupDevice: async () => ({ data: null, error: "SUPABASE_LOOKUP_ERROR" }),
    });
    const resLookupErr = await procesarIngestaAdms(buildRequest(), ctxLookupErr.deps);
    assert.equal(resLookupErr.status, 503);
    assert.equal(
      ((await resLookupErr.json()) as { code: string }).code,
      "UPSTREAM_UNAVAILABLE"
    );
    assert.equal(ctxLookupErr.rpcCalls.length, 0);
  });

  test("Límites exactos de 65,536 bytes (200), 65,537 bytes por Content-Length antes de Supabase (413) y chunked 65,537 bytes (413)", async () => {
    // 1. Frontera exacta 65,536 bytes -> 200
    const exact64k = buildPayloadDeExactamenteNBytes(ADMS_MAX_PAYLOAD_BYTES);
    const cExact = buildDeps();
    const rExact = await procesarIngestaAdms(
      buildRequest({
        headers: { "content-length": String(ADMS_MAX_PAYLOAD_BYTES) },
        body: exact64k,
      }),
      cExact.deps
    );
    assert.equal(rExact.status, 200);
    assert.equal(cExact.rpcCalls.length, 1);

    // 2. 65,537 bytes por Content-Length -> 413 ANTES de consultar Supabase (lookupCalls === 0)
    const overBy1 = buildPayloadDeExactamenteNBytes(ADMS_MAX_PAYLOAD_BYTES + 1);
    const cClOver = buildDeps();
    const rClOver = await procesarIngestaAdms(
      buildRequest({
        headers: { "content-length": String(ADMS_MAX_PAYLOAD_BYTES + 1) },
        body: overBy1,
      }),
      cClOver.deps
    );
    assert.equal(rClOver.status, 413);
    assert.equal(cClOver.lookupCalls.length, 0);
    assert.equal(cClOver.rpcCalls.length, 0);

    // 3. 65,537 bytes vía stream chunked sin Content-Length -> 413
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const bytes = new TextEncoder().encode(overBy1);
        controller.enqueue(bytes.subarray(0, 32_768));
        controller.enqueue(bytes.subarray(32_768));
        controller.close();
      },
    });
    const cChunked = buildDeps();
    const rChunked = await procesarIngestaAdms(buildRequest({ body: stream }), cChunked.deps);
    assert.equal(rChunked.status, 413);
    assert.equal(cChunked.rpcCalls.length, 0);
  });

  test("Content-Type incorrecto, cuerpo vacío, UTF-8 inválido, JSON malformado y desajuste X-Device-SN / p_numero_serie", async () => {
    // 1. Content-Type incorrecto -> 400 INVALID_CONTENT_TYPE
    const cCt = buildDeps();
    const rCt = await procesarIngestaAdms(
      buildRequest({ headers: { "content-type": "text/plain" } }),
      cCt.deps
    );
    assert.equal(rCt.status, 400);
    assert.equal(((await rCt.json()) as { code: string }).code, "INVALID_CONTENT_TYPE");
    assert.equal(cCt.lookupCalls.length, 0);

    // 2. Cuerpo vacío "" -> 400 INVALID_JSON
    const cEmpty = buildDeps();
    const rEmpty = await procesarIngestaAdms(buildRequest({ body: "" }), cEmpty.deps);
    assert.equal(rEmpty.status, 400);
    assert.equal(((await rEmpty.json()) as { code: string }).code, "INVALID_JSON");

    // 3. Secuencia UTF-8 inválida (decodificación estricta fatal) -> 400 INVALID_JSON
    const cUtf8 = buildDeps();
    const invalidUtf8Bytes = new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]);
    const rUtf8 = await procesarIngestaAdms(
      buildRequest({ body: invalidUtf8Bytes }),
      cUtf8.deps
    );
    assert.equal(rUtf8.status, 400);
    assert.equal(((await rUtf8.json()) as { code: string }).code, "INVALID_JSON");

    // 4. JSON malformado -> 400
    const cBadJson = buildDeps();
    const rBadJson = await procesarIngestaAdms(
      buildRequest({ body: "{invalid-json" }),
      cBadJson.deps
    );
    assert.equal(rBadJson.status, 400);

    // 5. Estado CLASIFICADO y campo extra -> 422
    const cCls = buildDeps();
    const rCls = await procesarIngestaAdms(
      buildRequest({
        body: JSON.stringify({
          ...buildValidPayload(),
          p_estado_interpretado: "CLASIFICADO",
        }),
      }),
      cCls.deps
    );
    assert.equal(rCls.status, 422);

    const cExtra = buildDeps();
    const rExtra = await procesarIngestaAdms(
      buildRequest({
        body: JSON.stringify({ ...buildValidPayload(), campo_extra: true }),
      }),
      cExtra.deps
    );
    assert.equal(rExtra.status, 422);

    // 6. Diferencia entre X-Device-SN y p_numero_serie -> 400 HEADER_BODY_MISMATCH
    const cSnMismatch = buildDeps();
    const rSnMismatch = await procesarIngestaAdms(
      buildRequest({
        body: JSON.stringify(buildValidPayload({ p_numero_serie: "OTRO-SN-999" })),
      }),
      cSnMismatch.deps
    );
    assert.equal(rSnMismatch.status, 400);
    assert.equal(
      ((await rSnMismatch.json()) as { code: string }).code,
      "HEADER_BODY_MISMATCH"
    );

    // 7. Diferencia entre X-Idempotency-Key y p_origen_event_uuid -> 400 HEADER_BODY_MISMATCH
    const cUuidMismatch = buildDeps();
    const rUuidMismatch = await procesarIngestaAdms(
      buildRequest({
        headers: { "x-idempotency-key": "88888888-2222-4222-8222-222222222222" },
      }),
      cUuidMismatch.deps
    );
    assert.equal(rUuidMismatch.status, 400);
    assert.equal(
      ((await rUuidMismatch.json()) as { code: string }).code,
      "HEADER_BODY_MISMATCH"
    );

    // 8. p_numero_serie = "UNKNOWN" en cuerpo con header SN válido -> 422
    const cBodyUnknown = buildDeps();
    const rBodyUnknown = await procesarIngestaAdms(
      buildRequest({
        body: JSON.stringify(buildValidPayload({ p_numero_serie: "UNKNOWN" })),
      }),
      cBodyUnknown.deps
    );
    assert.equal(rBodyUnknown.status, 422);
  });

  test("Clasifica correctamente reintento idempotente (200), errores PG de contrato (22003/22007/22008/23514 -> 422) y transitorios (08006/23505/40001 -> 503)", async () => {
    // 1. Reintento idempotente con nuevo X-Request-Timestamp
    const cRetry = buildDeps({
      invokeIngestaRpc: async () => ({
        data: {
          evento_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          estado_procesamiento: "RECIBIDO",
          asistencia_id: null,
          fue_reintento: true,
        },
        error: null,
      }),
    });
    const rRetry = await procesarIngestaAdms(
      buildRequest({ headers: { "x-request-timestamp": String(FIXED_TS_SEC + 15) } }),
      cRetry.deps
    );
    assert.equal(rRetry.status, 200);
    assert.equal(((await rRetry.json()) as { fue_reintento: boolean }).fue_reintento, true);
    assert.equal(cRetry.logs[0]?.entry.outcome, "RETRY_IDEMPOTENT");

    // 2. Errores de contrato PG -> 422
    for (const pgCode of ["22003", "22007", "22008", "22P02", "23502", "23514", "22001"]) {
      const cContract = buildDeps({
        invokeIngestaRpc: async () => ({
          data: null,
          error: { code: pgCode, message: `internal pg detail ${pgCode}` },
        }),
      });
      const rContract = await procesarIngestaAdms(buildRequest(), cContract.deps);
      assert.equal(rContract.status, 422, `PG ${pgCode} debe mapearse a 422`);
      const bodyStr = JSON.stringify(await rContract.json());
      assert.equal(bodyStr.includes("internal pg detail"), false);
    }

    // 3. Errores transitorios / concurrencia PG -> 503 sin filtrar traza SQL
    for (const pgCode of ["08006", "23505", "40001", "57P01"]) {
      const cTrans = buildDeps({
        invokeIngestaRpc: async () => ({
          data: null,
          error: { code: pgCode, message: `secret db error ${pgCode}` },
        }),
      });
      const rTrans = await procesarIngestaAdms(buildRequest(), cTrans.deps);
      assert.equal(rTrans.status, 503, `PG ${pgCode} debe mapearse a 503`);
      const body = (await rTrans.json()) as Record<string, unknown>;
      assert.equal(body.code, "UPSTREAM_UNAVAILABLE");
      assert.equal(JSON.stringify(body).includes("secret db error"), false);
    }
  });

  test("Revisión estática de middleware.ts: excluye solo /api/checador/adms/ sin abrir otras rutas ni afectar sesiones", () => {
    const middlewareSrc = fs.readFileSync(path.join(ROOT_DIR, "middleware.ts"), "utf8");
    const match = middlewareSrc.match(/"(\/\(\(\?!.*?\)\.\*\))"/);
    assert.ok(match && match[1], "No se encontró el patrón matcher en middleware.ts");

    const pattern = match[1].replace(/\\\\/g, "\\");
    const regex = new RegExp(`^${pattern}$`);

    // Excluida correctamente: ruta ADMS máquina-a-máquina
    assert.equal(regex.test("/api/checador/adms/ingesta"), false);
    assert.equal(regex.test("/api/checador/adms/otro"), false);

    // Protegidas intactas (sí pasan por updateSession)
    for (const protectedPath of [
      "/dashboard",
      "/empleados",
      "/asistencias",
      "/incidencias",
      "/vacaciones",
      "/reportes",
      "/bitacora",
      "/configuracion",
      "/login",
      "/checador",
      "/api/checador/admin/panel",
      "/api/otra-ruta",
    ]) {
      assert.equal(
        regex.test(protectedPath),
        true,
        `La ruta '${protectedPath}' debe seguir pasando por middleware.ts`
      );
    }
  });
});
