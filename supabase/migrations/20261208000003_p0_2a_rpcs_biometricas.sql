-- =============================================================================
-- PROYECTO: NOLAN by WYLEN
-- MIGRACIÓN: 20261208000003_p0_2a_rpcs_biometricas.sql
-- ALCANCE: P0-2A (3/3) — RPCs SECURITY DEFINER (SET search_path = pg_catalog, pg_temp),
--          validación estricta de IP sin CIDR (strpos) y verificación de los 6 campos
--          tras ON CONFLICT (hash_evento) en ambas RPCs de proyección.
-- =============================================================================

BEGIN;

DO $$
BEGIN
    IF pg_catalog.to_regprocedure('pg_catalog.sha256(bytea)') IS NULL THEN
        RAISE EXCEPTION 'pg_catalog.sha256(bytea) no disponible; sustituir por <esquema_pgcrypto>.digest(bytea, text) tras verificar pg_extension';
    END IF;
END;
$$;

-- =============================================================================
-- 1. RPC: public.ingestar_evento_biometrico_crudo (T1: Ingesta idempotente)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.ingestar_evento_biometrico_crudo(
    p_origen_event_uuid UUID,
    p_numero_serie VARCHAR,
    p_codigo_biometrico_recibido VARCHAR,
    p_codigo_estado_original VARCHAR,
    p_estado_interpretado VARCHAR,
    p_fecha_hora_dispositivo VARCHAR,
    p_fecha_hora_utc TIMESTAMPTZ,
    p_zona_horaria_referencia VARCHAR,
    p_recibido_en_receptor_utc TIMESTAMPTZ,
    p_clave_marcaje VARCHAR,
    p_linea_original TEXT,
    p_payload_original JSONB,
    p_origen_mensaje_id BIGINT DEFAULT NULL,
    p_origen_numero_linea INTEGER DEFAULT NULL,
    p_origen_mensaje_sha256 VARCHAR DEFAULT NULL
)
RETURNS TABLE (
    evento_id UUID,
    estado_procesamiento VARCHAR,
    asistencia_id UUID,
    fue_reintento BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_existing RECORD;
    v_evento_id UUID;
    v_dispositivo_id UUID;
    v_empleado_id UUID;
    v_prev_dup_id UUID;
BEGIN
    IF p_origen_event_uuid IS NULL THEN
        RAISE EXCEPTION 'ORIGEN_EVENT_UUID_OBLIGATORIO';
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(p_origen_event_uuid::text, 0)
    );

    SELECT e.id, e.estado_procesamiento, e.asistencia_id
      INTO v_existing
      FROM public.eventos_biometricos_crudos AS e
     WHERE e.origen_event_uuid = p_origen_event_uuid;

    IF FOUND THEN
        RETURN QUERY SELECT v_existing.id, v_existing.estado_procesamiento, v_existing.asistencia_id, true;
        RETURN;
    END IF;

    SELECT d.id
      INTO v_dispositivo_id
      FROM public.dispositivos AS d
     WHERE d.identificador_serie = p_numero_serie;

    IF p_codigo_biometrico_recibido IS NOT NULL THEN
        SELECT emp.id
          INTO v_empleado_id
          FROM public.empleados AS emp
         WHERE emp.codigo_biometrico = p_codigo_biometrico_recibido;
    END IF;

    IF p_clave_marcaje IS NOT NULL THEN
        SELECT e2.id
          INTO v_prev_dup_id
          FROM public.eventos_biometricos_crudos AS e2
         WHERE e2.clave_marcaje = p_clave_marcaje
         ORDER BY e2.recibido_en_receptor_utc ASC, e2.fecha_creacion ASC
         LIMIT 1;
    END IF;

    INSERT INTO public.eventos_biometricos_crudos (
        origen_event_uuid, origen_mensaje_id, origen_numero_linea, origen_mensaje_sha256,
        dispositivo_id, numero_serie, codigo_biometrico_recibido, empleado_id,
        codigo_estado_original, estado_interpretado, fecha_hora_dispositivo, fecha_hora_utc,
        zona_horaria_referencia, recibido_en_receptor_utc, clave_marcaje,
        linea_original, payload_original,
        es_duplicado_probable, duplicado_de_evento_id, estado_procesamiento
    )
    VALUES (
        p_origen_event_uuid, p_origen_mensaje_id, p_origen_numero_linea, p_origen_mensaje_sha256,
        v_dispositivo_id, p_numero_serie, p_codigo_biometrico_recibido, v_empleado_id,
        p_codigo_estado_original, p_estado_interpretado, p_fecha_hora_dispositivo, p_fecha_hora_utc,
        COALESCE(NULLIF(pg_catalog.btrim(p_zona_horaria_referencia), ''), 'America/Merida'),
        p_recibido_en_receptor_utc, p_clave_marcaje,
        p_linea_original, COALESCE(p_payload_original, '{}'::jsonb),
        (v_prev_dup_id IS NOT NULL), v_prev_dup_id, 'RECIBIDO'
    )
    RETURNING id INTO v_evento_id;

    IF v_dispositivo_id IS NOT NULL THEN
        UPDATE public.dispositivos
           SET ultimo_contacto = pg_catalog.now()
         WHERE id = v_dispositivo_id;
    END IF;

    RETURN QUERY SELECT v_evento_id, 'RECIBIDO'::VARCHAR, NULL::UUID, false;
END;
$$;

REVOKE ALL ON FUNCTION public.ingestar_evento_biometrico_crudo(
    UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, TIMESTAMPTZ, VARCHAR,
    TIMESTAMPTZ, VARCHAR, TEXT, JSONB, BIGINT, INTEGER, VARCHAR
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.ingestar_evento_biometrico_crudo(
    UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, TIMESTAMPTZ, VARCHAR,
    TIMESTAMPTZ, VARCHAR, TEXT, JSONB, BIGINT, INTEGER, VARCHAR
) TO service_role;

-- =============================================================================
-- 2. RPC: public.proyectar_evento_biometrico (T2: Proyección atómica)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.proyectar_evento_biometrico(
    p_evento_id UUID,
    p_permitir_reproceso_config BOOLEAN DEFAULT false
)
RETURNS TABLE (
    resultado VARCHAR,
    estado_procesamiento VARCHAR,
    asistencia_id UUID,
    motivo TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_ev public.eventos_biometricos_crudos%ROWTYPE;
    v_disp public.dispositivos%ROWTYPE;
    v_disp_id UUID;
    v_emp RECORD;
    v_precorte_motivo TEXT;
    v_delta_seg BIGINT;
    v_hash VARCHAR(64);
    v_asistencia_id UUID;
    v_asist_existente RECORD;
BEGIN
    SELECT *
      INTO v_ev
      FROM public.eventos_biometricos_crudos AS e
     WHERE e.id = p_evento_id
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'EVENTO_NO_ENCONTRADO: %', p_evento_id;
    END IF;

    IF v_ev.estado_procesamiento = 'PROYECTADO' AND v_ev.asistencia_id IS NOT NULL THEN
        RETURN QUERY SELECT 'ALREADY_PROJECTED'::VARCHAR, v_ev.estado_procesamiento, v_ev.asistencia_id, v_ev.motivo_revision;
        RETURN;
    END IF;

    IF v_ev.estado_procesamiento IN ('PRUEBA_PRECORTE', 'DESCARTADO_DUPLICADO', 'RECHAZADO', 'PENDIENTE_REVISION') THEN
        RETURN QUERY SELECT 'NO_OP_STATE'::VARCHAR, v_ev.estado_procesamiento, v_ev.asistencia_id, v_ev.motivo_revision;
        RETURN;
    END IF;

    IF v_ev.estado_procesamiento = 'PENDIENTE_CONFIGURACION' AND NOT COALESCE(p_permitir_reproceso_config, false) THEN
        RETURN QUERY SELECT 'NO_OP_STATE'::VARCHAR, v_ev.estado_procesamiento, v_ev.asistencia_id, v_ev.motivo_revision;
        RETURN;
    END IF;

    -- 1. Cuarentena explícita de los 11 eventos históricos de prueba
    SELECT p.motivo
      INTO v_precorte_motivo
      FROM public.eventos_biometricos_precorte_conocidos AS p
     WHERE p.origen_event_uuid = v_ev.origen_event_uuid
        OR (v_ev.clave_marcaje IS NOT NULL AND p.clave_marcaje = v_ev.clave_marcaje)
     LIMIT 1;

    IF FOUND THEN
        UPDATE public.eventos_biometricos_crudos
           SET estado_procesamiento = 'PRUEBA_PRECORTE',
               motivo_revision = CASE
                   WHEN EXISTS (
                       SELECT 1 FROM public.eventos_biometricos_precorte_conocidos AS p2
                        WHERE p2.origen_event_uuid = v_ev.origen_event_uuid
                   ) THEN 'EVENTO_PRUEBA_HISTORICA_UUID: ' || v_precorte_motivo
                   ELSE 'RETRANSMISION_PRUEBA_HISTORICA_CLAVE_MARCAJE: ' || v_precorte_motivo
               END,
               procesado_en = pg_catalog.now()
         WHERE id = v_ev.id;

        RETURN QUERY SELECT 'PRUEBA_PRECORTE'::VARCHAR, 'PRUEBA_PRECORTE'::VARCHAR, NULL::UUID, v_precorte_motivo;
        RETURN;
    END IF;

    -- 2. Resolver dispositivo
    v_disp_id := v_ev.dispositivo_id;
    IF v_disp_id IS NULL THEN
        SELECT d.id
          INTO v_disp_id
          FROM public.dispositivos AS d
         WHERE d.identificador_serie = v_ev.numero_serie;
    END IF;

    IF v_disp_id IS NULL THEN
        UPDATE public.eventos_biometricos_crudos
           SET estado_procesamiento = 'PENDIENTE_CONFIGURACION',
               motivo_revision = 'DISPOSITIVO_NO_REGISTRADO',
               procesado_en = pg_catalog.now()
         WHERE id = v_ev.id;

        RETURN QUERY SELECT 'PENDIENTE_CONFIGURACION'::VARCHAR, 'PENDIENTE_CONFIGURACION'::VARCHAR, NULL::UUID, 'DISPOSITIVO_NO_REGISTRADO'::TEXT;
        RETURN;
    END IF;

    SELECT *
      INTO v_disp
      FROM public.dispositivos AS d
     WHERE d.id = v_disp_id;

    IF NOT FOUND OR NOT v_disp.activo THEN
        UPDATE public.eventos_biometricos_crudos
           SET dispositivo_id = v_disp_id,
               estado_procesamiento = 'PENDIENTE_REVISION',
               motivo_revision = 'DISPOSITIVO_INACTIVO',
               procesado_en = pg_catalog.now()
         WHERE id = v_ev.id;

        RETURN QUERY SELECT 'PENDIENTE_REVISION'::VARCHAR, 'PENDIENTE_REVISION'::VARCHAR, NULL::UUID, 'DISPOSITIVO_INACTIVO'::TEXT;
        RETURN;
    END IF;

    -- 3. Corte operativo real del dispositivo
    IF v_disp.fecha_inicio_operacion_utc IS NULL OR v_ev.recibido_en_receptor_utc < v_disp.fecha_inicio_operacion_utc THEN
        UPDATE public.eventos_biometricos_crudos
           SET dispositivo_id = v_disp.id,
               estado_procesamiento = 'PRUEBA_PRECORTE',
               motivo_revision = CASE
                   WHEN v_disp.fecha_inicio_operacion_utc IS NULL THEN 'DISPOSITIVO_EN_MODO_SOLO_LEDGER'
                   ELSE 'EVENTO_ANTERIOR_A_INICIO_OPERACION'
               END,
               procesado_en = pg_catalog.now()
         WHERE id = v_ev.id;

        RETURN QUERY SELECT 'PRUEBA_PRECORTE'::VARCHAR, 'PRUEBA_PRECORTE'::VARCHAR, NULL::UUID, 'EVENTO_PRECORTE'::TEXT;
        RETURN;
    END IF;

    -- 4. Tolerancias configurables obligatorias
    IF v_disp.tolerancia_adelanto_segundos IS NULL OR v_disp.tolerancia_atraso_segundos IS NULL THEN
        UPDATE public.eventos_biometricos_crudos
           SET dispositivo_id = v_disp.id,
               estado_procesamiento = 'PENDIENTE_CONFIGURACION',
               motivo_revision = 'TOLERANCIA_RELOJ_NO_CALIBRADA',
               procesado_en = pg_catalog.now()
         WHERE id = v_ev.id;

        RETURN QUERY SELECT 'PENDIENTE_CONFIGURACION'::VARCHAR, 'PENDIENTE_CONFIGURACION'::VARCHAR, NULL::UUID, 'TOLERANCIA_RELOJ_NO_CALIBRADA'::TEXT;
        RETURN;
    END IF;

    -- 5. Anomalías humanas
    IF v_ev.estado_interpretado = 'ERROR_PARSEO' OR v_ev.fecha_hora_utc IS NULL THEN
        UPDATE public.eventos_biometricos_crudos
           SET dispositivo_id = v_disp.id,
               estado_procesamiento = 'PENDIENTE_REVISION',
               motivo_revision = 'ERROR_PARSEO_ATTLOG',
               procesado_en = pg_catalog.now()
         WHERE id = v_ev.id;

        RETURN QUERY SELECT 'PENDIENTE_REVISION'::VARCHAR, 'PENDIENTE_REVISION'::VARCHAR, NULL::UUID, 'ERROR_PARSEO_ATTLOG'::TEXT;
        RETURN;
    END IF;

    IF v_ev.estado_interpretado = 'ESTADO_DESCONOCIDO' THEN
        UPDATE public.eventos_biometricos_crudos
           SET dispositivo_id = v_disp.id,
               estado_procesamiento = 'PENDIENTE_REVISION',
               motivo_revision = 'ESTADO_DESCONOCIDO_CODIGO_' || COALESCE(v_ev.codigo_estado_original, 'NULL'),
               procesado_en = pg_catalog.now()
         WHERE id = v_ev.id;

        RETURN QUERY SELECT 'PENDIENTE_REVISION'::VARCHAR, 'PENDIENTE_REVISION'::VARCHAR, NULL::UUID, 'ESTADO_DESCONOCIDO'::TEXT;
        RETURN;
    END IF;

    IF v_ev.es_duplicado_probable THEN
        UPDATE public.eventos_biometricos_crudos
           SET dispositivo_id = v_disp.id,
               estado_procesamiento = 'PENDIENTE_REVISION',
               motivo_revision = 'POSIBLE_DUPLICADO_CLAVE_MARCAJE',
               procesado_en = pg_catalog.now()
         WHERE id = v_ev.id;

        RETURN QUERY SELECT 'PENDIENTE_REVISION'::VARCHAR, 'PENDIENTE_REVISION'::VARCHAR, NULL::UUID, 'POSIBLE_DUPLICADO_CLAVE_MARCAJE'::TEXT;
        RETURN;
    END IF;

    -- 6A. Techo absoluto de fecha futura contra servidor PostgreSQL
    IF v_ev.fecha_hora_utc > pg_catalog.now() + pg_catalog.make_interval(secs => 300) THEN
        UPDATE public.eventos_biometricos_crudos
           SET dispositivo_id = v_disp.id,
               estado_procesamiento = 'PENDIENTE_REVISION',
               motivo_revision = 'FECHA_FUTURA_SERVIDOR: ' || v_ev.fecha_hora_utc::text || ' > now() + 5m',
               procesado_en = pg_catalog.now()
         WHERE id = v_ev.id;

        RETURN QUERY SELECT 'PENDIENTE_REVISION'::VARCHAR, 'PENDIENTE_REVISION'::VARCHAR, NULL::UUID, 'FECHA_FUTURA_SERVIDOR'::TEXT;
        RETURN;
    END IF;

    -- 6B. Validación asimétrica de desfase de reloj dispositivo vs receptor
    v_delta_seg := pg_catalog.round(
        EXTRACT(EPOCH FROM (v_ev.fecha_hora_utc - v_ev.recibido_en_receptor_utc))
    )::BIGINT;

    IF v_delta_seg > v_disp.tolerancia_adelanto_segundos THEN
        UPDATE public.eventos_biometricos_crudos
           SET dispositivo_id = v_disp.id,
               estado_procesamiento = 'PENDIENTE_REVISION',
               motivo_revision = 'DESFASE_RELOJ_ADELANTADO: +' || v_delta_seg || 's > +' || v_disp.tolerancia_adelanto_segundos || 's',
               procesado_en = pg_catalog.now()
         WHERE id = v_ev.id;

        RETURN QUERY SELECT 'PENDIENTE_REVISION'::VARCHAR, 'PENDIENTE_REVISION'::VARCHAR, NULL::UUID, 'DESFASE_RELOJ_ADELANTADO'::TEXT;
        RETURN;
    END IF;

    IF v_delta_seg < -v_disp.tolerancia_atraso_segundos THEN
        UPDATE public.eventos_biometricos_crudos
           SET dispositivo_id = v_disp.id,
               estado_procesamiento = 'PENDIENTE_REVISION',
               motivo_revision = 'DESFASE_RELOJ_ATRASADO: ' || v_delta_seg || 's < -' || v_disp.tolerancia_atraso_segundos || 's',
               procesado_en = pg_catalog.now()
         WHERE id = v_ev.id;

        RETURN QUERY SELECT 'PENDIENTE_REVISION'::VARCHAR, 'PENDIENTE_REVISION'::VARCHAR, NULL::UUID, 'DESFASE_RELOJ_ATRASADO'::TEXT;
        RETURN;
    END IF;

    -- 7. Identificación exacta de empleado activo
    IF v_ev.codigo_biometrico_recibido IS NULL THEN
        UPDATE public.eventos_biometricos_crudos
           SET dispositivo_id = v_disp.id,
               estado_procesamiento = 'PENDIENTE_REVISION',
               motivo_revision = 'CODIGO_BIOMETRICO_VACIO',
               procesado_en = pg_catalog.now()
         WHERE id = v_ev.id;

        RETURN QUERY SELECT 'PENDIENTE_REVISION'::VARCHAR, 'PENDIENTE_REVISION'::VARCHAR, NULL::UUID, 'CODIGO_BIOMETRICO_VACIO'::TEXT;
        RETURN;
    END IF;

    SELECT emp.id, emp.activo
      INTO v_emp
      FROM public.empleados AS emp
     WHERE emp.codigo_biometrico = v_ev.codigo_biometrico_recibido;

    IF NOT FOUND THEN
        UPDATE public.eventos_biometricos_crudos
           SET dispositivo_id = v_disp.id,
               estado_procesamiento = 'PENDIENTE_REVISION',
               motivo_revision = 'CODIGO_BIOMETRICO_NO_ENCONTRADO: ' || v_ev.codigo_biometrico_recibido,
               procesado_en = pg_catalog.now()
         WHERE id = v_ev.id;

        RETURN QUERY SELECT 'PENDIENTE_REVISION'::VARCHAR, 'PENDIENTE_REVISION'::VARCHAR, NULL::UUID, 'CODIGO_BIOMETRICO_NO_ENCONTRADO'::TEXT;
        RETURN;
    END IF;

    IF NOT v_emp.activo THEN
        UPDATE public.eventos_biometricos_crudos
           SET dispositivo_id = v_disp.id,
               empleado_id = v_emp.id,
               estado_procesamiento = 'PENDIENTE_REVISION',
               motivo_revision = 'EMPLEADO_INACTIVO',
               procesado_en = pg_catalog.now()
         WHERE id = v_ev.id;

        RETURN QUERY SELECT 'PENDIENTE_REVISION'::VARCHAR, 'PENDIENTE_REVISION'::VARCHAR, NULL::UUID, 'EMPLEADO_INACTIVO'::TEXT;
        RETURN;
    END IF;

    -- 8. Proyección atómica con verificación de los 6 campos ante ON CONFLICT (H3)
    v_hash := pg_catalog.encode(
        pg_catalog.sha256(
            pg_catalog.convert_to('BIOMETRICO:' || v_ev.origen_event_uuid::text, 'UTF8')
        ),
        'hex'
    );

    INSERT INTO public.asistencias (
        empleado_id, dispositivo_id, identificador_evento_dispositivo,
        hash_evento, fecha_hora, tipo_evento_original,
        metodo_registro, metadatos_origen, estado
    )
    VALUES (
        v_emp.id, v_disp.id, v_ev.origen_event_uuid::text,
        v_hash, v_ev.fecha_hora_utc, v_ev.estado_interpretado,
        'DISPOSITIVO',
        pg_catalog.jsonb_build_object(
            'origen', 'BIOMETRICO_ADMS',
            'evento_crudo_id', v_ev.id,
            'origen_event_uuid', v_ev.origen_event_uuid,
            'numero_serie', v_ev.numero_serie,
            'modelo_dispositivo', v_disp.modelo,
            'codigo_estado_original', v_ev.codigo_estado_original,
            'fecha_hora_dispositivo', v_ev.fecha_hora_dispositivo,
            'aprobado_manualmente', false
        ),
        'REGISTRADA'
    )
    ON CONFLICT (hash_evento) DO NOTHING
    RETURNING id INTO v_asistencia_id;

    IF v_asistencia_id IS NULL THEN
        SELECT a.id,
               a.empleado_id,
               a.dispositivo_id,
               a.identificador_evento_dispositivo,
               a.fecha_hora,
               a.tipo_evento_original,
               a.metodo_registro
          INTO v_asist_existente
          FROM public.asistencias AS a
         WHERE a.hash_evento = v_hash;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'CONFLICTO_HASH_SIN_REGISTRO: hash_evento=% no encontrado tras ON CONFLICT', v_hash;
        END IF;

        IF v_asist_existente.empleado_id IS DISTINCT FROM v_emp.id
            OR v_asist_existente.dispositivo_id IS DISTINCT FROM v_disp.id
            OR v_asist_existente.identificador_evento_dispositivo IS DISTINCT FROM v_ev.origen_event_uuid::text
            OR v_asist_existente.fecha_hora IS DISTINCT FROM v_ev.fecha_hora_utc
            OR v_asist_existente.tipo_evento_original IS DISTINCT FROM v_ev.estado_interpretado
            OR v_asist_existente.metodo_registro IS DISTINCT FROM 'DISPOSITIVO'
        THEN
            RAISE EXCEPTION 'INCONSISTENCIA_ASISTENCIA_EXISTENTE: asistencia_id=% (hash=%) no coincide con evento crudo id=%',
                v_asist_existente.id, v_hash, v_ev.id;
        END IF;

        v_asistencia_id := v_asist_existente.id;
    END IF;

    UPDATE public.eventos_biometricos_crudos
       SET dispositivo_id = v_disp.id,
           empleado_id = v_emp.id,
           estado_procesamiento = 'PROYECTADO',
           asistencia_id = v_asistencia_id,
           procesado_en = pg_catalog.now()
     WHERE id = v_ev.id;

    RETURN QUERY SELECT 'PROJECTED'::VARCHAR, 'PROYECTADO'::VARCHAR, v_asistencia_id, NULL::TEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.proyectar_evento_biometrico(UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.proyectar_evento_biometrico(UUID, BOOLEAN) TO service_role;

-- =============================================================================
-- 3. RPC: public.resolver_evento_biometrico_admin (Resolución humana auditada)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.resolver_evento_biometrico_admin(
    p_evento_id UUID,
    p_perfil_admin_id UUID,
    p_accion VARCHAR,
    p_motivo TEXT,
    p_empleado_override_id UUID DEFAULT NULL,
    p_tipo_evento_override VARCHAR DEFAULT NULL,
    p_direccion_ip VARCHAR DEFAULT NULL
)
RETURNS TABLE (
    resultado VARCHAR,
    estado_procesamiento VARCHAR,
    asistencia_id UUID
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_ev public.eventos_biometricos_crudos%ROWTYPE;
    v_disp public.dispositivos%ROWTYPE;
    v_admin_valido BOOLEAN;
    v_emp RECORD;
    v_emp_final UUID;
    v_tipo_final VARCHAR(20);
    v_hash VARCHAR(64);
    v_asistencia_id UUID;
    v_asist_existente RECORD;
    v_accion_auditoria VARCHAR(50);
    v_estado_nuevo VARCHAR(30);
    v_ip_raw TEXT;
    v_ip_inet pg_catalog.inet;
    v_ip_limpia VARCHAR(45);
BEGIN
    IF p_perfil_admin_id IS NULL THEN
        RAISE EXCEPTION 'PERMISO_DENEGADO: p_perfil_admin_id es obligatorio';
    END IF;

    SELECT EXISTS (
        SELECT 1
          FROM public.perfiles AS pf
         WHERE pf.id = p_perfil_admin_id
           AND pf.rol = 'ADMINISTRADOR'
           AND pf.activo = true
    ) INTO v_admin_valido;

    IF NOT v_admin_valido THEN
        RAISE EXCEPTION 'PERMISO_DENEGADO: el perfil no corresponde a un ADMINISTRADOR activo';
    END IF;

    IF p_motivo IS NULL OR pg_catalog.length(pg_catalog.btrim(p_motivo)) < 5 THEN
        RAISE EXCEPTION 'MOTIVO_OBLIGATORIO: el motivo debe tener al menos 5 caracteres';
    END IF;

    IF p_accion IS NULL OR p_accion NOT IN ('APROBAR_PROYECCION', 'DESCARTAR_DUPLICADO', 'RECHAZAR') THEN
        RAISE EXCEPTION 'ACCION_INVALIDA: %', COALESCE(p_accion, 'NULL');
    END IF;

    -- H2: Validación estricta de IP de host sin prefijo CIDR (strpos)
    IF p_direccion_ip IS NOT NULL AND pg_catalog.btrim(p_direccion_ip) <> '' THEN
        v_ip_raw := pg_catalog.btrim(p_direccion_ip);
        IF pg_catalog.strpos(v_ip_raw, '/') > 0 THEN
            RAISE EXCEPTION 'DIRECCION_IP_INVALIDA: no se permiten prefijos CIDR (%)', p_direccion_ip;
        END IF;

        BEGIN
            v_ip_inet := v_ip_raw::pg_catalog.inet;
        EXCEPTION WHEN invalid_text_representation THEN
            RAISE EXCEPTION 'DIRECCION_IP_INVALIDA: %', p_direccion_ip;
        END;

        IF (pg_catalog.family(v_ip_inet) = 4 AND pg_catalog.masklen(v_ip_inet) <> 32)
            OR (pg_catalog.family(v_ip_inet) = 6 AND pg_catalog.masklen(v_ip_inet) <> 128)
        THEN
            RAISE EXCEPTION 'DIRECCION_IP_INVALIDA: debe ser una dirección de host única (%)', p_direccion_ip;
        END IF;

        v_ip_limpia := pg_catalog.host(v_ip_inet)::VARCHAR(45);
    ELSE
        v_ip_limpia := NULL;
    END IF;

    SELECT *
      INTO v_ev
      FROM public.eventos_biometricos_crudos AS e
     WHERE e.id = p_evento_id
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'EVENTO_NO_ENCONTRADO: %', p_evento_id;
    END IF;

    IF v_ev.estado_procesamiento <> 'PENDIENTE_REVISION' THEN
        RAISE EXCEPTION 'ESTADO_NO_RESOLUBLE: el evento está en %', v_ev.estado_procesamiento;
    END IF;

    IF p_accion = 'APROBAR_PROYECCION' THEN
        IF EXISTS (
            SELECT 1
              FROM public.eventos_biometricos_precorte_conocidos AS pc
             WHERE pc.origen_event_uuid = v_ev.origen_event_uuid
                OR (v_ev.clave_marcaje IS NOT NULL AND pc.clave_marcaje = v_ev.clave_marcaje)
        ) THEN
            RAISE EXCEPTION 'PRECORTE_NO_PROYECTABLE: evento pertenece al catálogo histórico de pruebas';
        END IF;

        IF v_ev.dispositivo_id IS NULL THEN
            RAISE EXCEPTION 'DISPOSITIVO_NO_ASOCIADO_NO_PROYECTABLE: el evento no tiene dispositivo registrado';
        END IF;

        SELECT *
          INTO v_disp
          FROM public.dispositivos AS d
         WHERE d.id = v_ev.dispositivo_id;

        IF NOT FOUND OR NOT v_disp.activo THEN
            RAISE EXCEPTION 'DISPOSITIVO_INACTIVO_NO_PROYECTABLE: el dispositivo asociado está inactivo o no existe';
        END IF;

        IF v_disp.fecha_inicio_operacion_utc IS NULL THEN
            RAISE EXCEPTION 'DISPOSITIVO_SIN_INICIO_OPERACION: el dispositivo permanece en modo solo-ledger';
        END IF;

        IF v_ev.recibido_en_receptor_utc < v_disp.fecha_inicio_operacion_utc THEN
            RAISE EXCEPTION 'EVENTO_PRECORTE_NO_PROYECTABLE: recibido antes de fecha_inicio_operacion_utc';
        END IF;

        v_emp_final := COALESCE(p_empleado_override_id, v_ev.empleado_id);
        IF v_emp_final IS NULL THEN
            RAISE EXCEPTION 'EMPLEADO_REQUERIDO: debe especificarse un empleado para proyectar';
        END IF;

        SELECT emp.id, emp.activo
          INTO v_emp
          FROM public.empleados AS emp
         WHERE emp.id = v_emp_final;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'EMPLEADO_NO_ENCONTRADO: %', v_emp_final;
        END IF;

        IF NOT v_emp.activo THEN
            RAISE EXCEPTION 'EMPLEADO_INACTIVO_NO_PROYECTABLE: %', v_emp_final;
        END IF;

        v_tipo_final := COALESCE(p_tipo_evento_override, v_ev.estado_interpretado);
        IF v_tipo_final IS NULL OR v_tipo_final NOT IN ('ENTRADA', 'SALIDA', 'INICIO_DESCANSO', 'FIN_DESCANSO') THEN
            RAISE EXCEPTION 'TIPO_EVENTO_INVALIDO: %', COALESCE(v_tipo_final, 'NULL');
        END IF;

        IF v_ev.fecha_hora_utc IS NULL THEN
            RAISE EXCEPTION 'FECHA_UTC_REQUERIDA: el evento no tiene fecha_hora_utc válida';
        END IF;

        IF v_ev.fecha_hora_utc > pg_catalog.now() + pg_catalog.make_interval(secs => 300) THEN
            RAISE EXCEPTION 'FECHA_FUTURA_NO_PROYECTABLE: fecha_hora_utc (%) excede now() + 5m', v_ev.fecha_hora_utc;
        END IF;

        -- H3: Proyección atómica con verificación de los 6 campos ante ON CONFLICT
        v_hash := pg_catalog.encode(
            pg_catalog.sha256(
                pg_catalog.convert_to('BIOMETRICO:' || v_ev.origen_event_uuid::text, 'UTF8')
            ),
            'hex'
        );

        INSERT INTO public.asistencias (
            empleado_id, dispositivo_id, identificador_evento_dispositivo,
            hash_evento, fecha_hora, tipo_evento_original,
            metodo_registro, metadatos_origen, estado
        )
        VALUES (
            v_emp.id, v_disp.id, v_ev.origen_event_uuid::text,
            v_hash, v_ev.fecha_hora_utc, v_tipo_final,
            'DISPOSITIVO',
            pg_catalog.jsonb_build_object(
                'origen', 'BIOMETRICO_ADMS',
                'evento_crudo_id', v_ev.id,
                'origen_event_uuid', v_ev.origen_event_uuid,
                'numero_serie', v_ev.numero_serie,
                'modelo_dispositivo', v_disp.modelo,
                'codigo_estado_original', v_ev.codigo_estado_original,
                'estado_interpretado_original', v_ev.estado_interpretado,
                'aprobado_manualmente', true,
                'aprobado_por_perfil_id', p_perfil_admin_id,
                'motivo_resolucion', pg_catalog.btrim(p_motivo)
            ),
            'REGISTRADA'
        )
        ON CONFLICT (hash_evento) DO NOTHING
        RETURNING id INTO v_asistencia_id;

        IF v_asistencia_id IS NULL THEN
            SELECT a.id,
                   a.empleado_id,
                   a.dispositivo_id,
                   a.identificador_evento_dispositivo,
                   a.fecha_hora,
                   a.tipo_evento_original,
                   a.metodo_registro
              INTO v_asist_existente
              FROM public.asistencias AS a
             WHERE a.hash_evento = v_hash;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'CONFLICTO_HASH_SIN_REGISTRO: hash_evento=% no encontrado tras ON CONFLICT', v_hash;
            END IF;

            IF v_asist_existente.empleado_id IS DISTINCT FROM v_emp.id
                OR v_asist_existente.dispositivo_id IS DISTINCT FROM v_disp.id
                OR v_asist_existente.identificador_evento_dispositivo IS DISTINCT FROM v_ev.origen_event_uuid::text
                OR v_asist_existente.fecha_hora IS DISTINCT FROM v_ev.fecha_hora_utc
                OR v_asist_existente.tipo_evento_original IS DISTINCT FROM v_tipo_final
                OR v_asist_existente.metodo_registro IS DISTINCT FROM 'DISPOSITIVO'
            THEN
                RAISE EXCEPTION 'INCONSISTENCIA_ASISTENCIA_EXISTENTE: asistencia_id=% (hash=%) no coincide con evento crudo id=%',
                    v_asist_existente.id, v_hash, v_ev.id;
            END IF;

            v_asistencia_id := v_asist_existente.id;
        END IF;

        v_estado_nuevo := 'PROYECTADO';
        v_accion_auditoria := 'BIOMETRIA_APROBAR_PROYECCION';

        UPDATE public.eventos_biometricos_crudos
           SET empleado_id = v_emp.id,
               estado_procesamiento = v_estado_nuevo,
               asistencia_id = v_asistencia_id,
               revisado_por_perfil_id = p_perfil_admin_id,
               motivo_revision = pg_catalog.btrim(p_motivo),
               procesado_en = pg_catalog.now()
         WHERE id = v_ev.id;

    ELSIF p_accion = 'DESCARTAR_DUPLICADO' THEN
        v_asistencia_id := NULL;
        v_emp_final := v_ev.empleado_id;
        v_estado_nuevo := 'DESCARTADO_DUPLICADO';
        v_accion_auditoria := 'BIOMETRIA_DESCARTAR_DUPLICADO';

        UPDATE public.eventos_biometricos_crudos
           SET estado_procesamiento = v_estado_nuevo,
               revisado_por_perfil_id = p_perfil_admin_id,
               motivo_revision = pg_catalog.btrim(p_motivo),
               procesado_en = pg_catalog.now()
         WHERE id = v_ev.id;

    ELSIF p_accion = 'RECHAZAR' THEN
        v_asistencia_id := NULL;
        v_emp_final := v_ev.empleado_id;
        v_estado_nuevo := 'RECHAZADO';
        v_accion_auditoria := 'BIOMETRIA_RECHAZAR_EVENTO';

        UPDATE public.eventos_biometricos_crudos
           SET estado_procesamiento = v_estado_nuevo,
               revisado_por_perfil_id = p_perfil_admin_id,
               motivo_revision = pg_catalog.btrim(p_motivo),
               procesado_en = pg_catalog.now()
         WHERE id = v_ev.id;
    ELSE
        RAISE EXCEPTION 'ACCION_INVALIDA: %', COALESCE(p_accion, 'NULL');
    END IF;

    INSERT INTO public.registros_auditoria (
        perfil_id, accion, tabla_afectada, registro_afectado_id,
        valores_previos, valores_nuevos, direccion_ip
    )
    VALUES (
        p_perfil_admin_id,
        v_accion_auditoria,
        'eventos_biometricos_crudos',
        v_ev.id,
        pg_catalog.jsonb_build_object(
            'estado_procesamiento', v_ev.estado_procesamiento,
            'empleado_id', v_ev.empleado_id,
            'asistencia_id', v_ev.asistencia_id,
            'motivo_revision', v_ev.motivo_revision
        ),
        pg_catalog.jsonb_build_object(
            'estado_procesamiento', v_estado_nuevo,
            'empleado_id', v_emp_final,
            'asistencia_id', v_asistencia_id,
            'motivo_revision', pg_catalog.btrim(p_motivo)
        ),
        v_ip_limpia
    );

    RETURN QUERY SELECT v_accion_auditoria::VARCHAR, v_estado_nuevo::VARCHAR, v_asistencia_id;
END;
$$;

REVOKE ALL ON FUNCTION public.resolver_evento_biometrico_admin(
    UUID, UUID, VARCHAR, TEXT, UUID, VARCHAR, VARCHAR
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.resolver_evento_biometrico_admin(
    UUID, UUID, VARCHAR, TEXT, UUID, VARCHAR, VARCHAR
) TO service_role;

COMMIT;
