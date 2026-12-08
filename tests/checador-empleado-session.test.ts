import assert from "node:assert/strict";
import fs, { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

type ResolveHookContext = { parentURL?: string };
type ResolveHookResult = { url: string; shortCircuit?: boolean };
type NextResolveFn = (specifier: string, context: ResolveHookContext) => ResolveHookResult;

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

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
    if (specifier === "next/headers") {
      return nextResolve("next/headers.js", context);
    }
    if (specifier.startsWith("@/")) {
      const target = path.resolve(REPO_ROOT, specifier.slice(2));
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

const {
  EMPLEADO_SESSION_TTL_SECONDS,
  construirOpcionesCookieSesion,
  firmarTokenSesionEmpleado,
  obtenerEmpleadoAutenticado,
  sanitizarEmpleadoParaPortal,
  verificarTokenSesionEmpleado,
} = await import("../lib/checador/empleado-session");

const { IncidenciaFormSchema } = await import("../lib/validaciones/incidencias.schema");

const TEST_SECRET = "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2";
const OTHER_SECRET = "f0e9d8c7b6a5f4e3d2c1b0a9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a1f0e9";
const EMPLEADO_A_ID = "11111111-1111-4111-8111-111111111111";
const EMPLEADO_B_ID = "22222222-2222-4222-8222-222222222222";
const FIXED_NOW_MS = Date.parse("2026-12-08T16:00:00.000Z");

const EMPLEADO_A_DB = {
  id: EMPLEADO_A_ID,
  nombre: "Juan",
  apellidos: "Pérez",
  puesto: "Mecánico",
  activo: true,
  permite_checado_web: true,
};

const EMPLEADO_B_DB = {
  id: EMPLEADO_B_ID,
  nombre: "María",
  apellidos: "López",
  puesto: "Técnica",
  activo: true,
  permite_checado_web: true,
};

test.describe("P0 — Sesión segura HMAC-SHA256 y autorización del checador web", () => {
  test("1. Inicio de sesión válido emite token HMAC verificable, cookie segura y proyección sin PII sensible", async () => {
    const envProd = {
      NODE_ENV: "production",
      CHECADOR_SESSION_SECRET: TEST_SECRET,
    };
    const envDev = {
      NODE_ENV: "development",
      CHECADOR_SESSION_SECRET: TEST_SECRET,
    };

    const optsProd = construirOpcionesCookieSesion(EMPLEADO_SESSION_TTL_SECONDS, envProd);
    assert.equal(optsProd.httpOnly, true);
    assert.equal(optsProd.secure, true);
    assert.equal(optsProd.sameSite, "lax");
    assert.equal(optsProd.path, "/");
    assert.equal(optsProd.maxAge, EMPLEADO_SESSION_TTL_SECONDS);

    const optsDev = construirOpcionesCookieSesion(EMPLEADO_SESSION_TTL_SECONDS, envDev);
    assert.equal(optsDev.httpOnly, true);
    assert.equal(optsDev.secure, false);

    const token = firmarTokenSesionEmpleado(EMPLEADO_A_ID, {
      nowMs: FIXED_NOW_MS,
      env: envProd,
    });

    const sesion = await obtenerEmpleadoAutenticado({
      getCookieValue: () => token,
      lookupEmpleado: async (id) => ({
        data: id === EMPLEADO_A_ID ? EMPLEADO_A_DB : null,
        error: null,
      }),
      nowMs: () => FIXED_NOW_MS + 60_000,
      env: envProd,
    });

    assert.equal(sesion.ok, true);
    if (sesion.ok) {
      assert.deepEqual(Object.keys(sesion.empleado).sort(), [
        "apellidos",
        "id",
        "nombre",
        "permite_checado_web",
        "puesto",
      ]);
      assert.equal(sesion.empleado.id, EMPLEADO_A_ID);
    }

    // Confirmar que sanitizarEmpleadoParaPortal descarta campos sensibles si llegaran en el objeto
    const rawConPii = {
      ...EMPLEADO_A_DB,
      pin: "1234",
      curp: "PERJ900101HYNXXX01",
      rfc: "PERJ900101XXX",
      nss: "12345678901",
      correo: "juan@taller.mx",
      telefono: "9991234567",
    };
    const sanitizado = sanitizarEmpleadoParaPortal(rawConPii) as unknown as Record<string, unknown>;
    assert.equal("pin" in sanitizado, false);
    assert.equal("curp" in sanitizado, false);
    assert.equal("rfc" in sanitizado, false);
    assert.equal("nss" in sanitizado, false);
    assert.equal("correo" in sanitizado, false);
    assert.equal("telefono" in sanitizado, false);
  });

  test("2 y 3. El empleado solo obtiene su propia identidad; no puede suplantar el UUID de otro trabajador", async () => {
    const env = { NODE_ENV: "production", CHECADOR_SESSION_SECRET: TEST_SECRET };
    const tokenA = firmarTokenSesionEmpleado(EMPLEADO_A_ID, { nowMs: FIXED_NOW_MS, env });
    const [payloadB64, sigB64] = tokenA.split(".");

    // Intentar reemplazar sub por EMPLEADO_B_ID conservando la firma original
    const payloadObj = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    payloadObj.sub = EMPLEADO_B_ID;
    const tamperedPayloadB64 = Buffer.from(JSON.stringify(payloadObj), "utf8").toString(
      "base64url"
    );
    const forgedToken = `${tamperedPayloadB64}.${sigB64}`;

    let lookupCalled = false;
    const resForged = await obtenerEmpleadoAutenticado({
      getCookieValue: () => forgedToken,
      lookupEmpleado: async () => {
        lookupCalled = true;
        return { data: EMPLEADO_B_DB, error: null };
      },
      nowMs: () => FIXED_NOW_MS + 10_000,
      env,
    });

    assert.equal(resForged.ok, false);
    if (!resForged.ok) {
      assert.equal(resForged.code, "INVALID_SESSION");
    }
    assert.equal(lookupCalled, false);

    // Con la sesión genuina de A, el lookup recibe EXCLUSIVAMENTE EMPLEADO_A_ID
    const idsConsultados: string[] = [];
    const resA = await obtenerEmpleadoAutenticado({
      getCookieValue: () => tokenA,
      lookupEmpleado: async (id) => {
        idsConsultados.push(id);
        return { data: id === EMPLEADO_A_ID ? EMPLEADO_A_DB : EMPLEADO_B_DB, error: null };
      },
      nowMs: () => FIXED_NOW_MS + 10_000,
      env,
    });

    assert.equal(resA.ok, true);
    assert.deepEqual(idsConsultados, [EMPLEADO_A_ID]);
  });

  test("4, 5 y 6. Las 6 Server Actions del checador eliminan empleadoId de entrada, validan sesión y rechazan sin sesión", async () => {
    const env = { NODE_ENV: "production", CHECADOR_SESSION_SECRET: TEST_SECRET };

    // Sin cookie -> NO_SESSION
    const sinSesion = await obtenerEmpleadoAutenticado({
      getCookieValue: () => undefined,
      lookupEmpleado: async () => ({ data: EMPLEADO_A_DB, error: null }),
      nowMs: () => FIXED_NOW_MS,
      env,
    });
    assert.equal(sinSesion.ok, false);
    if (!sinSesion.ok) {
      assert.equal(sinSesion.code, "NO_SESSION");
    }

    // IncidenciaFormSchema no requiere ni acepta empleadoId del navegador
    const parsedInc = IncidenciaFormSchema.safeParse({
      tipo: "PERMISO",
      fechaInicio: "2099-05-10",
      fechaFin: "2099-05-10",
      motivo: "Cita administrativa programada",
    });
    assert.equal(parsedInc.success, true);
    assert.equal("empleadoId" in IncidenciaFormSchema.shape, false);

    // Verificar por inspección estática de features/checador/actions.ts:
    // - Ninguna de las 6 acciones protegidas recibe empleadoId en su firma
    // - Todas invocan obtenerEmpleadoAutenticado() y retornan unauthorized: true al fallar
    const actionsSrc = readFileSync(
      path.join(REPO_ROOT, "features", "checador", "actions.ts"),
      "utf8"
    );

    const protectedFns = [
      "enrolarFaceIdInicial",
      "registrarMarcajeOnline",
      "obtenerMarcajesDelDia",
      "registrarIncidencia",
      "obtenerIncidenciasEmpleado",
      "obtenerFaltasDetectadasEmpleado",
    ];

    for (const fnName of protectedFns) {
      const fnIdx = actionsSrc.indexOf(`export async function ${fnName}(`);
      assert.notEqual(fnIdx, -1, `Debe existir ${fnName}`);
      const sigEnd = actionsSrc.indexOf("): Promise<", fnIdx);
      const signature = actionsSrc.slice(fnIdx, sigEnd);
      assert.equal(
        signature.includes("empleadoId"),
        false,
        `${fnName} no debe aceptar empleadoId controlado por el cliente`
      );
      const bodyStart = actionsSrc.indexOf("> {", sigEnd);
      assert.notEqual(bodyStart, -1, `No se encontró inicio de cuerpo para ${fnName}`);
      const firstLines = actionsSrc.slice(bodyStart, bodyStart + 320);
      assert.equal(
        firstLines.includes("obtenerEmpleadoAutenticado"),
        true,
        `${fnName} debe validar identidad con obtenerEmpleadoAutenticado()`
      );
      assert.equal(
        firstLines.includes("unauthorized: true"),
        true,
        `${fnName} debe rechazar explícitamente llamadas sin sesión`
      );
    }

    // Verificar que enrolarFaceIdInicial impide sobrescritura (permitirSobrescritura: false)
    assert.equal(actionsSrc.includes("permitirSobrescritura: false"), true);

    // Verificar que biometria-storage.ts NO es Server Action ("use server")
    const bioStorageSrc = readFileSync(
      path.join(REPO_ROOT, "lib", "biometria", "biometria-storage.ts"),
      "utf8"
    );
    assert.equal(bioStorageSrc.includes('"use server"'), false);
    assert.equal(bioStorageSrc.includes("'use server'"), false);
  });

  test("7. Cookie manipulada, con otra firma, expirada o sin secreto es rechazada", async () => {
    const env = { NODE_ENV: "production", CHECADOR_SESSION_SECRET: TEST_SECRET };
    const token = firmarTokenSesionEmpleado(EMPLEADO_A_ID, {
      nowMs: FIXED_NOW_MS,
      ttlSeconds: 3600,
      env,
    });

    // Expirada (+3601 segundos)
    const expRes = await obtenerEmpleadoAutenticado({
      getCookieValue: () => token,
      lookupEmpleado: async () => ({ data: EMPLEADO_A_DB, error: null }),
      nowMs: () => FIXED_NOW_MS + 3601 * 1000,
      env,
    });
    assert.equal(expRes.ok, false);
    if (!expRes.ok) assert.equal(expRes.code, "EXPIRED_SESSION");

    // Firmada con otra clave secreta
    const wrongKeyToken = firmarTokenSesionEmpleado(EMPLEADO_A_ID, {
      nowMs: FIXED_NOW_MS,
      env: { NODE_ENV: "production", CHECADOR_SESSION_SECRET: OTHER_SECRET },
    });
    const wrongKeyRes = verificarTokenSesionEmpleado(wrongKeyToken, {
      nowMs: FIXED_NOW_MS + 1000,
      env,
    });
    assert.equal(wrongKeyRes.ok, false);
    if (!wrongKeyRes.ok) assert.equal(wrongKeyRes.code, "INVALID_SIGNATURE");

    // Formato corrupto
    const badFmt = verificarTokenSesionEmpleado("token-invalido-sin-punto", {
      nowMs: FIXED_NOW_MS,
      env,
    });
    assert.equal(badFmt.ok, false);
    if (!badFmt.ok) assert.equal(badFmt.code, "MALFORMED_TOKEN");

    // Secreto faltante o corto (<32 chars) -> fail-closed
    const noSecret = await obtenerEmpleadoAutenticado({
      getCookieValue: () => token,
      lookupEmpleado: async () => ({ data: EMPLEADO_A_DB, error: null }),
      nowMs: () => FIXED_NOW_MS + 1000,
      env: { NODE_ENV: "production", CHECADOR_SESSION_SECRET: "demasiado-corto" },
    });
    assert.equal(noSecret.ok, false);
    if (!noSecret.ok) assert.equal(noSecret.code, "MISSING_SECRET");
  });

  test("8. Un empleado desactivado o sin permiso de checado web no puede seguir operando", async () => {
    const env = { NODE_ENV: "production", CHECADOR_SESSION_SECRET: TEST_SECRET };
    const token = firmarTokenSesionEmpleado(EMPLEADO_A_ID, { nowMs: FIXED_NOW_MS, env });

    const inactivoRes = await obtenerEmpleadoAutenticado({
      getCookieValue: () => token,
      lookupEmpleado: async () => ({
        data: { ...EMPLEADO_A_DB, activo: false },
        error: null,
      }),
      nowMs: () => FIXED_NOW_MS + 10_000,
      env,
    });
    assert.equal(inactivoRes.ok, false);
    if (!inactivoRes.ok) assert.equal(inactivoRes.code, "EMPLOYEE_INACTIVE");

    const sinWebRes = await obtenerEmpleadoAutenticado({
      getCookieValue: () => token,
      lookupEmpleado: async () => ({
        data: { ...EMPLEADO_A_DB, permite_checado_web: false },
        error: null,
      }),
      nowMs: () => FIXED_NOW_MS + 10_000,
      env,
    });
    assert.equal(sinWebRes.ok, false);
    if (!sinWebRes.ok) assert.equal(sinWebRes.code, "WEB_CHECKIN_DISABLED");
  });

  test("9. Cierre de sesión expira la cookie (maxAge=0), invalida el acceso y portal-empleado no usa localStorage para auth", async () => {
    const env = { NODE_ENV: "production", CHECADOR_SESSION_SECRET: TEST_SECRET };
    let cookieJar: string | undefined = firmarTokenSesionEmpleado(EMPLEADO_A_ID, {
      nowMs: FIXED_NOW_MS,
      env,
    });

    const antes = await obtenerEmpleadoAutenticado({
      getCookieValue: () => cookieJar,
      lookupEmpleado: async () => ({ data: EMPLEADO_A_DB, error: null }),
      nowMs: () => FIXED_NOW_MS + 5_000,
      env,
    });
    assert.equal(antes.ok, true);

    // Simular cierre de sesión (cookie con maxAge=0 y valor vacío)
    const logoutOpts = construirOpcionesCookieSesion(0, env);
    assert.equal(logoutOpts.maxAge, 0);
    assert.equal(logoutOpts.httpOnly, true);
    cookieJar = undefined;

    const despues = await obtenerEmpleadoAutenticado({
      getCookieValue: () => cookieJar,
      lookupEmpleado: async () => ({ data: EMPLEADO_A_DB, error: null }),
      nowMs: () => FIXED_NOW_MS + 6_000,
      env,
    });
    assert.equal(despues.ok, false);
    if (!despues.ok) assert.equal(despues.code, "NO_SESSION");

    // Verificar que portal-empleado.tsx no lee ni escribe localStorage como sesión
    const portalSrc = readFileSync(
      path.join(REPO_ROOT, "features", "checador", "components", "portal-empleado.tsx"),
      "utf8"
    );
    assert.equal(portalSrc.includes("localStorage.getItem"), false);
    assert.equal(portalSrc.includes("localStorage.setItem"), false);
    assert.equal(portalSrc.includes("cerrarSesionEmpleado"), true);
  });

  test("10. Las operaciones administrativas de empleados conservan autorización independiente y protegen acciones biométricas", () => {
    const empleadosActionsSrc = readFileSync(
      path.join(REPO_ROOT, "features", "empleados", "actions.ts"),
      "utf8"
    );

    // Operaciones administrativas siguen presentes y protegidas por verificarAdministrador()
    assert.equal(empleadosActionsSrc.includes("async function verificarAdministrador()"), true);
    assert.equal(empleadosActionsSrc.includes("export async function obtenerCatalogoEmpleados"), true);
    assert.equal(empleadosActionsSrc.includes("export async function crearEmpleado"), true);
    assert.equal(empleadosActionsSrc.includes("export async function actualizarEmpleado"), true);
    assert.equal(empleadosActionsSrc.includes("export async function cambiarEstadoEmpleado"), true);

    // Las acciones biométricas del panel exigen verificarAdministrador() y nunca exponen el descriptor 128D
    for (const bioFn of ["guardarBiometriaFacialEmpleado", "obtenerBiometriaFacialEmpleado"]) {
      const idx = empleadosActionsSrc.indexOf(`export async function ${bioFn}(`);
      assert.notEqual(idx, -1);
      const bodyStart = empleadosActionsSrc.indexOf("{", empleadosActionsSrc.indexOf("): Promise<", idx));
      const head = empleadosActionsSrc.slice(bodyStart, bodyStart + 220);
      assert.equal(head.includes("verificarAdministrador()"), true, `${bioFn} debe exigir ADMINISTRADOR`);
    }
    const getBioIdx = empleadosActionsSrc.indexOf("export async function obtenerBiometriaFacialEmpleado(");
    const getBioBody = empleadosActionsSrc.slice(getBioIdx);
    assert.equal(getBioBody.includes("descriptor:"), false);
  });
});
