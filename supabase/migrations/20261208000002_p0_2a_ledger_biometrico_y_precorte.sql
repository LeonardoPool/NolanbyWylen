-- =============================================================================
-- PROYECTO: NOLAN by WYLEN
-- MIGRACIÓN: 20261208000002_p0_2a_ledger_biometrico_y_precorte.sql
-- ALCANCE: P0-2A (2/3) — Ledger biométrico inmutable, semilla verificada de 11
--          pruebas, triggers estrictos, guardias fail-closed de RLS y de esquema.
-- =============================================================================

BEGIN;

-- 1. Catálogo explícito de los 11 eventos físicos de prueba en C:\nolan-adms\nolan_adms.db
CREATE TABLE IF NOT EXISTS public.eventos_biometricos_precorte_conocidos (
    origen_event_uuid UUID PRIMARY KEY,
    clave_marcaje VARCHAR(200) NOT NULL UNIQUE,
    numero_serie VARCHAR(100) NOT NULL,
    origen_mensaje_id BIGINT NOT NULL,
    motivo TEXT NOT NULL,
    fecha_creacion TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

COMMENT ON TABLE public.eventos_biometricos_precorte_conocidos IS
    'Catálogo explícito de los 11 eventos de prueba pre-operativa (Etapa 1/1.1) para impedir su proyección automática a asistencias';

DO $$
DECLARE
    v_item RECORD;
    v_match_count INTEGER;
    v_existing RECORD;
BEGIN
    FOR v_item IN
        SELECT *
          FROM (VALUES
            ('17c848e9-bc3f-4ea2-b287-73792c761f33'::uuid, 'FQQ2251500481|1|2026-12-08 08:34:52|255'::varchar(200), 'FQQ2251500481'::varchar(100), 1::bigint,  'Prueba física pre-operativa Etapa 1/1.1 (código 255, reloj adelantado)'::text),
            ('6248a754-658c-459e-8c8e-eec29c1a6f9e'::uuid, 'FQQ2251500481|1|2026-12-08 09:13:54|0'::varchar(200),   'FQQ2251500481'::varchar(100), 3::bigint,  'Prueba física pre-operativa Etapa 1/1.1 (reloj adelantado)'::text),
            ('8c70eff9-88ab-45cb-b540-335f720cd5b5'::uuid, 'FQQ2251500481|1|2026-12-08 09:18:44|0'::varchar(200),   'FQQ2251500481'::varchar(100), 4::bigint,  'Prueba física pre-operativa Etapa 1/1.1 (reloj adelantado)'::text),
            ('beaf3231-57c1-45ea-b71d-21cda3abf246'::uuid, 'FQQ2251500481|1|2026-12-08 09:19:55|1'::varchar(200),   'FQQ2251500481'::varchar(100), 5::bigint,  'Prueba física pre-operativa Etapa 1/1.1 (reloj adelantado)'::text),
            ('56747d5e-0ad6-45b5-9665-52323200657b'::uuid, 'FQQ2251500481|1|2026-12-08 09:20:58|4'::varchar(200),   'FQQ2251500481'::varchar(100), 6::bigint,  'Prueba física pre-operativa Etapa 1/1.1 (reloj adelantado)'::text),
            ('42725497-1e41-41c4-acb1-4f70af616533'::uuid, 'FQQ2251500481|1|2026-12-08 09:21:58|5'::varchar(200),   'FQQ2251500481'::varchar(100), 7::bigint,  'Prueba física pre-operativa Etapa 1/1.1 (reloj adelantado)'::text),
            ('ccaaca43-2bac-4277-8bdd-bead60182b7b'::uuid, 'FQQ2251500481|1|2026-12-08 09:28:25|4'::varchar(200),   'FQQ2251500481'::varchar(100), 9::bigint,  'Prueba física pre-operativa Etapa 1/1.1 (reloj adelantado)'::text),
            ('05e07ca9-d457-4567-b2b0-1d985ed18cdc'::uuid, 'FQQ2251500481|1|2026-12-08 09:29:53|5'::varchar(200),   'FQQ2251500481'::varchar(100), 10::bigint, 'Prueba física pre-operativa Etapa 1/1.1 (reloj adelantado)'::text),
            ('b5f491eb-85d3-4e25-80a8-b12fba620175'::uuid, 'FQQ2251500481|1|2026-12-08 09:31:00|0'::varchar(200),   'FQQ2251500481'::varchar(100), 11::bigint, 'Prueba física pre-operativa Etapa 1/1.1 (reloj adelantado)'::text),
            ('f0aeaf6a-559a-46a5-818f-ae03f7b9f42f'::uuid, 'FQQ2251500481|1|2026-12-08 09:32:19|1'::varchar(200),   'FQQ2251500481'::varchar(100), 12::bigint, 'Prueba física pre-operativa Etapa 1/1.1 (reloj adelantado)'::text),
            ('772aa635-3d9b-4155-9547-89d4310ab074'::uuid, 'FQQ2251500481|1|2026-12-07 19:50:33|0'::varchar(200),   'FQQ2251500481'::varchar(100), 15::bigint, 'Prueba física pre-operativa Etapa 1/1.1 (reloj corregido, PIN 1)'::text)
          ) AS t(origen_event_uuid, clave_marcaje, numero_serie, origen_mensaje_id, motivo)
    LOOP
        SELECT pg_catalog.count(*)
          INTO v_match_count
          FROM public.eventos_biometricos_precorte_conocidos AS p
         WHERE p.origen_event_uuid = v_item.origen_event_uuid
            OR p.clave_marcaje = v_item.clave_marcaje;

        IF v_match_count = 0 THEN
            INSERT INTO public.eventos_biometricos_precorte_conocidos (
                origen_event_uuid, clave_marcaje, numero_serie, origen_mensaje_id, motivo
            )
            VALUES (
                v_item.origen_event_uuid, v_item.clave_marcaje, v_item.numero_serie, v_item.origen_mensaje_id, v_item.motivo
            );
        ELSIF v_match_count = 1 THEN
            SELECT p.origen_event_uuid, p.clave_marcaje, p.numero_serie, p.origen_mensaje_id
              INTO v_existing
              FROM public.eventos_biometricos_precorte_conocidos AS p
             WHERE p.origen_event_uuid = v_item.origen_event_uuid
                OR p.clave_marcaje = v_item.clave_marcaje;

            IF v_existing.origen_event_uuid IS DISTINCT FROM v_item.origen_event_uuid
                OR v_existing.clave_marcaje IS DISTINCT FROM v_item.clave_marcaje
                OR v_existing.numero_serie IS DISTINCT FROM v_item.numero_serie
                OR v_existing.origen_mensaje_id IS DISTINCT FROM v_item.origen_mensaje_id
            THEN
                RAISE EXCEPTION 'INCONSISTENCIA_CATALOGO_PRECORTE: conflicto en uuid=% / clave=% (existente: uuid=%, clave=%, sn=%, msg=%)',
                    v_item.origen_event_uuid, v_item.clave_marcaje,
                    v_existing.origen_event_uuid, v_existing.clave_marcaje, v_existing.numero_serie, v_existing.origen_mensaje_id;
            END IF;
        ELSE
            RAISE EXCEPTION 'INCONSISTENCIA_CATALOGO_PRECORTE: múltiples filas conflictivas (%) para uuid=% / clave=%',
                v_match_count, v_item.origen_event_uuid, v_item.clave_marcaje;
        END IF;
    END LOOP;
END;
$$;

-- 2. Tabla principal: public.eventos_biometricos_crudos (todas las CHECK explícitamente nombradas)
CREATE TABLE IF NOT EXISTS public.eventos_biometricos_crudos (
    -- Evidencia forense original (INMUTABLE tras INSERT)
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    origen_event_uuid UUID NOT NULL UNIQUE,
    origen_mensaje_id BIGINT,
    origen_numero_linea INTEGER,
    origen_mensaje_sha256 VARCHAR(64),
    numero_serie VARCHAR(100) NOT NULL,
    codigo_biometrico_recibido VARCHAR(50),
    codigo_estado_original VARCHAR(20),
    estado_interpretado VARCHAR(30) NOT NULL,
    fecha_hora_dispositivo VARCHAR(30),
    fecha_hora_utc TIMESTAMPTZ,
    zona_horaria_referencia VARCHAR(64) NOT NULL DEFAULT 'America/Merida',
    recibido_en_receptor_utc TIMESTAMPTZ NOT NULL,
    recibido_en_nolan_utc TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
    clave_marcaje VARCHAR(200),
    linea_original TEXT NOT NULL,
    payload_original JSONB NOT NULL,
    es_duplicado_probable BOOLEAN NOT NULL DEFAULT false,
    duplicado_de_evento_id UUID REFERENCES public.eventos_biometricos_crudos(id) ON DELETE RESTRICT,
    fecha_creacion TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),

    -- Bloque operativo y de resolución (MUTABLE CONTROLADO)
    dispositivo_id UUID REFERENCES public.dispositivos(id) ON DELETE RESTRICT,
    empleado_id UUID REFERENCES public.empleados(id) ON DELETE RESTRICT,
    estado_procesamiento VARCHAR(30) NOT NULL DEFAULT 'RECIBIDO',
    motivo_revision TEXT,
    procesado_en TIMESTAMPTZ,
    revisado_por_perfil_id UUID REFERENCES public.perfiles(id) ON DELETE RESTRICT,
    asistencia_id UUID REFERENCES public.asistencias(id) ON DELETE RESTRICT,

    CONSTRAINT chk_ebc_estado_interpretado CHECK (
        estado_interpretado IN (
            'ENTRADA',
            'SALIDA',
            'INICIO_DESCANSO',
            'FIN_DESCANSO',
            'ESTADO_DESCONOCIDO',
            'ERROR_PARSEO'
        )
    ),
    CONSTRAINT chk_ebc_estado_procesamiento CHECK (
        estado_procesamiento IN (
            'RECIBIDO',
            'PROYECTADO',
            'PENDIENTE_CONFIGURACION',
            'PENDIENTE_REVISION',
            'PRUEBA_PRECORTE',
            'DESCARTADO_DUPLICADO',
            'RECHAZADO',
            'ERROR_PROCESAMIENTO'
        )
    ),
    CONSTRAINT chk_ebc_proyectado_coherencia CHECK (
        (estado_procesamiento <> 'PROYECTADO') OR
        (asistencia_id IS NOT NULL AND empleado_id IS NOT NULL AND fecha_hora_utc IS NOT NULL)
    ),
    CONSTRAINT chk_ebc_no_proyectado_sin_asistencia CHECK (
        (estado_procesamiento = 'PROYECTADO') OR
        (asistencia_id IS NULL)
    ),
    CONSTRAINT chk_ebc_sin_revisor_antes_resolucion CHECK (
        (estado_procesamiento IN ('PROYECTADO', 'DESCARTADO_DUPLICADO', 'RECHAZADO')) OR
        (revisado_por_perfil_id IS NULL)
    ),
    CONSTRAINT chk_ebc_cierre_manual_auditado CHECK (
        (estado_procesamiento NOT IN ('DESCARTADO_DUPLICADO', 'RECHAZADO')) OR
        (
            revisado_por_perfil_id IS NOT NULL
            AND motivo_revision IS NOT NULL
            AND pg_catalog.length(pg_catalog.btrim(motivo_revision)) >= 5
            AND procesado_en IS NOT NULL
        )
    )
);

COMMENT ON TABLE public.eventos_biometricos_crudos IS
    'Ledger inmutable de eventos biométricos recibidos del receptor ADMS; desacopla evidencia cruda de public.asistencias';

-- 3. Índices
CREATE INDEX IF NOT EXISTS idx_ebc_clave_marcaje
    ON public.eventos_biometricos_crudos(clave_marcaje, recibido_en_receptor_utc ASC)
    WHERE clave_marcaje IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_ebc_pendientes
    ON public.eventos_biometricos_crudos(estado_procesamiento, recibido_en_nolan_utc DESC)
    WHERE estado_procesamiento IN ('RECIBIDO', 'PENDIENTE_CONFIGURACION', 'PENDIENTE_REVISION', 'ERROR_PROCESAMIENTO');

CREATE INDEX IF NOT EXISTS idx_ebc_dispositivo_fecha
    ON public.eventos_biometricos_crudos(numero_serie, fecha_hora_utc DESC);

CREATE INDEX IF NOT EXISTS idx_ebc_empleado_fecha
    ON public.eventos_biometricos_crudos(empleado_id, fecha_hora_utc DESC)
    WHERE empleado_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_ebc_asistencia_unica
    ON public.eventos_biometricos_crudos(asistencia_id)
    WHERE asistencia_id IS NOT NULL;

-- 4. Triggers de inmutabilidad, máquina de estados estricta y anti-eliminación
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

DROP TRIGGER IF EXISTS tr_ebc_proteger_inmutabilidad ON public.eventos_biometricos_crudos;
CREATE TRIGGER tr_ebc_proteger_inmutabilidad
    BEFORE UPDATE ON public.eventos_biometricos_crudos
    FOR EACH ROW EXECUTE FUNCTION public.proteger_inmutabilidad_evento_biometrico();

CREATE OR REPLACE FUNCTION public.prohibir_eliminacion_evento_biometrico()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    RAISE EXCEPTION 'Eliminación física prohibida en tabla biométrica inmutable (%)', TG_TABLE_NAME;
END;
$$;

REVOKE ALL ON FUNCTION public.prohibir_eliminacion_evento_biometrico() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS tr_ebc_prohibir_delete ON public.eventos_biometricos_crudos;
CREATE TRIGGER tr_ebc_prohibir_delete
    BEFORE DELETE ON public.eventos_biometricos_crudos
    FOR EACH ROW EXECUTE FUNCTION public.prohibir_eliminacion_evento_biometrico();

DROP TRIGGER IF EXISTS tr_ebpc_prohibir_delete ON public.eventos_biometricos_precorte_conocidos;
CREATE TRIGGER tr_ebpc_prohibir_delete
    BEFORE DELETE ON public.eventos_biometricos_precorte_conocidos
    FOR EACH ROW EXECUTE FUNCTION public.prohibir_eliminacion_evento_biometrico();

-- 5. RLS y privilegios
ALTER TABLE public.eventos_biometricos_crudos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.eventos_biometricos_precorte_conocidos ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.eventos_biometricos_crudos FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.eventos_biometricos_crudos TO authenticated;
GRANT ALL ON public.eventos_biometricos_crudos TO service_role;

REVOKE ALL ON public.eventos_biometricos_precorte_conocidos FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.eventos_biometricos_precorte_conocidos TO authenticated;
GRANT ALL ON public.eventos_biometricos_precorte_conocidos TO service_role;

DROP POLICY IF EXISTS "ebc_admin_select" ON public.eventos_biometricos_crudos;
CREATE POLICY "ebc_admin_select"
    ON public.eventos_biometricos_crudos FOR SELECT
    TO authenticated
    USING (public.es_administrador());

DROP POLICY IF EXISTS "ebpc_admin_select" ON public.eventos_biometricos_precorte_conocidos;
CREATE POLICY "ebpc_admin_select"
    ON public.eventos_biometricos_precorte_conocidos FOR SELECT
    TO authenticated
    USING (public.es_administrador());

-- 6. Guardias fail-closed de RLS en ambas tablas del ledger
DO $$
DECLARE
    v_prev_sp TEXT;
    v_check RECORD;
    v_rls_enabled BOOLEAN;
    v_total INTEGER;
    v_pol RECORD;
    v_qual_norm TEXT;
BEGIN
    v_prev_sp := pg_catalog.current_setting('search_path');
    PERFORM pg_catalog.set_config('search_path', 'pg_catalog, pg_temp', true);

    FOR v_check IN
        SELECT * FROM (VALUES
            ('eventos_biometricos_crudos'::name, 'ebc_admin_select'::name),
            ('eventos_biometricos_precorte_conocidos'::name, 'ebpc_admin_select'::name)
        ) AS t(tbl_name, expected_policy)
    LOOP
        SELECT c.relrowsecurity
          INTO v_rls_enabled
          FROM pg_catalog.pg_class c
          JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relname = v_check.tbl_name;

        IF NOT COALESCE(v_rls_enabled, false) THEN
            PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);
            RAISE EXCEPTION 'RLS no habilitado en public.%', v_check.tbl_name;
        END IF;

        SELECT pg_catalog.count(*)
          INTO v_total
          FROM pg_catalog.pg_policies
         WHERE schemaname = 'public' AND tablename = v_check.tbl_name;

        IF v_total <> 1 THEN
            PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);
            RAISE EXCEPTION 'Se esperaba exactamente 1 política en public.%, encontradas: %. Revise políticas preexistentes.', v_check.tbl_name, v_total;
        END IF;

        SELECT policyname, permissive, cmd, roles, qual, with_check
          INTO v_pol
          FROM pg_catalog.pg_policies
         WHERE schemaname = 'public' AND tablename = v_check.tbl_name
         LIMIT 1;

        v_qual_norm := pg_catalog.regexp_replace(COALESCE(v_pol.qual, ''), '\s+', '', 'g');
        WHILE v_qual_norm ~ '^\(.*\)$' LOOP
            v_qual_norm := pg_catalog.substring(v_qual_norm FROM 2 FOR pg_catalog.length(v_qual_norm) - 2);
        END LOOP;

        IF v_pol.policyname <> v_check.expected_policy
            OR v_pol.permissive <> 'PERMISSIVE'
            OR v_pol.cmd <> 'SELECT'
            OR v_pol.roles IS DISTINCT FROM ARRAY['authenticated']::name[]
            OR v_qual_norm <> 'public.es_administrador()'
            OR v_pol.with_check IS NOT NULL
        THEN
            PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);
            RAISE EXCEPTION 'Política inválida en public.%: nombre=%, permissive=%, cmd=%, roles=%, qual=%, with_check=%',
                v_check.tbl_name, v_pol.policyname, v_pol.permissive, v_pol.cmd, v_pol.roles, v_pol.qual, v_pol.with_check;
        END IF;
    END LOOP;

    PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);
END;
$$;

-- 7. Guardia fail-closed de esquema completo (H1 — solo lectura, sin mutaciones)
DO $$
DECLARE
    v_prev_sp TEXT;
    v_missing TEXT;
    v_cnt INTEGER;
    v_def TEXT;
    v_pred TEXT;
    v_lits TEXT[];
    v_rec RECORD;
BEGIN
    v_prev_sp := pg_catalog.current_setting('search_path');
    PERFORM pg_catalog.set_config('search_path', 'pg_catalog, pg_temp', true);

    -- A. Columnas, tipos, nulabilidad y definición real de defaults en precorte_conocidos (6 cols)
    WITH expected(col, typ, nn, def_norm) AS (
        VALUES
            ('origen_event_uuid', 'uuid', true, ''),
            ('clave_marcaje', 'character varying(200)', true, ''),
            ('numero_serie', 'character varying(100)', true, ''),
            ('origen_mensaje_id', 'bigint', true, ''),
            ('motivo', 'text', true, ''),
            ('fecha_creacion', 'timestamp with time zone', true, 'now()')
    ),
    actual AS (
        SELECT a.attname AS col,
               pg_catalog.format_type(a.atttypid, a.atttypmod) AS typ,
               a.attnotnull AS nn,
               pg_catalog.regexp_replace(COALESCE(pg_catalog.pg_get_expr(d.adbin, d.adrelid), ''), '\s+', '', 'g') AS def_norm
          FROM pg_catalog.pg_attribute a
          JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
          JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
          LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
         WHERE n.nspname = 'public' AND c.relname = 'eventos_biometricos_precorte_conocidos'
           AND a.attnum > 0 AND NOT a.attisdropped
    )
    SELECT pg_catalog.string_agg(e.col, ', ')
      INTO v_missing
      FROM expected e
      LEFT JOIN actual a
        ON a.col = e.col AND a.typ = e.typ AND a.nn = e.nn AND a.def_norm = e.def_norm
     WHERE a.col IS NULL;

    IF v_missing IS NOT NULL THEN
        PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);
        RAISE EXCEPTION 'ESQUEMA_INCOMPATIBLE (precorte_conocidos): columnas/tipos/defaults no coinciden en: %', v_missing;
    END IF;

    SELECT pg_catalog.count(*) INTO v_cnt
      FROM pg_catalog.pg_attribute a
      JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname = 'eventos_biometricos_precorte_conocidos'
       AND a.attnum > 0 AND NOT a.attisdropped;
    IF v_cnt <> 6 THEN
        PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);
        RAISE EXCEPTION 'ESQUEMA_INCOMPATIBLE (precorte_conocidos): se esperaban 6 columnas, encontradas %', v_cnt;
    END IF;

    -- B. Columnas, tipos, nulabilidad y definición real de defaults en eventos_biometricos_crudos (27 cols)
    WITH expected(col, typ, nn, def_norm) AS (
        VALUES
            ('id', 'uuid', true, 'gen_random_uuid()'),
            ('origen_event_uuid', 'uuid', true, ''),
            ('origen_mensaje_id', 'bigint', false, ''),
            ('origen_numero_linea', 'integer', false, ''),
            ('origen_mensaje_sha256', 'character varying(64)', false, ''),
            ('numero_serie', 'character varying(100)', true, ''),
            ('codigo_biometrico_recibido', 'character varying(50)', false, ''),
            ('codigo_estado_original', 'character varying(20)', false, ''),
            ('estado_interpretado', 'character varying(30)', true, ''),
            ('fecha_hora_dispositivo', 'character varying(30)', false, ''),
            ('fecha_hora_utc', 'timestamp with time zone', false, ''),
            ('zona_horaria_referencia', 'character varying(64)', true, '''America/Merida''::charactervarying'),
            ('recibido_en_receptor_utc', 'timestamp with time zone', true, ''),
            ('recibido_en_nolan_utc', 'timestamp with time zone', true, 'now()'),
            ('clave_marcaje', 'character varying(200)', false, ''),
            ('linea_original', 'text', true, ''),
            ('payload_original', 'jsonb', true, ''),
            ('es_duplicado_probable', 'boolean', true, 'false'),
            ('duplicado_de_evento_id', 'uuid', false, ''),
            ('fecha_creacion', 'timestamp with time zone', true, 'now()'),
            ('dispositivo_id', 'uuid', false, ''),
            ('empleado_id', 'uuid', false, ''),
            ('estado_procesamiento', 'character varying(30)', true, '''RECIBIDO''::charactervarying'),
            ('motivo_revision', 'text', false, ''),
            ('procesado_en', 'timestamp with time zone', false, ''),
            ('revisado_por_perfil_id', 'uuid', false, ''),
            ('asistencia_id', 'uuid', false, '')
    ),
    actual AS (
        SELECT a.attname AS col,
               pg_catalog.format_type(a.atttypid, a.atttypmod) AS typ,
               a.attnotnull AS nn,
               pg_catalog.regexp_replace(COALESCE(pg_catalog.pg_get_expr(d.adbin, d.adrelid), ''), '\s+', '', 'g') AS def_norm
          FROM pg_catalog.pg_attribute a
          JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
          JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
          LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
         WHERE n.nspname = 'public' AND c.relname = 'eventos_biometricos_crudos'
           AND a.attnum > 0 AND NOT a.attisdropped
    )
    SELECT pg_catalog.string_agg(e.col, ', ')
      INTO v_missing
      FROM expected e
      LEFT JOIN actual a
        ON a.col = e.col AND a.typ = e.typ AND a.nn = e.nn AND a.def_norm = e.def_norm
     WHERE a.col IS NULL;

    IF v_missing IS NOT NULL THEN
        PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);
        RAISE EXCEPTION 'ESQUEMA_INCOMPATIBLE (eventos_biometricos_crudos): columnas/tipos/defaults no coinciden en: %', v_missing;
    END IF;

    SELECT pg_catalog.count(*) INTO v_cnt
      FROM pg_catalog.pg_attribute a
      JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname = 'eventos_biometricos_crudos'
       AND a.attnum > 0 AND NOT a.attisdropped;
    IF v_cnt <> 27 THEN
        PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);
        RAISE EXCEPTION 'ESQUEMA_INCOMPATIBLE (eventos_biometricos_crudos): se esperaban 27 columnas, encontradas %', v_cnt;
    END IF;

    -- C. PK y UNIQUE exactas en ambas tablas
    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint con
        JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = 'eventos_biometricos_precorte_conocidos' AND con.contype = 'p'
          AND pg_catalog.pg_get_constraintdef(con.oid) = 'PRIMARY KEY (origen_event_uuid)'
    ) OR NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint con
        JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = 'eventos_biometricos_precorte_conocidos' AND con.contype = 'u'
          AND pg_catalog.pg_get_constraintdef(con.oid) = 'UNIQUE (clave_marcaje)'
    ) OR NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint con
        JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = 'eventos_biometricos_crudos' AND con.contype = 'p'
          AND pg_catalog.pg_get_constraintdef(con.oid) = 'PRIMARY KEY (id)'
    ) OR NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint con
        JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = 'eventos_biometricos_crudos' AND con.contype = 'u'
          AND pg_catalog.pg_get_constraintdef(con.oid) = 'UNIQUE (origen_event_uuid)'
    ) THEN
        PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);
        RAISE EXCEPTION 'ESQUEMA_INCOMPATIBLE: faltan definiciones exactas de PK/UNIQUE en las tablas del ledger';
    END IF;

    -- D. Definición real y validación (convalidated = true) de las 6 CHECK en eventos_biometricos_crudos
    SELECT pg_catalog.pg_get_constraintdef(con.oid) INTO v_def
      FROM pg_catalog.pg_constraint con
      JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname = 'eventos_biometricos_crudos'
       AND con.contype = 'c' AND con.convalidated AND con.conname = 'chk_ebc_estado_interpretado';
    SELECT pg_catalog.array_agg(m[1] ORDER BY m[1]) INTO v_lits
      FROM pg_catalog.regexp_matches(COALESCE(v_def, ''), '''([^'']+)''', 'g') AS m;
    IF v_def IS NULL OR v_def NOT LIKE '%estado_interpretado%'
        OR v_lits IS DISTINCT FROM ARRAY['ENTRADA','ERROR_PARSEO','ESTADO_DESCONOCIDO','FIN_DESCANSO','INICIO_DESCANSO','SALIDA']
    THEN
        PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);
        RAISE EXCEPTION 'ESQUEMA_INCOMPATIBLE: definición inválida en chk_ebc_estado_interpretado (%)', v_def;
    END IF;

    SELECT pg_catalog.pg_get_constraintdef(con.oid) INTO v_def
      FROM pg_catalog.pg_constraint con
      JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname = 'eventos_biometricos_crudos'
       AND con.contype = 'c' AND con.convalidated AND con.conname = 'chk_ebc_estado_procesamiento';
    SELECT pg_catalog.array_agg(m[1] ORDER BY m[1]) INTO v_lits
      FROM pg_catalog.regexp_matches(COALESCE(v_def, ''), '''([^'']+)''', 'g') AS m;
    IF v_def IS NULL OR v_def NOT LIKE '%estado_procesamiento%'
        OR v_lits IS DISTINCT FROM ARRAY['DESCARTADO_DUPLICADO','ERROR_PROCESAMIENTO','PENDIENTE_CONFIGURACION','PENDIENTE_REVISION','PROYECTADO','PRUEBA_PRECORTE','RECHAZADO','RECIBIDO']
    THEN
        PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);
        RAISE EXCEPTION 'ESQUEMA_INCOMPATIBLE: definición inválida en chk_ebc_estado_procesamiento (%)', v_def;
    END IF;

    SELECT pg_catalog.regexp_replace(pg_catalog.pg_get_constraintdef(con.oid), '\s+', '', 'g') INTO v_def
      FROM pg_catalog.pg_constraint con
      JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname = 'eventos_biometricos_crudos'
       AND con.contype = 'c' AND con.convalidated AND con.conname = 'chk_ebc_proyectado_coherencia';
    IF v_def IS NULL
        OR v_def NOT LIKE '%estado_procesamiento%<>%''PROYECTADO''%'
        OR v_def NOT LIKE '%asistencia_idISNOTNULL%'
        OR v_def NOT LIKE '%empleado_idISNOTNULL%'
        OR v_def NOT LIKE '%fecha_hora_utcISNOTNULL%'
    THEN
        PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);
        RAISE EXCEPTION 'ESQUEMA_INCOMPATIBLE: definición inválida en chk_ebc_proyectado_coherencia (%)', v_def;
    END IF;

    SELECT pg_catalog.regexp_replace(pg_catalog.pg_get_constraintdef(con.oid), '\s+', '', 'g') INTO v_def
      FROM pg_catalog.pg_constraint con
      JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname = 'eventos_biometricos_crudos'
       AND con.contype = 'c' AND con.convalidated AND con.conname = 'chk_ebc_no_proyectado_sin_asistencia';
    IF v_def IS NULL
        OR v_def NOT LIKE '%estado_procesamiento%=%''PROYECTADO''%'
        OR v_def NOT LIKE '%asistencia_idISNULL%'
    THEN
        PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);
        RAISE EXCEPTION 'ESQUEMA_INCOMPATIBLE: definición inválida en chk_ebc_no_proyectado_sin_asistencia (%)', v_def;
    END IF;

    SELECT pg_catalog.pg_get_constraintdef(con.oid) INTO v_def
      FROM pg_catalog.pg_constraint con
      JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname = 'eventos_biometricos_crudos'
       AND con.contype = 'c' AND con.convalidated AND con.conname = 'chk_ebc_sin_revisor_antes_resolucion';
    SELECT pg_catalog.array_agg(m[1] ORDER BY m[1]) INTO v_lits
      FROM pg_catalog.regexp_matches(COALESCE(v_def, ''), '''([^'']+)''', 'g') AS m;
    IF v_def IS NULL
        OR v_lits IS DISTINCT FROM ARRAY['DESCARTADO_DUPLICADO','PROYECTADO','RECHAZADO']
        OR pg_catalog.regexp_replace(v_def, '\s+', '', 'g') NOT LIKE '%revisado_por_perfil_idISNULL%'
    THEN
        PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);
        RAISE EXCEPTION 'ESQUEMA_INCOMPATIBLE: definición inválida en chk_ebc_sin_revisor_antes_resolucion (%)', v_def;
    END IF;

    SELECT pg_catalog.pg_get_constraintdef(con.oid) INTO v_def
      FROM pg_catalog.pg_constraint con
      JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname = 'eventos_biometricos_crudos'
       AND con.contype = 'c' AND con.convalidated AND con.conname = 'chk_ebc_cierre_manual_auditado';
    SELECT pg_catalog.array_agg(m[1] ORDER BY m[1]) INTO v_lits
      FROM pg_catalog.regexp_matches(COALESCE(v_def, ''), '''([^'']+)''', 'g') AS m;
    IF v_def IS NULL
        OR v_lits IS DISTINCT FROM ARRAY['DESCARTADO_DUPLICADO','RECHAZADO']
        OR pg_catalog.regexp_replace(v_def, '\s+', '', 'g') NOT LIKE '%revisado_por_perfil_idISNOTNULL%'
        OR pg_catalog.regexp_replace(v_def, '\s+', '', 'g') NOT LIKE '%motivo_revisionISNOTNULL%'
        OR pg_catalog.regexp_replace(v_def, '\s+', '', 'g') NOT LIKE '%length(btrim(motivo_revision))>=5%'
        OR pg_catalog.regexp_replace(v_def, '\s+', '', 'g') NOT LIKE '%procesado_enISNOTNULL%'
    THEN
        PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);
        RAISE EXCEPTION 'ESQUEMA_INCOMPATIBLE: definición inválida en chk_ebc_cierre_manual_auditado (%)', v_def;
    END IF;

    -- E. Definición real de las 5 FKs: columna origen, tabla destino, columna destino (id), ON DELETE RESTRICT y validada
    WITH expected_fks(src_col, ref_table, ref_col) AS (
        VALUES
            ('dispositivo_id', 'dispositivos', 'id'),
            ('empleado_id', 'empleados', 'id'),
            ('duplicado_de_evento_id', 'eventos_biometricos_crudos', 'id'),
            ('revisado_por_perfil_id', 'perfiles', 'id'),
            ('asistencia_id', 'asistencias', 'id')
    )
    SELECT pg_catalog.string_agg(ef.src_col || '->' || ef.ref_table || '(' || ef.ref_col || ')', ', ')
      INTO v_missing
      FROM expected_fks ef
     WHERE NOT EXISTS (
         SELECT 1
           FROM pg_catalog.pg_constraint con
           JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
           JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
           JOIN pg_catalog.pg_class rc ON rc.oid = con.confrelid
           JOIN pg_catalog.pg_namespace rn ON rn.oid = rc.relnamespace
           JOIN pg_catalog.pg_attribute sa ON sa.attrelid = c.oid AND sa.attnum = con.conkey[1]
           JOIN pg_catalog.pg_attribute ra ON ra.attrelid = rc.oid AND ra.attnum = con.confkey[1]
          WHERE n.nspname = 'public' AND c.relname = 'eventos_biometricos_crudos'
            AND con.contype = 'f' AND con.convalidated AND con.confdeltype = 'r'
            AND pg_catalog.array_length(con.conkey, 1) = 1
            AND pg_catalog.array_length(con.confkey, 1) = 1
            AND sa.attname = ef.src_col
            AND rn.nspname = 'public' AND rc.relname = ef.ref_table
            AND ra.attname = ef.ref_col
     );
    IF v_missing IS NOT NULL THEN
        PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);
        RAISE EXCEPTION 'ESQUEMA_INCOMPATIBLE: FKs ON DELETE RESTRICT faltantes o incompatibles: %', v_missing;
    END IF;

    -- F. Definición real de los 5 índices: columnas, orden (ASC/DESC), unicidad y predicados parciales
    FOR v_rec IN
        SELECT * FROM (VALUES
            ('idx_ebc_clave_marcaje',     false, 'USING btree (clave_marcaje, recibido_en_receptor_utc)',         true,  'clave_marcaje'),
            ('idx_ebc_pendientes',        false, 'USING btree (estado_procesamiento, recibido_en_nolan_utc DESC)', true,  'estado_procesamiento'),
            ('idx_ebc_dispositivo_fecha', false, 'USING btree (numero_serie, fecha_hora_utc DESC)',                false, NULL),
            ('idx_ebc_empleado_fecha',    false, 'USING btree (empleado_id, fecha_hora_utc DESC)',                 true,  'empleado_id'),
            ('idx_ebc_asistencia_unica',  true,  'USING btree (asistencia_id)',                                    true,  'asistencia_id')
        ) AS t(idx_name, expect_unique, expect_key_clause, expect_partial, pred_col)
    LOOP
        SELECT pg_catalog.pg_get_indexdef(i.indexrelid),
               pg_catalog.pg_get_expr(i.indpred, i.indrelid)
          INTO v_def, v_pred
          FROM pg_catalog.pg_index i
          JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
          JOIN pg_catalog.pg_class tc ON tc.oid = i.indrelid
          JOIN pg_catalog.pg_namespace n ON n.oid = tc.relnamespace
         WHERE n.nspname = 'public' AND tc.relname = 'eventos_biometricos_crudos'
           AND ic.relname = v_rec.idx_name
           AND i.indisvalid AND i.indisready
           AND i.indisunique = v_rec.expect_unique;

        IF v_def IS NULL OR pg_catalog.strpos(v_def, v_rec.expect_key_clause) = 0 THEN
            PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);
            RAISE EXCEPTION 'ESQUEMA_INCOMPATIBLE: índice % ausente o definición incompatible (%)', v_rec.idx_name, v_def;
        END IF;

        IF v_rec.expect_partial AND v_pred IS NULL THEN
            PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);
            RAISE EXCEPTION 'ESQUEMA_INCOMPATIBLE: índice % debe ser parcial (WHERE ...)', v_rec.idx_name;
        END IF;

        IF NOT v_rec.expect_partial AND v_pred IS NOT NULL THEN
            PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);
            RAISE EXCEPTION 'ESQUEMA_INCOMPATIBLE: índice % no debe tener predicado parcial (%)', v_rec.idx_name, v_pred;
        END IF;

        IF v_rec.idx_name = 'idx_ebc_pendientes' THEN
            SELECT pg_catalog.array_agg(m[1] ORDER BY m[1]) INTO v_lits
              FROM pg_catalog.regexp_matches(v_pred, '''([^'']+)''', 'g') AS m;
            IF v_lits IS DISTINCT FROM ARRAY['ERROR_PROCESAMIENTO','PENDIENTE_CONFIGURACION','PENDIENTE_REVISION','RECIBIDO'] THEN
                PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);
                RAISE EXCEPTION 'ESQUEMA_INCOMPATIBLE: predicado inválido en idx_ebc_pendientes (%)', v_pred;
            END IF;
        ELSIF v_rec.expect_partial THEN
            IF pg_catalog.regexp_replace(v_pred, '\s+', '', 'g') NOT LIKE '%' || v_rec.pred_col || 'ISNOTNULL%' THEN
                PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);
                RAISE EXCEPTION 'ESQUEMA_INCOMPATIBLE: predicado inválido en % (%)', v_rec.idx_name, v_pred;
            END IF;
        END IF;
    END LOOP;

    -- G. Definición real de los 3 triggers: tabla, función (esquema + nombre), BEFORE EACH ROW, evento y habilitado
    FOR v_rec IN
        SELECT * FROM (VALUES
            ('eventos_biometricos_crudos',            'tr_ebc_proteger_inmutabilidad', 'proteger_inmutabilidad_evento_biometrico', 16),
            ('eventos_biometricos_crudos',            'tr_ebc_prohibir_delete',        'prohibir_eliminacion_evento_biometrico',   8),
            ('eventos_biometricos_precorte_conocidos','tr_ebpc_prohibir_delete',       'prohibir_eliminacion_evento_biometrico',   8)
        ) AS t(tbl_name, trg_name, fn_name, event_bit)
    LOOP
        IF NOT EXISTS (
            SELECT 1
              FROM pg_catalog.pg_trigger t
              JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
              JOIN pg_catalog.pg_namespace cn ON cn.oid = c.relnamespace
              JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
              JOIN pg_catalog.pg_namespace pn ON pn.oid = p.pronamespace
             WHERE cn.nspname = 'public' AND c.relname = v_rec.tbl_name
               AND t.tgname = v_rec.trg_name
               AND NOT t.tgisinternal
               AND t.tgenabled = 'O'
               AND pn.nspname = 'public' AND p.proname = v_rec.fn_name
               AND (t.tgtype & 1) <> 0
               AND (t.tgtype & 2) <> 0
               AND (t.tgtype & v_rec.event_bit) <> 0
        ) THEN
            PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);
            RAISE EXCEPTION 'ESQUEMA_INCOMPATIBLE: trigger obligatorio %.% (-> public.%) ausente, deshabilitado o con evento incorrecto',
                v_rec.tbl_name, v_rec.trg_name, v_rec.fn_name;
        END IF;
    END LOOP;

    PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);
END;
$$;

COMMIT;
