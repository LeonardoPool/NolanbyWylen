-- =============================================================================
-- PROYECTO: NOLAN by WYLEN
-- MIGRACIÓN: 20261211000001_horarios_individuales_y_salida_manual.sql
-- ALCANCE:
--   1. Tabla public.horarios_empleados para asignaciones de horarios laborales
--      individuales con vigencia temporal, sin traslapes activos e historial
--      protegido contra borrado físico.
--   2. RPC atómica public.registrar_salida_manual_jornada para cierre manual
--      administrativo de jornadas abiertas a partir de las 18:30 (America/Merida)
--      con bloqueo por concurrencia y auditoría transaccional.
-- =============================================================================

BEGIN;

-- =============================================================================
-- 1. Tabla: public.horarios_empleados
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.horarios_empleados (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empleado_id UUID NOT NULL REFERENCES public.empleados(id) ON DELETE RESTRICT,
    nombre VARCHAR(120) NOT NULL DEFAULT 'Horario individual',
    hora_entrada VARCHAR(5) NOT NULL,
    hora_salida VARCHAR(5) NOT NULL,
    hora_inicio_comida VARCHAR(5) NULL,
    hora_regreso_comida VARCHAR(5) NULL,
    dias_laborales SMALLINT[] NOT NULL,
    dias_descanso SMALLINT[] NOT NULL,
    dias_segundo_horario SMALLINT[] NOT NULL DEFAULT '{}'::smallint[],
    hora_entrada_segundo_horario VARCHAR(5) NULL,
    hora_salida_segundo_horario VARCHAR(5) NULL,
    tolerancia_segundo_horario_minutos INTEGER NULL,
    tolerancia_entrada_minutos INTEGER NOT NULL DEFAULT 15,
    duracion_jornada_minutos INTEGER NOT NULL DEFAULT 540,
    minutos_minimos_horas_extra INTEGER NOT NULL DEFAULT 15,
    fecha_inicio_vigencia DATE NOT NULL,
    fecha_fin_vigencia DATE NULL,
    activo BOOLEAN NOT NULL DEFAULT true,
    observaciones TEXT NULL,
    creado_por_perfil_id UUID NOT NULL REFERENCES public.perfiles(id) ON DELETE RESTRICT,
    actualizado_por_perfil_id UUID NULL REFERENCES public.perfiles(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),

    CONSTRAINT chk_he_nombre_no_vacio CHECK (pg_catalog.length(pg_catalog.btrim(nombre)) > 0),
    CONSTRAINT chk_he_hora_entrada_formato CHECK (hora_entrada ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
    CONSTRAINT chk_he_hora_salida_formato CHECK (hora_salida ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
    CONSTRAINT chk_he_hora_inicio_comida_formato CHECK (
        hora_inicio_comida IS NULL OR hora_inicio_comida ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    ),
    CONSTRAINT chk_he_hora_regreso_comida_formato CHECK (
        hora_regreso_comida IS NULL OR hora_regreso_comida ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    ),
    CONSTRAINT chk_he_comida_emparejada CHECK (
        (hora_inicio_comida IS NULL AND hora_regreso_comida IS NULL)
        OR (hora_inicio_comida IS NOT NULL AND hora_regreso_comida IS NOT NULL)
    ),
    CONSTRAINT chk_he_segundo_horario_emparejado CHECK (
        (
            pg_catalog.cardinality(dias_segundo_horario) = 0
            AND hora_entrada_segundo_horario IS NULL
            AND hora_salida_segundo_horario IS NULL
        )
        OR (
            pg_catalog.cardinality(dias_segundo_horario) > 0
            AND hora_entrada_segundo_horario ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
            AND hora_salida_segundo_horario ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        )
    ),
    CONSTRAINT chk_he_dias_laborales_no_vacio CHECK (
        pg_catalog.cardinality(dias_laborales) >= 1
        AND pg_catalog.cardinality(dias_laborales) <= 7
        AND dias_laborales <@ ARRAY[0,1,2,3,4,5,6]::smallint[]
    ),
    CONSTRAINT chk_he_dias_descanso_validos CHECK (
        pg_catalog.cardinality(dias_descanso) <= 6
        AND dias_descanso <@ ARRAY[0,1,2,3,4,5,6]::smallint[]
        AND NOT (dias_laborales && dias_descanso)
    ),
    CONSTRAINT chk_he_dias_segundo_horario_validos CHECK (
        dias_segundo_horario <@ ARRAY[0,1,2,3,4,5,6]::smallint[]
        AND NOT (dias_segundo_horario && dias_laborales)
        AND NOT (dias_segundo_horario && dias_descanso)
    ),
    CONSTRAINT chk_he_tolerancia_entrada CHECK (tolerancia_entrada_minutos BETWEEN 0 AND 120),
    CONSTRAINT chk_he_tolerancia_segundo CHECK (
        tolerancia_segundo_horario_minutos IS NULL
        OR tolerancia_segundo_horario_minutos BETWEEN 0 AND 120
    ),
    CONSTRAINT chk_he_duracion_jornada CHECK (duracion_jornada_minutos BETWEEN 60 AND 1440),
    CONSTRAINT chk_he_min_extras CHECK (minutos_minimos_horas_extra BETWEEN 0 AND 180),
    CONSTRAINT chk_he_vigencia_ordenada CHECK (
        fecha_fin_vigencia IS NULL OR fecha_fin_vigencia >= fecha_inicio_vigencia
    )
);

COMMENT ON TABLE public.horarios_empleados IS
    'Asignaciones individuales de horarios laborales por empleado con vigencia temporal; tiene prioridad sobre el horario general.';

-- Índices para resolución rápida por empleado + fecha de vigencia
CREATE INDEX IF NOT EXISTS idx_he_empleado_vigencia_activo
    ON public.horarios_empleados (empleado_id, fecha_inicio_vigencia DESC)
    WHERE activo = true;

CREATE INDEX IF NOT EXISTS idx_he_vigencia_activos
    ON public.horarios_empleados (fecha_inicio_vigencia, fecha_fin_vigencia)
    WHERE activo = true;

-- =============================================================================
-- 2. Triggers de integridad y protección del historial en horarios_empleados
-- =============================================================================
CREATE OR REPLACE FUNCTION public.tr_he_validar_asignacion()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_rango_nuevo DATERANGE;
    v_conflicto_id UUID;
BEGIN
    -- Validar que el empleado exista
    IF NOT EXISTS (
        SELECT 1 FROM public.empleados AS e WHERE e.id = NEW.empleado_id
    ) THEN
        RAISE EXCEPTION 'EMPLEADO_NO_ENCONTRADO: %', NEW.empleado_id;
    END IF;

    -- Validar actor administrador activo
    v_actor_id := COALESCE(NEW.actualizado_por_perfil_id, NEW.creado_por_perfil_id);
    IF NOT EXISTS (
        SELECT 1
          FROM public.perfiles AS p
         WHERE p.id = v_actor_id
           AND p.rol = 'ADMINISTRADOR'
           AND p.activo = true
    ) THEN
        RAISE EXCEPTION 'PERFIL_ADMIN_NO_AUTORIZADO: %', v_actor_id;
    END IF;

    -- Validar coherencia de horas (salida posterior a entrada)
    IF NEW.hora_salida <= NEW.hora_entrada THEN
        RAISE EXCEPTION 'HORA_SALIDA_DEBE_SER_POSTERIOR_A_ENTRADA';
    END IF;

    IF NEW.hora_inicio_comida IS NOT NULL AND NEW.hora_regreso_comida IS NOT NULL THEN
        IF NEW.hora_regreso_comida <= NEW.hora_inicio_comida THEN
            RAISE EXCEPTION 'HORA_REGRESO_COMIDA_INVALIDA';
        END IF;
    END IF;

    IF NEW.hora_entrada_segundo_horario IS NOT NULL AND NEW.hora_salida_segundo_horario IS NOT NULL THEN
        IF NEW.hora_salida_segundo_horario <= NEW.hora_entrada_segundo_horario THEN
            RAISE EXCEPTION 'HORA_SALIDA_SEGUNDO_HORARIO_INVALIDA';
        END IF;
    END IF;

    -- Preservar trazabilidad inmutable de creación en UPDATE
    IF TG_OP = 'UPDATE' THEN
        IF NEW.empleado_id IS DISTINCT FROM OLD.empleado_id THEN
            RAISE EXCEPTION 'INMUTABILIDAD_VIOLADA: empleado_id no puede modificarse';
        END IF;
        IF NEW.creado_por_perfil_id IS DISTINCT FROM OLD.creado_por_perfil_id THEN
            RAISE EXCEPTION 'INMUTABILIDAD_VIOLADA: creado_por_perfil_id no puede modificarse';
        END IF;
        IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
            RAISE EXCEPTION 'INMUTABILIDAD_VIOLADA: created_at no puede modificarse';
        END IF;
        NEW.updated_at := pg_catalog.now();
    END IF;

    -- Evitar traslape de vigencias activas para el mismo empleado (serializado por empleado)
    IF NEW.activo THEN
        PERFORM pg_catalog.pg_advisory_xact_lock(
            pg_catalog.hashtextextended('HORARIO_EMP:' || NEW.empleado_id::text, 0)
        );

        v_rango_nuevo := pg_catalog.daterange(
            NEW.fecha_inicio_vigencia,
            COALESCE(NEW.fecha_fin_vigencia, 'infinity'::date),
            '[]'
        );

        SELECT h.id
          INTO v_conflicto_id
          FROM public.horarios_empleados AS h
         WHERE h.empleado_id = NEW.empleado_id
           AND h.activo = true
           AND h.id IS DISTINCT FROM NEW.id
           AND pg_catalog.daterange(
                 h.fecha_inicio_vigencia,
                 COALESCE(h.fecha_fin_vigencia, 'infinity'::date),
                 '[]'
               ) && v_rango_nuevo
         LIMIT 1;

        IF v_conflicto_id IS NOT NULL THEN
            RAISE EXCEPTION 'TRASLAPE_VIGENCIA_HORARIO: existe un horario individual activo que se traslapa con el rango indicado (id=%)', v_conflicto_id;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.tr_he_validar_asignacion() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS tr_he_validar_asignacion ON public.horarios_empleados;
CREATE TRIGGER tr_he_validar_asignacion
    BEFORE INSERT OR UPDATE ON public.horarios_empleados
    FOR EACH ROW
    EXECUTE FUNCTION public.tr_he_validar_asignacion();

CREATE OR REPLACE FUNCTION public.tr_he_bloquear_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    RAISE EXCEPTION 'ELIMINACION_PROHIBIDA: los horarios individuales conservan historial y deben desactivarse (activo = false)';
END;
$$;

REVOKE ALL ON FUNCTION public.tr_he_bloquear_delete() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS tr_he_bloquear_delete ON public.horarios_empleados;
CREATE TRIGGER tr_he_bloquear_delete
    BEFORE DELETE ON public.horarios_empleados
    FOR EACH ROW
    EXECUTE FUNCTION public.tr_he_bloquear_delete();

-- RLS y permisos estrictos en public.horarios_empleados
ALTER TABLE public.horarios_empleados ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "horarios_empleados_admin_select" ON public.horarios_empleados;
CREATE POLICY "horarios_empleados_admin_select"
    ON public.horarios_empleados
    FOR SELECT
    TO authenticated
    USING (public.es_administrador());

REVOKE ALL ON public.horarios_empleados FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.horarios_empleados TO authenticated;
GRANT ALL ON public.horarios_empleados TO service_role;

-- =============================================================================
-- 3. RPC atómica: public.registrar_salida_manual_jornada
--    Cierre manual administrativo de jornada abierta (>= 18:30 America/Merida)
--    con bloqueo transaccional anti-duplicidad y auditoría obligatoria.
-- =============================================================================
CREATE OR REPLACE FUNCTION public.registrar_salida_manual_jornada(
    p_empleado_id UUID,
    p_fecha_merida DATE,
    p_perfil_admin_id UUID,
    p_motivo TEXT DEFAULT 'Cierre manual administrativo de jornada abierta (posterior a 18:30)'
)
RETURNS TABLE (
    asistencia_id UUID,
    fecha_hora TIMESTAMPTZ,
    ya_existia_salida BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_now TIMESTAMPTZ;
    v_hoy_merida DATE;
    v_hora_merida TIME;
    v_inicio_dia_utc TIMESTAMPTZ;
    v_fin_dia_utc TIMESTAMPTZ;
    v_admin RECORD;
    v_emp RECORD;
    v_entrada_id UUID;
    v_entrada_hora TIMESTAMPTZ;
    v_salida_existente_id UUID;
    v_motivo_limpio TEXT;
    v_hash VARCHAR(64);
    v_nueva_asistencia_id UUID;
BEGIN
    IF p_empleado_id IS NULL OR p_fecha_merida IS NULL OR p_perfil_admin_id IS NULL THEN
        RAISE EXCEPTION 'PARAMETROS_OBLIGATORIOS_FALTANTES';
    END IF;

    -- 1. Validar administrador activo
    SELECT p.id, p.nombre, p.apellidos, p.rol, p.activo
      INTO v_admin
      FROM public.perfiles AS p
     WHERE p.id = p_perfil_admin_id;

    IF NOT FOUND OR NOT v_admin.activo OR v_admin.rol <> 'ADMINISTRADOR' THEN
        RAISE EXCEPTION 'PERFIL_ADMIN_NO_AUTORIZADO: solo un administrador activo puede registrar salidas manuales';
    END IF;

    -- 2. Validar empleado activo
    SELECT e.id, e.numero_empleado, e.nombre, e.apellidos, e.activo
      INTO v_emp
      FROM public.empleados AS e
     WHERE e.id = p_empleado_id;

    IF NOT FOUND OR NOT v_emp.activo THEN
        RAISE EXCEPTION 'EMPLEADO_INACTIVO_O_NO_ENCONTRADO: %', p_empleado_id;
    END IF;

    -- 3. Validar reloj oficial del servidor en America/Merida (>= 18:30 del día en curso)
    v_now := pg_catalog.now();
    v_hoy_merida := (v_now AT TIME ZONE 'America/Merida')::DATE;
    v_hora_merida := (v_now AT TIME ZONE 'America/Merida')::TIME;

    IF p_fecha_merida <> v_hoy_merida THEN
        RAISE EXCEPTION 'FECHA_NO_CORRESPONDE_A_HOY: esta acción aplica únicamente a jornadas abiertas del día actual (%)', v_hoy_merida;
    END IF;

    IF v_hora_merida < TIME '18:30:00' THEN
        RAISE EXCEPTION 'HORA_NO_ALCANZADA: el cierre manual rápido solo está habilitado a partir de las 18:30 (America/Merida)';
    END IF;

    -- 4. Bloqueo exclusivo por (empleado, fecha) para impedir cierres simultáneos
    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('SALIDA_MANUAL:' || p_empleado_id::text || ':' || p_fecha_merida::text, 0)
    );

    -- 5. Límites UTC del día calendario en America/Merida
    v_inicio_dia_utc := (p_fecha_merida::TIMESTAMP AT TIME ZONE 'America/Merida');
    v_fin_dia_utc := ((p_fecha_merida + 1)::TIMESTAMP AT TIME ZONE 'America/Merida');

    -- 6. Verificar que exista al menos una entrada válida para ese día
    SELECT a.id, a.fecha_hora
      INTO v_entrada_id, v_entrada_hora
      FROM public.asistencias AS a
     WHERE a.empleado_id = p_empleado_id
       AND a.estado <> 'ANULADA'
       AND a.tipo_evento_original IN ('ENTRADA', 'MARCAJE')
       AND a.fecha_hora >= v_inicio_dia_utc
       AND a.fecha_hora < v_fin_dia_utc
     ORDER BY a.fecha_hora ASC
     LIMIT 1;

    IF v_entrada_id IS NULL THEN
        RAISE EXCEPTION 'SIN_ENTRADA_VALIDA: el empleado no cuenta con una entrada registrada para %', p_fecha_merida;
    END IF;

    IF v_now <= v_entrada_hora THEN
        RAISE EXCEPTION 'HORA_SALIDA_INVALIDA: la hora del servidor no es posterior a la entrada registrada';
    END IF;

    -- 7. Verificar que no exista ya una salida final válida para ese día
    SELECT a.id
      INTO v_salida_existente_id
      FROM public.asistencias AS a
     WHERE a.empleado_id = p_empleado_id
       AND a.estado <> 'ANULADA'
       AND a.tipo_evento_original = 'SALIDA'
       AND a.fecha_hora >= v_inicio_dia_utc
       AND a.fecha_hora < v_fin_dia_utc
     ORDER BY a.fecha_hora DESC
     LIMIT 1;

    IF v_salida_existente_id IS NOT NULL THEN
        RAISE EXCEPTION 'SALIDA_YA_REGISTRADA: la jornada del % ya cuenta con una salida registrada (id=%)', p_fecha_merida, v_salida_existente_id;
    END IF;

    v_motivo_limpio := NULLIF(pg_catalog.btrim(COALESCE(p_motivo, '')), '');
    IF v_motivo_limpio IS NULL OR pg_catalog.length(v_motivo_limpio) < 5 THEN
        v_motivo_limpio := 'Cierre manual administrativo de jornada abierta (posterior a 18:30)';
    END IF;

    v_hash := pg_catalog.encode(
        pg_catalog.sha256(
            pg_catalog.convert_to(
                'SALIDA_MANUAL_ADMIN:' || p_empleado_id::text || ':' || p_fecha_merida::text || ':' || v_now::text,
                'UTF8'
            )
        ),
        'hex'
    );

    -- 8. Insertar nuevo registro administrativo sin modificar marcajes biométricos previos
    INSERT INTO public.asistencias (
        empleado_id,
        hash_evento,
        fecha_hora,
        tipo_evento_original,
        metodo_registro,
        justificacion,
        perfil_auditor_id,
        metadatos_origen,
        estado
    )
    VALUES (
        p_empleado_id,
        v_hash,
        v_now,
        'SALIDA',
        'MANUAL',
        v_motivo_limpio,
        p_perfil_admin_id,
        pg_catalog.jsonb_build_object(
            'origen', 'ADMINISTRATIVO_MANUAL',
            'suborigen', 'CIERRE_MANUAL_JORNADA_1830',
            'motivo_ajuste', v_motivo_limpio,
            'autor_id', p_perfil_admin_id,
            'autor_nombre', pg_catalog.btrim(COALESCE(v_admin.nombre, '') || ' ' || COALESCE(v_admin.apellidos, '')),
            'fecha_creacion_servidor_utc', v_now,
            'fecha_merida', p_fecha_merida::text,
            'entrada_referencia_id', v_entrada_id
        ),
        'REGISTRADA'
    )
    RETURNING id INTO v_nueva_asistencia_id;

    -- 9. Registro de auditoría atómico dentro de la misma transacción
    INSERT INTO public.registros_auditoria (
        perfil_id,
        accion,
        tabla_afectada,
        registro_afectado_id,
        valores_previos,
        valores_nuevos
    )
    VALUES (
        p_perfil_admin_id,
        'SALIDA_MANUAL_ADMINISTRATIVA',
        'asistencias',
        v_nueva_asistencia_id,
        NULL,
        pg_catalog.jsonb_build_object(
            'empleado_id', p_empleado_id,
            'numero_empleado', v_emp.numero_empleado,
            'fecha_merida', p_fecha_merida::text,
            'fecha_hora_utc', v_now,
            'tipo_evento', 'SALIDA',
            'metodo_registro', 'MANUAL',
            'suborigen', 'CIERRE_MANUAL_JORNADA_1830',
            'motivo', v_motivo_limpio,
            'autor_id', p_perfil_admin_id,
            'autor_nombre', pg_catalog.btrim(COALESCE(v_admin.nombre, '') || ' ' || COALESCE(v_admin.apellidos, ''))
        )
    );

    RETURN QUERY SELECT v_nueva_asistencia_id, v_now, false;
END;
$$;

REVOKE ALL ON FUNCTION public.registrar_salida_manual_jornada(UUID, DATE, UUID, TEXT)
    FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.registrar_salida_manual_jornada(UUID, DATE, UUID, TEXT)
    TO service_role;

COMMIT;

