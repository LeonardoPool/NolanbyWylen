"use client";

import * as React from "react";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Cpu,
  Fingerprint,
  History,
  Link2,
  Plus,
  Radio,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserX,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { VincularDialog } from "./vincular-dialog";
import { BajaReemplazoDialog } from "./baja-reemplazo-dialog";
import { BandejaEventosBiometricos } from "./bandeja-eventos-biometricos";
import type {
  EstadoModuloDispositivos,
  VinculacionBiometricaDetalle,
} from "../actions";

interface DispositivosVistaProps {
  estadoInicial: EstadoModuloDispositivos;
}

type PestanaActiva = "activas" | "historial" | "sin_vinculacion";

function formatearFechaMerida(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("es-MX", {
      timeZone: "America/Merida",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function DispositivosVista({ estadoInicial }: DispositivosVistaProps) {
  const router = useRouter();
  const {
    autorizado,
    migracionPendiente,
    dispositivos,
    empleados,
    vinculaciones,
    error,
  } = estadoInicial;

  const [pestana, setPestana] = useState<PestanaActiva>("activas");
  const [busqueda, setBusqueda] = useState("");
  const [dispositivoFiltro, setDispositivoFiltro] = useState<string>("todos");

  // Estado de modales (se montan con key para reiniciar limpio sin useEffect)
  const [modalVincularAbierto, setModalVincularAbierto] = useState(false);
  const [preseleccionEmpleadoId, setPreseleccionEmpleadoId] = useState<string | null>(
    null
  );
  const [preseleccionDispositivoId, setPreseleccionDispositivoId] = useState<
    string | null
  >(null);
  const [modalVincularKey, setModalVincularKey] = useState(0);

  const [modalBajaAbierto, setModalBajaAbierto] = useState(false);
  const [modoBaja, setModoBaja] = useState<"desactivar" | "reemplazar">("desactivar");
  const [vinculacionSeleccionada, setVinculacionSeleccionada] =
    useState<VinculacionBiometricaDetalle | null>(null);
  const [modalBajaKey, setModalBajaKey] = useState(0);

  const vinculacionesActivas = useMemo(
    () => vinculaciones.filter((v) => v.activo),
    [vinculaciones]
  );
  const vinculacionesHistorial = useMemo(
    () => vinculaciones.filter((v) => !v.activo),
    [vinculaciones]
  );

  const empleadosActivos = useMemo(
    () => empleados.filter((e) => e.activo),
    [empleados]
  );

  const empleadosSinVinculacion = useMemo(() => {
    const idsVinculados = new Set(
      vinculacionesActivas
        .filter(
          (v) =>
            dispositivoFiltro === "todos" || v.dispositivo_id === dispositivoFiltro
        )
        .map((v) => v.empleado_id)
    );
    return empleadosActivos.filter((emp) => !idsVinculados.has(emp.id));
  }, [empleadosActivos, vinculacionesActivas, dispositivoFiltro]);

  const vinculacionesActivasFiltradas = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return vinculacionesActivas.filter((v) => {
      if (dispositivoFiltro !== "todos" && v.dispositivo_id !== dispositivoFiltro) {
        return false;
      }
      if (!q) return true;
      return (
        v.codigo_biometrico.toLowerCase().includes(q) ||
        (v.empleado?.numero_empleado.toLowerCase().includes(q) ?? false) ||
        (v.empleado
          ? `${v.empleado.nombre} ${v.empleado.apellidos}`.toLowerCase().includes(q)
          : false) ||
        (v.dispositivo?.nombre.toLowerCase().includes(q) ?? false) ||
        (v.dispositivo?.identificador_serie.toLowerCase().includes(q) ?? false) ||
        (v.observaciones?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [vinculacionesActivas, dispositivoFiltro, busqueda]);

  const vinculacionesHistorialFiltradas = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return vinculacionesHistorial.filter((v) => {
      if (dispositivoFiltro !== "todos" && v.dispositivo_id !== dispositivoFiltro) {
        return false;
      }
      if (!q) return true;
      return (
        v.codigo_biometrico.toLowerCase().includes(q) ||
        (v.empleado?.numero_empleado.toLowerCase().includes(q) ?? false) ||
        (v.empleado
          ? `${v.empleado.nombre} ${v.empleado.apellidos}`.toLowerCase().includes(q)
          : false) ||
        (v.dispositivo?.nombre.toLowerCase().includes(q) ?? false) ||
        (v.motivo_baja?.toLowerCase().includes(q) ?? false) ||
        (v.desactivado_por_nombre?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [vinculacionesHistorial, dispositivoFiltro, busqueda]);

  const empleadosSinVinculacionFiltrados = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    if (!q) return empleadosSinVinculacion;
    return empleadosSinVinculacion.filter(
      (emp) =>
        emp.numero_empleado.toLowerCase().includes(q) ||
        `${emp.nombre} ${emp.apellidos}`.toLowerCase().includes(q) ||
        emp.puesto.toLowerCase().includes(q)
    );
  }, [empleadosSinVinculacion, busqueda]);

  const conteoPorDispositivo = useMemo(() => {
    const mapa = new Map<string, number>();
    for (const v of vinculacionesActivas) {
      mapa.set(v.dispositivo_id, (mapa.get(v.dispositivo_id) ?? 0) + 1);
    }
    return mapa;
  }, [vinculacionesActivas]);

  function abrirModalVincular(empleadoId?: string) {
    setPreseleccionEmpleadoId(empleadoId ?? null);
    setPreseleccionDispositivoId(
      dispositivoFiltro !== "todos" ? dispositivoFiltro : null
    );
    setModalVincularKey((k) => k + 1);
    setModalVincularAbierto(true);
  }

  function abrirModalBaja(
    vinculacion: VinculacionBiometricaDetalle,
    modo: "desactivar" | "reemplazar"
  ) {
    setVinculacionSeleccionada(vinculacion);
    setModoBaja(modo);
    setModalBajaKey((k) => k + 1);
    setModalBajaAbierto(true);
  }

  function handleMutacionExitosa() {
    router.refresh();
  }

  if (!autorizado) {
    return (
      <Card className="max-w-xl mx-auto mt-8">
        <CardContent className="p-8 text-center space-y-3">
          <div className="mx-auto h-11 w-11 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center border border-rose-200/70">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <h1 className="text-base font-semibold text-zinc-900">
            Acceso restringido a Administración
          </h1>
          <p className="text-xs text-zinc-500 max-w-md mx-auto leading-relaxed">
            La gestión de dispositivos biométricos y vinculaciones físicas está reservada
            exclusivamente para cuentas con rol <span className="font-semibold">ADMINISTRADOR</span>.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* Encabezado */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-900">
            Dispositivos y Vinculaciones Biométricas
          </h1>
          <p className="text-xs text-zinc-500 mt-0.5">
            Enlace explícito, literal y auditable entre empleados, checadores físicos y sus PIN en
            equipo.
          </p>
        </div>

        <Button
          type="button"
          variant="primary"
          size="sm"
          disabled={migracionPendiente || Boolean(error) || dispositivos.every((d) => !d.activo)}
          onClick={() => abrirModalVincular()}
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={2} />
          Nueva vinculación
        </Button>
      </div>

      {/* Avisos de estado */}
      {migracionPendiente && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs text-amber-900 flex items-start gap-2.5">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
          <div>
            <p className="font-semibold">
              Migración local pendiente de aplicación en Supabase
            </p>
            <p className="text-amber-800/90 mt-0.5">
              La tabla <code className="font-mono">public.vinculaciones_biometricas</code>{" "}
              (migración <code className="font-mono">20261208000004_vinculaciones_biometricas.sql</code>)
              aún no se ha aplicado en la base de datos remota. Las acciones de escritura permanecerán
              deshabilitadas hasta su despliegue autorizado.
            </p>
          </div>
        </div>
      )}

      {error ? (
        <Card className="border-rose-200 bg-rose-50/40">
          <CardContent className="p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="h-9 w-9 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
                <AlertCircle className="h-4 w-4" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-rose-900">
                  Error al cargar la información del módulo
                </p>
                <p className="text-xs text-rose-800/90 leading-relaxed">{error}</p>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => router.refresh()}
              className="shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Reintentar
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Métricas */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-medium text-zinc-500">Dispositivos activos</p>
              <p className="text-2xl font-semibold tracking-tight text-zinc-900 mt-0.5">
                {dispositivos.filter((d) => d.activo).length}
              </p>
            </div>
            <div className="h-9 w-9 rounded-xl bg-zinc-100 text-zinc-700 flex items-center justify-center">
              <Cpu className="h-4 w-4" strokeWidth={1.75} />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-medium text-zinc-500">Vinculaciones activas</p>
              <p className="text-2xl font-semibold tracking-tight text-emerald-700 mt-0.5">
                {vinculacionesActivas.length}
              </p>
            </div>
            <div className="h-9 w-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
              <UserCheck className="h-4 w-4" strokeWidth={1.75} />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-medium text-zinc-500">Empleados sin vínculo</p>
              <p className="text-2xl font-semibold tracking-tight text-amber-700 mt-0.5">
                {empleadosSinVinculacion.length}
              </p>
            </div>
            <div className="h-9 w-9 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center">
              <UserX className="h-4 w-4" strokeWidth={1.75} />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-medium text-zinc-500">Registros en historial</p>
              <p className="text-2xl font-semibold tracking-tight text-zinc-700 mt-0.5">
                {vinculacionesHistorial.length}
              </p>
            </div>
            <div className="h-9 w-9 rounded-xl bg-zinc-100 text-zinc-600 flex items-center justify-center">
              <History className="h-4 w-4" strokeWidth={1.75} />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Dispositivos registrados */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm flex items-center gap-2">
            <Radio className="h-4 w-4 text-zinc-500" strokeWidth={1.75} />
            Equipos biométricos registrados
          </CardTitle>
          <CardDescription>
            Identificación por número de serie físico. Las credenciales de dispositivo nunca se
            exponen al navegador.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {dispositivos.length === 0 ? (
            <p className="text-xs text-zinc-500 py-4 text-center">
              No hay dispositivos biométricos registrados todavía.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {dispositivos.map((disp) => (
                <div
                  key={disp.id}
                  className="rounded-xl border border-zinc-200/80 bg-[#FAF9F6] p-3.5 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-zinc-900 truncate">
                        {disp.nombre}
                      </p>
                      <p className="text-[11px] text-zinc-500">{disp.modelo}</p>
                    </div>
                    <Badge variant={disp.activo ? "success" : "danger"}>
                      {disp.activo ? "Activo" : "Inactivo"}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="font-mono bg-white border border-zinc-200 px-2 py-0.5 rounded text-zinc-800">
                      SN: {disp.identificador_serie}
                    </span>
                    <Badge variant={disp.fecha_inicio_operacion_utc ? "outline" : "warning"}>
                      {disp.fecha_inicio_operacion_utc ? "Operación activa" : "Solo-ledger"}
                    </Badge>
                  </div>

                  <div className="flex items-center justify-between pt-1.5 border-t border-zinc-200/60 text-[11px] text-zinc-500">
                    <span>
                      Vínculos activos:{" "}
                      <strong className="text-zinc-900">
                        {conteoPorDispositivo.get(disp.id) ?? 0}
                      </strong>
                    </span>
                    <span title="Último contacto T1">
                      {disp.ultimo_contacto
                        ? formatearFechaMerida(disp.ultimo_contacto)
                        : "Sin contacto"}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Panel principal de vinculaciones */}
      <Card>
        <CardHeader className="pb-3 space-y-3">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            {/* Pestañas */}
            <div className="inline-flex rounded-xl bg-zinc-100 p-1 border border-zinc-200/70 self-start">
              <button
                type="button"
                onClick={() => setPestana("activas")}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-all ${
                  pestana === "activas"
                    ? "bg-white text-zinc-900 shadow-2xs"
                    : "text-zinc-600 hover:text-zinc-900"
                }`}
              >
                Activas ({vinculacionesActivas.length})
              </button>
              <button
                type="button"
                onClick={() => setPestana("sin_vinculacion")}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-all ${
                  pestana === "sin_vinculacion"
                    ? "bg-white text-zinc-900 shadow-2xs"
                    : "text-zinc-600 hover:text-zinc-900"
                }`}
              >
                Sin vinculación ({empleadosSinVinculacion.length})
              </button>
              <button
                type="button"
                onClick={() => setPestana("historial")}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-all ${
                  pestana === "historial"
                    ? "bg-white text-zinc-900 shadow-2xs"
                    : "text-zinc-600 hover:text-zinc-900"
                }`}
              >
                Historial ({vinculacionesHistorial.length})
              </button>
            </div>

            {/* Filtros */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={busqueda}
                  onChange={(e) => setBusqueda(e.target.value)}
                  placeholder="Buscar empleado, núm. o PIN literal..."
                  className="w-full sm:w-64 rounded-xl border border-zinc-200 bg-[#F9F9FB] pl-8 pr-8 py-1.5 text-xs text-zinc-900 placeholder:text-zinc-400 focus:bg-white focus:border-zinc-900 focus:outline-none"
                />
                {busqueda && (
                  <button
                    type="button"
                    onClick={() => setBusqueda("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700"
                    aria-label="Limpiar búsqueda"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <select
                value={dispositivoFiltro}
                onChange={(e) => setDispositivoFiltro(e.target.value)}
                aria-label="Filtrar por dispositivo"
                className="rounded-xl border border-zinc-200 bg-[#F9F9FB] px-3 py-1.5 text-xs text-zinc-900 focus:bg-white focus:border-zinc-900 focus:outline-none"
              >
                <option value="todos">Todos los dispositivos</option>
                {dispositivos.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.nombre} ({d.identificador_serie})
                  </option>
                ))}
              </select>
            </div>
          </div>
        </CardHeader>

        <CardContent>
          {/* Pestaña: Vinculaciones activas */}
          {pestana === "activas" && (
            <>
              {vinculacionesActivasFiltradas.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <div className="mx-auto h-10 w-10 rounded-xl bg-zinc-100 text-zinc-400 flex items-center justify-center">
                    <Link2 className="h-5 w-5" />
                  </div>
                  <p className="text-xs font-medium text-zinc-700">
                    No hay vinculaciones activas que coincidan con el filtro
                  </p>
                  <p className="text-[11px] text-zinc-500">
                    Las vinculaciones se registran manualmente tras verificar el PIN físico en el
                    equipo biométrico.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-zinc-200/80 text-[11px] font-semibold text-zinc-500">
                        <th className="py-2.5 pr-3">Empleado</th>
                        <th className="py-2.5 px-3">Dispositivo</th>
                        <th className="py-2.5 px-3">PIN físico literal</th>
                        <th className="py-2.5 px-3">Estado</th>
                        <th className="py-2.5 px-3">Vinculado</th>
                        <th className="py-2.5 pl-3 text-right">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100 text-xs">
                      {vinculacionesActivasFiltradas.map((v) => (
                        <tr key={v.id} className="hover:bg-zinc-50/70 transition-colors">
                          <td className="py-3 pr-3">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-[11px] bg-zinc-100 border border-zinc-200/80 px-1.5 py-0.5 rounded text-zinc-700">
                                {v.empleado?.numero_empleado ?? "—"}
                              </span>
                              <div>
                                <p className="font-medium text-zinc-900">
                                  {v.empleado
                                    ? `${v.empleado.nombre} ${v.empleado.apellidos}`
                                    : v.empleado_id}
                                </p>
                                <p className="text-[11px] text-zinc-500">
                                  {v.empleado?.puesto ?? ""}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-3">
                            <p className="font-medium text-zinc-800">
                              {v.dispositivo?.nombre ?? "—"}
                            </p>
                            <p className="text-[11px] font-mono text-zinc-500">
                              {v.dispositivo?.identificador_serie ?? v.dispositivo_id}
                            </p>
                          </td>
                          <td className="py-3 px-3">
                            <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold text-zinc-900 bg-white border border-zinc-300 px-2.5 py-1 rounded-lg">
                              <Fingerprint className="h-3.5 w-3.5 text-zinc-400" />
                              {v.codigo_biometrico}
                            </span>
                            {v.observaciones && (
                              <p className="text-[11px] text-zinc-500 mt-1 max-w-xs truncate">
                                {v.observaciones}
                              </p>
                            )}
                          </td>
                          <td className="py-3 px-3">
                            <Badge variant="success">
                              <ShieldCheck className="h-3 w-3" />
                              Activa
                            </Badge>
                          </td>
                          <td className="py-3 px-3 text-[11px] text-zinc-500">
                            <p>{formatearFechaMerida(v.fecha_vinculacion)}</p>
                            {v.creado_por_nombre && (
                              <p className="text-zinc-400">Por {v.creado_por_nombre}</p>
                            )}
                          </td>
                          <td className="py-3 pl-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={migracionPendiente}
                                onClick={() => abrirModalBaja(v, "reemplazar")}
                              >
                                <RefreshCw className="h-3 w-3" />
                                Reemplazar
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={migracionPendiente}
                                className="text-rose-600 hover:text-rose-700 hover:bg-rose-50"
                                onClick={() => abrirModalBaja(v, "desactivar")}
                              >
                                Desactivar
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

          {/* Pestaña: Empleados sin vinculación */}
          {pestana === "sin_vinculacion" && (
            <>
              {empleadosSinVinculacionFiltrados.length === 0 ? (
                <div className="py-10 text-center text-xs text-zinc-500">
                  Todos los empleados activos cuentan con vinculación para el filtro seleccionado.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-zinc-200/80 text-[11px] font-semibold text-zinc-500">
                        <th className="py-2.5 pr-3">Núm. empleado</th>
                        <th className="py-2.5 px-3">Empleado</th>
                        <th className="py-2.5 px-3">Puesto</th>
                        <th className="py-2.5 px-3">Estado físico</th>
                        <th className="py-2.5 pl-3 text-right">Acción</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100 text-xs">
                      {empleadosSinVinculacionFiltrados.map((emp) => (
                        <tr key={emp.id} className="hover:bg-zinc-50/70 transition-colors">
                          <td className="py-3 pr-3">
                            <span className="font-mono text-xs font-semibold bg-zinc-100 border border-zinc-200 px-2 py-0.5 rounded text-zinc-800">
                              {emp.numero_empleado}
                            </span>
                          </td>
                          <td className="py-3 px-3 font-medium text-zinc-900">
                            {emp.nombre} {emp.apellidos}
                          </td>
                          <td className="py-3 px-3 text-zinc-600">{emp.puesto}</td>
                          <td className="py-3 px-3">
                            <Badge variant="warning">Sin vinculación física</Badge>
                          </td>
                          <td className="py-3 pl-3 text-right">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={
                                migracionPendiente || dispositivos.every((d) => !d.activo)
                              }
                              onClick={() => abrirModalVincular(emp.id)}
                            >
                              <Link2 className="h-3 w-3" />
                              Vincular PIN
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

          {/* Pestaña: Historial */}
          {pestana === "historial" && (
            <>
              {vinculacionesHistorialFiltradas.length === 0 ? (
                <div className="py-10 text-center text-xs text-zinc-500">
                  No existen vinculaciones desactivadas o reemplazadas en el historial.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-zinc-200/80 text-[11px] font-semibold text-zinc-500">
                        <th className="py-2.5 pr-3">Empleado</th>
                        <th className="py-2.5 px-3">Dispositivo</th>
                        <th className="py-2.5 px-3">PIN histórico</th>
                        <th className="py-2.5 px-3">Estado</th>
                        <th className="py-2.5 px-3">Motivo de baja</th>
                        <th className="py-2.5 pl-3">Vigencia / Auditoría</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100 text-xs">
                      {vinculacionesHistorialFiltradas.map((v) => (
                        <tr key={v.id} className="hover:bg-zinc-50/70 transition-colors">
                          <td className="py-3 pr-3">
                            <span className="font-mono text-[11px] bg-zinc-100 border border-zinc-200/80 px-1.5 py-0.5 rounded text-zinc-700 mr-1.5">
                              {v.empleado?.numero_empleado ?? "—"}
                            </span>
                            <span className="font-medium text-zinc-800">
                              {v.empleado
                                ? `${v.empleado.nombre} ${v.empleado.apellidos}`
                                : v.empleado_id}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-zinc-700">
                            <p>{v.dispositivo?.nombre ?? "—"}</p>
                            <p className="text-[11px] font-mono text-zinc-400">
                              {v.dispositivo?.identificador_serie ?? ""}
                            </p>
                          </td>
                          <td className="py-3 px-3">
                            <span className="font-mono text-xs text-zinc-600 bg-zinc-100 border border-zinc-200 px-2 py-0.5 rounded">
                              {v.codigo_biometrico}
                            </span>
                          </td>
                          <td className="py-3 px-3">
                            <Badge variant={v.reemplazada_por_id ? "outline" : "default"}>
                              {v.reemplazada_por_id ? "Reemplazada" : "Desactivada"}
                            </Badge>
                          </td>
                          <td className="py-3 px-3 text-zinc-700 max-w-xs">
                            <p>{v.motivo_baja || "—"}</p>
                          </td>
                          <td className="py-3 pl-3 text-[11px] text-zinc-500">
                            <p>Alta: {formatearFechaMerida(v.fecha_vinculacion)}</p>
                            <p>Baja: {formatearFechaMerida(v.fecha_desactivacion)}</p>
                            {v.desactivado_por_nombre && (
                              <p className="text-zinc-400">
                                Baja por {v.desactivado_por_nombre}
                              </p>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* Bandeja de eventos biométricos pendientes (F7.4b) */}
      <BandejaEventosBiometricos dispositivos={dispositivos} />

      {/* Modales */}
      <VincularDialog
        key={`vincular-${modalVincularKey}`}
        isOpen={modalVincularAbierto}
        onClose={() => setModalVincularAbierto(false)}
        onSuccess={handleMutacionExitosa}
        empleados={empleados}
        dispositivos={dispositivos}
        vinculacionesActivas={vinculacionesActivas}
        empleadoPreseleccionadoId={preseleccionEmpleadoId}
        dispositivoPreseleccionadoId={preseleccionDispositivoId}
      />

      <BajaReemplazoDialog
        key={`baja-${modalBajaKey}`}
        isOpen={modalBajaAbierto}
        modoInicial={modoBaja}
        vinculacion={vinculacionSeleccionada}
        empleados={empleados}
        dispositivos={dispositivos}
        vinculacionesActivas={vinculacionesActivas}
        onClose={() => setModalBajaAbierto(false)}
        onSuccess={handleMutacionExitosa}
      />
        </>
      )}
    </div>
  );
}

