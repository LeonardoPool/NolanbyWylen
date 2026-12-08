import { createHash, timingSafeEqual } from "node:crypto";
import {
  ADMS_MAX_PAYLOAD_BYTES,
  ADMS_MAX_TIMESTAMP_DRIFT_SECONDS,
  admsIngestaHeadersSchema,
  type AdmsIngestaHeaders,
} from "../validaciones/adms-ingesta.schema";

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const DUMMY_SHA256_BUFFER = Buffer.alloc(32, 0);
const LOCAL_DEV_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export type RuntimeEnv = Record<string, string | undefined>;

export interface DispositivoAuthRecord {
  id: string;
  identificador_serie: string;
  activo: boolean;
  token_hash: string;
}

export type DeviceLookupFn = (
  identificadorSerie: string
) => Promise<{ data: DispositivoAuthRecord | null; error: string | null }>;

export interface AuthSuccess {
  ok: true;
  dispositivoId: string;
  identificadorSerie: string;
}

export interface AuthFailure {
  ok: false;
  internalReason:
    | "DEVICE_NOT_FOUND"
    | "DEVICE_INACTIVE"
    | "INVALID_STORED_HASH"
    | "TOKEN_MISMATCH"
    | "LOOKUP_ERROR";
}

export type AuthResult = AuthSuccess | AuthFailure;

/**
 * Determina si el entorno actual corre detrás de infraestructura de proxy confiable
 * (Vercel o habilitación explícita por entorno controlado).
 */
export function isTrustedProxyEnv(env: RuntimeEnv = process.env): boolean {
  return env.VERCEL === "1" || env.ADMS_TRUST_PROXY_HEADERS === "true";
}

/**
 * Exige HTTPS en producción confiando en `x-forwarded-proto` únicamente cuando
 * la aplicación corre detrás de infraestructura confiable.
 * En desarrollo local (`NODE_ENV === "development"`), permite HTTP solo hacia localhost/127.0.0.1.
 */
export function verificarHttpsSolicitud(
  request: Request,
  env: RuntimeEnv = process.env
): { ok: true } | { ok: false; internalReason: string } {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(request.url);
  } catch {
    return { ok: false, internalReason: "INVALID_REQUEST_URL" };
  }

  const trustedProxy = isTrustedProxyEnv(env);
  if (trustedProxy) {
    const forwardedProtoRaw = request.headers.get("x-forwarded-proto");
    if (forwardedProtoRaw !== null) {
      if (forwardedProtoRaw.includes(",")) {
        return { ok: false, internalReason: "AMBIGUOUS_FORWARDED_PROTO" };
      }
      const forwardedProto = forwardedProtoRaw.trim().toLowerCase();
      if (forwardedProto === "https") {
        return { ok: true };
      }
      return {
        ok: false,
        internalReason: `UNTRUSTED_OR_HTTP_PROTO:${forwardedProto || "empty"}`,
      };
    }
  }

  if (parsedUrl.protocol === "https:") {
    return { ok: true };
  }

  if (env.NODE_ENV === "development" && LOCAL_DEV_HOSTS.has(parsedUrl.hostname.toLowerCase())) {
    return { ok: true };
  }

  return { ok: false, internalReason: "HTTPS_REQUIRED" };
}

/**
 * Extrae la IP cliente únicamente desde encabezados de infraestructura confiable
 * para observabilidad; nunca confía en encabezados arbitrarios fuera de proxy confiable.
 */
export function extraerIpClienteConfiable(
  request: Request,
  env: RuntimeEnv = process.env
): string {
  if (!isTrustedProxyEnv(env)) {
    return "untrusted-proxy-context";
  }

  // En Vercel, x-vercel-forwarded-for es sobrescrito directamente por el Edge de Vercel.
  if (env.VERCEL === "1") {
    const vercelIp = request.headers.get("x-vercel-forwarded-for")?.trim();
    if (vercelIp && !vercelIp.includes(",")) {
      return vercelIp;
    }
    if (vercelIp) {
      const rightmostVercel = vercelIp
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .at(-1);
      if (rightmostVercel) {
        return rightmostVercel;
      }
    }
  }

  // En proxy confiable genérico, priorizar x-real-ip (valor único sobrescrito por el proxy)
  // y, en su defecto, el último salto de x-forwarded-for (agregado por el proxy confiable).
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp && !realIp.includes(",")) {
    return realIp;
  }

  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor) {
    const rightmostIp = forwardedFor
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .at(-1);
    if (rightmostIp) {
      return rightmostIp;
    }
  }

  return "unknown";
}

/**
 * Extrae y valida sintácticamente los encabezados obligatorios de autenticación.
 */
export function extraerEncabezadosIngesta(
  headers: Headers
):
  | { ok: true; data: AdmsIngestaHeaders }
  | { ok: false; internalReason: string; rawDeviceSn: string | null } {
  const rawDeviceSn = headers.get("x-device-sn")?.trim() ?? null;
  const authHeader = (headers.get("authorization") ?? "").trim();
  const timestampRaw = headers.get("x-request-timestamp")?.trim() ?? "";
  const idempotencyKey = headers.get("x-idempotency-key")?.trim() ?? "";

  const bearerMatch = /^bearer\s+(\S+)$/i.exec(authHeader);
  if (!bearerMatch) {
    return { ok: false, internalReason: "MISSING_OR_MALFORMED_BEARER", rawDeviceSn };
  }

  const bearerToken = bearerMatch[1];

  if (!/^\d{10,12}$/.test(timestampRaw)) {
    return { ok: false, internalReason: "INVALID_TIMESTAMP_FORMAT", rawDeviceSn };
  }

  const requestTimestampSec = Number.parseInt(timestampRaw, 10);

  const parsed = admsIngestaHeadersSchema.safeParse({
    deviceSn: rawDeviceSn ?? "",
    bearerToken,
    requestTimestampSec,
    idempotencyKey,
  });

  if (!parsed.success) {
    return { ok: false, internalReason: "INVALID_AUTH_HEADERS", rawDeviceSn };
  }

  return { ok: true, data: parsed.data };
}

/**
 * Valida que X-Request-Timestamp esté dentro de la ventana permitida (±300 s por defecto).
 */
export function validarVentanaTimestamp(
  requestTimestampSec: number,
  nowMs: number = Date.now(),
  maxDriftSeconds: number = ADMS_MAX_TIMESTAMP_DRIFT_SECONDS
): { ok: true; driftSeconds: number } | { ok: false; driftSeconds: number } {
  const nowSec = Math.floor(nowMs / 1000);
  const driftSeconds = requestTimestampSec - nowSec;
  if (Math.abs(driftSeconds) > maxDriftSeconds) {
    return { ok: false, driftSeconds };
  }
  return { ok: true, driftSeconds };
}

/**
 * Calcula el hash SHA-256 hexadecimal (64 caracteres en minúsculas) del token del dispositivo.
 */
export function hashTokenSha256Hex(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/**
 * Compara en tiempo constante un hash SHA-256 candidato contra el valor almacenado en BD.
 * Ejecuta comparación dummy cuando el formato no coincide para evitar fugas por tiempo.
 */
export function compararTokenHashSeguro(candidateHex: string, storedHash: string | null): boolean {
  const normalizedCandidate = candidateHex.toLowerCase();
  const normalizedStored = (storedHash ?? "").trim().toLowerCase();

  if (!SHA256_HEX_REGEX.test(normalizedCandidate) || !SHA256_HEX_REGEX.test(normalizedStored)) {
    timingSafeEqual(DUMMY_SHA256_BUFFER, DUMMY_SHA256_BUFFER);
    return false;
  }

  const candidateBuf = Buffer.from(normalizedCandidate, "hex");
  const storedBuf = Buffer.from(normalizedStored, "hex");
  return timingSafeEqual(candidateBuf, storedBuf);
}

/**
 * Autentica un dispositivo por `public.dispositivos.identificador_serie`, estado `activo`
 * y comparación en tiempo constante contra `public.dispositivos.token_hash`.
 */
export async function autenticarDispositivoAdms(params: {
  deviceSn: string;
  bearerToken: string;
  lookupDevice: DeviceLookupFn;
}): Promise<AuthResult> {
  const candidateHash = hashTokenSha256Hex(params.bearerToken);
  const { data, error } = await params.lookupDevice(params.deviceSn);

  if (error) {
    return { ok: false, internalReason: "LOOKUP_ERROR" };
  }

  if (!data) {
    compararTokenHashSeguro(candidateHash, null);
    return { ok: false, internalReason: "DEVICE_NOT_FOUND" };
  }

  const hashValido = compararTokenHashSeguro(candidateHash, data.token_hash);

  if (!data.activo) {
    return { ok: false, internalReason: "DEVICE_INACTIVE" };
  }

  if (!SHA256_HEX_REGEX.test((data.token_hash ?? "").trim().toLowerCase())) {
    return { ok: false, internalReason: "INVALID_STORED_HASH" };
  }

  if (!hashValido) {
    return { ok: false, internalReason: "TOKEN_MISMATCH" };
  }

  return {
    ok: true,
    dispositivoId: data.id,
    identificadorSerie: data.identificador_serie,
  };
}

/**
 * Valida anticipadamente Content-Length (si está presente) antes de consultar Supabase.
 */
export function verificarContentLengthAcotado(
  headers: Headers,
  maxBytes: number = ADMS_MAX_PAYLOAD_BYTES
): { ok: true } | { ok: false; reason: "PAYLOAD_TOO_LARGE" } {
  const contentLengthHeader = headers.get("content-length");
  if (contentLengthHeader !== null) {
    const trimmed = contentLengthHeader.trim();
    if (/^\d+$/.test(trimmed)) {
      const declaredLength = Number.parseInt(trimmed, 10);
      if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
        return { ok: false, reason: "PAYLOAD_TOO_LARGE" };
      }
    }
  }
  return { ok: true };
}

/**
 * Lee el cuerpo HTTP en UTF-8 estricto imponiendo un límite real de bytes tanto sobre
 * Content-Length como durante la lectura de stream (protege contra Transfer-Encoding: chunked).
 */
export async function leerCuerpoAcotado(
  request: Request,
  maxBytes: number = ADMS_MAX_PAYLOAD_BYTES
): Promise<
  | { ok: true; text: string; bytes: number }
  | { ok: false; reason: "PAYLOAD_TOO_LARGE" | "INVALID_UTF8" | "READ_ERROR" }
> {
  const clCheck = verificarContentLengthAcotado(request.headers, maxBytes);
  if (!clCheck.ok) {
    return clCheck;
  }

  if (!request.body) {
    return { ok: true, text: "", bytes: 0 };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value) {
        continue;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // Ignorar error secundario al cancelar stream
        }
        return { ok: false, reason: "PAYLOAD_TOO_LARGE" };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, reason: "READ_ERROR" };
  }

  const merged = Buffer.concat(
    chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))
  );

  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(merged);
    return {
      ok: true,
      text,
      bytes: totalBytes,
    };
  } catch {
    return { ok: false, reason: "INVALID_UTF8" };
  }
}

