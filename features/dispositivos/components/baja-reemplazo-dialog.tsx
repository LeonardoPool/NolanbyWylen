"use client";

import * as React from "react";
import { useMemo, useState, useTransition } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Fingerprint,
  Loader2,
  RefreshCw,
  ShieldAlert,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { notify } from "@/lib/feedback/toast";
import {
  desactivarVinculacionBiometricaSchema,
  detectarSimilaresConCerosIniciales,
  reemplazarVinculacionBiometricaSchema,
} from "@/lib/validaciones/vinculaciones-biometricas.schema";
import {
  desactivarVinculacionBiometrica,
  reemplazarVinculacionBiometrica,
  type DispositivoResumen,
  type EmpleadoResumenVinculacion,
  type VinculacionBiometricaDetalle,
} from "../actions";

interface BajaReemplazoDialogProps {
  isOpen: boolean;
  modoInicial: "desactivar" | "reemplazar";
  vinculacion: VinculacionBiometricaDetalle | null;
  empleados: EmpleadoResumenVinculacion[];
  dispositivos: DispositivoResumen[];
  vinculacionesActivas: VinculacionBiometricaDetalle[];
  onClose: () => void;
  onSuccess: () => void;
}

export function BajaReemplazoDialog({
  isOpen,
  modoInicial,
  vinculacion,
  empleados,
  dispositivos,
  vinculacionesActivas,
  onClose,
  onSuccess,
}: BajaReemplazoDialogProps) {
  const [modo, setModo] = useState<"desactivar" | "reemplazar">(modoInicial);
  const [motivoBaja, setMotivoBaja] = useState("");
  const [nuevoCodigoBiometrico, setNuevoCodigoBiometrico] = useState("");
  const [nuevoEmpleadoId, setNuevoEmpleadoId] = useState(
    vinculacion?.empleado_id ?? ""
  );
  const [nuevoDispositivoId, setNuevoDispositivoId] = useState(
    vinculacion?.dispositivo_id ?? ""
  );
  const [observaciones, setObservaciones] = useState("");
  const [confirmacionFisica, setConfirmacionFisica] = useState(false);
  const [errorLocal, setErrorLocal] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const empleadosActivos = useMemo(
    () => empleados.filter((e) => e.activo),
    [empleados]
  );
  const dispositivosActivos = useMemo(
    () => dispositivos.filter((d) => d.activo),
    [dispositivos]
  );

  const otrasActivasEnDispositivo = useMemo(
    () =>
      vinculacionesActivas.filter(
        (v) =>
          v.dispositivo_id === nuevoDispositivoId &&
          v.id !== vinculacion?.id
      ),
    [vinculacionesActivas, nuevoDispositivoId, vinculacion?.id]
  );

  const similaresCeros = useMemo(
    () =>
      modo === "reemplazar" && nuevoCodigoBiometrico
        ? detectarSimilaresConCerosIniciales(
            nuevoCodigoBiometrico,
            otrasActivasEnDispositivo.map((v) => v.codigo_biometrico)
          )
        : [],
    [modo, nuevoCodigoBiometrico, otrasActivasEnDispositivo]
  );

  if (!isOpen || !vinculacion) return null;

  const vinculacionActual = vinculacion;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorLocal(null);

    if (modo === "desactivar") {
      const check = desactivarVinculacionBiometricaSchema.safeParse({
        vinculacionId: vinculacionActual.id,
        motivoBaja,
      });
      if (!check.success) {
        setErrorLocal(
          check.error.issues[0]?.message || "Ingresa un motivo válido."
        );
        return;
      }

      startTransition(async () => {
        try {
          const res = await desactivarVinculacionBiometrica({
            vinculacionId: vinculacionActual.id,
            motivoBaja,
          });
          if (!res.success) {
            setErrorLocal(res.error || "No se pudo desactivar la vinculación.");
            notify.error("Error al desactivar", res.error || "Operación rechazada.");
            return;
          }
          notify.success(
            "Vinculación desactivada",
            res.message || "El registro fue archivado conservando su historial."
          );
          onSuccess();
          onClose();
        } catch (err) {
          const msg =
            err instanceof Error ? err.message : "Error inesperado en el servidor.";
          setErrorLocal(msg);
          notify.error("Error", msg);
        }
      });
      return;
    }

    const checkReemplazo = reemplazarVinculacionBiometricaSchema.safeParse({
      vinculacionId: vinculacionActual.id,
      motivoBaja,
      nuevoCodigoBiometrico,
      nuevoEmpleadoId: nuevoEmpleadoId || null,
      nuevoDispositivoId: nuevoDispositivoId || null,
      confirmacionFisica,
      observaciones,
    });

    if (!checkReemplazo.success) {
      setErrorLocal(
        checkReemplazo.error.issues[0]?.message ||
          "Revisa los datos del reemplazo."
      );
      return;
    }

    startTransition(async () => {
      try {
        const res = await reemplazarVinculacionBiometrica({
          vinculacionId: vinculacionActual.id,
          motivoBaja,
          nuevoCodigoBiometrico,
          nuevoEmpleadoId: nuevoEmpleadoId || null,
          nuevoDispositivoId: nuevoDispositivoId || null,
          confirmacionFisica: true,
          observaciones,
        });

        if (!res.success) {
          setErrorLocal(res.error || "No se pudo reemplazar la vinculación.");
          notify.error("Error al reemplazar", res.error || "Operación rechazada.");
          return;
        }

        notify.success(
          "Vinculación reemplazada",
          res.message || "Se registró la vinculación sustituta conservando el historial."
        );
        onSuccess();
        onClose();
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : "Error inesperado en el servidor.";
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
        aria-labelledby="baja-reemplazo-title"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-100 bg-[#FAFAFC]">
          <div className="flex items-center gap-2.5">
            <div
              className={`h-9 w-9 rounded-xl flex items-center justify-center shadow-xs ${
                modo === "desactivar"
                  ? "bg-rose-100 text-rose-700"
                  : "bg-zinc-900 text-white"
              }`}
            >
              {modo === "desactivar" ? (
                <ShieldAlert className="h-4 w-4" strokeWidth={1.75} />
              ) : (
                <RefreshCw className="h-4 w-4" strokeWidth={1.75} />
              )}
            </div>
            <div>
              <h2
                id="baja-reemplazo-title"
                className="text-sm font-semibold tracking-tight text-zinc-900"
              >
                {modo === "desactivar"
                  ? "Desactivar Vinculación"
                  : "Reemplazar Vinculación"}
              </h2>
              <p className="text-[11px] text-zinc-500">
                El registro anterior se conserva íntegro en el historial de auditoría.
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

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {/* Selector de modo */}
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-zinc-100 border border-zinc-200/70">
            <button
              type="button"
              onClick={() => {
                setModo("desactivar");
                setErrorLocal(null);
              }}
              disabled={isPending}
              className={`rounded-lg py-1.5 text-xs font-medium transition-all ${
                modo === "desactivar"
                  ? "bg-white text-zinc-900 shadow-2xs"
                  : "text-zinc-500 hover:text-zinc-800"
              }`}
            >
              Solo desactivar
            </button>
            <button
              type="button"
              onClick={() => {
                setModo("reemplazar");
                setErrorLocal(null);
              }}
              disabled={isPending}
              className={`rounded-lg py-1.5 text-xs font-medium transition-all ${
                modo === "reemplazar"
                  ? "bg-white text-zinc-900 shadow-2xs"
                  : "text-zinc-500 hover:text-zinc-800"
              }`}
            >
              Desactivar y reemplazar
            </button>
          </div>

          {/* Resumen de vinculación actual */}
          <div className="rounded-xl border border-zinc-200/80 bg-[#F9F9FB] p-3.5 space-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-zinc-900">
                {vinculacionActual.empleado
                  ? `${vinculacionActual.empleado.nombre} ${vinculacionActual.empleado.apellidos}`
                  : vinculacionActual.empleado_id}
              </span>
              <span className="font-mono text-[11px] bg-white border border-zinc-200 px-1.5 py-0.5 rounded text-zinc-700">
                Núm. {vinculacionActual.empleado?.numero_empleado ?? "—"}
              </span>
            </div>
            <div className="flex items-center justify-between text-[11px] text-zinc-500">
              <span>
                {vinculacionActual.dispositivo
                  ? `${vinculacionActual.dispositivo.nombre} (${vinculacionActual.dispositivo.identificador_serie})`
                  : vinculacionActual.dispositivo_id}
              </span>
              <span className="font-mono font-semibold text-zinc-800">
                PIN actual: &quot;{vinculacionActual.codigo_biometrico}&quot;
              </span>
            </div>
          </div>

          {errorLocal && (
            <div className="rounded-xl border border-rose-200 bg-rose-50/80 px-3.5 py-2.5 text-xs text-rose-700 flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{errorLocal}</span>
            </div>
          )}

          {/* Motivo obligatorio */}
          <div className="space-y-1.5">
            <label
              htmlFor="vb_motivo_baja"
              className="text-xs font-medium text-zinc-700"
            >
              Motivo de baja / corrección <span className="text-rose-500">*</span>
            </label>
            <textarea
              id="vb_motivo_baja"
              rows={2}
              required
              minLength={5}
              maxLength={500}
              value={motivoBaja}
              onChange={(e) => {
                setMotivoBaja(e.target.value);
                setErrorLocal(null);
              }}
              placeholder="Ej. Corrección de PIN tras verificación física en el ZKTeco M2-LR"
              disabled={isPending}
              className="w-full rounded-xl border border-zinc-200 bg-[#F9F9FB] px-3 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 focus:bg-white focus:border-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900/5 transition-all resize-none"
            />
          </div>

          {/* Campos de reemplazo */}
          {modo === "reemplazar" && (
            <div className="space-y-3 pt-2 border-t border-zinc-100">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                Nueva vinculación sustituta
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label
                    htmlFor="vb_nuevo_emp"
                    className="text-[11px] font-medium text-zinc-700"
                  >
                    Empleado sustituto
                  </label>
                  <select
                    id="vb_nuevo_emp"
                    value={nuevoEmpleadoId}
                    onChange={(e) => setNuevoEmpleadoId(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-zinc-200 bg-[#F9F9FB] px-2.5 py-2 text-xs text-zinc-900 focus:bg-white focus:border-zinc-900 focus:outline-none"
                  >
                    {empleadosActivos.map((e) => (
                      <option key={e.id} value={e.id}>
                        [{e.numero_empleado}] {e.nombre} {e.apellidos}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="vb_nuevo_disp"
                    className="text-[11px] font-medium text-zinc-700"
                  >
                    Dispositivo
                  </label>
                  <select
                    id="vb_nuevo_disp"
                    value={nuevoDispositivoId}
                    onChange={(e) => setNuevoDispositivoId(e.target.value)}
                    disabled={isPending}
                    className="w-full rounded-xl border border-zinc-200 bg-[#F9F9FB] px-2.5 py-2 text-xs text-zinc-900 focus:bg-white focus:border-zinc-900 focus:outline-none"
                  >
                    {dispositivosActivos.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.nombre} ({d.identificador_serie})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="vb_nuevo_pin"
                  className="text-xs font-medium text-zinc-700 flex items-center gap-1.5"
                >
                  <Fingerprint className="h-3.5 w-3.5 text-zinc-400" />
                  Nuevo PIN físico literal <span className="text-rose-500">*</span>
                </label>
                <input
                  id="vb_nuevo_pin"
                  type="text"
                  inputMode="text"
                  autoComplete="off"
                  spellCheck={false}
                  required
                  maxLength={50}
                  value={nuevoCodigoBiometrico}
                  onChange={(e) => {
                    setNuevoCodigoBiometrico(e.target.value);
                    setErrorLocal(null);
                  }}
                  placeholder="Ej. 2 (texto literal exacto)"
                  disabled={isPending}
                  className="w-full rounded-xl border border-zinc-200 bg-[#F9F9FB] px-3 py-2 text-xs font-mono text-zinc-900 placeholder:font-sans placeholder:text-zinc-400 focus:bg-white focus:border-zinc-900 focus:outline-none"
                />
                {similaresCeros.length > 0 && (
                  <p className="text-[11px] text-amber-800">
                    Aviso: existen PIN activos similares en ceros iniciales (
                    {similaresCeros.map((s) => `"${s}"`).join(", ")}) en este dispositivo.
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="vb_obs_reemplazo"
                  className="text-[11px] font-medium text-zinc-700"
                >
                  Observaciones de la nueva vinculación (opcional)
                </label>
                <input
                  id="vb_obs_reemplazo"
                  type="text"
                  maxLength={500}
                  value={observaciones}
                  onChange={(e) => setObservaciones(e.target.value)}
                  disabled={isPending}
                  className="w-full rounded-xl border border-zinc-200 bg-[#F9F9FB] px-3 py-2 text-xs text-zinc-900 focus:bg-white focus:border-zinc-900 focus:outline-none"
                />
              </div>

              {nuevoCodigoBiometrico && (
                <div className="rounded-lg border border-zinc-200 bg-[#FAF9F6] px-3 py-2 text-[11px] text-zinc-700 flex items-center justify-center gap-2 font-mono">
                  <span className="line-through text-zinc-400">
                    &quot;{vinculacionActual.codigo_biometrico}&quot;
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 text-zinc-500" />
                  <span className="font-bold text-zinc-900">
                    &quot;{nuevoCodigoBiometrico}&quot;
                  </span>
                </div>
              )}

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
                  Confirmo que el nuevo PIN fue verificado físicamente en el dispositivo.
                </span>
              </label>
            </div>
          )}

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
              variant={modo === "desactivar" ? "danger" : "primary"}
              size="sm"
              disabled={isPending}
            >
              {isPending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Procesando...
                </>
              ) : modo === "desactivar" ? (
                "Confirmar baja"
              ) : (
                "Confirmar reemplazo"
              )}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

