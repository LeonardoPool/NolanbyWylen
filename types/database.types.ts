export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

/**
 * Definición de tipos de base de datos para NOLAN by WYLEN (PostgreSQL / Supabase) v2.2.
 * Refleja migraciones:
 * - 20261109000002_estructura_definitiva_nolan_v2.sql
 * - 20261114000003_checado_online_e_identidad.sql
 * - 20261208000001_p0_2a_dispositivos_hardening.sql
 * - 20261208000002_p0_2a_ledger_biometrico_y_precorte.sql
 * - 20261208000003_p0_2a_rpcs_biometricas.sql
 * - 20261208000004_vinculaciones_biometricas.sql
 * - 20261209000001_t2_vinculaciones_y_trazabilidad.sql
 */
export type EstadoInterpretadoEventoBiometrico =
  | "ENTRADA"
  | "SALIDA"
  | "INICIO_DESCANSO"
  | "FIN_DESCANSO"
  | "ESTADO_DESCONOCIDO"
  | "ERROR_PARSEO";

export type EstadoProcesamientoEventoBiometrico =
  | "RECIBIDO"
  | "PROYECTADO"
  | "PENDIENTE_CONFIGURACION"
  | "PENDIENTE_REVISION"
  | "PRUEBA_PRECORTE"
  | "DESCARTADO_DUPLICADO"
  | "RECHAZADO"
  | "ERROR_PROCESAMIENTO";

export type ResultadoProyeccionBiometrica =
  | "PROJECTED"
  | "ALREADY_PROJECTED"
  | "NO_OP_STATE"
  | "PRUEBA_PRECORTE"
  | "PENDIENTE_CONFIGURACION"
  | "PENDIENTE_REVISION";

export type AccionResolucionEventoBiometrico =
  | "APROBAR_PROYECCION"
  | "DESCARTAR_DUPLICADO"
  | "RECHAZAR";

export type TipoEventoOverrideBiometrico =
  | "ENTRADA"
  | "SALIDA"
  | "INICIO_DESCANSO"
  | "FIN_DESCANSO";

export interface Database {
  public: {
    Tables: {
      perfiles: {
        Row: {
          id: string;
          nombre: string;
          apellidos: string;
          rol: "ADMINISTRADOR" | "SUPERVISOR";
          activo: boolean;
          fecha_creacion: string;
          fecha_actualizacion: string;
        };
        Insert: {
          id: string;
          nombre: string;
          apellidos: string;
          rol?: "ADMINISTRADOR" | "SUPERVISOR";
          activo?: boolean;
          fecha_creacion?: string;
          fecha_actualizacion?: string;
        };
        Update: {
          id?: string;
          nombre?: string;
          apellidos?: string;
          rol?: "ADMINISTRADOR" | "SUPERVISOR";
          activo?: boolean;
          fecha_creacion?: string;
          fecha_actualizacion?: string;
        };
        Relationships: [];
      };
      empleados: {
        Row: {
          id: string;
          numero_empleado: string;
          codigo_biometrico: string;
          nombre: string;
          apellidos: string;
          puesto: string;
          telefono: string | null;
          nss: string | null;
          rfc: string | null;
          curp: string | null;
          correo: string | null;
          pin: string | null;
          permite_checado_web: boolean;
          activo: boolean;
          fecha_ingreso: string;
          fecha_creacion: string;
          fecha_actualizacion: string;
        };
        Insert: {
          id?: string;
          numero_empleado: string;
          codigo_biometrico: string;
          nombre: string;
          apellidos: string;
          puesto: string;
          telefono?: string | null;
          nss?: string | null;
          rfc?: string | null;
          curp?: string | null;
          correo?: string | null;
          pin?: string | null;
          permite_checado_web?: boolean;
          activo?: boolean;
          fecha_ingreso?: string;
          fecha_creacion?: string;
          fecha_actualizacion?: string;
        };
        Update: {
          id?: string;
          numero_empleado?: string;
          codigo_biometrico?: string;
          nombre?: string;
          apellidos?: string;
          puesto?: string;
          telefono?: string | null;
          nss?: string | null;
          rfc?: string | null;
          curp?: string | null;
          correo?: string | null;
          pin?: string | null;
          permite_checado_web?: boolean;
          activo?: boolean;
          fecha_ingreso?: string;
          fecha_creacion?: string;
          fecha_actualizacion?: string;
        };
        Relationships: [];
      };
      dispositivos: {
        Row: {
          id: string;
          identificador_serie: string;
          nombre: string;
          modelo: string;
          direccion_ip: string | null;
          ubicacion: string | null;
          zona_horaria: string;
          fecha_inicio_operacion_utc: string | null;
          tolerancia_adelanto_segundos: number | null;
          tolerancia_atraso_segundos: number | null;
          token_hash: string;
          activo: boolean;
          fecha_baja: string | null;
          ultimo_contacto: string | null;
          fecha_creacion: string;
        };
        Insert: {
          id?: string;
          identificador_serie: string;
          nombre: string;
          modelo?: string;
          direccion_ip?: string | null;
          ubicacion?: string | null;
          zona_horaria?: string;
          fecha_inicio_operacion_utc?: string | null;
          tolerancia_adelanto_segundos?: number | null;
          tolerancia_atraso_segundos?: number | null;
          token_hash: string;
          activo?: boolean;
          fecha_baja?: string | null;
          ultimo_contacto?: string | null;
          fecha_creacion?: string;
        };
        Update: {
          id?: string;
          identificador_serie?: string;
          nombre?: string;
          modelo?: string;
          direccion_ip?: string | null;
          ubicacion?: string | null;
          zona_horaria?: string;
          fecha_inicio_operacion_utc?: string | null;
          tolerancia_adelanto_segundos?: number | null;
          tolerancia_atraso_segundos?: number | null;
          token_hash?: string;
          activo?: boolean;
          fecha_baja?: string | null;
          ultimo_contacto?: string | null;
          fecha_creacion?: string;
        };
        Relationships: [];
      };
      asistencias: {
        Row: {
          id: string;
          empleado_id: string;
          dispositivo_id: string | null;
          identificador_evento_dispositivo: string | null;
          hash_evento: string;
          fecha_hora: string;
          tipo_evento_original:
            | "ENTRADA"
            | "SALIDA"
            | "MARCAJE"
            | "INICIO_DESCANSO"
            | "FIN_DESCANSO";
          metodo_registro: "DISPOSITIVO" | "MANUAL" | "SISTEMA" | "WEB";
          metadatos_origen: Json | null;
          estado: "REGISTRADA" | "JUSTIFICADA" | "CORREGIDA" | "ANULADA";
          fecha_hora_corregida: string | null;
          tipo_evento_corregido: "ENTRADA" | "SALIDA" | null;
          justificacion: string | null;
          perfil_auditor_id: string | null;
          fecha_modificacion: string | null;
          fecha_creacion: string;
        };
        Insert: {
          id?: string;
          empleado_id: string;
          dispositivo_id?: string | null;
          identificador_evento_dispositivo?: string | null;
          hash_evento: string;
          fecha_hora: string;
          tipo_evento_original?:
            | "ENTRADA"
            | "SALIDA"
            | "MARCAJE"
            | "INICIO_DESCANSO"
            | "FIN_DESCANSO";
          metodo_registro?: "DISPOSITIVO" | "MANUAL" | "SISTEMA" | "WEB";
          metadatos_origen?: Json | null;
          estado?: "REGISTRADA" | "JUSTIFICADA" | "CORREGIDA" | "ANULADA";
          fecha_hora_corregida?: string | null;
          tipo_evento_corregido?: "ENTRADA" | "SALIDA" | null;
          justificacion?: string | null;
          perfil_auditor_id?: string | null;
          fecha_modificacion?: string | null;
          fecha_creacion?: string;
        };
        Update: {
          id?: string;
          empleado_id?: string;
          dispositivo_id?: string | null;
          identificador_evento_dispositivo?: string | null;
          hash_evento?: string;
          fecha_hora?: string;
          tipo_evento_original?:
            | "ENTRADA"
            | "SALIDA"
            | "MARCAJE"
            | "INICIO_DESCANSO"
            | "FIN_DESCANSO";
          metodo_registro?: "DISPOSITIVO" | "MANUAL" | "SISTEMA" | "WEB";
          metadatos_origen?: Json | null;
          estado?: "REGISTRADA" | "JUSTIFICADA" | "CORREGIDA" | "ANULADA";
          fecha_hora_corregida?: string | null;
          tipo_evento_corregido?: "ENTRADA" | "SALIDA" | null;
          justificacion?: string | null;
          perfil_auditor_id?: string | null;
          fecha_modificacion?: string | null;
          fecha_creacion?: string;
        };
        Relationships: [];
      };
      configuracion_taller: {
        Row: {
          id: string;
          nombre_taller: string;
          direccion_taller: string;
          checado_web_habilitado: boolean;
          latitud: number;
          longitud: number;
          radio_tolerancia_metros: number;
          dia_descanso_semanal: number;
          fecha_actualizacion: string;
        };
        Insert: {
          id?: string;
          nombre_taller?: string;
          direccion_taller?: string;
          checado_web_habilitado?: boolean;
          latitud?: number;
          longitud?: number;
          radio_tolerancia_metros?: number;
          dia_descanso_semanal?: number;
          fecha_actualizacion?: string;
        };
        Update: {
          id?: string;
          nombre_taller?: string;
          direccion_taller?: string;
          checado_web_habilitado?: boolean;
          latitud?: number;
          longitud?: number;
          radio_tolerancia_metros?: number;
          dia_descanso_semanal?: number;
          fecha_actualizacion?: string;
        };
        Relationships: [];
      };
      incidencias_empleado: {
        Row: {
          id: string;
          empleado_id: string;
          tipo: "FALTA_JUSTIFICADA" | "VACACIONES" | "PERMISO" | "INCAPACIDAD";
          fecha_inicio: string;
          fecha_fin: string;
          motivo: string;
          estado: "PENDIENTE" | "APROBADA" | "RECHAZADA";
          respuesta_administrador: string | null;
          perfil_revisor_id: string | null;
          fecha_creacion: string;
          fecha_resolucion: string | null;
          extemporanea: boolean;
          dias_solicitados_efectivos: number;
          documento_path: string | null;
          documento_nombre_original: string | null;
          documento_hash_sha256: string | null;
          documento_tamano_bytes: number | null;
          documento_mime: string | null;
          documento_estado: "SIN_DOCUMENTO" | "PENDIENTE_REVISION" | "ACEPTADO" | "RECHAZADO";
          documento_revisado_por: string | null;
          documento_revisado_en: string | null;
          documento_comentario: string | null;
          consentimiento_salud_aceptado: boolean;
          consentimiento_salud_fecha: string | null;
        };
        Insert: {
          id?: string;
          empleado_id: string;
          tipo: "FALTA_JUSTIFICADA" | "VACACIONES" | "PERMISO" | "INCAPACIDAD";
          fecha_inicio: string;
          fecha_fin: string;
          motivo: string;
          estado?: "PENDIENTE" | "APROBADA" | "RECHAZADA";
          respuesta_administrador?: string | null;
          perfil_revisor_id?: string | null;
          fecha_creacion?: string;
          fecha_resolucion?: string | null;
          extemporanea?: boolean;
          dias_solicitados_efectivos?: number;
          documento_path?: string | null;
          documento_nombre_original?: string | null;
          documento_hash_sha256?: string | null;
          documento_tamano_bytes?: number | null;
          documento_mime?: string | null;
          documento_estado?: "SIN_DOCUMENTO" | "PENDIENTE_REVISION" | "ACEPTADO" | "RECHAZADO";
          documento_revisado_por?: string | null;
          documento_revisado_en?: string | null;
          documento_comentario?: string | null;
          consentimiento_salud_aceptado?: boolean;
          consentimiento_salud_fecha?: string | null;
        };
        Update: {
          id?: string;
          empleado_id?: string;
          tipo?: "FALTA_JUSTIFICADA" | "VACACIONES" | "PERMISO" | "INCAPACIDAD";
          fecha_inicio?: string;
          fecha_fin?: string;
          motivo?: string;
          estado?: "PENDIENTE" | "APROBADA" | "RECHAZADA";
          respuesta_administrador?: string | null;
          perfil_revisor_id?: string | null;
          fecha_creacion?: string;
          fecha_resolucion?: string | null;
          extemporanea?: boolean;
          dias_solicitados_efectivos?: number;
          documento_path?: string | null;
          documento_nombre_original?: string | null;
          documento_hash_sha256?: string | null;
          documento_tamano_bytes?: number | null;
          documento_mime?: string | null;
          documento_estado?: "SIN_DOCUMENTO" | "PENDIENTE_REVISION" | "ACEPTADO" | "RECHAZADO";
          documento_revisado_por?: string | null;
          documento_revisado_en?: string | null;
          documento_comentario?: string | null;
          consentimiento_salud_aceptado?: boolean;
          consentimiento_salud_fecha?: string | null;
        };
        Relationships: [];
      };
      ubicaciones_extraordinarias: {
        Row: {
          id: string;
          empleado_id: string;
          motivo: string;
          nombre_lugar: string;
          direccion: string | null;
          latitud: number;
          longitud: number;
          radio_tolerancia_metros: number;
          fecha_inicio: string;
          fecha_fin: string;
          activo: boolean;
          creado_por: string | null;
          fecha_creacion: string;
        };
        Insert: {
          id?: string;
          empleado_id: string;
          motivo: string;
          nombre_lugar: string;
          direccion?: string | null;
          latitud: number;
          longitud: number;
          radio_tolerancia_metros?: number;
          fecha_inicio?: string;
          fecha_fin: string;
          activo?: boolean;
          creado_por?: string | null;
          fecha_creacion?: string;
        };
        Update: {
          id?: string;
          empleado_id?: string;
          motivo?: string;
          nombre_lugar?: string;
          direccion?: string | null;
          latitud?: number;
          longitud?: number;
          radio_tolerancia_metros?: number;
          fecha_inicio?: string;
          fecha_fin?: string;
          activo?: boolean;
          creado_por?: string | null;
          fecha_creacion?: string;
        };
        Relationships: [];
      };
      intentos_acceso_pin: {
        Row: {
          id: string;
          identificador: string;
          ip_origen: string;
          exitoso: boolean;
          fecha_intento: string;
        };
        Insert: {
          id?: string;
          identificador: string;
          ip_origen?: string;
          exitoso?: boolean;
          fecha_intento?: string;
        };
        Update: {
          id?: string;
          identificador?: string;
          ip_origen?: string;
          exitoso?: boolean;
          fecha_intento?: string;
        };
        Relationships: [];
      };
      politicas_vacaciones: {
        Row: {
          id: string;
          anio_servicio_desde: number;
          anio_servicio_hasta: number;
          dias_vacaciones: number;
          vigente_desde: string;
          vigente_hasta: string | null;
          activo: boolean;
        };
        Insert: {
          id?: string;
          anio_servicio_desde: number;
          anio_servicio_hasta: number;
          dias_vacaciones: number;
          vigente_desde?: string;
          vigente_hasta?: string | null;
          activo?: boolean;
        };
        Update: {
          id?: string;
          anio_servicio_desde?: number;
          anio_servicio_hasta?: number;
          dias_vacaciones?: number;
          vigente_desde?: string;
          vigente_hasta?: string | null;
          activo?: boolean;
        };
        Relationships: [];
      };
      dias_festivos_oficiales: {
        Row: {
          id: string;
          fecha: string;
          descripcion: string;
          irrenunciable: boolean;
        };
        Insert: {
          id?: string;
          fecha: string;
          descripcion: string;
          irrenunciable?: boolean;
        };
        Update: {
          id?: string;
          fecha?: string;
          descripcion?: string;
          irrenunciable?: boolean;
        };
        Relationships: [];
      };
      ajustes_vacaciones: {
        Row: {
          id: string;
          empleado_id: string;
          tipo: "CARGA_HISTORICA" | "AJUSTE_POSITIVO" | "AJUSTE_NEGATIVO";
          dias: number;
          motivo: string;
          autor_perfil_id: string | null;
          fecha_creacion: string;
        };
        Insert: {
          id?: string;
          empleado_id: string;
          tipo: "CARGA_HISTORICA" | "AJUSTE_POSITIVO" | "AJUSTE_NEGATIVO";
          dias: number;
          motivo: string;
          autor_perfil_id?: string | null;
          fecha_creacion?: string;
        };
        Update: {
          id?: string;
          empleado_id?: string;
          tipo?: "CARGA_HISTORICA" | "AJUSTE_POSITIVO" | "AJUSTE_NEGATIVO";
          dias?: number;
          motivo?: string;
          autor_perfil_id?: string | null;
          fecha_creacion?: string;
        };
        Relationships: [];
      };
      registros_auditoria: {
        Row: {
          id: string;
          perfil_id: string | null;
          accion: string;
          tabla_afectada: string;
          registro_afectado_id: string | null;
          valores_previos: Json | null;
          valores_nuevos: Json | null;
          direccion_ip: string | null;
          fecha_creacion: string;
        };
        Insert: {
          id?: string;
          perfil_id?: string | null;
          accion: string;
          tabla_afectada: string;
          registro_afectado_id?: string | null;
          valores_previos?: Json | null;
          valores_nuevos?: Json | null;
          direccion_ip?: string | null;
          fecha_creacion?: string;
        };
        Update: {
          id?: string;
          perfil_id?: string | null;
          accion?: string;
          tabla_afectada?: string;
          registro_afectado_id?: string | null;
          valores_previos?: Json | null;
          valores_nuevos?: Json | null;
          direccion_ip?: string | null;
          fecha_creacion?: string;
        };
        Relationships: [];
      };
      vinculaciones_biometricas: {
        Row: {
          id: string;
          empleado_id: string;
          dispositivo_id: string;
          codigo_biometrico: string;
          activo: boolean;
          fecha_vinculacion: string;
          fecha_desactivacion: string | null;
          creado_por_perfil_id: string;
          desactivado_por_perfil_id: string | null;
          motivo_baja: string | null;
          reemplazada_por_id: string | null;
          observaciones: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          empleado_id: string;
          dispositivo_id: string;
          codigo_biometrico: string;
          activo?: boolean;
          fecha_vinculacion?: string;
          fecha_desactivacion?: string | null;
          creado_por_perfil_id: string;
          desactivado_por_perfil_id?: string | null;
          motivo_baja?: string | null;
          reemplazada_por_id?: string | null;
          observaciones?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          empleado_id?: string;
          dispositivo_id?: string;
          codigo_biometrico?: string;
          activo?: boolean;
          fecha_vinculacion?: string;
          fecha_desactivacion?: string | null;
          creado_por_perfil_id?: string;
          desactivado_por_perfil_id?: string | null;
          motivo_baja?: string | null;
          reemplazada_por_id?: string | null;
          observaciones?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      eventos_biometricos_precorte_conocidos: {
        Row: {
          origen_event_uuid: string;
          clave_marcaje: string;
          numero_serie: string;
          origen_mensaje_id: number;
          motivo: string;
          fecha_creacion: string;
        };
        Insert: {
          origen_event_uuid: string;
          clave_marcaje: string;
          numero_serie: string;
          origen_mensaje_id: number;
          motivo: string;
          fecha_creacion?: string;
        };
        Update: {
          origen_event_uuid?: string;
          clave_marcaje?: string;
          numero_serie?: string;
          origen_mensaje_id?: number;
          motivo?: string;
          fecha_creacion?: string;
        };
        Relationships: [];
      };
      eventos_biometricos_crudos: {
        Row: {
          id: string;
          origen_event_uuid: string;
          origen_mensaje_id: number | null;
          origen_numero_linea: number | null;
          origen_mensaje_sha256: string | null;
          numero_serie: string;
          codigo_biometrico_recibido: string | null;
          codigo_estado_original: string | null;
          estado_interpretado: EstadoInterpretadoEventoBiometrico;
          fecha_hora_dispositivo: string | null;
          fecha_hora_utc: string | null;
          zona_horaria_referencia: string;
          recibido_en_receptor_utc: string;
          recibido_en_nolan_utc: string;
          clave_marcaje: string | null;
          linea_original: string;
          payload_original: Json;
          es_duplicado_probable: boolean;
          duplicado_de_evento_id: string | null;
          fecha_creacion: string;
          dispositivo_id: string | null;
          empleado_id: string | null;
          vinculacion_biometrica_id: string | null;
          estado_procesamiento: EstadoProcesamientoEventoBiometrico;
          motivo_revision: string | null;
          procesado_en: string | null;
          revisado_por_perfil_id: string | null;
          asistencia_id: string | null;
        };
        Insert: {
          id?: string;
          origen_event_uuid: string;
          origen_mensaje_id?: number | null;
          origen_numero_linea?: number | null;
          origen_mensaje_sha256?: string | null;
          numero_serie: string;
          codigo_biometrico_recibido?: string | null;
          codigo_estado_original?: string | null;
          estado_interpretado: EstadoInterpretadoEventoBiometrico;
          fecha_hora_dispositivo?: string | null;
          fecha_hora_utc?: string | null;
          zona_horaria_referencia?: string;
          recibido_en_receptor_utc: string;
          recibido_en_nolan_utc?: string;
          clave_marcaje?: string | null;
          linea_original: string;
          payload_original: Json;
          es_duplicado_probable?: boolean;
          duplicado_de_evento_id?: string | null;
          fecha_creacion?: string;
          dispositivo_id?: string | null;
          empleado_id?: string | null;
          vinculacion_biometrica_id?: string | null;
          estado_procesamiento?: EstadoProcesamientoEventoBiometrico;
          motivo_revision?: string | null;
          procesado_en?: string | null;
          revisado_por_perfil_id?: string | null;
          asistencia_id?: string | null;
        };
        Update: {
          id?: string;
          origen_event_uuid?: string;
          origen_mensaje_id?: number | null;
          origen_numero_linea?: number | null;
          origen_mensaje_sha256?: string | null;
          numero_serie?: string;
          codigo_biometrico_recibido?: string | null;
          codigo_estado_original?: string | null;
          estado_interpretado?: EstadoInterpretadoEventoBiometrico;
          fecha_hora_dispositivo?: string | null;
          fecha_hora_utc?: string | null;
          zona_horaria_referencia?: string;
          recibido_en_receptor_utc?: string;
          recibido_en_nolan_utc?: string;
          clave_marcaje?: string | null;
          linea_original?: string;
          payload_original?: Json;
          es_duplicado_probable?: boolean;
          duplicado_de_evento_id?: string | null;
          fecha_creacion?: string;
          dispositivo_id?: string | null;
          empleado_id?: string | null;
          vinculacion_biometrica_id?: string | null;
          estado_procesamiento?: EstadoProcesamientoEventoBiometrico;
          motivo_revision?: string | null;
          procesado_en?: string | null;
          revisado_por_perfil_id?: string | null;
          asistencia_id?: string | null;
        };
        Relationships: [];
      };
      horarios_empleados: {
        Row: {
          id: string;
          empleado_id: string;
          nombre: string;
          hora_entrada: string;
          hora_salida: string;
          hora_inicio_comida: string | null;
          hora_regreso_comida: string | null;
          dias_laborales: number[];
          dias_descanso: number[];
          dias_segundo_horario: number[];
          hora_entrada_segundo_horario: string | null;
          hora_salida_segundo_horario: string | null;
          tolerancia_segundo_horario_minutos: number | null;
          tolerancia_entrada_minutos: number;
          duracion_jornada_minutos: number;
          minutos_minimos_horas_extra: number;
          fecha_inicio_vigencia: string;
          fecha_fin_vigencia: string | null;
          activo: boolean;
          observaciones: string | null;
          creado_por_perfil_id: string;
          actualizado_por_perfil_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          empleado_id: string;
          nombre?: string;
          hora_entrada: string;
          hora_salida: string;
          hora_inicio_comida?: string | null;
          hora_regreso_comida?: string | null;
          dias_laborales: number[];
          dias_descanso: number[];
          dias_segundo_horario?: number[];
          hora_entrada_segundo_horario?: string | null;
          hora_salida_segundo_horario?: string | null;
          tolerancia_segundo_horario_minutos?: number | null;
          tolerancia_entrada_minutos?: number;
          duracion_jornada_minutos?: number;
          minutos_minimos_horas_extra?: number;
          fecha_inicio_vigencia: string;
          fecha_fin_vigencia?: string | null;
          activo?: boolean;
          observaciones?: string | null;
          creado_por_perfil_id: string;
          actualizado_por_perfil_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          empleado_id?: string;
          nombre?: string;
          hora_entrada?: string;
          hora_salida?: string;
          hora_inicio_comida?: string | null;
          hora_regreso_comida?: string | null;
          dias_laborales?: number[];
          dias_descanso?: number[];
          dias_segundo_horario?: number[];
          hora_entrada_segundo_horario?: string | null;
          hora_salida_segundo_horario?: string | null;
          tolerancia_segundo_horario_minutos?: number | null;
          tolerancia_entrada_minutos?: number;
          duracion_jornada_minutos?: number;
          minutos_minimos_horas_extra?: number;
          fecha_inicio_vigencia?: string;
          fecha_fin_vigencia?: string | null;
          activo?: boolean;
          observaciones?: string | null;
          creado_por_perfil_id?: string;
          actualizado_por_perfil_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      es_administrador: {
        Args: Record<PropertyKey, never>;
        Returns: boolean;
      };
      dias_habiles_vacaciones: {
        Args: {
          fecha_inicio: string;
          fecha_fin: string;
        };
        Returns: number;
      };
      ingestar_evento_biometrico_crudo: {
        Args: {
          p_origen_event_uuid: string;
          p_numero_serie: string;
          p_codigo_biometrico_recibido: string | null;
          p_codigo_estado_original: string | null;
          p_estado_interpretado: string;
          p_fecha_hora_dispositivo: string | null;
          p_fecha_hora_utc: string | null;
          p_zona_horaria_referencia: string;
          p_recibido_en_receptor_utc: string;
          p_clave_marcaje: string | null;
          p_linea_original: string;
          p_payload_original: Json;
          p_origen_mensaje_id?: number | null;
          p_origen_numero_linea?: number | null;
          p_origen_mensaje_sha256?: string | null;
        };
        Returns: {
          evento_id: string;
          estado_procesamiento: EstadoProcesamientoEventoBiometrico;
          asistencia_id: string | null;
          fue_reintento: boolean;
        }[];
      };
      proyectar_evento_biometrico: {
        Args: {
          p_evento_id: string;
          p_permitir_reproceso_config?: boolean;
        };
        Returns: {
          resultado: ResultadoProyeccionBiometrica;
          estado_procesamiento: EstadoProcesamientoEventoBiometrico;
          asistencia_id: string | null;
          motivo: string | null;
        }[];
      };
      resolver_evento_biometrico_admin: {
        Args: {
          p_evento_id: string;
          p_perfil_admin_id: string;
          p_accion: AccionResolucionEventoBiometrico;
          p_motivo: string;
          p_empleado_override_id?: string | null;
          p_tipo_evento_override?: TipoEventoOverrideBiometrico | null;
          p_direccion_ip?: string | null;
        };
        Returns: {
          resultado: string;
          estado_procesamiento: EstadoProcesamientoEventoBiometrico;
          asistencia_id: string | null;
        }[];
      };
      reemplazar_vinculacion_biometrica: {
        Args: {
          p_vinculacion_id: string;
          p_perfil_admin_id: string;
          p_motivo_baja: string;
          p_nuevo_codigo_biometrico: string;
          p_nuevo_empleado_id?: string | null;
          p_nuevo_dispositivo_id?: string | null;
          p_observaciones?: string | null;
        };
        Returns: {
          vinculacion_anterior_id: string;
          nueva_vinculacion_id: string;
        }[];
      };
      registrar_salida_manual_jornada: {
        Args: {
          p_empleado_id: string;
          p_fecha_merida: string;
          p_perfil_admin_id: string;
          p_motivo?: string;
        };
        Returns: {
          asistencia_id: string;
          fecha_hora: string;
          ya_existia_salida: boolean;
        }[];
      };
    };
    Enums: Record<string, never>;
  };
}
