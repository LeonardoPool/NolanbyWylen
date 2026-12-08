import { createAdminClient } from "../supabase/admin";

export const BUCKET_BIOMETRIA = "biometria-facial";

function assertServerOnly(): void {
  if (typeof window !== "undefined") {
    throw new Error(
      "ERROR CRÍTICO DE SEGURIDAD: biometria-storage.ts solo puede ejecutarse en el servidor."
    );
  }
}

export interface BiometriaFacialLookupResult {
  enrolado: boolean;
  descriptor?: number[];
  fotoThumbnail?: string;
  fechaEnrolamiento?: string;
  error?: string;
}

/**
 * Almacena el descriptor biométrico Face ID (128D) en Storage privado.
 * Módulo interno de servidor (NO es una Server Action expuesta al cliente).
 *
 * Por defecto `permitirSobrescritura = false` para impedir que el auto-enrolamiento
 * sobrescriba un modelo facial ya registrado; solo flujos administrativos autorizados
 * deben permitir sobrescritura explícita.
 */
export async function guardarBiometriaFacialInterno(params: {
  empleadoId: string;
  descriptor: number[];
  fotoThumbnail: string;
  permitirSobrescritura?: boolean;
}): Promise<{ success: boolean; error?: string; yaEnrolado?: boolean }> {
  assertServerOnly();

  try {
    const {
      empleadoId,
      descriptor,
      fotoThumbnail,
      permitirSobrescritura = false,
    } = params;

    if (
      !empleadoId ||
      !Array.isArray(descriptor) ||
      descriptor.length !== 128 ||
      !descriptor.every((v) => typeof v === "number" && Number.isFinite(v))
    ) {
      return { success: false, error: "Descriptor facial inválido o incompleto." };
    }

    if (!permitirSobrescritura) {
      const existente = await obtenerBiometriaFacialInterno(empleadoId);
      if (existente.error) {
        return {
          success: false,
          error: "No se pudo verificar el estado biométrico previo del empleado.",
        };
      }
      if (existente.enrolado) {
        return {
          success: false,
          yaEnrolado: true,
          error:
            "Ya cuentas con un modelo Face ID registrado. Si necesitas actualizarlo, solicítalo a un administrador.",
        };
      }
    }

    const adminClient = createAdminClient();

    await adminClient.storage
      .createBucket(BUCKET_BIOMETRIA, { public: false })
      .catch(() => {});

    const payload = JSON.stringify({
      empleadoId,
      descriptor,
      fotoThumbnail,
      fechaEnrolamiento: new Date().toISOString(),
      version: "1.0",
    });

    const filePath = `descriptores/${empleadoId}.json`;
    const { error: uploadError } = await adminClient.storage
      .from(BUCKET_BIOMETRIA)
      .upload(filePath, payload, {
        contentType: "application/json",
        upsert: permitirSobrescritura,
      });

    if (uploadError) {
      return {
        success: false,
        error: "No fue posible almacenar el modelo biométrico facial.",
      };
    }

    const { data: empActual } = await adminClient
      .from("empleados")
      .select("codigo_biometrico")
      .eq("id", empleadoId)
      .maybeSingle();

    if (!empActual?.codigo_biometrico || empActual.codigo_biometrico.trim() === "") {
      await adminClient
        .from("empleados")
        .update({
          codigo_biometrico: `FACE_${empleadoId.slice(0, 6).toUpperCase()}`,
        })
        .eq("id", empleadoId);
    }

    return { success: true };
  } catch {
    return {
      success: false,
      error: "Error interno al guardar la biometría facial.",
    };
  }
}

/**
 * Obtiene el descriptor biométrico Face ID enrolado de un empleado para cotejo 1:1 en el servidor.
 * Módulo interno de servidor (NO es una Server Action expuesta al cliente).
 */
export async function obtenerBiometriaFacialInterno(
  empleadoId: string
): Promise<BiometriaFacialLookupResult> {
  assertServerOnly();

  try {
    if (!empleadoId) {
      return { enrolado: false };
    }

    const adminClient = createAdminClient();
    const filePath = `descriptores/${empleadoId}.json`;

    const { data, error } = await adminClient.storage
      .from(BUCKET_BIOMETRIA)
      .download(filePath);

    if (error || !data) {
      const statusCode =
        (error as { statusCode?: string | number; status?: number } | null)?.statusCode ??
        (error as { status?: number } | null)?.status;
      const msg = (error?.message ?? "").toLowerCase();
      const esNoEncontrado =
        statusCode === 404 ||
        statusCode === "404" ||
        statusCode === 400 ||
        statusCode === "400" ||
        msg.includes("not found") ||
        msg.includes("object not found") ||
        msg.includes("no such");

      if (esNoEncontrado) {
        return { enrolado: false };
      }

      return {
        enrolado: false,
        error: "No fue posible consultar el modelo biométrico almacenado.",
      };
    }

    const text = await data.text();
    const parsed = JSON.parse(text) as {
      descriptor?: unknown;
      fotoThumbnail?: unknown;
      fechaEnrolamiento?: unknown;
    };

    const descriptorValido =
      Array.isArray(parsed.descriptor) &&
      parsed.descriptor.length === 128 &&
      parsed.descriptor.every((v) => typeof v === "number" && Number.isFinite(v));

    return {
      enrolado: descriptorValido,
      descriptor: descriptorValido ? (parsed.descriptor as number[]) : undefined,
      fotoThumbnail:
        typeof parsed.fotoThumbnail === "string" ? parsed.fotoThumbnail : undefined,
      fechaEnrolamiento:
        typeof parsed.fechaEnrolamiento === "string" ? parsed.fechaEnrolamiento : undefined,
    };
  } catch {
    return {
      enrolado: false,
      error: "Error inesperado al leer el modelo biométrico.",
    };
  }
}

