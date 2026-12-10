import { createAdminClient } from "../supabase/admin";
import type { Json } from "../../types/database.types";
import {
  ADMS_MAX_PAYLOAD_BYTES,
  ADMS_MAX_TIMESTAMP_DRIFT_SECONDS,
  admsIngestaPayloadSchema,
  type AdmsIngestaPayload,
} from "../validaciones/adms-ingesta.schema";
import {
  autenticarDispositivoAdms,
  extraerEncabezadosIngesta,
  extraerIpClienteConfiable,
  leerCuerpoAcotado,
  validarVentanaTimestamp,
  verificarContentLengthAcotado,
  verificarHttpsSolicitud,
  type DeviceLookupFn,
  type RuntimeEnv,
} from "./adms-auth";

export interface IngestaRpcRow {
  evento_id: string;
  estado_procesamiento: string;
  asistencia_id: string | null;
  fue_reintento: boolean;
}

export interface IngestaRpcError {
  code?: string;
  message: string;
}

export type IngestaRpcInvoker = (
  payload: AdmsIngestaPayload
) => Promise<{ data: IngestaRpcRow | null; error: IngestaRpcError | null }>;

export interface ProyectarRpcRow {
  resultado: string;
  estado_procesamiento: string;
  asistencia_id: string | null;
  motivo: string | null;
}

export interface ProyectarRpcError {
  code?: string;
  message: string;
}

export type ProyectarRpcInvoker = (
  eventoId: string
) => Promise<{ data: ProyectarRpcRow | null; error: ProyectarRpcError | null }>;

/**
 * Determina si la autoproyección T2 tras una ingesta T1 exitosa está habilitada.
 * Política estricta fail-closed: desactivada por defecto salvo igualdad exacta con `"true"`.
 */
export function esAutoProyeccionT2Habilitada(env: RuntimeEnv = process.env): boolean {
  return env.ADMS_T2_AUTO_PROJECT_ENABLED === "true";
}

export interface AdmsStructuredLogEntry {
  event: "adms_ingesta";
  timestamp: string;
  route: "/api/checador/adms/ingesta";
  outcome:
    | "OK"
    | "RETRY_IDEMPOTENT"
    | "HTTPS_REQUIRED"
    | "INVALID_CONTENT_TYPE"
    | "AUTH_FAILED"
    | "PAYLOAD_TOO_LARGE"
    | "INVALID_JSON"
    | "VALIDATION_ERROR"
    | "HEADER_BODY_MISMATCH"
    | "UPSTREAM_UNAVAILABLE"
    | "RPC_CONTRACT_ERROR";
  status_code: number;
  device_sn: string | null;
  origin_event_uuid: string | null;
  client_ip: string;
  duration_ms: number;
  evento_id?: string;
  estado_procesamiento?: string;
  reason_internal?: string;
  pg_code?: string;
  fields?: string[];
  t2_enabled?: boolean;
  t2_outcome?: string;
  t2_pg_code?: string;
  t2_reason_internal?: string;
}

export type AdmsLogFn = (
  level: "info" | "warn" | "error",
  entry: AdmsStructuredLogEntry
) => void;

export interface AdmsIngestaDeps {
  lookupDevice?: DeviceLookupFn;
  invokeIngestaRpc?: IngestaRpcInvoker;
  invokeProyectarRpc?: ProyectarRpcInvoker;
  nowMs?: () => number;
  env?: RuntimeEnv;
  log?: AdmsLogFn;
  maxPayloadBytes?: number;
  maxTimestampDriftSeconds?: number;
}

const PG_CONTRACT_ERROR_CODES = new Set([
  "22P02",
  "22001",
  "22003",
  "22007",
  "22008",
  "23502",
  "23514",
]);

function defaultLog(level: "info" | "warn" | "error", entry: AdmsStructuredLogEntry): void {
  const serialized = JSON.stringify(entry);
  if (level === "error") {
    console.error(serialized);
  } else if (level === "warn") {
    console.warn(serialized);
  } else {
    console.info(serialized);
  }
}

function sanitizarSnParaLog(sn: string | null): string | null {
  if (!sn) {
    return null;
  }
  return sn.replace(/[\r\n\t]/g, "").slice(0, 100);
}

function sanitizarCodigoParaLog(code: string | undefined): string | undefined {
  if (!code) {
    return undefined;
  }
  const limpio = code.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
  return limpio.length > 0 ? limpio : undefined;
}

function respuestaJson(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

async function defaultLookupDevice(
  identificadorSerie: string
): ReturnType<DeviceLookupFn> {
  try {
    const adminClient = createAdminClient();
    const { data, error } = await adminClient
      .from("dispositivos")
      .select("id, identificador_serie, activo, token_hash")
      .eq("identificador_serie", identificadorSerie)
      .maybeSingle();

    if (error) {
      return { data: null, error: error.code || "SUPABASE_LOOKUP_ERROR" };
    }

    return { data: data ?? null, error: null };
  } catch {
    return { data: null, error: "ADMIN_CLIENT_ERROR" };
  }
}

async function defaultInvokeIngestaRpc(
  payload: AdmsIngestaPayload
): ReturnType<IngestaRpcInvoker> {
  try {
    const adminClient = createAdminClient();
    const { data, error } = await adminClient.rpc("ingestar_evento_biometrico_crudo", {
      p_origen_event_uuid: payload.p_origen_event_uuid,
      p_numero_serie: payload.p_numero_serie,
      p_codigo_biometrico_recibido: payload.p_codigo_biometrico_recibido,
      p_codigo_estado_original: payload.p_codigo_estado_original,
      p_estado_interpretado: payload.p_estado_interpretado,
      p_fecha_hora_dispositivo: payload.p_fecha_hora_dispositivo,
      p_fecha_hora_utc: payload.p_fecha_hora_utc,
      p_zona_horaria_referencia: payload.p_zona_horaria_referencia,
      p_recibido_en_receptor_utc: payload.p_recibido_en_receptor_utc,
      p_clave_marcaje: payload.p_clave_marcaje,
      p_linea_original: payload.p_linea_original,
      p_payload_original: payload.p_payload_original as Json,
      p_origen_mensaje_id: payload.p_origen_mensaje_id ?? null,
      p_origen_numero_linea: payload.p_origen_numero_linea ?? null,
      p_origen_mensaje_sha256: payload.p_origen_mensaje_sha256 ?? null,
    });

    if (error) {
      return {
        data: null,
        error: {
          code: error.code,
          message: error.message,
        },
      };
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row || !row.evento_id || !row.estado_procesamiento) {
      return {
        data: null,
        error: {
          code: "EMPTY_RPC_RESPONSE",
          message: "La RPC T1 no devolvió fila de confirmación",
        },
      };
    }

    return {
      data: {
        evento_id: row.evento_id,
        estado_procesamiento: row.estado_procesamiento,
        asistencia_id: row.asistencia_id ?? null,
        fue_reintento: Boolean(row.fue_reintento),
      },
      error: null,
    };
  } catch {
    return {
      data: null,
      error: {
        code: "RPC_TRANSPORT_ERROR",
        message: "Error de transporte al invocar RPC T1",
      },
    };
  }
}

async function defaultInvokeProyectarRpc(
  eventoId: string
): ReturnType<ProyectarRpcInvoker> {
  try {
    const adminClient = createAdminClient();
    const { data, error } = await adminClient.rpc("proyectar_evento_biometrico", {
      p_evento_id: eventoId,
      p_permitir_reproceso_config: false,
    });

    if (error) {
      return {
        data: null,
        error: {
          code: error.code,
          message: error.message,
        },
      };
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row || !row.resultado || !row.estado_procesamiento) {
      return {
        data: null,
        error: {
          code: "EMPTY_T2_RPC_RESPONSE",
          message: "La RPC T2 no devolvió fila de resultado",
        },
      };
    }

    return {
      data: {
        resultado: row.resultado,
        estado_procesamiento: row.estado_procesamiento,
        asistencia_id: row.asistencia_id ?? null,
        motivo: row.motivo ?? null,
      },
      error: null,
    };
  } catch {
    return {
      data: null,
      error: {
        code: "T2_RPC_TRANSPORT_ERROR",
        message: "Error de transporte al invocar RPC T2",
      },
    };
  }
}

/**
 * Procesa una solicitud POST /api/checador/adms/ingesta.
 * 1) Persiste siempre el evento crudo mediante T1 (`public.ingestar_evento_biometrico_crudo`).
 * 2) Únicamente si `ADMS_T2_AUTO_PROJECT_ENABLED === "true"`, invoca T2
 *    (`public.proyectar_evento_biometrico`) en una transacción independiente.
 * 3) Cualquier error en T2 queda aislado y registrado sin convertir en error
 *    una recepción T1 exitosa ni duplicar eventos/asistencias.
 */
export async function procesarIngestaAdms(
  request: Request,
  deps: AdmsIngestaDeps = {}
): Promise<Response> {
  const nowMs = deps.nowMs ?? Date.now;
  const startMs = nowMs();
  const env = deps.env ?? process.env;
  const log = deps.log ?? defaultLog;
  const lookupDevice = deps.lookupDevice ?? defaultLookupDevice;
  const invokeIngestaRpc = deps.invokeIngestaRpc ?? defaultInvokeIngestaRpc;
  const invokeProyectarRpc = deps.invokeProyectarRpc ?? defaultInvokeProyectarRpc;
  const maxPayloadBytes = deps.maxPayloadBytes ?? ADMS_MAX_PAYLOAD_BYTES;
  const maxTimestampDriftSeconds =
    deps.maxTimestampDriftSeconds ?? ADMS_MAX_TIMESTAMP_DRIFT_SECONDS;

  const clientIp = extraerIpClienteConfiable(request, env);

  const emitLog = (
    level: "info" | "warn" | "error",
    partial: Omit<AdmsStructuredLogEntry, "event" | "timestamp" | "route" | "client_ip" | "duration_ms">
  ) => {
    log(level, {
      event: "adms_ingesta",
      timestamp: new Date(nowMs()).toISOString(),
      route: "/api/checador/adms/ingesta",
      client_ip: clientIp,
      duration_ms: Math.max(0, nowMs() - startMs),
      ...partial,
    });
  };

  // 1. Verificar HTTPS (confiando solo en encabezados de proxy de infraestructura confiable)
  const httpsCheck = verificarHttpsSolicitud(request, env);
  if (!httpsCheck.ok) {
    emitLog("warn", {
      outcome: "HTTPS_REQUIRED",
      status_code: 403,
      device_sn: sanitizarSnParaLog(request.headers.get("x-device-sn")),
      origin_event_uuid: null,
      reason_internal: httpsCheck.internalReason,
    });
    return respuestaJson(403, {
      ok: false,
      code: "HTTPS_REQUIRED",
      error: "Se requiere HTTPS",
    });
  }

  // 2. Verificar Content-Type
  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  if (!contentType.includes("application/json")) {
    emitLog("warn", {
      outcome: "INVALID_CONTENT_TYPE",
      status_code: 400,
      device_sn: sanitizarSnParaLog(request.headers.get("x-device-sn")),
      origin_event_uuid: null,
      reason_internal: "CONTENT_TYPE_NOT_JSON",
    });
    return respuestaJson(400, {
      ok: false,
      code: "INVALID_CONTENT_TYPE",
      error: "Content-Type debe ser application/json",
    });
  }

  // 3. Extraer y validar encabezados de autenticación (antes de leer el cuerpo)
  const headerResult = extraerEncabezadosIngesta(request.headers);
  if (!headerResult.ok) {
    emitLog("warn", {
      outcome: "AUTH_FAILED",
      status_code: 401,
      device_sn: sanitizarSnParaLog(headerResult.rawDeviceSn),
      origin_event_uuid: null,
      reason_internal: headerResult.internalReason,
    });
    return respuestaJson(401, {
      ok: false,
      code: "UNAUTHORIZED",
      error: "Credenciales inválidas",
    });
  }

  const authHeaders = headerResult.data;

  // 4. Verificar ventana de X-Request-Timestamp (±300 s)
  const tsCheck = validarVentanaTimestamp(
    authHeaders.requestTimestampSec,
    nowMs(),
    maxTimestampDriftSeconds
  );
  if (!tsCheck.ok) {
    emitLog("warn", {
      outcome: "AUTH_FAILED",
      status_code: 401,
      device_sn: sanitizarSnParaLog(authHeaders.deviceSn),
      origin_event_uuid: authHeaders.idempotencyKey,
      reason_internal: `TIMESTAMP_OUT_OF_WINDOW:${tsCheck.driftSeconds}s`,
    });
    return respuestaJson(401, {
      ok: false,
      code: "UNAUTHORIZED",
      error: "Credenciales inválidas",
    });
  }

  // 4B. Rechazar Content-Length > 64 KiB antes de consultar Supabase
  const contentLengthCheck = verificarContentLengthAcotado(
    request.headers,
    maxPayloadBytes
  );
  if (!contentLengthCheck.ok) {
    emitLog("warn", {
      outcome: "PAYLOAD_TOO_LARGE",
      status_code: 413,
      device_sn: sanitizarSnParaLog(authHeaders.deviceSn),
      origin_event_uuid: authHeaders.idempotencyKey,
      reason_internal: "CONTENT_LENGTH_EXCEEDS_MAX_BYTES",
    });
    return respuestaJson(413, {
      ok: false,
      code: "PAYLOAD_TOO_LARGE",
      error: "Payload excede el límite permitido",
    });
  }

  // 5. Autenticar dispositivo contra public.dispositivos (identificador_serie + activo + token_hash)
  const auth = await autenticarDispositivoAdms({
    deviceSn: authHeaders.deviceSn,
    bearerToken: authHeaders.bearerToken,
    lookupDevice,
  });

  if (!auth.ok) {
    if (auth.internalReason === "LOOKUP_ERROR") {
      emitLog("error", {
        outcome: "UPSTREAM_UNAVAILABLE",
        status_code: 503,
        device_sn: sanitizarSnParaLog(authHeaders.deviceSn),
        origin_event_uuid: authHeaders.idempotencyKey,
        reason_internal: "DEVICE_LOOKUP_ERROR",
      });
      return respuestaJson(503, {
        ok: false,
        code: "UPSTREAM_UNAVAILABLE",
        error: "Error temporal al verificar dispositivo",
      });
    }

    emitLog("warn", {
      outcome: "AUTH_FAILED",
      status_code: 401,
      device_sn: sanitizarSnParaLog(authHeaders.deviceSn),
      origin_event_uuid: authHeaders.idempotencyKey,
      reason_internal: auth.internalReason,
    });
    return respuestaJson(401, {
      ok: false,
      code: "UNAUTHORIZED",
      error: "Credenciales inválidas",
    });
  }

  // 6. Leer cuerpo con límite estricto de bytes (64 KiB)
  const bodyRead = await leerCuerpoAcotado(request, maxPayloadBytes);
  if (!bodyRead.ok) {
    if (bodyRead.reason === "PAYLOAD_TOO_LARGE") {
      emitLog("warn", {
        outcome: "PAYLOAD_TOO_LARGE",
        status_code: 413,
        device_sn: sanitizarSnParaLog(authHeaders.deviceSn),
        origin_event_uuid: authHeaders.idempotencyKey,
        reason_internal: "BODY_EXCEEDS_MAX_BYTES",
      });
      return respuestaJson(413, {
        ok: false,
        code: "PAYLOAD_TOO_LARGE",
        error: "Payload excede el límite permitido",
      });
    }

    emitLog("warn", {
      outcome: "INVALID_JSON",
      status_code: 400,
      device_sn: sanitizarSnParaLog(authHeaders.deviceSn),
      origin_event_uuid: authHeaders.idempotencyKey,
      reason_internal:
        bodyRead.reason === "INVALID_UTF8" ? "INVALID_UTF8" : "BODY_READ_ERROR",
    });
    return respuestaJson(400, {
      ok: false,
      code: "INVALID_JSON",
      error:
        bodyRead.reason === "INVALID_UTF8"
          ? "Codificación UTF-8 inválida"
          : "No fue posible leer el cuerpo de la solicitud",
    });
  }

  // 7. Parsear JSON
  let rawJson: unknown;
  try {
    rawJson = JSON.parse(bodyRead.text);
  } catch {
    emitLog("warn", {
      outcome: "INVALID_JSON",
      status_code: 400,
      device_sn: sanitizarSnParaLog(authHeaders.deviceSn),
      origin_event_uuid: authHeaders.idempotencyKey,
      reason_internal: "JSON_PARSE_ERROR",
    });
    return respuestaJson(400, {
      ok: false,
      code: "INVALID_JSON",
      error: "Cuerpo JSON inválido",
    });
  }

  // 8. Validar esquema estricto de los 15 parámetros T1
  const validated = admsIngestaPayloadSchema.safeParse(rawJson);
  if (!validated.success) {
    const fields = Array.from(
      new Set(
        validated.error.issues.map((issue) =>
          issue.path.length > 0 ? issue.path.join(".") : "_root"
        )
      )
    );
    emitLog("warn", {
      outcome: "VALIDATION_ERROR",
      status_code: 422,
      device_sn: sanitizarSnParaLog(authHeaders.deviceSn),
      origin_event_uuid: authHeaders.idempotencyKey,
      fields,
    });
    return respuestaJson(422, {
      ok: false,
      code: "VALIDATION_ERROR",
      error: "Datos inválidos",
      fields,
    });
  }

  const payload = validated.data;

  // 9. Verificar correspondencia exacta entre encabezados y cuerpo
  if (
    payload.p_numero_serie !== authHeaders.deviceSn ||
    payload.p_origen_event_uuid.toLowerCase() !== authHeaders.idempotencyKey.toLowerCase()
  ) {
    emitLog("warn", {
      outcome: "HEADER_BODY_MISMATCH",
      status_code: 400,
      device_sn: sanitizarSnParaLog(authHeaders.deviceSn),
      origin_event_uuid: authHeaders.idempotencyKey,
      reason_internal: "SN_OR_IDEMPOTENCY_MISMATCH",
    });
    return respuestaJson(400, {
      ok: false,
      code: "HEADER_BODY_MISMATCH",
      error: "Los encabezados no coinciden con el cuerpo de la solicitud",
    });
  }

  // 10. Invocar exclusivamente RPC T1 (public.ingestar_evento_biometrico_crudo)
  // Normaliza los 3 parámetros opcionales ausentes a `null` de forma explícita.
  const payloadNormalizado: AdmsIngestaPayload = {
    ...payload,
    p_origen_mensaje_id: payload.p_origen_mensaje_id ?? null,
    p_origen_numero_linea: payload.p_origen_numero_linea ?? null,
    p_origen_mensaje_sha256: payload.p_origen_mensaje_sha256 ?? null,
  };
  const rpcResult = await invokeIngestaRpc(payloadNormalizado);
  if (rpcResult.error || !rpcResult.data) {
    const pgCode = rpcResult.error?.code;
    const isContractError =
      (pgCode !== undefined && PG_CONTRACT_ERROR_CODES.has(pgCode)) ||
      (pgCode === "P0001" &&
        (rpcResult.error?.message ?? "").includes("ORIGEN_EVENT_UUID_OBLIGATORIO"));

    if (isContractError) {
      emitLog("warn", {
        outcome: "RPC_CONTRACT_ERROR",
        status_code: 422,
        device_sn: sanitizarSnParaLog(authHeaders.deviceSn),
        origin_event_uuid: payload.p_origen_event_uuid,
        pg_code: pgCode,
      });
      return respuestaJson(422, {
        ok: false,
        code: "VALIDATION_ERROR",
        error: "Datos rechazados por contrato de ingesta",
      });
    }

    emitLog("error", {
      outcome: "UPSTREAM_UNAVAILABLE",
      status_code: 503,
      device_sn: sanitizarSnParaLog(authHeaders.deviceSn),
      origin_event_uuid: payload.p_origen_event_uuid,
      pg_code: pgCode,
    });
    return respuestaJson(503, {
      ok: false,
      code: "UPSTREAM_UNAVAILABLE",
      error: "Error temporal al registrar evento",
    });
  }

  const row = rpcResult.data;
  const baseOutcome = row.fue_reintento ? "RETRY_IDEMPOTENT" : "OK";

  // 11. Compuerta estricta para T2 (transacción independiente, desactivada por defecto)
  if (!esAutoProyeccionT2Habilitada(env)) {
    emitLog("info", {
      outcome: baseOutcome,
      status_code: 200,
      device_sn: sanitizarSnParaLog(authHeaders.deviceSn),
      origin_event_uuid: payload.p_origen_event_uuid,
      evento_id: row.evento_id,
      estado_procesamiento: row.estado_procesamiento,
    });

    return respuestaJson(200, {
      ok: true,
      evento_id: row.evento_id,
      estado_procesamiento: row.estado_procesamiento,
      asistencia_id: row.asistencia_id,
      fue_reintento: row.fue_reintento,
    });
  }

  // Flag ADMS_T2_AUTO_PROJECT_ENABLED === "true": ejecutar T2 sin reintentos automáticos
  // y aislando totalmente fallos para jamás revertir ni fallar la respuesta HTTP de T1.
  let t2Result: { data: ProyectarRpcRow | null; error: ProyectarRpcError | null };
  try {
    t2Result = await invokeProyectarRpc(row.evento_id);
  } catch {
    t2Result = {
      data: null,
      error: {
        code: "T2_UNEXPECTED_EXCEPTION",
        message: "Excepción inesperada al ejecutar RPC T2",
      },
    };
  }

  if (t2Result.error || !t2Result.data) {
    emitLog("error", {
      outcome: baseOutcome,
      status_code: 200,
      device_sn: sanitizarSnParaLog(authHeaders.deviceSn),
      origin_event_uuid: payload.p_origen_event_uuid,
      evento_id: row.evento_id,
      estado_procesamiento: row.estado_procesamiento,
      t2_enabled: true,
      t2_outcome: "T2_ERROR",
      t2_pg_code: sanitizarCodigoParaLog(t2Result.error?.code),
      t2_reason_internal: "T2_PROJECTION_FAILED_ISOLATED",
    });

    return respuestaJson(200, {
      ok: true,
      evento_id: row.evento_id,
      estado_procesamiento: row.estado_procesamiento,
      asistencia_id: row.asistencia_id,
      fue_reintento: row.fue_reintento,
      t2_ejecutado: true,
      t2_resultado: "T2_ERROR",
    });
  }

  const t2Row = t2Result.data;

  emitLog("info", {
    outcome: baseOutcome,
    status_code: 200,
    device_sn: sanitizarSnParaLog(authHeaders.deviceSn),
    origin_event_uuid: payload.p_origen_event_uuid,
    evento_id: row.evento_id,
    estado_procesamiento: t2Row.estado_procesamiento,
    t2_enabled: true,
    t2_outcome: t2Row.resultado,
  });

  return respuestaJson(200, {
    ok: true,
    evento_id: row.evento_id,
    estado_procesamiento: t2Row.estado_procesamiento,
    asistencia_id: t2Row.asistencia_id,
    fue_reintento: row.fue_reintento,
    t2_ejecutado: true,
    t2_resultado: t2Row.resultado,
  });
}

