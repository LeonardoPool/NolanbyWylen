import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as nodeModule from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import ExcelJS from "exceljs";
import type { EventoAsistenciaSimple } from "../lib/lft/calculo-horas";
import type {
  DatosReporteExcel,
  MarcajeDetalladoExcel,
} from "../features/reportes/services/generador-excel";

type ResolveHookContext = { parentURL?: string };
type ResolveHookResult = { url: string; shortCircuit?: boolean };
type NextResolveFn = (specifier: string, context: ResolveHookContext) => ResolveHookResult;

// Resuelve imports relativos sin extensión (.ts) en Node nativo (tsconfig usa moduleResolution: bundler)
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
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (
        (specifier.startsWith("./") || specifier.startsWith("../")) &&
        context.parentURL &&
        !path.extname(specifier)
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
  obtenerFechaHoyMerida,
  obtenerHoraMerida,
  obtenerMinutosDelDiaMerida,
  obtenerInicioDiaMeridaEnUtc,
  obtenerRangoDiaMeridaEnUtc,
  obtenerRangoFechasMeridaEnUtc,
  obtenerRangoMesMeridaEnUtc,
  convertirFechaHoraMeridaAUtc,
} = await import("../lib/utils/fechas-laborales");

const {
  procesarJornadaDiaria,
  consolidarPeriodoLFT,
  HORARIO_LABORAL_DEFAULT,
} = await import("../lib/lft/calculo-horas");

const { generarLibroExcelAsistencias } = await import(
  "../features/reportes/services/generador-excel"
);

function perteneceARangoUtc(
  isoTimestamp: string,
  rango: { inicioUtc: string; finExclusivoUtc: string }
): boolean {
  const ts = Date.parse(isoTimestamp);
  return ts >= Date.parse(rango.inicioUtc) && ts < Date.parse(rango.finExclusivoUtc);
}

describe("P0-1: Corrección de zona horaria America/Merida (IANA)", () => {
  test("Horarios frontera exactos: 17:59:59, 18:00:00, 19:50:33, 23:59:59 y 00:00:00 día siguiente", () => {
    const casos = [
      {
        descripcion: "17:59:59 Mérida (23:59:59 UTC) -> mismo día",
        utc: "2026-12-07T23:59:59.000Z",
        fechaEsperada: "2026-12-07",
        horaEsperada: "17:59",
        minutosEsperados: 17 * 60 + 59,
      },
      {
        descripcion: "18:00:00 Mérida (00:00:00 UTC día siguiente) -> permanece en día local",
        utc: "2026-12-08T00:00:00.000Z",
        fechaEsperada: "2026-12-07",
        horaEsperada: "18:00",
        minutosEsperados: 18 * 60,
      },
      {
        descripcion: "19:50:33 Mérida (01:50:33 UTC día siguiente) -> permanece en día local",
        utc: "2026-12-08T01:50:33.000Z",
        fechaEsperada: "2026-12-07",
        horaEsperada: "19:50",
        minutosEsperados: 19 * 60 + 50,
      },
      {
        descripcion: "23:59:59 Mérida (05:59:59 UTC día siguiente) -> permanece en día local",
        utc: "2026-12-08T05:59:59.000Z",
        fechaEsperada: "2026-12-07",
        horaEsperada: "23:59",
        minutosEsperados: 23 * 60 + 59,
      },
      {
        descripcion: "00:00:00 Mérida día siguiente (06:00:00 UTC) -> cambia exactamente al día siguiente",
        utc: "2026-12-08T06:00:00.000Z",
        fechaEsperada: "2026-12-08",
        horaEsperada: "00:00",
        minutosEsperados: 0,
      },
    ];

    for (const c of casos) {
      assert.strictEqual(obtenerFechaHoyMerida(c.utc), c.fechaEsperada, c.descripcion);
      assert.strictEqual(obtenerHoraMerida(c.utc), c.horaEsperada, c.descripcion);
      assert.strictEqual(obtenerMinutosDelDiaMerida(c.utc), c.minutosEsperados, c.descripcion);
    }
  });

  test("Consultas de rango diario y período en UTC usando intervalo semiabierto [inicioUtc, finExclusivoUtc)", () => {
    const rangoDia7 = obtenerRangoDiaMeridaEnUtc("2026-12-07");
    const rangoDia8 = obtenerRangoDiaMeridaEnUtc("2026-12-08");

    assert.strictEqual(rangoDia7.inicioUtc, "2026-12-07T06:00:00.000Z");
    assert.strictEqual(rangoDia7.finUtc, "2026-12-08T05:59:59.999Z");
    assert.strictEqual(rangoDia7.finExclusivoUtc, "2026-12-08T06:00:00.000Z");
    assert.strictEqual(
      rangoDia7.finExclusivoUtc,
      rangoDia8.inicioUtc,
      "Días consecutivos no deben tener hueco ni solapamiento"
    );

    // Fronteras incluidas en 2026-12-07
    assert.strictEqual(perteneceARangoUtc("2026-12-07T06:00:00.000Z", rangoDia7), true); // 00:00:00 Mérida
    assert.strictEqual(perteneceARangoUtc("2026-12-07T23:59:59.000Z", rangoDia7), true); // 17:59:59 Mérida
    assert.strictEqual(perteneceARangoUtc("2026-12-08T00:00:00.000Z", rangoDia7), true); // 18:00:00 Mérida
    assert.strictEqual(perteneceARangoUtc("2026-12-08T01:50:33.000Z", rangoDia7), true); // 19:50:33 Mérida
    assert.strictEqual(perteneceARangoUtc("2026-12-08T05:59:59.999Z", rangoDia7), true); // 23:59:59.999 Mérida

    // Fronteras excluidas de 2026-12-07
    assert.strictEqual(perteneceARangoUtc("2026-12-07T05:59:59.999Z", rangoDia7), false); // 23:59:59 del día 6
    assert.strictEqual(perteneceARangoUtc("2026-12-08T06:00:00.000Z", rangoDia7), false); // 00:00:00 del día 8
    assert.strictEqual(perteneceARangoUtc("2026-12-08T06:00:00.000Z", rangoDia8), true); // incluido en día 8

    // Rango de varios días (reporte semanal / quincenal)
    const rangoSemana = obtenerRangoFechasMeridaEnUtc("2026-12-01", "2026-12-07");
    assert.strictEqual(rangoSemana.inicioUtc, "2026-12-01T06:00:00.000Z");
    assert.strictEqual(rangoSemana.finExclusivoUtc, "2026-12-08T06:00:00.000Z");
    assert.strictEqual(perteneceARangoUtc("2026-12-01T05:59:59.000Z", rangoSemana), false);
    assert.strictEqual(perteneceARangoUtc("2026-12-08T01:50:33.000Z", rangoSemana), true);
  });

  test("Límites del mes actual y transiciones entre meses consecutivos y fin de año", () => {
    const nov2026 = obtenerRangoMesMeridaEnUtc(2026, 11);
    const dic2026 = obtenerRangoMesMeridaEnUtc(2026, 12);
    const ene2027 = obtenerRangoMesMeridaEnUtc(2027, 1);

    assert.strictEqual(nov2026.primerDiaMes, "2026-11-01");
    assert.strictEqual(nov2026.ultimoDiaMes, "2026-11-30");
    assert.strictEqual(nov2026.diasEnMes, 30);
    assert.strictEqual(nov2026.inicioUtc, "2026-11-01T06:00:00.000Z");
    assert.strictEqual(nov2026.finExclusivoUtc, "2026-12-01T06:00:00.000Z");

    assert.strictEqual(dic2026.primerDiaMes, "2026-12-01");
    assert.strictEqual(dic2026.ultimoDiaMes, "2026-12-31");
    assert.strictEqual(dic2026.diasEnMes, 31);
    assert.strictEqual(dic2026.inicioUtc, "2026-12-01T06:00:00.000Z");
    assert.strictEqual(dic2026.finExclusivoUtc, "2027-01-01T06:00:00.000Z");

    // Continuidad exacta entre meses consecutivos
    assert.strictEqual(nov2026.finExclusivoUtc, dic2026.inicioUtc);
    assert.strictEqual(dic2026.finExclusivoUtc, ene2027.inicioUtc);

    // 30 nov 2026 23:59:59 Mérida = 01 dic 2026 05:59:59 UTC -> DEBE permanecer en noviembre
    const finNovMerida = "2026-12-01T05:59:59.000Z";
    assert.strictEqual(perteneceARangoUtc(finNovMerida, nov2026), true);
    assert.strictEqual(perteneceARangoUtc(finNovMerida, dic2026), false);
    assert.strictEqual(obtenerFechaHoyMerida(finNovMerida), "2026-11-30");

    // 01 dic 2026 00:00:00 Mérida = 01 dic 2026 06:00:00 UTC -> DEBE pertenecer a diciembre
    const inicioDicMerida = "2026-12-01T06:00:00.000Z";
    assert.strictEqual(perteneceARangoUtc(inicioDicMerida, nov2026), false);
    assert.strictEqual(perteneceARangoUtc(inicioDicMerida, dic2026), true);
    assert.strictEqual(obtenerFechaHoyMerida(inicioDicMerida), "2026-12-01");

    // 31 dic 2026 19:50:33 Mérida = 01 ene 2027 01:50:33 UTC -> DEBE permanecer en diciembre 2026
    const finAnioMerida = "2027-01-01T01:50:33.000Z";
    assert.strictEqual(perteneceARangoUtc(finAnioMerida, dic2026), true);
    assert.strictEqual(perteneceARangoUtc(finAnioMerida, ene2027), false);
    assert.strictEqual(obtenerFechaHoyMerida(finAnioMerida), "2026-12-31");

    // Año bisiesto vs no bisiesto (Febrero 2028 vs Febrero 2026)
    const feb2026 = obtenerRangoMesMeridaEnUtc(2026, 2);
    const feb2028 = obtenerRangoMesMeridaEnUtc(2028, 2);
    assert.strictEqual(feb2026.diasEnMes, 28);
    assert.strictEqual(feb2026.finExclusivoUtc, "2026-03-01T06:00:00.000Z");
    assert.strictEqual(feb2028.diasEnMes, 29);
    assert.strictEqual(feb2028.finExclusivoUtc, "2028-03-01T06:00:00.000Z");
  });

  test("Cálculo dinámico IANA sin desfase manual fijo (incluyendo DST histórico 2022 y conversión de hora)", () => {
    // En julio de 2022, America/Merida observaba horario de verano (UTC-5)
    assert.strictEqual(obtenerInicioDiaMeridaEnUtc("2022-07-15"), "2022-07-15T05:00:00.000Z");
    // Desde 2023 en adelante, America/Merida permanece en UTC-6 todo el año
    assert.strictEqual(obtenerInicioDiaMeridaEnUtc("2026-07-15"), "2026-07-15T06:00:00.000Z");
    assert.strictEqual(obtenerInicioDiaMeridaEnUtc("2026-12-07"), "2026-12-07T06:00:00.000Z");

    // Conversión de fecha y hora local Mérida a UTC
    assert.strictEqual(
      convertirFechaHoraMeridaAUtc("2026-12-07", "19:50:33"),
      "2026-12-08T01:50:33.000Z"
    );
    assert.strictEqual(
      convertirFechaHoraMeridaAUtc("2026-12-07", "18:00"),
      "2026-12-08T00:00:00.000Z"
    );
  });

  test("Agrupación diaria, cálculo LFT y exportación Excel con salida después de 18:00 Mérida (19:50:33)", async () => {
    const rangoDic = obtenerRangoMesMeridaEnUtc(2026, 12);

    // Marcajes reales de una jornada del lunes 2026-12-07 con salida 19:50:33 Mérida (01:50:33 UTC del 08 dic)
    const registrosDb = [
      { tipoEvento: "ENTRADA" as const, fechaHora: convertirFechaHoraMeridaAUtc("2026-12-07", "08:00:00"), metodoRegistro: "WEB" },
      { tipoEvento: "INICIO_DESCANSO" as const, fechaHora: convertirFechaHoraMeridaAUtc("2026-12-07", "13:00:00"), metodoRegistro: "WEB" },
      { tipoEvento: "FIN_DESCANSO" as const, fechaHora: convertirFechaHoraMeridaAUtc("2026-12-07", "14:00:00"), metodoRegistro: "WEB" },
      { tipoEvento: "SALIDA" as const, fechaHora: convertirFechaHoraMeridaAUtc("2026-12-07", "19:50:33"), metodoRegistro: "DISPOSITIVO" },
    ];

    // Todos deben entrar en el rango de diciembre 2026 y agruparse bajo '2026-12-07'
    const mapaDias = new Map<string, EventoAsistenciaSimple[]>();
    for (const r of registrosDb) {
      assert.strictEqual(perteneceARangoUtc(r.fechaHora, rangoDic), true);
      const fechaDia = obtenerFechaHoyMerida(r.fechaHora);
      if (!mapaDias.has(fechaDia)) mapaDias.set(fechaDia, []);
      mapaDias.get(fechaDia)!.push(r);
    }

    assert.deepStrictEqual(Array.from(mapaDias.keys()), ["2026-12-07"]);
    assert.strictEqual(mapaDias.get("2026-12-07")!.length, 4);

    // Cálculo LFT sobre el día correctamente agrupado
    const jornada = procesarJornadaDiaria(
      mapaDias.get("2026-12-07")!,
      "2026-12-07",
      HORARIO_LABORAL_DEFAULT
    );
    const { jornadasAjustadas, resumen } = consolidarPeriodoLFT([jornada]);

    assert.strictEqual(jornada.estadoJornada, "COMPLETA");
    assert.strictEqual(jornada.esRetardo, false);
    assert.strictEqual(jornada.minutosDescanso, 60);
    // 08:00 a 19:50:33 = 11h 50m - 1h descanso = 10h 50m = 650 min efectivos
    assert.strictEqual(jornada.minutosTrabajadosEfectivos, 650);
    // Salida programada 18:00 -> 19:50:33 = 1h 50m de tiempo extra (1.83 h)
    assert.ok(jornada.horasExtraDobles > 1.8 && jornada.horasExtraDobles < 1.9);
    assert.strictEqual(resumen.diasLaborados, 1);

    // Exportación Excel: Hoja 1 (ASISTENCIAS) y Hoja 2 (EVIDENCIA DE MARCAJES) deben coincidir en fecha local
    const marcajesExcel: MarcajeDetalladoExcel[] = registrosDb.map((r, idx) => ({
      id: `m-${idx + 1}`,
      empleadoId: "emp-001",
      numeroEmpleado: "EMP-001",
      nombreCompleto: "Carlos Méndez",
      puesto: "Técnico Mecánico",
      fecha: obtenerFechaHoyMerida(r.fechaHora),
      hora: obtenerHoraMerida(r.fechaHora),
      tipoEvento: r.tipoEvento,
      metodoRegistro: r.metodoRegistro,
      estado: "REGISTRADA",
      tieneFoto: false,
      esBiometrico: r.metodoRegistro === "DISPOSITIVO",
      estadoEvidencia: "Verificado",
      detalleUbicacion: "Taller Matriz",
      hashEvento: `hash-${idx + 1}`,
      fechaHoraOriginal: r.fechaHora,
    }));

    const datosExcel: DatosReporteExcel = {
      taller: { nombre: "Servicio Mecánico López", direccion: "Mérida, Yucatán" },
      fechaInicio: "2026-12-07",
      fechaFin: "2026-12-07",
      fechaEmision: "07/12/2026 20:00",
      reportesEmpleados: [
        {
          empleado: {
            id: "emp-001",
            numero_empleado: "EMP-001",
            nombre: "Carlos",
            apellidos: "Méndez",
            puesto: "Técnico Mecánico",
            curp: null,
            rfc: null,
            nss: null,
          },
          jornadas: jornadasAjustadas,
          resumen,
        },
      ],
      totalesGenerales: {
        totalDias: resumen.diasLaborados,
        totalOrdinarias: resumen.horasOrdinariasTotales,
        totalDobles: resumen.horasExtraDoblesTotales,
        totalTriples: resumen.horasExtraTriplesTotales,
        totalRetardos: resumen.totalRetardos,
      },
      marcajesDetallados: marcajesExcel,
    };

    const buffer = await generarLibroExcelAsistencias(datosExcel);
    assert.ok(Buffer.isBuffer(buffer) && buffer.length > 5000);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);

    const hojaAsistencias = wb.getWorksheet("ASISTENCIAS");
    const hojaEvidencia = wb.getWorksheet("EVIDENCIA DE MARCAJES");
    assert.ok(hojaAsistencias, "Debe existir la hoja ASISTENCIAS");
    assert.ok(hojaEvidencia, "Debe existir la hoja EVIDENCIA DE MARCAJES");

    const textosAsistencias: string[] = [];
    hojaAsistencias.eachRow((row) => {
      textosAsistencias.push(JSON.stringify(row.values));
    });
    const volcadoAsistencias = textosAsistencias.join("\n");
    assert.ok(volcadoAsistencias.includes("2026-12-07"), "Hoja ASISTENCIAS debe registrar la fecha local 2026-12-07");
    assert.ok(volcadoAsistencias.includes("19:50"), "Hoja ASISTENCIAS debe mostrar hora local de salida 19:50");
    assert.strictEqual(
      volcadoAsistencias.includes("2026-12-08"),
      false,
      "Hoja ASISTENCIAS no debe desplazar la salida nocturna al día 2026-12-08"
    );

    const textosEvidencia: string[] = [];
    hojaEvidencia.eachRow((row) => {
      textosEvidencia.push(JSON.stringify(row.values));
    });
    const volcadoEvidencia = textosEvidencia.join("\n");
    assert.ok(volcadoEvidencia.includes("2026-12-07"));
    assert.ok(volcadoEvidencia.includes("19:50"));
  });

  test("Regresión estática: dashboard, reportes y asistencias no usan slice UTC ni offsets manuales", () => {
    const archivosCriticos = [
      "features/dashboard/actions.ts",
      "features/reportes/actions.ts",
      "features/asistencias/actions.ts",
    ];

    for (const relPath of archivosCriticos) {
      const contenido = fs.readFileSync(path.resolve(process.cwd(), relPath), "utf8");
      assert.strictEqual(
        /fecha_hora\.slice\(0,\s*10\)/.test(contenido),
        false,
        `${relPath} no debe derivar fechas locales con fecha_hora.slice(0, 10)`
      );
      assert.strictEqual(
        /T00:00:00\.000Z/.test(contenido),
        false,
        `${relPath} no debe usar rangos UTC T00:00:00.000Z para consultas de asistencias`
      );
      assert.strictEqual(
        /T23:59:59\.999Z/.test(contenido),
        false,
        `${relPath} no debe usar rangos UTC T23:59:59.999Z para consultas de asistencias`
      );
      assert.strictEqual(
        /T06:00:00\.000Z|T05:59:59\.999Z/.test(contenido),
        false,
        `${relPath} no debe hardcodear offsets manuales T06/T05 en consultas`
      );
    }
  });
});
