"use client";

import * as React from "react";
import { useMemo, useState, useTransition } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Cpu,
  Fingerprint,
  Link2,
  Loader2,
  ShieldCheck,
  User,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { notify } from "@/lib/feedback/toast";
import {
  crearVinculacionBiometricaSchema,
  detectarSimilaresConCerosIniciales,
} from "@/lib/validaciones/vinculaciones-biometricas.schema";
import {
  crearVinculacionBiometrica,
  type DispositivoResumen,
  type EmpleadoResumenVinculacion,
  type VinculacionBiometricaDetalle,
} from "../actions";

interface VincularDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  empleados: EmpleadoResumenVinculacion[];
  dispositivos: DispositivoResumen[];
  vinculacionesActivas: VinculacionBiometricaDetalle[];
  empleadoPreseleccionadoId?: string | null;
  dispositivoPreseleccionadoId?: string | null;
}

export function VincularDialog({
  isOpen,
  onClose,
  onSuccess,
  empleados,
  dispositivos,
  vinculacionesActivas,
  empleadoPreseleccionadoId,
  dispositivoPreseleccionadoId,
}: VincularDialogProps) {
  const dispositivosActivos = useMemo(
    () => dispositivos.filter((d) => d.activo),
    [dispositivos]
  );
  const empleadosActivos = useMemo(
    () => empleados.filter((e) => e.activo),
    [empleados]
  );

  const defaultDispositivoId =
    dispositivoPreseleccionadoId ||
    (dispositivosActivos.length === 1 ? dispositivosActivos[0].id : "");

  const [empleadoId, setEmpleadoId] = useState(empleadoPreseleccionadoId || "");
  const [dispositivoId, setDispositivoId] = useState(defaultDispositivoId);
  const [codigoBiometrico, setCodigoBiometrico] = useState("");
  const [confirmacionFisica, setConfirmacionFisica] = useState(false);
  const [observaciones, setObservaciones] = useState("");
  const [paso, setPaso] = useState<"captura" | "vista_previa">("captura");
  const [errorLocal, setErrorLocal] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const empleadoSeleccionado = useMemo(
    () => empleadosActivos.find((e) => e.id === empleadoId) ?? null,
    [empleadosActivos, empleadoId]
  );

  const dispositivoSeleccionado = useMemo(
    () => dispositivosActivos.find((d) => d.id === dispositivoId) ?? null,
    [dispositivosActivos, dispositivoId]
  );

  const vinculacionesEnDispositivo = useMemo(
    () => vinculacionesActivas.filter((v) => v.dispositivo_id === dispositivoId),
    [vinculacionesActivas, dispositivoId]
  );

  const conflictoEmpleado = useMemo(
    () =>
      vinculacionesEnDispositivo.find((v) => v.empleado_id === empleadoId) ?? null,
    [vinculacionesEnDispositivo, empleadoId]
  );

  const conflictoPin = useMemo(
    () =>
      codigoBiometrico
        ? (vinculacionesEnDispositivo.find(
            (v) => v.codigo_biometrico === codigoBiometrico
          ) ?? null)
        : null,
    [vinculacionesEnDispositivo, codigoBiometrico]
  );

  const similaresCeros = useMemo(
    () =>
      codigoBiometrico
        ? detectarSimilaresConCerosIniciales(
            codigoBiometrico,
            vinculacionesEnDispositivo.map((v) => v.codigo_biometrico)
          )
        : [],
    [codigoBiometrico, vinculacionesEnDispositivo]
  );

  if (!isOpen) return null;

  function handleIrVistaPrevia(e: React.FormEvent) {
    e.preventDefault();
    setErrorLocal(null);

    if (conflictoEmpleado) {
      setErrorLocal(
        `El empleado ${empleadoSeleccionado?.numero_empleado ?? ""} ya tiene una vinculación activa en este dispositivo (PIN "${conflictoEmpleado.codigo_biometrico}"). Usa la opción Reemplazar.`
      );
      return;
    }

    if (conflictoPin) {
      setErrorLocal(
        `El PIN literal "${codigoBiometrico}" ya está asignado a otro empleado activo en este dispositivo.`
      );
      return;
    }

    const validacion = crearVinculacionBiometricaSchema.safeParse({
      empleadoId,
      dispositivoId,
      codigoBiometrico,
      confirmacionFisica,
      observaciones,
    });

    if (!validacion.success) {
      setErrorLocal(
        validacion.error.issues[0]?.message ||
          "Revisa los campos de la vinculación."
      );
      return;
    }

    setPaso("vista_previa");
  }

  function handleConfirmarGuardado() {
    setErrorLocal(null);
    startTransition(async () => {
      try {
        const res = await crearVinculacionBiometrica({
          empleadoId,
          dispositivoId,
          codigoBiometrico,
          confirmacionFisica: true,
          observaciones,
        });

        if (!res.success) {
          setErrorLocal(res.error || "No se pudo guardar la vinculación.");
          notify.error("Error al vincular", res.error || "Operación rechazada.");
          return;
        }

        notify.success(
          "Vinculación registrada",
          res.message || "La vinculación biométrica fue guardada correctamente."
        );
        onSuccess();
        onClose();
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : "Error inesperado al comunicarse con el servidor.";
        setErrorLocal(msg);
        notify.error("Error", msg);
      }
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/60 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isPending) onClose();
      }}
    >
      <div
        className="w-full max-w-lg rounded-2xl bg-white border border-zinc-200/90 shadow-2xl overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-labelledby="vincular-dialog-title"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-100 bg-[#FAFAFC]">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-zinc-900 text-white flex items-center justify-center shadow-xs">
              <Link2 className="h-4 w-4" strokeWidth={1.75} />
            </div>
            <div>
              <h2
                id="vincular-dialog-title"
                className="text-sm font-semibold tracking-tight text-zinc-900"
              >
                {paso === "captura"
                  ? "Nueva Vinculación Biométrica"
                  : "Confirmar Vinculación Biométrica"}
              </h2>
              <p className="text-[11px] text-zinc-500">
                {paso === "captura"
                  ? "Asocia explícitamente un empleado, un dispositivo y su PIN físico literal."
                  : "Revisa los datos literales antes de guardar en el historial auditable."}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isPending}
            className="text-zinc-400 hover:text-zinc-700 transition-colors p-1 rounded-lg hover:bg-zinc-100 disabled:opacity-50"
            aria-label="Cerrar modal"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        {paso === "captura" ? (
          <form onSubmit={handleIrVistaPrevia} className="p-6 space-y-4">
            {errorLocal && (
              <div className="rounded-xl border border-rose-200 bg-rose-50/80 px-3.5 py-2.5 text-xs text-rose-700 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{errorLocal}</span>
              </div>
            )}

            {/* Dispositivo */}
            <div className="space-y-1.5">
              <label
                htmlFor="vb_dispositivo"
                className="text-xs font-medium text-zinc-700 flex items-center gap-1.5"
              >
                <Cpu className="h-3.5 w-3.5 text-zinc-400" strokeWidth={1.5} />
                Dispositivo biométrico <span className="text-rose-500">*</span>
              </label>
              <select
                id="vb_dispositivo"
                required
                value={dispositivoId}
                onChange={(e) => {
                  setDispositivoId(e.target.value);
                  setErrorLocal(null);
                }}
                disabled={isPending}
                className="w-full rounded-xl border border-zinc-200 bg-[#F9F9FB] px-3 py-2 text-xs text-zinc-900 focus:bg-white focus:border-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900/5 transition-all"
              >
                <option value="">Selecciona un dispositivo activo...</option>
                {dispositivosActivos.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.nombre} — {d.modelo} ({d.identificador_serie})
                  </option>
                ))}
              </select>
            </div>

            {/* Empleado */}
            <div className="space-y-1.5">
              <label
                htmlFor="vb_empleado"
                className="text-xs font-medium text-zinc-700 flex items-center gap-1.5"
              >
                <User className="h-3.5 w-3.5 text-zinc-400" strokeWidth={1.5} />
                Empleado activo <span className="text-rose-500">*</span>
              </label>
              <select
                id="vb_empleado"
                required
                value={empleadoId}
                onChange={(e) => {
                  setEmpleadoId(e.target.value);
                  setErrorLocal(null);
                }}
                disabled={isPending}
                className="w-full rounded-xl border border-zinc-200 bg-[#F9F9FB] px-3 py-2 text-xs text-zinc-900 focus:bg-white focus:border-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900/5 transition-all"
              >
                <option value="">Selecciona un empleado...</option>
                {empleadosActivos.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    [{emp.numero_empleado}] {emp.nombre} {emp.apellidos} — {emp.puesto}
                  </option>
                ))}
              </select>
              {conflictoEmpleado && (
                <p className="text-[11px] text-rose-600">
                  Ya tiene vinculación activa en este dispositivo con PIN{" "}
                  <span className="font-mono font-semibold">
                    &quot;{conflictoEmpleado.codigo_biometrico}&quot;
                  </span>
                  .
                </p>
              )}
            </div>

            {/* PIN literal */}
            <div className="space-y-1.5">
              <label
                htmlFor="vb_pin"
                className="text-xs font-medium text-zinc-700 flex items-center justify-between"
              >
                <span className="flex items-center gap-1.5">
                  <Fingerprint
                    className="h-3.5 w-3.5 text-zinc-400"
                    strokeWidth={1.5}
                  />
                  PIN físico literal en dispositivo{" "}
                  <span className="text-rose-500">*</span>
                </span>
                {codigoBiometrico.length > 0 && (
                  <span className="text-[10px] font-mono text-zinc-500">
                    {codigoBiometrico.length} car.
                  </span>
                )}
              </label>
              <input
                id="vb_pin"
                type="text"
                inputMode="text"
                autoComplete="off"
                spellCheck={false}
                required
                maxLength={50}
                value={codigoBiometrico}
                onChange={(e) => {
                  setCodigoBiometrico(e.target.value);
                  setErrorLocal(null);
                }}
                placeholder="Ej. 1 (exactamente como aparece en el reloj ZKTeco)"
                disabled={isPending}
                className="w-full rounded-xl border border-zinc-200 bg-[#F9F9FB] px-3 py-2 text-xs font-mono text-zinc-900 placeholder:font-sans placeholder:text-zinc-400 focus:bg-white focus:border-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900/5 transition-all"
              />
              <p className="text-[11px] text-zinc-500">
                Se almacena como texto literal: <code className="font-mono">001</code>,{" "}
                <code className="font-mono">01</code> y <code className="font-mono">1</code>{" "}
                son valores distintos. No se aceptan prefijos sintéticos{" "}
                <code className="font-mono">EMP_</code> ni <code className="font-mono">FACE_</code>.
              </p>

              {conflictoPin && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700">
                  Conflicto activo: el PIN literal{" "}
                  <span className="font-mono font-semibold">
                    &quot;{conflictoPin.codigo_biometrico}&quot;
                  </span>{" "}
                  ya pertenece a{" "}
                  <span className="font-medium">
                    {conflictoPin.empleado
                      ? `[${conflictoPin.empleado.numero_empleado}] ${conflictoPin.empleado.nombre} ${conflictoPin.empleado.apellidos}`
                      : "otro empleado"}
                  </span>{" "}
                  en este dispositivo.
                </div>
              )}

              {!conflictoPin && similaresCeros.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50/90 px-3 py-2 text-[11px] text-amber-800 flex items-start gap-2">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                  <span>
                    Aviso informativo: en este dispositivo ya existe otro PIN activo que difiere
                    solo en ceros iniciales ({similaresCeros.map((s) => `"${s}"`).join(", ")}).
                    Verifica que el reloj emita exactamente{" "}
                    <span className="font-mono font-semibold">&quot;{codigoBiometrico}&quot;</span>.
                  </span>
                </div>
              )}
            </div>

            {/* Observaciones */}
            <div className="space-y-1.5">
              <label
                htmlFor="vb_obs"
                className="text-xs font-medium text-zinc-700 flex items-center justify-between"
              >
                <span>Observaciones</span>
                <span className="text-[10px] text-zinc-400">Opcional</span>
              </label>
              <textarea
                id="vb_obs"
                rows={2}
                maxLength={500}
                value={observaciones}
                onChange={(e) => setObservaciones(e.target.value)}
                placeholder="Ej. Verificado en menú Usuarios del ZKTeco M2-LR"
                disabled={isPending}
                className="w-full rounded-xl border border-zinc-200 bg-[#F9F9FB] px-3 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 focus:bg-white focus:border-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900/5 transition-all resize-none"
              />
            </div>

            {/* Confirmación física obligatoria */}
            <label className="flex items-start gap-2.5 rounded-xl border border-zinc-200/80 bg-[#FAF9F6] p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmacionFisica}
                onChange={(e) => {
                  setConfirmacionFisica(e.target.checked);
                  setErrorLocal(null);
                }}
                disabled={isPending}
                className="mt-0.5 h-4 w-4 rounded border-zinc-300 accent-zinc-900"
              />
              <span className="text-xs text-zinc-700 leading-relaxed">
                Confirmo que verifiqué físicamente este PIN en el dispositivo biométrico y que
                corresponde exactamente al empleado seleccionado.
              </span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-100">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onClose}
                disabled={isPending}
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={isPending || Boolean(conflictoEmpleado) || Boolean(conflictoPin)}
              >
                Revisar vista previa
              </Button>
            </div>
          </form>
        ) : (
          <div className="p-6 space-y-4">
            {errorLocal && (
              <div className="rounded-xl border border-rose-200 bg-rose-50/80 px-3.5 py-2.5 text-xs text-rose-700 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{errorLocal}</span>
              </div>
            )}

            <div className="rounded-xl border border-zinc-200/90 bg-[#FAF9F6] p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-zinc-200/70 pb-2.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                  Vista previa de vinculación
                </span>
                <Badge variant="success">
                  <ShieldCheck className="h-3 w-3" />
                  Verificación física confirmada
                </Badge>
              </div>

              <div className="grid grid-cols-1 gap-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-zinc-500">Empleado</span>
                  <span className="font-medium text-zinc-900 text-right">
                    <span className="font-mono text-[11px] bg-white border border-zinc-200 px-1.5 py-0.5 rounded mr-1.5">
                      {empleadoSeleccionado?.numero_empleado}
                    </span>
                    {empleadoSeleccionado?.nombre} {empleadoSeleccionado?.apellidos}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-zinc-500">Dispositivo</span>
                  <span className="font-medium text-zinc-900 text-right">
                    {dispositivoSeleccionado?.nombre}{" "}
                    <span className="font-mono text-[11px] text-zinc-500">
                      ({dispositivoSeleccionado?.identificador_serie})
                    </span>
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-zinc-500">PIN físico literal</span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="font-mono text-sm font-bold text-zinc-900 bg-white border border-zinc-300 px-2.5 py-0.5 rounded-md">
                      {codigoBiometrico}
                    </span>
                    <span className="text-[10px] text-zinc-400 font-mono">
                      ({codigoBiometrico.length} car.)
                    </span>
                  </span>
                </div>

                {observaciones.trim() && (
                  <div className="pt-1 border-t border-zinc-200/60">
                    <span className="text-zinc-500 block mb-0.5">Observaciones</span>
                    <p className="text-zinc-800">{observaciones.trim()}</p>
                  </div>
                )}
              </div>
            </div>

            <p className="text-[11px] text-zinc-500 leading-relaxed">
              Esta operación no modifica el número administrativo ni el campo heredado del empleado,
              ni proyecta asistencias automáticamente.
            </p>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-100">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPaso("captura")}
                disabled={isPending}
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Volver a editar
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={handleConfirmarGuardado}
                disabled={isPending}
              >
                {isPending ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Guardando...
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Confirmar vinculación
                  </>
                )}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

