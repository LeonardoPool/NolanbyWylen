-- =============================================================================
-- PROYECTO: NOLAN by WYLEN
-- MIGRACIÓN: 20261209000001_t2_vinculaciones_y_trazabilidad.sql
-- ALCANCE: F7.3 — Separación estricta T1/T2, resolución exclusiva de identidad
--          mediante public.vinculaciones_biometricas (sin fallback a
--          empleados.codigo_biometrico), trazabilidad de vinculacion_biometrica_id,
--          debounce seguro de 60 segundos y auditoría transaccional obligatoria.
-- =============================================================================

BEGIN;

DO $$
BEGIN
    IF pg_catalog.to_regprocedure('pg_catalog.sha256(bytea)') IS NULL THEN
        RAISE EXCEPTION 'pg_catalog.sha256(bytea) no disponible en esta instancia PostgreSQL';
    END IF;
END;
$$;

-- =============================================================================
-- 1. Trazabilidad aditiva en public.eventos_biometricos_crudos
-- =============================================================================
ALTER TABLE public.eventos_biometricos_crudos
    ADD COLUMN IF NOT EXISTS vinculacion_biometrica_id UUID
        REFERENCES public.vinculaciones_biometricas(id) ON DELETE RESTRICT;

COMMENT ON COLUMN public.eventos_biometricos_crudos.vinculacion_biometrica_id IS
    'Referencia auditable a la vinculación biométrica activa utilizada por T2 para identificar al empleado';

CREATE INDEX IF NOT EXISTS idx_ebc_vinculacion
    ON public.eventos_biometricos_crudos(vinculacion_biometrica_id)
    WHERE vinculacion_biometrica_id IS NOT NULL;

ALTER TABLE public.eventos_biometricos_crudos
    DROP CONSTRAINT IF EXISTS chk_ebc_proyectado_origen_identidad;

ALTER TABLE public.eventos_biometricos_crudos
    ADD CONSTRAINT chk_ebc_proyectado_origen_identidad CHECK (
        (estado_procesamiento <> 'PROYECTADO')
        OR (vinculacion_biometrica_id IS NOT NULL OR revisado_por_perfil_id IS NOT NULL)
    );

-- =============================================================================
-- 2. Endurecimiento de inmutabilidad en eventos_biometricos_crudos
-- =============================================================================
CREATE OR REPLACE FUNCTION public.proteger_inmutabilidad_evento_biometrico()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF NEW.id IS DISTINCT FROM OLD.id
        OR NEW.origen_event_uuid IS DISTINCT FROM OLD.origen_event_uuid
        OR NEW.origen_mensaje_id IS DISTINCT FROM OLD.origen_mensaje_id
        OR NEW.origen_numero_linea IS DISTINCT FROM OLD.origen_numero_linea
        OR NEW.origen_mensaje_sha256 IS DISTINCT FROM OLD.origen_mensaje_sha256
        OR NEW.numero_serie IS DISTINCT FROM OLD.numero_serie
        OR NEW.codigo_biometrico_recibido IS DISTINCT FROM OLD.codigo_biometrico_recibido
        OR NEW.codigo_estado_original IS DISTINCT FROM OLD.codigo_estado_original
        OR NEW.estado_interpretado IS DISTINCT FROM OLD.estado_interpretado
        OR NEW.fecha_hora_dispositivo IS DISTINCT FROM OLD.fecha_hora_dispositivo
        OR NEW.fecha_hora_utc IS DISTINCT FROM OLD.fecha_hora_utc
        OR NEW.zona_horaria_referencia IS DISTINCT FROM OLD.zona_horaria_referencia
        OR NEW.recibido_en_receptor_utc IS DISTINCT FROM OLD.recibido_en_receptor_utc
        OR NEW.recibido_en_nolan_utc IS DISTINCT FROM OLD.recibido_en_nolan_utc
        OR NEW.clave_marcaje IS DISTINCT FROM OLD.clave_marcaje
        OR NEW.linea_original IS DISTINCT FROM OLD.linea_original
        OR NEW.payload_original IS DISTINCT FROM OLD.payload_original
        OR NEW.es_duplicado_probable IS DISTINCT FROM OLD.es_duplicado_probable
        OR NEW.duplicado_de_evento_id IS DISTINCT FROM OLD.duplicado_de_evento_id
        OR NEW.fecha_creacion IS DISTINCT FROM OLD.fecha_creacion
    THEN
        RAISE EXCEPTION 'Inmutabilidad violada: las columnas de evidencia original no pueden modificarse';
    END IF;

    IF OLD.asistencia_id IS NOT NULL AND NEW.asistencia_id IS DISTINCT FROM OLD.asistencia_id THEN
        RAISE EXCEPTION 'Inmutabilidad violada: asistencia_id no puede modificarse una vez enlazado';
    END IF;

    IF OLD.dispositivo_id IS NOT NULL AND NEW.dispositivo_id IS DISTINCT FROM OLD.dispositivo_id THEN
        RAISE EXCEPTION 'Inmutabilidad violada: dispositivo_id no puede reasignarse una vez vinculado';
    END IF;

    IF OLD.vinculacion_biometrica_id IS NOT NULL
        AND NEW.vinculacion_biometrica_id IS DISTINCT FROM OLD.vinculacion_biometrica_id
    THEN
        RAISE EXCEPTION 'Inmutabilidad violada: vinculacion_biometrica_id no puede modificarse una vez enlazada';
    END IF;

    IF NEW.estado_procesamiento IS NULL THEN
        RAISE EXCEPTION 'Transición prohibida: estado_procesamiento no puede ser NULL';
    END IF;

    IF OLD.estado_procesamiento IN ('PROYECTADO', 'PRUEBA_PRECORTE', 'DESCARTADO_DUPLICADO', 'RECHAZADO') THEN
        RAISE EXCEPTION 'Transición prohibida: el estado % es terminal', OLD.estado_procesamiento;
    END IF;

    IF OLD.estado_procesamiento = 'RECIBIDO' AND NEW.estado_procesamiento NOT IN (
        'PROYECTADO', 'PENDIENTE_CONFIGURACION', 'PENDIENTE_REVISION', 'PRUEBA_PRECORTE', 'ERROR_PROCESAMIENTO'
    ) THEN
        RAISE EXCEPTION 'Transición no permitida: % -> %', OLD.estado_procesamiento, NEW.estado_procesamiento;
    END IF;

    IF OLD.estado_procesamiento = 'ERROR_PROCESAMIENTO' AND NEW.estado_procesamiento NOT IN (
        'PROYECTADO', 'PENDIENTE_CONFIGURACION', 'PENDIENTE_REVISION', 'PRUEBA_PRECORTE', 'ERROR_PROCESAMIENTO'
    ) THEN
        RAISE EXCEPTION 'Transición no permitida: % -> %', OLD.estado_procesamiento, NEW.estado_procesamiento;
    END IF;

    IF OLD.estado_procesamiento = 'PENDIENTE_CONFIGURACION' AND NEW.estado_procesamiento NOT IN (
        'PENDIENTE_CONFIGURACION', 'PROYECTADO', 'PENDIENTE_REVISION', 'PRUEBA_PRECORTE', 'ERROR_PROCESAMIENTO'
    ) THEN
        RAISE EXCEPTION 'Transición no permitida: % -> %', OLD.estado_procesamiento, NEW.estado_procesamiento;
    END IF;

    IF OLD.estado_procesamiento = 'PENDIENTE_REVISION' THEN
        IF NEW.estado_procesamiento NOT IN ('PROYECTADO', 'DESCARTADO_DUPLICADO', 'RECHAZADO') THEN
            RAISE EXCEPTION 'Transición no permitida desde PENDIENTE_REVISION hacia %', NEW.estado_procesamiento;
        END IF;

        IF NEW.revisado_por_perfil_id IS NULL
            OR NEW.motivo_revision IS NULL
            OR pg_catalog.length(pg_catalog.btrim(NEW.motivo_revision)) < 5
        THEN
            RAISE EXCEPTION 'Resolución de PENDIENTE_REVISION exige revisado_por_perfil_id y motivo_revision (>= 5 caracteres)';
        END IF;

        IF NOT EXISTS (
            SELECT 1
              FROM public.perfiles AS pf
             WHERE pf.id = NEW.revisado_por_perfil_id
               AND pf.rol = 'ADMINISTRADOR'
               AND pf.activo = true
        ) THEN
            RAISE EXCEPTION 'Resolución rechazada: revisado_por_perfil_id (%) no corresponde a un ADMINISTRADOR activo', NEW.revisado_por_perfil_id;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.proteger_inmutabilidad_evento_biometrico() FROM PUBLIC, anon, authenticated;

-- =============================================================================
-- 3. RPC T1: public.ingestar_evento_biometrico_crudo (sin resolución de empleado)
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

    IF p_clave_marcaje IS NOT NULL THEN
        SELECT e2.id
          INTO v_prev_dup_id
          FROM public.eventos_biometricos_crudos AS e2
         WHERE e2.clave_marcaje = p_clave_marcaje
         ORDER BY e2.recibido_en_receptor_utc ASC, e2.fecha_creacion ASC
         LIMIT 1;
    END IF;

    -- Separación estricta T1/T2: T1 jamás busca empleados ni asigna vinculaciones.
    INSERT INTO public.eventos_biometricos_crudos (
        origen_event_uuid, origen_mensaje_id, origen_numero_linea, origen_mensaje_sha256,
        dispositivo_id, numero_serie, codigo_biometrico_recibido,
        empleado_id, vinculacion_biometrica_id,
        codigo_estado_original, estado_interpretado, fecha_hora_dispositivo, fecha_hora_utc,
        zona_horaria_referencia, recibido_en_receptor_utc, clave_marcaje,
        linea_original, payload_original,
        es_duplicado_probable, duplicado_de_evento_id, estado_procesamiento
    )
    VALUES (
        p_origen_event_uuid, p_origen_mensaje_id, p_origen_numero_linea, p_origen_mensaje_sha256,
        v_dispositivo_id, p_numero_serie, p_codigo_biometrico_recibido,
        NULL, NULL,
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
-- 4. RPC T2: public.proyectar_evento_biometrico
--    Resolución exclusiva en public.vinculaciones_biometricas + debounce 60s
--    + auditoría atómica incondicional en todas las transiciones efectivas.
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
    v_vinc RECORD;
    v_tiene_vinc_inactiva BOOLEAN := false;
    v_precorte_motivo TEXT;
    v_delta_seg BIGINT;
    v_hash VARCHAR(64);
    v_asist_consecutiva_id UUID;
    v_asist_existente RECORD;

    -- Estado final unificado para actualización y auditoría atómica obligatoria
    v_resuelto BOOLEAN := false;
    v_resultado VARCHAR(50);
    v_estado_nuevo VARCHAR(30);
    v_accion_auditoria VARCHAR(50);
    v_motivo_final TEXT := NULL;
    v_disp_final UUID := NULL;
    v_emp_final UUID := NULL;
    v_vinc_final UUID := NULL;
    v_asistencia_id UUID := NULL;
BEGIN
    -- 1. Bloqueo exclusivo del evento crudo (serializa reintentos/concurrencia sobre el mismo evento)
    SELECT *
      INTO v_ev
      FROM public.eventos_biometricos_crudos AS e
     WHERE e.id = p_evento_id
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'EVENTO_NO_ENCONTRADO: %', p_evento_id;
    END IF;

    -- 2. Idempotencia y estados terminales / sin transición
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

    -- 3. Cuarentena explícita de exclusiones históricas / precorte conocido
    SELECT p.motivo
      INTO v_precorte_motivo
      FROM public.eventos_biometricos_precorte_conocidos AS p
     WHERE p.origen_event_uuid = v_ev.origen_event_uuid
        OR (v_ev.clave_marcaje IS NOT NULL AND p.clave_marcaje = v_ev.clave_marcaje)
     LIMIT 1;

    IF FOUND THEN
        v_resuelto := true;
        v_resultado := 'PRUEBA_PRECORTE';
        v_estado_nuevo := 'PRUEBA_PRECORTE';
        v_accion_auditoria := 'BIOMETRIA_EVENTO_PRECORTE';
        v_motivo_final := CASE
            WHEN EXISTS (
                SELECT 1 FROM public.eventos_biometricos_precorte_conocidos AS p2
                 WHERE p2.origen_event_uuid = v_ev.origen_event_uuid
            ) THEN 'EVENTO_PRUEBA_HISTORICA_UUID: ' || v_precorte_motivo
            ELSE 'RETRANSMISION_PRUEBA_HISTORICA_CLAVE_MARCAJE: ' || v_precorte_motivo
        END;
    END IF;

    -- 4. Validación de dispositivo registrado y activo
    IF NOT v_resuelto THEN
        v_disp_id := v_ev.dispositivo_id;
        IF v_disp_id IS NULL THEN
            SELECT d.id
              INTO v_disp_id
              FROM public.dispositivos AS d
             WHERE d.identificador_serie = v_ev.numero_serie;
        END IF;

        IF v_disp_id IS NULL THEN
            v_resuelto := true;
            v_resultado := 'PENDIENTE_CONFIGURACION';
            v_estado_nuevo := 'PENDIENTE_CONFIGURACION';
            v_accion_auditoria := 'BIOMETRIA_EVENTO_PEND_CONFIG';
            v_motivo_final := 'DISPOSITIVO_NO_REGISTRADO';
        ELSE
            SELECT *
              INTO v_disp
              FROM public.dispositivos AS d
             WHERE d.id = v_disp_id;

            v_disp_final := v_disp_id;

            IF NOT FOUND OR NOT v_disp.activo THEN
                v_resuelto := true;
                v_resultado := 'PENDIENTE_REVISION';
                v_estado_nuevo := 'PENDIENTE_REVISION';
                v_accion_auditoria := 'BIOMETRIA_EVENTO_A_REVISION';
                v_motivo_final := 'DISPOSITIVO_INACTIVO';
            END IF;
        END IF;
    END IF;

    -- 5. Corte operativo del dispositivo (fecha_inicio_operacion_utc)
    IF NOT v_resuelto THEN
        IF v_disp.fecha_inicio_operacion_utc IS NULL
            OR v_ev.recibido_en_receptor_utc < v_disp.fecha_inicio_operacion_utc
        THEN
            v_resuelto := true;
            v_resultado := 'PRUEBA_PRECORTE';
            v_estado_nuevo := 'PRUEBA_PRECORTE';
            v_accion_auditoria := 'BIOMETRIA_EVENTO_PRECORTE';
            v_motivo_final := CASE
                WHEN v_disp.fecha_inicio_operacion_utc IS NULL THEN 'DISPOSITIVO_EN_MODO_SOLO_LEDGER'
                ELSE 'EVENTO_ANTERIOR_A_INICIO_OPERACION'
            END;
        END IF;
    END IF;

    -- 6. Configuración operativa obligatoria (tolerancias calibradas)
    IF NOT v_resuelto THEN
        IF v_disp.tolerancia_adelanto_segundos IS NULL OR v_disp.tolerancia_atraso_segundos IS NULL THEN
            v_resuelto := true;
            v_resultado := 'PENDIENTE_CONFIGURACION';
            v_estado_nuevo := 'PENDIENTE_CONFIGURACION';
            v_accion_auditoria := 'BIOMETRIA_EVENTO_PEND_CONFIG';
            v_motivo_final := 'TOLERANCIA_RELOJ_NO_CALIBRADA';
        END IF;
    END IF;

    -- 7. Validaciones de integridad del evento y reloj
    IF NOT v_resuelto THEN
        IF v_ev.estado_interpretado = 'ERROR_PARSEO' OR v_ev.fecha_hora_utc IS NULL THEN
            v_resuelto := true;
            v_resultado := 'PENDIENTE_REVISION';
            v_estado_nuevo := 'PENDIENTE_REVISION';
            v_accion_auditoria := 'BIOMETRIA_EVENTO_A_REVISION';
            v_motivo_final := 'ERROR_PARSEO_ATTLOG';
        ELSIF v_ev.estado_interpretado = 'ESTADO_DESCONOCIDO' THEN
            v_resuelto := true;
            v_resultado := 'PENDIENTE_REVISION';
            v_estado_nuevo := 'PENDIENTE_REVISION';
            v_accion_auditoria := 'BIOMETRIA_EVENTO_A_REVISION';
            v_motivo_final := 'ESTADO_DESCONOCIDO_CODIGO_' || COALESCE(v_ev.codigo_estado_original, 'NULL');
        ELSIF v_ev.es_duplicado_probable THEN
            v_resuelto := true;
            v_resultado := 'PENDIENTE_REVISION';
            v_estado_nuevo := 'PENDIENTE_REVISION';
            v_accion_auditoria := 'BIOMETRIA_EVENTO_A_REVISION';
            v_motivo_final := 'POSIBLE_DUPLICADO_CLAVE_MARCAJE';
        ELSIF v_ev.fecha_hora_utc > pg_catalog.now() + pg_catalog.make_interval(secs => 300) THEN
            v_resuelto := true;
            v_resultado := 'PENDIENTE_REVISION';
            v_estado_nuevo := 'PENDIENTE_REVISION';
            v_accion_auditoria := 'BIOMETRIA_EVENTO_A_REVISION';
            v_motivo_final := 'FECHA_FUTURA_SERVIDOR: ' || v_ev.fecha_hora_utc::text || ' > now() + 5m';
        ELSE
            v_delta_seg := pg_catalog.round(
                EXTRACT(EPOCH FROM (v_ev.fecha_hora_utc - v_ev.recibido_en_receptor_utc))
            )::BIGINT;

            IF v_delta_seg > v_disp.tolerancia_adelanto_segundos THEN
                v_resuelto := true;
                v_resultado := 'PENDIENTE_REVISION';
                v_estado_nuevo := 'PENDIENTE_REVISION';
                v_accion_auditoria := 'BIOMETRIA_EVENTO_A_REVISION';
                v_motivo_final := 'DESFASE_RELOJ_ADELANTADO: +' || v_delta_seg || 's > +' || v_disp.tolerancia_adelanto_segundos || 's';
            ELSIF v_delta_seg < -v_disp.tolerancia_atraso_segundos THEN
                v_resuelto := true;
                v_resultado := 'PENDIENTE_REVISION';
                v_estado_nuevo := 'PENDIENTE_REVISION';
                v_accion_auditoria := 'BIOMETRIA_EVENTO_A_REVISION';
                v_motivo_final := 'DESFASE_RELOJ_ATRASADO: ' || v_delta_seg || 's < -' || v_disp.tolerancia_atraso_segundos || 's';
            END IF;
        END IF;
    END IF;

    -- 8. Resolución EXCLUSIVA mediante public.vinculaciones_biometricas (PIN literal exacto, activo = true)
    --    PROHIBIDO cualquier fallback a public.empleados.codigo_biometrico.
    IF NOT v_resuelto THEN
        IF v_ev.codigo_biometrico_recibido IS NULL
            OR pg_catalog.length(pg_catalog.btrim(v_ev.codigo_biometrico_recibido)) = 0
        THEN
            v_resuelto := true;
            v_resultado := 'PENDIENTE_REVISION';
            v_estado_nuevo := 'PENDIENTE_REVISION';
            v_accion_auditoria := 'BIOMETRIA_EVENTO_A_REVISION';
            v_motivo_final := 'CODIGO_BIOMETRICO_VACIO';
        ELSE
            SELECT vb.id AS vinculacion_id,
                   vb.empleado_id,
                   emp.activo AS empleado_activo
              INTO v_vinc
              FROM public.vinculaciones_biometricas AS vb
              JOIN public.empleados AS emp ON emp.id = vb.empleado_id
             WHERE vb.dispositivo_id = v_disp.id
               AND vb.codigo_biometrico = v_ev.codigo_biometrico_recibido
               AND vb.activo = true;

            IF NOT FOUND THEN
                SELECT EXISTS (
                    SELECT 1
                      FROM public.vinculaciones_biometricas AS vb_hist
                     WHERE vb_hist.dispositivo_id = v_disp.id
                       AND vb_hist.codigo_biometrico = v_ev.codigo_biometrico_recibido
                       AND vb_hist.activo = false
                ) INTO v_tiene_vinc_inactiva;

                v_resuelto := true;
                v_resultado := 'PENDIENTE_REVISION';
                v_estado_nuevo := 'PENDIENTE_REVISION';
                v_accion_auditoria := 'BIOMETRIA_EVENTO_A_REVISION';
                v_motivo_final := CASE
                    WHEN v_tiene_vinc_inactiva THEN 'VINCULACION_BIOMETRICA_INACTIVA: ' || v_ev.codigo_biometrico_recibido
                    ELSE 'VINCULACION_BIOMETRICA_NO_ENCONTRADA: ' || v_ev.codigo_biometrico_recibido
                END;
            ELSE
                v_emp_final := v_vinc.empleado_id;
                v_vinc_final := v_vinc.vinculacion_id;

                IF NOT v_vinc.empleado_activo THEN
                    v_resuelto := true;
                    v_resultado := 'PENDIENTE_REVISION';
                    v_estado_nuevo := 'PENDIENTE_REVISION';
                    v_accion_auditoria := 'BIOMETRIA_EVENTO_A_REVISION';
                    v_motivo_final := 'EMPLEADO_INACTIVO';
                END IF;
            END IF;
        END IF;
    END IF;

    -- 9. Debounce de 60 segundos con advisory lock por (empleado, tipo_evento) + proyección atómica
    IF NOT v_resuelto THEN
        PERFORM pg_catalog.pg_advisory_xact_lock(
            pg_catalog.hashtextextended('T2_DEBOUNCE:' || v_emp_final::text || ':' || v_ev.estado_interpretado, 0)
        );

        v_hash := pg_catalog.encode(
            pg_catalog.sha256(
                pg_catalog.convert_to('BIOMETRICO:' || v_ev.origen_event_uuid::text, 'UTF8')
            ),
            'hex'
        );

        SELECT a.id
          INTO v_asist_consecutiva_id
          FROM public.asistencias AS a
         WHERE a.empleado_id = v_emp_final
           AND a.tipo_evento_original = v_ev.estado_interpretado
           AND a.estado <> 'ANULADA'
           AND a.hash_evento IS DISTINCT FROM v_hash
           AND a.fecha_hora BETWEEN (v_ev.fecha_hora_utc - pg_catalog.make_interval(secs => 60))
                                AND (v_ev.fecha_hora_utc + pg_catalog.make_interval(secs => 60))
         ORDER BY a.fecha_hora DESC
         LIMIT 1;

        IF v_asist_consecutiva_id IS NOT NULL THEN
            v_resuelto := true;
            v_resultado := 'PENDIENTE_REVISION';
            v_estado_nuevo := 'PENDIENTE_REVISION';
            v_accion_auditoria := 'BIOMETRIA_EVENTO_A_REVISION';
            v_motivo_final := 'MARCAJE_CONSECUTIVO_60S: asistencia_existente=' || v_asist_consecutiva_id::text;
        ELSE
            INSERT INTO public.asistencias (
                empleado_id, dispositivo_id, identificador_evento_dispositivo,
                hash_evento, fecha_hora, tipo_evento_original,
                metodo_registro, metadatos_origen, estado
            )
            VALUES (
                v_emp_final, v_disp.id, v_ev.origen_event_uuid::text,
                v_hash, v_ev.fecha_hora_utc, v_ev.estado_interpretado,
                'DISPOSITIVO',
                pg_catalog.jsonb_build_object(
                    'origen', 'BIOMETRICO_ADMS',
                    'evento_crudo_id', v_ev.id,
                    'origen_event_uuid', v_ev.origen_event_uuid,
                    'dispositivo_id', v_disp.id,
                    'numero_serie', v_ev.numero_serie,
                    'modelo_dispositivo', v_disp.modelo,
                    'codigo_biometrico_recibido', v_ev.codigo_biometrico_recibido,
                    'vinculacion_biometrica_id', v_vinc_final,
                    'codigo_estado_original', v_ev.codigo_estado_original,
                    'estado_interpretado', v_ev.estado_interpretado,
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

                IF v_asist_existente.empleado_id IS DISTINCT FROM v_emp_final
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

            v_resultado := 'PROJECTED';
            v_estado_nuevo := 'PROYECTADO';
            v_accion_auditoria := 'BIOMETRIA_PROYECTAR_EVENTO';
            v_motivo_final := NULL;
        END IF;
    END IF;

    -- 10. Actualización atómica del evento crudo
    UPDATE public.eventos_biometricos_crudos
       SET dispositivo_id = COALESCE(v_disp_final, dispositivo_id),
           empleado_id = COALESCE(v_emp_final, empleado_id),
           vinculacion_biometrica_id = COALESCE(v_vinc_final, vinculacion_biometrica_id),
           estado_procesamiento = v_estado_nuevo,
           asistencia_id = v_asistencia_id,
           motivo_revision = v_motivo_final,
           procesado_en = pg_catalog.now()
     WHERE id = v_ev.id;

    -- 11. Auditoría obligatoria e incondicional en la misma transacción (sin GUC ni EXCEPTION WHEN)
    --     Cualquier error aquí revierte completamente T2 (asistencia + actualización), preservando T1.
    INSERT INTO public.registros_auditoria (
        perfil_id,
        accion,
        tabla_afectada,
        registro_afectado_id,
        valores_previos,
        valores_nuevos
    )
    VALUES (
        NULL,
        v_accion_auditoria,
        'eventos_biometricos_crudos',
        v_ev.id,
        pg_catalog.jsonb_build_object(
            'estado_procesamiento', v_ev.estado_procesamiento,
            'dispositivo_id', v_ev.dispositivo_id,
            'empleado_id', v_ev.empleado_id,
            'vinculacion_biometrica_id', v_ev.vinculacion_biometrica_id,
            'asistencia_id', v_ev.asistencia_id,
            'motivo_revision', v_ev.motivo_revision
        ),
        pg_catalog.jsonb_build_object(
            'origen_event_uuid', v_ev.origen_event_uuid,
            'resultado', v_resultado,
            'estado_procesamiento', v_estado_nuevo,
            'dispositivo_id', COALESCE(v_disp_final, v_ev.dispositivo_id),
            'numero_serie', v_ev.numero_serie,
            'codigo_biometrico_recibido', v_ev.codigo_biometrico_recibido,
            'vinculacion_biometrica_id', COALESCE(v_vinc_final, v_ev.vinculacion_biometrica_id),
            'empleado_id', COALESCE(v_emp_final, v_ev.empleado_id),
            'asistencia_id', v_asistencia_id,
            'motivo', v_motivo_final
        )
    );

    RETURN QUERY SELECT v_resultado, v_estado_nuevo, v_asistencia_id, v_motivo_final;
END;
$$;

REVOKE ALL ON FUNCTION public.proyectar_evento_biometrico(UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.proyectar_evento_biometrico(UUID, BOOLEAN) TO service_role;

-- =============================================================================
-- 5. RPC: public.resolver_evento_biometrico_admin (trazabilidad vinculacion_biometrica_id)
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
    v_vinc_final UUID := NULL;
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

    v_vinc_final := v_ev.vinculacion_biometrica_id;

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

        -- Si el evento aún no tenía vinculación enlazada y existe una vinculación activa
        -- que coincide exactamente con (dispositivo, PIN literal, empleado), registrarla para trazabilidad.
        IF v_vinc_final IS NULL AND v_ev.codigo_biometrico_recibido IS NOT NULL THEN
            SELECT vb.id
              INTO v_vinc_final
              FROM public.vinculaciones_biometricas AS vb
             WHERE vb.dispositivo_id = v_disp.id
               AND vb.codigo_biometrico = v_ev.codigo_biometrico_recibido
               AND vb.empleado_id = v_emp.id
               AND vb.activo = true;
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
                'dispositivo_id', v_disp.id,
                'numero_serie', v_ev.numero_serie,
                'modelo_dispositivo', v_disp.modelo,
                'codigo_biometrico_recibido', v_ev.codigo_biometrico_recibido,
                'vinculacion_biometrica_id', v_vinc_final,
                'codigo_estado_original', v_ev.codigo_estado_original,
                'estado_interpretado_original', v_ev.estado_interpretado,
                'fecha_hora_dispositivo', v_ev.fecha_hora_dispositivo,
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
               vinculacion_biometrica_id = COALESCE(v_vinc_final, vinculacion_biometrica_id),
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
            'vinculacion_biometrica_id', v_ev.vinculacion_biometrica_id,
            'asistencia_id', v_ev.asistencia_id,
            'motivo_revision', v_ev.motivo_revision
        ),
        pg_catalog.jsonb_build_object(
            'estado_procesamiento', v_estado_nuevo,
            'empleado_id', v_emp_final,
            'vinculacion_biometrica_id', v_vinc_final,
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

-- =============================================================================
-- 6. Guardia fail-closed de integridad de esquema y seguridad F7.3
-- =============================================================================
DO $$
DECLARE
    v_col_exists BOOLEAN;
    v_rls_ebc BOOLEAN;
    v_pol_ebc INTEGER;
BEGIN
    SELECT EXISTS (
        SELECT 1
          FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name = 'eventos_biometricos_crudos'
           AND column_name = 'vinculacion_biometrica_id'
           AND udt_name = 'uuid'
           AND is_nullable = 'YES'
    ) INTO v_col_exists;

    IF NOT v_col_exists THEN
        RAISE EXCEPTION 'F7.3_GUARD_FAILED: falta columna vinculacion_biometrica_id en eventos_biometricos_crudos';
    END IF;

    SELECT c.relrowsecurity
      INTO v_rls_ebc
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname = 'eventos_biometricos_crudos';

    SELECT pg_catalog.count(*)
      INTO v_pol_ebc
      FROM pg_catalog.pg_policies
     WHERE schemaname = 'public' AND tablename = 'eventos_biometricos_crudos';

    IF NOT COALESCE(v_rls_ebc, false) OR v_pol_ebc <> 1 THEN
        RAISE EXCEPTION 'F7.3_GUARD_FAILED: RLS/políticas alteradas en eventos_biometricos_crudos (rls=%, pols=%)', v_rls_ebc, v_pol_ebc;
    END IF;
END;
$$;

COMMIT;
