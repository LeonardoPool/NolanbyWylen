import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { createAdminClient } from "../supabase/admin";

export const EMPLEADO_SESSION_COOKIE_NAME = "nolan_checador_session";
export const EMPLEADO_SESSION_TTL_SECONDS = 12 * 60 * 60; // 12 horas
const EMPLEADO_SESSION_MAX_TTL_SECONDS = 24 * 60 * 60;
const MIN_SESSION_SECRET_LENGTH = 32;
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DUMMY_HMAC_BUFFER = Buffer.alloc(32, 0);

export type RuntimeEnv = Record<string, string | undefined>;

/**
 * Datos mínimos no sensibles de identidad expuestos al portal del empleado.
 * Jamás incluye PIN, CURP, RFC, NSS, correo ni teléfono.
 */
export interface EmpleadoSesionPublica {
  id: string;
  nombre: string;
  apellidos: string;
  puesto: string;
  permite_checado_web: boolean;
}

export interface EmpleadoAuthDbRecord extends EmpleadoSesionPublica {
  activo: boolean;
}

export interface TokenSesionEmpleadoPayload {
  v: 1;
  sub: string;
  iat: number;
  exp: number;
}

export type VerificarTokenResult =
  | { ok: true; payload: TokenSesionEmpleadoPayload }
  | {
      ok: false;
      code:
        | "MISSING_SECRET"
        | "MALFORMED_TOKEN"
        | "INVALID_SIGNATURE"
        | "INVALID_PAYLOAD"
        | "EXPIRED_TOKEN";
    };

export type EmpleadoSessionErrorCode =
  | "MISSING_SECRET"
  | "NO_SESSION"
  | "INVALID_SESSION"
  | "EXPIRED_SESSION"
  | "EMPLOYEE_NOT_FOUND"
  | "EMPLOYEE_INACTIVE"
  | "WEB_CHECKIN_DISABLED"
  | "LOOKUP_ERROR";

export type EmpleadoSessionCheckResult =
  | { ok: true; empleado: EmpleadoSesionPublica }
  | { ok: false; code: EmpleadoSessionErrorCode; error: string };

export interface EmpleadoSessionCookieOptions {
  httpOnly: true;
  secure: boolean;
  sameSite: "lax";
  path: "/";
  maxAge: number;
}

export type EmpleadoLookupFn = (
  empleadoId: string
) => Promise<{ data: EmpleadoAuthDbRecord | null; error: string | null }>;

export interface ObtenerEmpleadoAutenticadoDeps {
  getCookieValue?: () => Promise<string | undefined> | string | undefined;
  lookupEmpleado?: EmpleadoLookupFn;
  nowMs?: () => number;
  env?: RuntimeEnv;
  requireWebCheckin?: boolean;
}

function assertServerContext(): void {
  if (typeof window !== "undefined") {
    throw new Error(
      "ERROR CRÍTICO DE SEGURIDAD: empleado-session.ts solo puede ejecutarse en el servidor."
    );
  }
}

/**
 * Obtiene la clave secreta exclusiva del servidor para firmar sesiones del checador.
 * Falla de forma cerrada (fail-closed) si no existe o es demasiado corta (< 32 caracteres).
 */
export function obtenerSecretoSesionChecador(
  env: RuntimeEnv = process.env
): string | null {
  assertServerContext();
  const raw = env.CHECADOR_SESSION_SECRET?.trim();
  if (!raw || raw.length < MIN_SESSION_SECRET_LENGTH) {
    return null;
  }
  return raw;
}

/**
 * Construye las opciones seguras de la cookie de sesión del empleado.
 */
export function construirOpcionesCookieSesion(
  maxAgeSeconds: number = EMPLEADO_SESSION_TTL_SECONDS,
  env: RuntimeEnv = process.env
): EmpleadoSessionCookieOptions {
  return {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: maxAgeSeconds,
  };
}

/**
 * Genera un token firmado con HMAC-SHA256 para la sesión de un empleado.
 */
export function firmarTokenSesionEmpleado(
  empleadoId: string,
  options: {
    nowMs?: number;
    ttlSeconds?: number;
    env?: RuntimeEnv;
  } = {}
): string {
  assertServerContext();

  if (!UUID_REGEX.test(empleadoId)) {
    throw new Error("Identificador de empleado inválido para generar sesión.");
  }

  const secret = obtenerSecretoSesionChecador(options.env);
  if (!secret) {
    throw new Error(
      "Falta configurar CHECADOR_SESSION_SECRET en el servidor (mínimo 32 caracteres)."
    );
  }

  const ttl = options.ttlSeconds ?? EMPLEADO_SESSION_TTL_SECONDS;
  if (!Number.isInteger(ttl) || ttl <= 0 || ttl > EMPLEADO_SESSION_MAX_TTL_SECONDS) {
    throw new Error("Duración de sesión fuera del rango permitido.");
  }

  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);
  const payload: TokenSesionEmpleadoPayload = {
    v: 1,
    sub: empleadoId,
    iat: nowSec,
    exp: nowSec + ttl,
  };

  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sigB64 = createHmac("sha256", secret)
    .update(payloadB64, "utf8")
    .digest("base64url");

  return `${payloadB64}.${sigB64}`;
}

/**
 * Verifica criptográficamente (HMAC-SHA256 en tiempo constante) firma y expiración del token.
 */
export function verificarTokenSesionEmpleado(
  token: string,
  options: {
    nowMs?: number;
    env?: RuntimeEnv;
  } = {}
): VerificarTokenResult {
  assertServerContext();

  const secret = obtenerSecretoSesionChecador(options.env);
  if (!secret) {
    return { ok: false, code: "MISSING_SECRET" };
  }

  if (typeof token !== "string" || token.length === 0 || token.length > 2048) {
    return { ok: false, code: "MALFORMED_TOKEN" };
  }

  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { ok: false, code: "MALFORMED_TOKEN" };
  }

  const [payloadB64, providedSigB64] = parts;
  if (!/^[A-Za-z0-9_-]+$/.test(payloadB64) || !/^[A-Za-z0-9_-]+$/.test(providedSigB64)) {
    return { ok: false, code: "MALFORMED_TOKEN" };
  }

  const expectedSig = createHmac("sha256", secret)
    .update(payloadB64, "utf8")
    .digest();
  const providedSig = Buffer.from(providedSigB64, "base64url");

  if (providedSig.length !== expectedSig.length) {
    timingSafeEqual(DUMMY_HMAC_BUFFER, DUMMY_HMAC_BUFFER);
    return { ok: false, code: "INVALID_SIGNATURE" };
  }

  if (!timingSafeEqual(providedSig, expectedSig)) {
    return { ok: false, code: "INVALID_SIGNATURE" };
  }

  let parsed: unknown;
  try {
    const jsonText = Buffer.from(payloadB64, "base64url").toString("utf8");
    parsed = JSON.parse(jsonText);
  } catch {
    return { ok: false, code: "INVALID_PAYLOAD" };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, code: "INVALID_PAYLOAD" };
  }

  const obj = parsed as Record<string, unknown>;
  if (
    obj.v !== 1 ||
    typeof obj.sub !== "string" ||
    !UUID_REGEX.test(obj.sub) ||
    typeof obj.iat !== "number" ||
    !Number.isInteger(obj.iat) ||
    typeof obj.exp !== "number" ||
    !Number.isInteger(obj.exp) ||
    obj.exp <= obj.iat ||
    obj.exp - obj.iat > EMPLEADO_SESSION_MAX_TTL_SECONDS
  ) {
    return { ok: false, code: "INVALID_PAYLOAD" };
  }

  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);
  if (nowSec >= obj.exp || obj.iat > nowSec + 60) {
    return { ok: false, code: "EXPIRED_TOKEN" };
  }

  return {
    ok: true,
    payload: {
      v: 1,
      sub: obj.sub,
      iat: obj.iat,
      exp: obj.exp,
    },
  };
}

/**
 * Proyecta únicamente los datos públicos mínimos necesarios para la interfaz del portal.
 */
export function sanitizarEmpleadoParaPortal(
  emp: Pick<EmpleadoSesionPublica, "id" | "nombre" | "apellidos" | "puesto" | "permite_checado_web">
): EmpleadoSesionPublica {
  return {
    id: emp.id,
    nombre: emp.nombre,
    apellidos: emp.apellidos,
    puesto: emp.puesto,
    permite_checado_web: Boolean(emp.permite_checado_web),
  };
}

async function defaultLookupEmpleado(
  empleadoId: string
): Promise<{ data: EmpleadoAuthDbRecord | null; error: string | null }> {
  try {
    const adminClient = createAdminClient();
    const { data, error } = await adminClient
      .from("empleados")
      .select("id, nombre, apellidos, puesto, activo, permite_checado_web")
      .eq("id", empleadoId)
      .maybeSingle();

    if (error) {
      return { data: null, error: error.code || "DB_LOOKUP_ERROR" };
    }

    return { data: data ?? null, error: null };
  } catch {
    return { data: null, error: "ADMIN_CLIENT_ERROR" };
  }
}

async function defaultGetCookieValue(): Promise<string | undefined> {
  const cookieStore = await cookies();
  return cookieStore.get(EMPLEADO_SESSION_COOKIE_NAME)?.value;
}

/**
 * Emite y persiste la cookie HttpOnly firmada de sesión del empleado en Next.js.
 */
export async function establecerCookieSesionEmpleado(
  empleadoId: string,
  options: { ttlSeconds?: number; env?: RuntimeEnv } = {}
): Promise<void> {
  assertServerContext();
  const ttl = options.ttlSeconds ?? EMPLEADO_SESSION_TTL_SECONDS;
  const token = firmarTokenSesionEmpleado(empleadoId, {
    ttlSeconds: ttl,
    env: options.env,
  });
  const cookieStore = await cookies();
  cookieStore.set(
    EMPLEADO_SESSION_COOKIE_NAME,
    token,
    construirOpcionesCookieSesion(ttl, options.env)
  );
}

/**
 * Invalida y elimina la cookie de sesión del empleado de forma segura.
 */
export async function limpiarCookieSesionEmpleado(
  env: RuntimeEnv = process.env
): Promise<void> {
  assertServerContext();
  const cookieStore = await cookies();
  cookieStore.set(
    EMPLEADO_SESSION_COOKIE_NAME,
    "",
    construirOpcionesCookieSesion(0, env)
  );
}

/**
 * Helper centralizado de servidor:
 * 1. Lee la cookie HttpOnly de sesión.
 * 2. Verifica firma HMAC-SHA256 en tiempo constante y expiración.
 * 3. Consulta el empleado en base de datos y verifica que continúe activo.
 * 4. Rechaza sesiones inexistentes, manipuladas, expiradas o de empleados inactivos.
 */
export async function obtenerEmpleadoAutenticado(
  deps: ObtenerEmpleadoAutenticadoDeps = {}
): Promise<EmpleadoSessionCheckResult> {
  assertServerContext();

  const getCookieValue = deps.getCookieValue ?? defaultGetCookieValue;
  const lookupEmpleado = deps.lookupEmpleado ?? defaultLookupEmpleado;
  const nowMs = deps.nowMs ?? Date.now;
  const env = deps.env ?? process.env;
  const requireWebCheckin = deps.requireWebCheckin ?? true;

  const rawToken = await getCookieValue();
  if (!rawToken) {
    return {
      ok: false,
      code: "NO_SESSION",
      error: "Sesión no iniciada o expirada. Ingresa nuevamente con tu CURP/correo y PIN.",
    };
  }

  const verification = verificarTokenSesionEmpleado(rawToken, {
    nowMs: nowMs(),
    env,
  });

  if (!verification.ok) {
    if (verification.code === "MISSING_SECRET") {
      return {
        ok: false,
        code: "MISSING_SECRET",
        error: "Configuración de seguridad del checador incompleta en el servidor.",
      };
    }
    if (verification.code === "EXPIRED_TOKEN") {
      return {
        ok: false,
        code: "EXPIRED_SESSION",
        error: "Tu sesión ha expirado. Inicia sesión nuevamente.",
      };
    }
    return {
      ok: false,
      code: "INVALID_SESSION",
      error: "Sesión inválida. Inicia sesión nuevamente.",
    };
  }

  const { data: empleado, error } = await lookupEmpleado(verification.payload.sub);
  if (error) {
    return {
      ok: false,
      code: "LOOKUP_ERROR",
      error: "No fue posible verificar tu sesión en este momento. Intenta de nuevo.",
    };
  }

  if (!empleado) {
    return {
      ok: false,
      code: "EMPLOYEE_NOT_FOUND",
      error: "No se encontró el empleado asociado a tu sesión.",
    };
  }

  if (!empleado.activo) {
    return {
      ok: false,
      code: "EMPLOYEE_INACTIVE",
      error: "Tu cuenta de empleado se encuentra inactiva. Acude con administración.",
    };
  }

  if (requireWebCheckin && !empleado.permite_checado_web) {
    return {
      ok: false,
      code: "WEB_CHECKIN_DISABLED",
      error: "No tienes autorización activa para operar en el checador web.",
    };
  }

  return {
    ok: true,
    empleado: sanitizarEmpleadoParaPortal(empleado),
  };
}

