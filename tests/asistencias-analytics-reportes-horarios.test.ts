import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  consolidarPeriodoLFT,
  HORARIO_LABORAL_DEFAULT,
  procesarJornadaDiaria,
  type EventoAsistenciaSimple,
} from "../lib/lft/calculo-horas";
import {
  resolverHorarioEfectivoEmpleado,
  type HorarioIndividualEmpleado,
} from "../lib/horarios/resolver-horario";
import { clasificarPersonalHoy } from "../lib/analytics/clasificar-jornada-hoy";
import {
  guardarHorarioIndividualSchema,
  registrarSalidaManualJornadaSchema,
} from "../lib/validaciones/horarios-empleados.schema";

const ADMIN_ID = "11111111-1111-4111-8111-111111111111";
const EMP_A = "22222222-2222-4222-8222-222222222221";
const EMP_B = "22222222-2222-4222-8222-222222222222";
const EMP_C = "22222222-2222-4222-8222-222222222223";
const EMP_D = "22222222-2222-4222-8222-222222222224";
const EMP_E = "22222222-2222-4222-8222-222222222225";

function crearHorarioInd(overrides: Partial<HorarioIndividualEmpleado>): HorarioIndividualEmpleado {
  return {
    id: "33333333-3333-4333-8333-333333333331",
    empleado_id: EMP_A,
    nombre: "Turno Especial",
    hora_entrada: "10:00",
    hora_salida: "17:00",
    hora_inicio_comida: "13:00",
    hora_regreso_comida: "14:00",
    dias_laborales: [1, 2, 3, 4, 5],
    dias_descanso: [6, 0],
    dias_segundo_horario: [],
    hora_entrada_segundo_horario: null,
    hora_salida_segundo_horario: null,
    tolerancia_segundo_horario_minutos: null,
    tolerancia_entrada_minutos: 10,
    duracion_jornada_minutos: 360,
    minutos_minimos_horas_extra: 15,
    fecha_inicio_vigencia: "2026-12-01",
    fecha_fin_vigencia: null,
    activo: true,
    observaciones: null,
    creado_por_perfil_id: ADMIN_ID,
    actualizado_por_perfil_id: null,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

// =============================================================================
// 1. REPORTES Y MOTOR LFT (Reglas de cálculo sin horas ficticias)
// =============================================================================
test("Reportes LFT: sin entrada ni salida devuelve 0 horas y SIN_REGISTROS", () => {
  const j = procesarJornadaDiaria([], "2026-12-03", HORARIO_LABORAL_DEFAULT, "2026-12-11");
  assert.equal(j.estadoJornada, "SIN_REGISTROS");
  assert.equal(j.minutosTrabajadosEfectivos, 0);
  assert.equal(j.horasEfectivas, 0);
  assert.equal(j.horasOrdinarias, 0);
  assert.equal(j.horasExtra, 0);
});

test("Reportes LFT: día pasado con solo entrada (caso 2026-12-03 / 2026-12-05) da 0 h y estado INCOMPLETA", () => {
  const eventos: EventoAsistenciaSimple[] = [
    { tipoEvento: "ENTRADA", fechaHora: "2026-12-03T08:13:00-06:00", metodoRegistro: "WEB" },
  ];
  const j = procesarJornadaDiaria(eventos, "2026-12-03", HORARIO_LABORAL_DEFAULT, "2026-12-11");
  assert.equal(j.estadoJornada, "INCOMPLETA");
  assert.equal(j.minutosTrabajadosEfectivos, 0);
  assert.equal(j.horasEfectivas, 0);
  assert.equal(j.horasOrdinarias, 0);
  assert.equal(j.horasExtra, 0);
  assert.equal(j.salida, null);
});

test("Reportes LFT: jornada abierta del día actual sin salida da EN_CURSO y 0 horas ficticias", () => {
  const eventos: EventoAsistenciaSimple[] = [
    { tipoEvento: "ENTRADA", fechaHora: "2026-12-11T08:09:00-06:00", metodoRegistro: "WEB" },
  ];
  const j = procesarJornadaDiaria(eventos, "2026-12-11", HORARIO_LABORAL_DEFAULT, "2026-12-11");
  assert.equal(j.estadoJornada, "EN_CURSO");
  assert.equal(j.minutosTrabajadosEfectivos, 0);
  assert.equal(j.horasEfectivas, 0);
  assert.equal(j.horasExtra, 0);
});

test("Reportes LFT: entrada, comida, regreso y salida válidos descuentan el descanso exactamente", () => {
  const eventos: EventoAsistenciaSimple[] = [
    { tipoEvento: "ENTRADA", fechaHora: "2026-12-01T08:16:00-06:00", metodoRegistro: "WEB" },
    { tipoEvento: "INICIO_DESCANSO", fechaHora: "2026-12-01T13:01:00-06:00", metodoRegistro: "WEB" },
    { tipoEvento: "FIN_DESCANSO", fechaHora: "2026-12-01T13:59:00-06:00", metodoRegistro: "WEB" },
    { tipoEvento: "SALIDA", fechaHora: "2026-12-01T18:17:00-06:00", metodoRegistro: "WEB" },
  ];
  const j = procesarJornadaDiaria(eventos, "2026-12-01", HORARIO_LABORAL_DEFAULT, "2026-12-11");
  assert.equal(j.estadoJornada, "COMPLETA");
  // Bruto: 10h 01m (601m) - Descanso: 58m = 543m (9.05h)
  assert.equal(j.minutosDescanso, 58);
  assert.equal(j.minutosTrabajadosEfectivos, 543);
  assert.equal(j.horasEfectivas, 9.05);
  assert.equal(j.esRetardo, true);
  assert.equal(j.minutosRetardo, 16);
});

test("Reportes LFT: no mezcla marcajes de días diferentes ni permite duraciones negativas", () => {
  const eventosCruzados: EventoAsistenciaSimple[] = [
    { tipoEvento: "ENTRADA", fechaHora: "2026-12-03T08:00:00-06:00", metodoRegistro: "WEB" },
    // Salida de otro día que jamás debe cerrar el 2026-12-03
    { tipoEvento: "SALIDA", fechaHora: "2026-12-04T18:00:00-06:00", metodoRegistro: "WEB" },
  ];
  const j = procesarJornadaDiaria(eventosCruzados, "2026-12-03", HORARIO_LABORAL_DEFAULT, "2026-12-11");
  assert.equal(j.salida, null);
  assert.equal(j.minutosTrabajadosEfectivos, 0);
  assert.equal(j.estadoJornada, "INCOMPLETA");

  // Consolidación mantiene suma consistente con jornadas válidas únicamente
  const jValida = procesarJornadaDiaria(
    [
      { tipoEvento: "ENTRADA", fechaHora: "2026-12-04T08:00:00-06:00", metodoRegistro: "WEB" },
      { tipoEvento: "SALIDA", fechaHora: "2026-12-04T18:00:00-06:00", metodoRegistro: "WEB" },
    ],
    "2026-12-04",
    HORARIO_LABORAL_DEFAULT,
    "2026-12-11"
  );
  const { resumen } = consolidarPeriodoLFT([j, jValida]);
  assert.equal(resumen.minutosEfectivosTotales, 600);
  assert.equal(resumen.horasEfectivasTotales, 10);
});

// =============================================================================
// 2. HORARIOS INDIVIDUALES POR EMPLEADO (Prioridad y vigencia histórica)
// =============================================================================
test("Horarios individuales: prioridad individual > general > sin horario y respeto de vigencias históricas", () => {
  const horarioAnterior = crearHorarioInd({
    id: "33333333-3333-4333-8333-333333333331",
    nombre: "Turno Histórico",
    hora_entrada: "07:00",
    hora_salida: "15:00",
    fecha_inicio_vigencia: "2026-11-01",
    fecha_fin_vigencia: "2026-11-30",
    activo: true,
  });
  const horarioNuevo = crearHorarioInd({
    id: "33333333-3333-4333-8333-333333333332",
    nombre: "Turno Nuevo Diciembre",
    hora_entrada: "10:00",
    hora_salida: "18:00",
    fecha_inicio_vigencia: "2026-12-10",
    fecha_fin_vigencia: null,
    activo: true,
  });

  // En noviembre aplica el histórico (no es alterado por el cambio de diciembre)
  const resNov = resolverHorarioEfectivoEmpleado({
    empleadoId: EMP_A,
    fecha: "2026-11-15",
    horariosIndividuales: [horarioAnterior, horarioNuevo],
    horarioGeneral: HORARIO_LABORAL_DEFAULT,
  });
  assert.equal(resNov.origen, "INDIVIDUAL");
  assert.equal(resNov.config?.semanal.horaEntrada, "07:00");

  // Entre 1 y 9 de diciembre no hay individual vigente -> usa horario general
  const resDic5 = resolverHorarioEfectivoEmpleado({
    empleadoId: EMP_A,
    fecha: "2026-12-05",
    horariosIndividuales: [horarioAnterior, horarioNuevo],
    horarioGeneral: HORARIO_LABORAL_DEFAULT,
  });
  assert.equal(resDic5.origen, "GENERAL");
  assert.equal(resDic5.config?.semanal.horaEntrada, "08:00");

  // A partir del 10 de diciembre aplica el nuevo horario individual
  const resDic11 = resolverHorarioEfectivoEmpleado({
    empleadoId: EMP_A,
    fecha: "2026-12-11",
    horariosIndividuales: [horarioAnterior, horarioNuevo],
    horarioGeneral: HORARIO_LABORAL_DEFAULT,
  });
  assert.equal(resDic11.origen, "INDIVIDUAL");
  assert.equal(resDic11.config?.semanal.horaEntrada, "10:00");

  // Sin horario individual ni general -> SIN_HORARIO sin cálculos erróneos
  const resSin = resolverHorarioEfectivoEmpleado({
    empleadoId: EMP_B,
    fecha: "2026-12-11",
    horariosIndividuales: [],
    horarioGeneral: null,
  });
  assert.equal(resSin.origen, "SIN_HORARIO");
  assert.equal(resSin.config, null);
});

// =============================================================================
// 3. ANALYTICS INTERACTIVO (Lógica compartida tarjetas === listados)
// =============================================================================
test("Analytics: contadores coinciden exactamente con los 5 listados y respetan horarios individuales", () => {
  // Viernes 2026-12-11 a las 11:30 America/Merida (690 min)
  const horarioEmpETarde = crearHorarioInd({
    empleado_id: EMP_E,
    nombre: "Turno Vespertino",
    hora_entrada: "14:00",
    hora_salida: "21:00",
    dias_laborales: [1, 2, 3, 4, 5],
    dias_descanso: [6, 0],
    fecha_inicio_vigencia: "2026-12-01",
  });
  const horarioEmpDDescansoViernes = crearHorarioInd({
    id: "33333333-3333-4333-8333-333333333339",
    empleado_id: EMP_D,
    nombre: "Descanso Viernes",
    hora_entrada: "08:00",
    hora_salida: "16:00",
    dias_laborales: [1, 2, 3, 4, 6],
    dias_descanso: [5, 0], // Viernes (5) es descanso
    fecha_inicio_vigencia: "2026-12-01",
  });

  const empleados = [
    { id: EMP_A, numero_empleado: "01", nombre: "Ana", apellidos: "López", puesto: "Mecánico", fecha_ingreso: "2025-01-01" },
    { id: EMP_B, numero_empleado: "02", nombre: "Beto", apellidos: "Pérez", puesto: "Herrero", fecha_ingreso: "2025-01-01" },
    { id: EMP_C, numero_empleado: "03", nombre: "Carlos", apellidos: "Ruiz", puesto: "Auxiliar", fecha_ingreso: "2025-01-01" },
    { id: EMP_D, numero_empleado: "04", nombre: "Diana", apellidos: "Cruz", puesto: "Admin", fecha_ingreso: "2025-01-01" },
    { id: EMP_E, numero_empleado: "05", nombre: "Elena", apellidos: "Solís", puesto: "Soporte", fecha_ingreso: "2025-01-01" },
  ];

  const eventosHoy = new Map<string, EventoAsistenciaSimple[]>([
    // EMP_A: entró con retardo (08:25) y salió a comida (11:15) -> Presente + En descanso + Retardo
    [
      EMP_A,
      [
        { tipoEvento: "ENTRADA", fechaHora: "2026-12-11T08:25:00-06:00", metodoRegistro: "DISPOSITIVO" },
        { tipoEvento: "INICIO_DESCANSO", fechaHora: "2026-12-11T11:15:00-06:00", metodoRegistro: "DISPOSITIVO" },
      ],
    ],
    // EMP_B: entró a tiempo (08:00) y ya cerró con 1h extra en su horario (salió 19:00) -> Salida + Horas Extras
    [
      EMP_B,
      [
        { tipoEvento: "ENTRADA", fechaHora: "2026-12-11T08:00:00-06:00", metodoRegistro: "WEB" },
        { tipoEvento: "SALIDA", fechaHora: "2026-12-11T19:00:00-06:00", metodoRegistro: "MANUAL" },
      ],
    ],
    // EMP_C: sin checar (turno general 08:00 ya inició a las 11:30) -> SIN CHECAR HOY
    // EMP_D: descanso programado viernes -> NO debe aparecer en SIN CHECAR HOY
    // EMP_E: turno vespertino 14:00 aún no inicia a las 11:30 -> NO debe aparecer en SIN CHECAR HOY
  ]);

  const res = clasificarPersonalHoy({
    empleadosActivos: empleados,
    eventosHoyPorEmpleado: eventosHoy,
    incidenciasAprobadasHoyIds: new Set(),
    empleadosEnViajeIds: new Set(),
    horariosIndividuales: [horarioEmpETarde, horarioEmpDDescansoViernes],
    horarioGeneral: HORARIO_LABORAL_DEFAULT,
    hoyStr: "2026-12-11",
    minutosActualesMerida: 11 * 60 + 30,
  });

  // Contadores === listas exactamente
  assert.equal(res.conteos.sinChecarHoy, res.detalleTarjetas.sinChecarHoy.length);
  assert.equal(res.conteos.presentesHoy, res.detalleTarjetas.presentesEnTaller.length);
  assert.equal(res.conteos.enDescansoHoy, res.detalleTarjetas.enDescanso.length);
  assert.equal(res.conteos.empleadosConHorasExtrasHoy, res.detalleTarjetas.horasExtrasHoy.length);
  assert.equal(res.conteos.retardosHoy, res.detalleTarjetas.retardosHoy.length);

  // Verificación exacta de miembros
  assert.deepEqual(res.detalleTarjetas.sinChecarHoy.map((x) => x.empleadoId), [EMP_C]);
  assert.deepEqual(res.detalleTarjetas.presentesEnTaller.map((x) => x.empleadoId), [EMP_A]);
  assert.deepEqual(res.detalleTarjetas.enDescanso.map((x) => x.empleadoId), [EMP_A]);
  assert.deepEqual(res.detalleTarjetas.horasExtrasHoy.map((x) => x.empleadoId), [EMP_B]);
  assert.equal(res.detalleTarjetas.horasExtrasHoy[0].horasExtra, 1);
  assert.deepEqual(res.detalleTarjetas.retardosHoy.map((x) => x.empleadoId), [EMP_A]);
  assert.equal(res.detalleTarjetas.retardosHoy[0].minutosRetardo, 25);
});

// =============================================================================
// 4. VALIDACIONES Y MIGRACIÓN SQL (Seguridad, 18:30 y anti-duplicidad)
// =============================================================================
test("Validaciones Zod y migración SQL 20261211000001 garantizan seguridad y atomicidad", () => {
  const badHorario = guardarHorarioIndividualSchema.safeParse({
    empleado_id: EMP_A,
    nombre: "Inválido",
    hora_entrada: "18:00",
    hora_salida: "08:00",
    dias_laborales: [1, 2],
    dias_descanso: [2, 0],
    tolerancia_entrada_minutos: 15,
    duracion_jornada_minutos: 480,
    minutos_minimos_horas_extra: 15,
    fecha_inicio_vigencia: "2026-12-10",
    fecha_fin_vigencia: "2026-12-01",
    activo: true,
  });
  assert.equal(badHorario.success, false);

  const okSalida = registrarSalidaManualJornadaSchema.safeParse({
    empleadoId: EMP_A,
    fecha: "2026-12-11",
    motivo: "Cierre administrativo por olvido de salida",
  });
  assert.equal(okSalida.success, true);

  const sqlPath = path.resolve(
    process.cwd(),
    "supabase/migrations/20261211000001_horarios_individuales_y_salida_manual.sql"
  );
  const sql = fs.readFileSync(sqlPath, "utf8");
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.horarios_empleados/);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /TRASLAPE_VIGENCIA_HORARIO/);
  assert.match(sql, /ELIMINACION_PROHIBIDA/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.registrar_salida_manual_jornada/);
  assert.match(sql, /pg_advisory_xact_lock/);
  assert.match(sql, /TIME '18:30:00'/);
  assert.match(sql, /SALIDA_YA_REGISTRADA/);
  assert.match(sql, /SALIDA_MANUAL_ADMINISTRATIVA/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.registrar_salida_manual_jornada[\s\S]*TO service_role/);
});
