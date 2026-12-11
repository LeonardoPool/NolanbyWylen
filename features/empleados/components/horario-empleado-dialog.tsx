"use client";

import * as React from "react";
import { useState, useTransition } from "react";
import { Clock, X, Plus, CheckCircle2, Power, Calendar, Loader2, Pencil, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { notify } from "@/lib/feedback/toast";
import {
  guardarHorarioIndividual,
  cambiarEstadoHorarioIndividual,
} from "@/features/horarios/actions";
import type { EmpleadoConBiometria } from "../actions";
import type { HorarioIndividualEmpleado } from "@/lib/horarios/resolver-horario";
import {
  convertirHoraAMinutos,
  formatearResumenDias,
  obtenerDiasDescanso,
  obtenerDiasSegundoHorario,
  type HorarioLaboralConfig,
} from "@/lib/lft/calculo-horas";
import { obtenerFechaHoyMerida } from "@/lib/utils/fechas-laborales";

const DIAS_SEMANA = [
  { id: 1, corto: "Lun" },
  { id: 2, corto: "Mar" },
  { id: 3, corto: "Mié" },
  { id: 4, corto: "Jue" },
  { id: 5, corto: "Vie" },
  { id: 6, corto: "Sáb" },
  { id: 0, corto: "Dom" },
];

interface HorarioEmpleadoDialogProps {
  open: boolean;
  empleado: EmpleadoConBiometria | null;
  horariosEmpleado: HorarioIndividualEmpleado[];
  horarioGeneral: HorarioLaboralConfig;
  esAdmin: boolean;
  migracionPendiente?: boolean;
  onClose: () => void;
  onHorarioActualizado: (horario: HorarioIndividualEmpleado) => void;
}

export function HorarioEmpleadoDialog({
  open,
  empleado,
  horariosEmpleado,
  horarioGeneral,
  esAdmin,
  migracionPendiente,
  onClose,
  onHorarioActualizado,
}: HorarioEmpleadoDialogProps) {
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [mostrarFormulario, setMostrarFormulario] = useState(false);

  const [nombre, setNombre] = useState("Horario individual");
  const [horaEntrada, setHoraEntrada] = useState(horarioGeneral.semanal.horaEntrada);
  const [horaSalida, setHoraSalida] = useState(horarioGeneral.semanal.horaSalida);
  const [horaInicioComida, setHoraInicioComida] = useState("13:00");
  const [horaRegresoComida, setHoraRegresoComida] = useState("14:00");
  const [diasLaborales, setDiasLaborales] = useState<number[]>(horarioGeneral.semanal.dias);
  const [toleranciaEntrada, setToleranciaEntrada] = useState(
    horarioGeneral.semanal.toleranciaEntradaMinutos
  );
  const [duracionMinutos, setDuracionMinutos] = useState(540);
  const [minExtras, setMinExtras] = useState(
    horarioGeneral.horasExtras.minutosMinimosToleranciaSalida
  );
  const [fechaInicio, setFechaInicio] = useState(() => obtenerFechaHoyMerida());
  const [fechaFin, setFechaFin] = useState("");
  const [activo, setActivo] = useState(true);
  const [observaciones, setObservaciones] = useState("");

  const [isPending, startTransition] = useTransition();

  if (!open || !empleado) return null;

  const diasDescanso = DIAS_SEMANA.map((d) => d.id).filter((d) => !diasLaborales.includes(d));

  function recalcularDuracion(ent: string, sal: string, iniC: string, finC: string) {
    const mEnt = convertirHoraAMinutos(ent);
    const mSal = convertirHoraAMinutos(sal);
    let bruto = Math.max(60, mSal - mEnt);
    if (iniC && finC) {
      const mIniC = convertirHoraAMinutos(iniC);
      const mFinC = convertirHoraAMinutos(finC);
      if (mFinC > mIniC) {
        bruto = Math.max(60, bruto - (mFinC - mIniC));
      }
    }
    setDuracionMinutos(Math.min(1440, bruto));
  }

  function abrirNuevoFormulario() {
    setEditandoId(null);
    setNombre("Horario individual");
    setHoraEntrada(horarioGeneral.semanal.horaEntrada);
    setHoraSalida(horarioGeneral.semanal.horaSalida);
    setHoraInicioComida("13:00");
    setHoraRegresoComida("14:00");
    setDiasLaborales([...horarioGeneral.semanal.dias]);
    setToleranciaEntrada(horarioGeneral.semanal.toleranciaEntradaMinutos);
    recalcularDuracion(
      horarioGeneral.semanal.horaEntrada,
      horarioGeneral.semanal.horaSalida,
      "13:00",
      "14:00"
    );
    setMinExtras(horarioGeneral.horasExtras.minutosMinimosToleranciaSalida);
    setFechaInicio(obtenerFechaHoyMerida());
    setFechaFin("");
    setActivo(true);
    setObservaciones("");
    setMostrarFormulario(true);
  }

  function abrirEdicion(h: HorarioIndividualEmpleado) {
    setEditandoId(h.id);
    setNombre(h.nombre);
    setHoraEntrada(h.hora_entrada);
    setHoraSalida(h.hora_salida);
    setHoraInicioComida(h.hora_inicio_comida || "");
    setHoraRegresoComida(h.hora_regreso_comida || "");
    setDiasLaborales([...h.dias_laborales]);
    setToleranciaEntrada(h.tolerancia_entrada_minutos);
    setDuracionMinutos(h.duracion_jornada_minutos);
    setMinExtras(h.minutos_minimos_horas_extra);
    setFechaInicio(h.fecha_inicio_vigencia);
    setFechaFin(h.fecha_fin_vigencia || "");
    setActivo(h.activo);
    setObservaciones(h.observaciones || "");
    setMostrarFormulario(true);
  }

  function toggleDiaLaboral(diaId: number) {
    setDiasLaborales((prev) =>
      prev.includes(diaId) ? prev.filter((d) => d !== diaId) : [...prev, diaId]
    );
  }

  function handleGuardar(e: React.FormEvent) {
    e.preventDefault();
    if (!empleado) return;

    startTransition(async () => {
      const res = await guardarHorarioIndividual({
        id: editandoId,
        empleado_id: empleado.id,
        nombre,
        hora_entrada: horaEntrada,
        hora_salida: horaSalida,
        hora_inicio_comida: horaInicioComida || null,
        hora_regreso_comida: horaRegresoComida || null,
        dias_laborales: diasLaborales,
        dias_descanso: diasDescanso,
        dias_segundo_horario: [],
        hora_entrada_segundo_horario: null,
        hora_salida_segundo_horario: null,
        tolerancia_segundo_horario_minutos: null,
        tolerancia_entrada_minutos: Number(toleranciaEntrada),
        duracion_jornada_minutos: Number(duracionMinutos),
        minutos_minimos_horas_extra: Number(minExtras),
        fecha_inicio_vigencia: fechaInicio,
        fecha_fin_vigencia: fechaFin || null,
        activo,
        observaciones: observaciones || null,
      });

      if (res.success && res.horario) {
        notify.success("Horario guardado", res.message);
        onHorarioActualizado(res.horario);
        setMostrarFormulario(false);
        setEditandoId(null);
      } else {
        notify.error("No se pudo guardar el horario", res.error);
      }
    });
  }

  function handleToggleActivo(h: HorarioIndividualEmpleado) {
    startTransition(async () => {
      const res = await cambiarEstadoHorarioIndividual({ id: h.id, activo: !h.activo });
      if (res.success && res.horario) {
        notify.success("Estado actualizado", res.message);
        onHorarioActualizado(res.horario);
      } else {
        notify.error("Error al cambiar estado", res.error);
      }
    });
  }

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-2xl max-w-2xl w-full max-h-[88vh] flex flex-col shadow-2xl border border-zinc-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-zinc-100 bg-zinc-50/70">
          <div>
            <h3 className="text-sm font-bold text-zinc-900 flex items-center gap-1.5">
              <Clock className="h-4 w-4 text-blue-600" />
              Horario laboral — {empleado.nombre} {empleado.apellidos}
            </h3>
            <p className="text-[11px] text-zinc-500 mt-0.5">
              Núm. {empleado.numero_empleado} • {empleado.puesto}. Prioridad: horario individual vigente sobre horario general.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-zinc-400 hover:text-zinc-700 p-1 rounded-lg hover:bg-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {/* Referencia del Horario General */}
          <div className="rounded-xl border border-zinc-200/90 bg-zinc-50/70 p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="space-y-0.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1">
                <Info className="h-3 w-3 text-zinc-400" />
                Horario general de la empresa (respaldo)
              </span>
              <p className="text-[11px] text-zinc-700">
                <strong>{formatearResumenDias(horarioGeneral.semanal.dias)}:</strong>{" "}
                {horarioGeneral.semanal.horaEntrada} – {horarioGeneral.semanal.horaSalida} (Tol.{" "}
                {horarioGeneral.semanal.toleranciaEntradaMinutos} min)
                {obtenerDiasSegundoHorario(horarioGeneral).length > 0 && (
                  <>
                    {" "}
                    | <strong>{formatearResumenDias(obtenerDiasSegundoHorario(horarioGeneral))}:</strong>{" "}
                    {horarioGeneral.finDeSemana.horaEntradaSabado} –{" "}
                    {horarioGeneral.finDeSemana.horaSalidaSabado}
                  </>
                )}
                {" "}• Descanso: {formatearResumenDias(obtenerDiasDescanso(horarioGeneral))}
              </p>
            </div>
            <span className="text-[10px] font-mono bg-white border border-zinc-200 px-2 py-0.5 rounded-md text-zinc-700 shrink-0">
              Extras &ge; {horarioGeneral.horasExtras.minutosMinimosToleranciaSalida}m
            </span>
          </div>

          {migracionPendiente && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-800">
              La tabla <code>public.horarios_empleados</code> aún no se aplica en Supabase producción. Aplica la migración <code>20261211000001</code> para guardar asignaciones individuales.
            </div>
          )}

          {/* Lista de asignaciones individuales */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold text-zinc-800">
                Asignaciones individuales ({horariosEmpleado.length})
              </h4>
              {esAdmin && !mostrarFormulario && (
                <Button
                  type="button"
                  size="sm"
                  onClick={abrirNuevoFormulario}
                  disabled={migracionPendiente}
                  className="h-7 px-2.5 rounded-lg text-[11px] bg-zinc-900 hover:bg-zinc-800 text-white"
                >
                  <Plus className="h-3 w-3 mr-1" />
                  Asignar horario
                </Button>
              )}
            </div>

            {horariosEmpleado.length === 0 ? (
              <div className="rounded-xl border border-dashed border-zinc-200 p-4 text-center text-[11px] text-zinc-500">
                Este empleado utiliza actualmente el <strong>horario general de la empresa</strong>.
              </div>
            ) : (
              <div className="space-y-2">
                {horariosEmpleado.map((h) => (
                  <div
                    key={h.id}
                    className={`rounded-xl border p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 ${
                      h.activo
                        ? "border-blue-200 bg-blue-50/30"
                        : "border-zinc-200 bg-zinc-50/50 opacity-75"
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-zinc-900">{h.nombre}</span>
                        <Badge
                          variant={h.activo ? "success" : "outline"}
                          className="text-[9px] px-1.5 py-0"
                        >
                          {h.activo ? "Activo" : "Inactivo"}
                        </Badge>
                        <span className="text-[10px] font-mono text-zinc-500 inline-flex items-center gap-1">
                          <Calendar className="h-3 w-3" />
                          {h.fecha_inicio_vigencia} → {h.fecha_fin_vigencia || "Indefinido"}
                        </span>
                      </div>
                      <p className="text-[11px] text-zinc-700">
                        <strong>{formatearResumenDias(h.dias_laborales)}:</strong>{" "}
                        {h.hora_entrada} – {h.hora_salida}
                        {h.hora_inicio_comida && h.hora_regreso_comida && (
                          <> (Comida: {h.hora_inicio_comida}–{h.hora_regreso_comida})</>
                        )}{" "}
                        • Descanso: {formatearResumenDias(h.dias_descanso)}
                      </p>
                      <p className="text-[10px] text-zinc-500">
                        Tolerancia: {h.tolerancia_entrada_minutos} min • Jornada esperada:{" "}
                        {Math.floor(h.duracion_jornada_minutos / 60)}h{" "}
                        {h.duracion_jornada_minutos % 60}m • Extras &ge; {h.minutos_minimos_horas_extra}m
                      </p>
                    </div>
                    {esAdmin && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isPending}
                          onClick={() => abrirEdicion(h)}
                          className="h-7 px-2 text-[10px] rounded-lg"
                        >
                          <Pencil className="h-3 w-3 mr-1" />
                          Editar
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isPending}
                          onClick={() => handleToggleActivo(h)}
                          className={`h-7 px-2 text-[10px] rounded-lg ${
                            h.activo
                              ? "text-amber-700 border-amber-200 hover:bg-amber-50"
                              : "text-emerald-700 border-emerald-200 hover:bg-emerald-50"
                          }`}
                        >
                          <Power className="h-3 w-3 mr-1" />
                          {h.activo ? "Desactivar" : "Activar"}
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Formulario compacto de creación / edición */}
          {esAdmin && mostrarFormulario && (
            <form
              onSubmit={handleGuardar}
              className="rounded-xl border border-zinc-200 bg-zinc-50/40 p-4 space-y-3"
            >
              <div className="flex items-center justify-between border-b border-zinc-200/70 pb-2">
                <span className="font-bold text-zinc-900">
                  {editandoId ? "Editar horario individual" : "Nueva asignación de horario"}
                </span>
                <button
                  type="button"
                  onClick={() => setMostrarFormulario(false)}
                  className="text-[11px] text-zinc-500 hover:text-zinc-800"
                >
                  Cancelar
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="sm:col-span-2 space-y-1">
                  <label className="font-semibold text-zinc-700 block">Nombre del horario</label>
                  <input
                    type="text"
                    required
                    value={nombre}
                    onChange={(e) => setNombre(e.target.value)}
                    placeholder="Ej. Turno Matutino Especial"
                    className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div className="flex items-end pb-1">
                  <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-medium text-zinc-700">
                    <input
                      type="checkbox"
                      checked={activo}
                      onChange={(e) => setActivo(e.target.checked)}
                      className="rounded border-zinc-300"
                    />
                    Asignación activa
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="space-y-1">
                  <label className="font-semibold text-zinc-700 block">Entrada</label>
                  <input
                    type="time"
                    required
                    value={horaEntrada}
                    onChange={(e) => {
                      setHoraEntrada(e.target.value);
                      recalcularDuracion(e.target.value, horaSalida, horaInicioComida, horaRegresoComida);
                    }}
                    className="w-full rounded-lg border border-zinc-200 bg-white px-2 py-1.5 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-zinc-700 block">Salida</label>
                  <input
                    type="time"
                    required
                    value={horaSalida}
                    onChange={(e) => {
                      setHoraSalida(e.target.value);
                      recalcularDuracion(horaEntrada, e.target.value, horaInicioComida, horaRegresoComida);
                    }}
                    className="w-full rounded-lg border border-zinc-200 bg-white px-2 py-1.5 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-zinc-700 block">Inicio comida</label>
                  <input
                    type="time"
                    value={horaInicioComida}
                    onChange={(e) => {
                      setHoraInicioComida(e.target.value);
                      recalcularDuracion(horaEntrada, horaSalida, e.target.value, horaRegresoComida);
                    }}
                    className="w-full rounded-lg border border-zinc-200 bg-white px-2 py-1.5 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-zinc-700 block">Regreso comida</label>
                  <input
                    type="time"
                    value={horaRegresoComida}
                    onChange={(e) => {
                      setHoraRegresoComida(e.target.value);
                      recalcularDuracion(horaEntrada, horaSalida, horaInicioComida, e.target.value);
                    }}
                    className="w-full rounded-lg border border-zinc-200 bg-white px-2 py-1.5 text-xs"
                  />
                </div>
              </div>

              {/* Días laborales */}
              <div className="space-y-1.5">
                <label className="font-semibold text-zinc-700 flex items-center justify-between">
                  <span>Días laborales</span>
                  <span className="text-[10px] font-normal text-zinc-500">
                    Descanso: {formatearResumenDias(diasDescanso)}
                  </span>
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {DIAS_SEMANA.map((d) => {
                    const seleccionado = diasLaborales.includes(d.id);
                    return (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => toggleDiaLaboral(d.id)}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                          seleccionado
                            ? "bg-zinc-900 text-white border-zinc-900"
                            : "bg-white text-zinc-600 border-zinc-200 hover:border-zinc-400"
                        }`}
                      >
                        {d.corto}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="space-y-1">
                  <label className="font-semibold text-zinc-700 block">Tolerancia entrada (min)</label>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    required
                    value={toleranciaEntrada}
                    onChange={(e) => setToleranciaEntrada(Number(e.target.value))}
                    className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-zinc-700 block">Duración esperada (min)</label>
                  <input
                    type="number"
                    min={60}
                    max={1440}
                    required
                    value={duracionMinutos}
                    onChange={(e) => setDuracionMinutos(Number(e.target.value))}
                    className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-zinc-700 block">Umbral horas extras (min)</label>
                  <input
                    type="number"
                    min={0}
                    max={180}
                    required
                    value={minExtras}
                    onChange={(e) => setMinExtras(Number(e.target.value))}
                    className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="font-semibold text-zinc-700 block">Inicio de vigencia</label>
                  <input
                    type="date"
                    required
                    value={fechaInicio}
                    onChange={(e) => setFechaInicio(e.target.value)}
                    className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-zinc-700 block">
                    Fin de vigencia <span className="font-normal text-zinc-400">(opcional)</span>
                  </label>
                  <input
                    type="date"
                    value={fechaFin}
                    onChange={(e) => setFechaFin(e.target.value)}
                    className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-zinc-700 block">
                  Observaciones <span className="font-normal text-zinc-400">(opcional)</span>
                </label>
                <input
                  type="text"
                  maxLength={500}
                  value={observaciones}
                  onChange={(e) => setObservaciones(e.target.value)}
                  placeholder="Ej. Contrato de medio tiempo o turno especial autorizado"
                  className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-200/70">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setMostrarFormulario(false)}
                  disabled={isPending}
                  className="rounded-lg text-xs h-8"
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={isPending || diasLaborales.length === 0}
                  className="rounded-lg text-xs h-8 bg-zinc-900 hover:bg-zinc-800 text-white"
                >
                  {isPending ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />
                      Guardando...
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                      Guardar horario
                    </>
                  )}
                </Button>
              </div>
            </form>
          )}
        </div>

        <div className="px-5 py-3 border-t border-zinc-100 bg-zinc-50/40 flex items-center justify-end">
          <Button type="button" variant="outline" size="sm" onClick={onClose} className="rounded-xl text-xs h-7 px-3">
            Cerrar
          </Button>
        </div>
      </div>
    </div>
  );
}
