/**
 * Clasificación pura del origen real de un marcaje de asistencia para la vista unificada /asistencias.
 *
 * Reglas estrictas:
 * - CHECADOR: marcajes provenientes de checador biométrico físico (`DISPOSITIVO` / `BIOMETRICO_ADMS`).
 * - FACE ID: marcajes web/móvil donde ocurrió verificación biométrica facial real
 *   (`validacion_identidad === "FACE_ID_BIOMETRICO_VERIFICADO"`).
 * - WEB: marcajes web/móvil sin verificación Face ID biométrica (ej. `BIOMETRIA_FOTOGRAFICA` histórica).
 * - MANUAL: registros o correcciones administrativas auditadas (`MANUAL`).
 * - SISTEMA: registros generados por sistema (`SISTEMA`), jamás etiquetados como FACE ID.
 */

export type CodigoOrigenMarcaje = "CHECADOR" | "FACE_ID" | "WEB" | "MANUAL" | "SISTEMA" | "OTRO";

export interface DatosOrigenMarcaje {
  metodoRegistro?: string | null;
  origenMarcaje?: string | null;
  validacionIdentidad?: string | null;
  modeloDispositivo?: string | null;
  numeroSerieDispositivo?: string | null;
  similitudFacial?: number | null;
  pruebaDeVida?: boolean | null;
  motivoAjuste?: string | null;
}

export interface ClasificacionOrigenMarcaje {
  codigo: CodigoOrigenMarcaje;
  etiqueta: string;
  descripcion: string;
}

export const VALIDACION_FACE_ID_REAL = "FACE_ID_BIOMETRICO_VERIFICADO";
export const ORIGEN_BIOMETRICO_ADMS = "BIOMETRICO_ADMS";

export function clasificarOrigenMarcaje(
  datos: DatosOrigenMarcaje | null | undefined
): ClasificacionOrigenMarcaje {
  const metodo = (datos?.metodoRegistro ?? "").trim().toUpperCase();
  const origen = (datos?.origenMarcaje ?? "").trim().toUpperCase();
  const validacion = (datos?.validacionIdentidad ?? "").trim().toUpperCase();

  if (metodo === "DISPOSITIVO" || origen === ORIGEN_BIOMETRICO_ADMS) {
    const modelo = datos?.modeloDispositivo?.trim();
    const sn = datos?.numeroSerieDispositivo?.trim();
    const detalleDispositivo = [modelo, sn ? `SN ${sn}` : null].filter(Boolean).join(" · ");
    return {
      codigo: "CHECADOR",
      etiqueta: "CHECADOR",
      descripcion: detalleDispositivo
        ? `Checador biométrico físico (${detalleDispositivo})`
        : "Checador biométrico físico",
    };
  }

  if (metodo === "WEB") {
    if (validacion === VALIDACION_FACE_ID_REAL) {
      const similitud =
        typeof datos?.similitudFacial === "number" && Number.isFinite(datos.similitudFacial)
          ? Math.round(datos.similitudFacial)
          : null;
      return {
        codigo: "FACE_ID",
        etiqueta: "FACE ID",
        descripcion:
          similitud !== null
            ? `Reconocimiento facial Face ID verificado (${similitud}% similitud)`
            : "Reconocimiento facial Face ID verificado",
      };
    }

    return {
      codigo: "WEB",
      etiqueta: "WEB",
      descripcion: "Checado web / móvil con geolocalización",
    };
  }

  if (metodo === "MANUAL") {
    const motivo = datos?.motivoAjuste?.trim();
    return {
      codigo: "MANUAL",
      etiqueta: "MANUAL",
      descripcion: motivo ? `Marcaje manual auditado: ${motivo}` : "Marcaje manual auditado",
    };
  }

  if (metodo === "SISTEMA") {
    return {
      codigo: "SISTEMA",
      etiqueta: "SISTEMA",
      descripcion: "Registro automático del sistema",
    };
  }

  return {
    codigo: "OTRO",
    etiqueta: metodo || "OTRO",
    descripcion: "Origen de registro de asistencia",
  };
}

/**
 * Extrae metadatos tipados y seguros desde `asistencias.metadatos_origen` (JSONB).
 */
export function extraerMetadatosOrigenAsistencia(
  metadatosRaw: unknown,
  justificacion?: string | null
): {
  fotoUrl: string | null;
  motivoAjuste: string | null;
  origenMarcaje: string | null;
  validacionIdentidad: string | null;
  modeloDispositivo: string | null;
  numeroSerieDispositivo: string | null;
  similitudFacial: number | null;
  pruebaDeVida: boolean | null;
} {
  const meta =
    metadatosRaw && typeof metadatosRaw === "object" && !Array.isArray(metadatosRaw)
      ? (metadatosRaw as Record<string, unknown>)
      : null;

  const strOrNull = (val: unknown): string | null =>
    typeof val === "string" && val.trim().length > 0 ? val.trim() : null;

  const numOrNull = (val: unknown): number | null => {
    if (typeof val === "number" && Number.isFinite(val)) return val;
    if (typeof val === "string" && val.trim().length > 0) {
      const parsed = Number(val);
      return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
  };

  const boolOrNull = (val: unknown): boolean | null =>
    typeof val === "boolean" ? val : null;

  return {
    fotoUrl: strOrNull(meta?.foto_verificacion),
    motivoAjuste: strOrNull(meta?.motivo_ajuste) || strOrNull(justificacion),
    origenMarcaje: strOrNull(meta?.origen),
    validacionIdentidad: strOrNull(meta?.validacion_identidad),
    modeloDispositivo: strOrNull(meta?.modelo_dispositivo),
    numeroSerieDispositivo: strOrNull(meta?.numero_serie),
    similitudFacial: numOrNull(meta?.similitud_facial),
    pruebaDeVida: boolOrNull(meta?.prueba_de_vida),
  };
}
