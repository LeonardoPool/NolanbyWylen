-- =============================================================================
-- PROYECTO: NOLAN by WYLEN
-- MIGRACIÓN: 20261208000004_vinculaciones_biometricas.sql
-- ALCANCE: F2 — Tabla public.vinculaciones_biometricas para relacionar de forma
--          explícita, literal, auditable e histórica a empleados con dispositivos
--          biométricos y sus PIN físicos, sin modificar empleados.codigo_biometrico,
--          ni alterar T1/T2 ni registros históricos.
-- =============================================================================

BEGIN;

-- =============================================================================
-- 1. Tabla principal: public.vinculaciones_biometricas
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.vinculaciones_biometricas (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empleado_id UUID NOT NULL REFERENCES public.empleados(id) ON DELETE RESTRICT,
    dispositivo_id UUID NOT NULL REFERENCES public.dispositivos(id) ON DELETE RESTRICT,
    codigo_biometrico VARCHAR(50) NOT NULL,
    activo BOOLEAN NOT NULL DEFAULT true,
    fecha_vinculacion TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
    fecha_desactivacion TIMESTAMPTZ,
    creado_por_perfil_id UUID NOT NULL REFERENCES public.perfiles(id) ON DELETE RESTRICT,
    desactivado_por_perfil_id UUID REFERENCES public.perfiles(id) ON DELETE RESTRICT,
    motivo_baja TEXT,
    reemplazada_por_id UUID REFERENCES public.vinculaciones_biometricas(id)
        ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
    observaciones TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),

    -- El PIN es siempre texto literal (preserva ceros iniciales: '001' <> '01' <> '1').
    -- Rechaza vacíos, longitud > 50, espacios y prefijos sintéticos heredados EMP_ / FACE_.
    CONSTRAINT chk_vb_codigo_formato CHECK (
        pg_catalog.char_length(codigo_biometrico) BETWEEN 1 AND 50
        AND codigo_biometrico = pg_catalog.btrim(codigo_biometrico)
        AND codigo_biometrico !~ '\s'
        AND codigo_biometrico !~* '^(EMP_|FACE_)'
    ),

    -- Coherencia estricta entre activo y campos de baja/desactivación.
    CONSTRAINT chk_vb_estado_coherencia CHECK (
        (
            activo = true
            AND fecha_desactivacion IS NULL
            AND desactivado_por_perfil_id IS NULL
            AND motivo_baja IS NULL
            AND reemplazada_por_id IS NULL
        )
        OR (
            activo = false
            AND fecha_desactivacion IS NOT NULL
            AND desactivado_por_perfil_id IS NOT NULL
            AND motivo_baja IS NOT NULL
            AND pg_catalog.length(pg_catalog.btrim(motivo_baja)) >= 5
        )
    ),

    -- Coherencia cronológica de vigencia.
    CONSTRAINT chk_vb_fechas_orden CHECK (
        fecha_desactivacion IS NULL OR fecha_desactivacion >= fecha_vinculacion
    ),

    -- Impide que una vinculación se reemplace a sí misma.
    CONSTRAINT chk_vb_no_auto_reemplazo CHECK (
        reemplazada_por_id IS NULL OR reemplazada_por_id <> id
    )
);

COMMENT ON TABLE public.vinculaciones_biometricas IS
    'Vinculaciones explícitas y auditables entre empleados, dispositivos biométricos y PIN físicos literales con preservación de historial';
COMMENT ON COLUMN public.vinculaciones_biometricas.codigo_biometrico IS
    'PIN físico literal emitido por el dispositivo (texto exacto; 001, 01 y 1 son valores distintos)';
COMMENT ON COLUMN public.vinculaciones_biometricas.reemplazada_por_id IS
    'Referencia auditable a la nueva vinculación creada cuando se reemplaza o corrige una existente';

-- =============================================================================
-- 2. Índices únicos parciales e índices operativos
-- =============================================================================

-- Un mismo PIN no puede identificar simultáneamente a dos empleados en el mismo dispositivo.
CREATE UNIQUE INDEX IF NOT EXISTS uq_vb_dispositivo_codigo_activo
    ON public.vinculaciones_biometricas (dispositivo_id, codigo_biometrico)
    WHERE activo = true;

-- Un mismo empleado solo puede tener un PIN activo por dispositivo (sí puede tener varios dispositivos).
CREATE UNIQUE INDEX IF NOT EXISTS uq_vb_empleado_dispositivo_activo
    ON public.vinculaciones_biometricas (empleado_id, dispositivo_id)
    WHERE activo = true;

-- Consultas por empleado (activas e historial).
CREATE INDEX IF NOT EXISTS idx_vb_empleado_activo
    ON public.vinculaciones_biometricas (empleado_id, activo, fecha_vinculacion DESC);

-- Consultas de historial de asignaciones de un PIN en un dispositivo.
CREATE INDEX IF NOT EXISTS idx_vb_dispositivo_historial
    ON public.vinculaciones_biometricas (dispositivo_id, codigo_biometrico, fecha_vinculacion DESC);

-- Navegación e integridad 1:1 de cadena de reemplazos (dos filas históricas no pueden apuntar al mismo reemplazo).
CREATE UNIQUE INDEX IF NOT EXISTS uq_vb_reemplazada_por
    ON public.vinculaciones_biometricas (reemplazada_por_id)
    WHERE reemplazada_por_id IS NOT NULL;

-- =============================================================================
-- 3. Triggers de autorización administrativa, inmutabilidad y anti-borrado
-- =============================================================================

CREATE OR REPLACE FUNCTION public.validar_alta_vinculacion_biometrica()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF NEW.activo IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'ALTA_INVALIDA: una vinculación biométrica nueva debe crearse con activo = true';
    END IF;

    IF NOT EXISTS (
        SELECT 1
          FROM public.perfiles AS pf
         WHERE pf.id = NEW.creado_por_perfil_id
           AND pf.rol = 'ADMINISTRADOR'
           AND pf.activo = true
    ) THEN
        RAISE EXCEPTION 'PERMISO_DENEGADO: creado_por_perfil_id (%) no corresponde a un ADMINISTRADOR activo', NEW.creado_por_perfil_id;
    END IF;

    IF NOT EXISTS (
        SELECT 1
          FROM public.empleados AS emp
         WHERE emp.id = NEW.empleado_id
           AND emp.activo = true
    ) THEN
        RAISE EXCEPTION 'EMPLEADO_INACTIVO_O_INEXISTENTE: empleado_id (%) no existe o no está activo', NEW.empleado_id;
    END IF;

    IF NOT EXISTS (
        SELECT 1
          FROM public.dispositivos AS disp
         WHERE disp.id = NEW.dispositivo_id
           AND disp.activo = true
    ) THEN
        RAISE EXCEPTION 'DISPOSITIVO_INACTIVO_O_INEXISTENTE: dispositivo_id (%) no existe o no está activo', NEW.dispositivo_id;
    END IF;

    NEW.fecha_vinculacion := COALESCE(NEW.fecha_vinculacion, pg_catalog.now());
    NEW.created_at := COALESCE(NEW.created_at, pg_catalog.now());
    NEW.updated_at := NEW.created_at;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.validar_alta_vinculacion_biometrica() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS tr_vb_validar_alta ON public.vinculaciones_biometricas;
CREATE TRIGGER tr_vb_validar_alta
    BEFORE INSERT ON public.vinculaciones_biometricas
    FOR EACH ROW EXECUTE FUNCTION public.validar_alta_vinculacion_biometrica();

CREATE OR REPLACE FUNCTION public.proteger_historial_vinculacion_biometrica()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    -- Identidad y evidencia original completamente inmutables.
    IF NEW.id IS DISTINCT FROM OLD.id
        OR NEW.empleado_id IS DISTINCT FROM OLD.empleado_id
        OR NEW.dispositivo_id IS DISTINCT FROM OLD.dispositivo_id
        OR NEW.codigo_biometrico IS DISTINCT FROM OLD.codigo_biometrico
        OR NEW.fecha_vinculacion IS DISTINCT FROM OLD.fecha_vinculacion
        OR NEW.creado_por_perfil_id IS DISTINCT FROM OLD.creado_por_perfil_id
        OR NEW.observaciones IS DISTINCT FROM OLD.observaciones
        OR NEW.created_at IS DISTINCT FROM OLD.created_at
    THEN
        RAISE EXCEPTION 'INMUTABILIDAD_VIOLADA: la identidad y trazabilidad original de una vinculación no pueden modificarse';
    END IF;

    -- Una vinculación desactivada es terminal (para re-vincular debe crearse una nueva fila).
    IF OLD.activo = false THEN
        RAISE EXCEPTION 'TRANSICION_PROHIBIDA: una vinculación desactivada es terminal y no puede modificarse ni reactivarse';
    END IF;

    -- Única transición permitida: activa (true) -> inactiva (false).
    IF NEW.activo IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'TRANSICION_PROHIBIDA: únicamente se permite desactivar una vinculación activa (true -> false)';
    END IF;

    IF NEW.desactivado_por_perfil_id IS NULL
        OR NEW.motivo_baja IS NULL
        OR pg_catalog.length(pg_catalog.btrim(NEW.motivo_baja)) < 5
    THEN
        RAISE EXCEPTION 'BAJA_INCOMPLETA: desactivar exige desactivado_por_perfil_id y motivo_baja (>= 5 caracteres)';
    END IF;

    IF NOT EXISTS (
        SELECT 1
          FROM public.perfiles AS pf
         WHERE pf.id = NEW.desactivado_por_perfil_id
           AND pf.rol = 'ADMINISTRADOR'
           AND pf.activo = true
    ) THEN
        RAISE EXCEPTION 'PERMISO_DENEGADO: desactivado_por_perfil_id (%) no corresponde a un ADMINISTRADOR activo', NEW.desactivado_por_perfil_id;
    END IF;

    -- Fecha autoritativa fijada siempre por PostgreSQL, nunca anterior a fecha_vinculacion.
    NEW.fecha_desactivacion := GREATEST(pg_catalog.now(), OLD.fecha_vinculacion);
    NEW.motivo_baja := pg_catalog.btrim(NEW.motivo_baja);
    NEW.updated_at := NEW.fecha_desactivacion;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.proteger_historial_vinculacion_biometrica() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS tr_vb_proteger_historial ON public.vinculaciones_biometricas;
CREATE TRIGGER tr_vb_proteger_historial
    BEFORE UPDATE ON public.vinculaciones_biometricas
    FOR EACH ROW EXECUTE FUNCTION public.proteger_historial_vinculacion_biometrica();

CREATE OR REPLACE FUNCTION public.prohibir_eliminacion_vinculacion_biometrica()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    RAISE EXCEPTION 'ELIMINACION_PROHIBIDA: las vinculaciones biométricas preservan historial y no pueden eliminarse físicamente';
END;
$$;

REVOKE ALL ON FUNCTION public.prohibir_eliminacion_vinculacion_biometrica() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS tr_vb_prohibir_delete ON public.vinculaciones_biometricas;
CREATE TRIGGER tr_vb_prohibir_delete
    BEFORE DELETE ON public.vinculaciones_biometricas
    FOR EACH ROW EXECUTE FUNCTION public.prohibir_eliminacion_vinculacion_biometrica();

-- Auditoría atómica e incondicional en la misma transacción para cada alta y baja.
-- No existe ningún mecanismo ni variable de sesión capaz de omitir este trigger.
-- Cualquier error al escribir en public.registros_auditoria provoca ROLLBACK completo de la operación.
CREATE OR REPLACE FUNCTION public.auditar_operacion_vinculacion_biometrica()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        INSERT INTO public.registros_auditoria (
            perfil_id,
            accion,
            tabla_afectada,
            registro_afectado_id,
            valores_previos,
            valores_nuevos
        )
        VALUES (
            NEW.creado_por_perfil_id,
            'VINCULACION_BIOMETRICA_CREADA',
            'vinculaciones_biometricas',
            NEW.id,
            NULL,
            pg_catalog.jsonb_build_object(
                'id', NEW.id,
                'empleado_id', NEW.empleado_id,
                'dispositivo_id', NEW.dispositivo_id,
                'codigo_biometrico', NEW.codigo_biometrico,
                'activo', NEW.activo,
                'fecha_vinculacion', NEW.fecha_vinculacion,
                'observaciones', NEW.observaciones
            )
        );
        RETURN NULL;
    END IF;

    IF TG_OP = 'UPDATE' AND OLD.activo = true AND NEW.activo = false THEN
        INSERT INTO public.registros_auditoria (
            perfil_id,
            accion,
            tabla_afectada,
            registro_afectado_id,
            valores_previos,
            valores_nuevos
        )
        VALUES (
            NEW.desactivado_por_perfil_id,
            'VINCULACION_BIOMETRICA_DESACTIVADA',
            'vinculaciones_biometricas',
            NEW.id,
            pg_catalog.jsonb_build_object(
                'id', OLD.id,
                'empleado_id', OLD.empleado_id,
                'dispositivo_id', OLD.dispositivo_id,
                'codigo_biometrico', OLD.codigo_biometrico,
                'activo', OLD.activo,
                'fecha_vinculacion', OLD.fecha_vinculacion
            ),
            pg_catalog.jsonb_build_object(
                'id', NEW.id,
                'activo', NEW.activo,
                'fecha_desactivacion', NEW.fecha_desactivacion,
                'desactivado_por_perfil_id', NEW.desactivado_por_perfil_id,
                'motivo_baja', NEW.motivo_baja,
                'reemplazada_por_id', NEW.reemplazada_por_id
            )
        );
        RETURN NULL;
    END IF;

    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.auditar_operacion_vinculacion_biometrica() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS tr_vb_auditar_operacion ON public.vinculaciones_biometricas;
CREATE TRIGGER tr_vb_auditar_operacion
    AFTER INSERT OR UPDATE ON public.vinculaciones_biometricas
    FOR EACH ROW EXECUTE FUNCTION public.auditar_operacion_vinculacion_biometrica();

-- =============================================================================
-- 4. RPC atómica de reemplazo/corrección (exclusiva de service_role)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.reemplazar_vinculacion_biometrica(
    p_vinculacion_id UUID,
    p_perfil_admin_id UUID,
    p_motivo_baja TEXT,
    p_nuevo_codigo_biometrico VARCHAR,
    p_nuevo_empleado_id UUID DEFAULT NULL,
    p_nuevo_dispositivo_id UUID DEFAULT NULL,
    p_observaciones TEXT DEFAULT NULL
)
RETURNS TABLE (
    vinculacion_anterior_id UUID,
    nueva_vinculacion_id UUID
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_old public.vinculaciones_biometricas%ROWTYPE;
    v_emp_id UUID;
    v_disp_id UUID;
    v_new_id UUID;
    v_now TIMESTAMPTZ := pg_catalog.now();
    v_motivo_limpio TEXT;
    v_obs_limpia TEXT;
BEGIN
    IF p_perfil_admin_id IS NULL OR NOT EXISTS (
        SELECT 1
          FROM public.perfiles AS pf
         WHERE pf.id = p_perfil_admin_id
           AND pf.rol = 'ADMINISTRADOR'
           AND pf.activo = true
    ) THEN
        RAISE EXCEPTION 'PERMISO_DENEGADO: el perfil no corresponde a un ADMINISTRADOR activo';
    END IF;

    v_motivo_limpio := pg_catalog.btrim(COALESCE(p_motivo_baja, ''));
    IF pg_catalog.length(v_motivo_limpio) < 5 THEN
        RAISE EXCEPTION 'MOTIVO_OBLIGATORIO: el motivo de baja debe tener al menos 5 caracteres';
    END IF;

    IF p_nuevo_codigo_biometrico IS NULL
        OR pg_catalog.char_length(p_nuevo_codigo_biometrico) = 0
        OR pg_catalog.char_length(p_nuevo_codigo_biometrico) > 50
        OR p_nuevo_codigo_biometrico <> pg_catalog.btrim(p_nuevo_codigo_biometrico)
        OR p_nuevo_codigo_biometrico ~ '\s'
        OR p_nuevo_codigo_biometrico ~* '^(EMP_|FACE_)'
    THEN
        RAISE EXCEPTION 'CODIGO_BIOMETRICO_INVALIDO: PIN literal inválido, vacío, > 50 caracteres o con prefijo sintético prohibido';
    END IF;

    SELECT *
      INTO v_old
      FROM public.vinculaciones_biometricas AS vb
     WHERE vb.id = p_vinculacion_id
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'VINCULACION_NO_ENCONTRADA: %', p_vinculacion_id;
    END IF;

    IF NOT v_old.activo THEN
        RAISE EXCEPTION 'VINCULACION_YA_INACTIVA: la vinculación % ya fue desactivada', p_vinculacion_id;
    END IF;

    v_emp_id := COALESCE(p_nuevo_empleado_id, v_old.empleado_id);
    v_disp_id := COALESCE(p_nuevo_dispositivo_id, v_old.dispositivo_id);

    IF v_emp_id = v_old.empleado_id
        AND v_disp_id = v_old.dispositivo_id
        AND p_nuevo_codigo_biometrico = v_old.codigo_biometrico
    THEN
        RAISE EXCEPTION 'REEMPLAZO_SIN_CAMBIOS: la vinculación sustituta es idéntica a la actual';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.empleados AS emp WHERE emp.id = v_emp_id AND emp.activo = true
    ) THEN
        RAISE EXCEPTION 'EMPLEADO_INACTIVO_O_INEXISTENTE: %', v_emp_id;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.dispositivos AS disp WHERE disp.id = v_disp_id AND disp.activo = true
    ) THEN
        RAISE EXCEPTION 'DISPOSITIVO_INACTIVO_O_INEXISTENTE: %', v_disp_id;
    END IF;

    v_obs_limpia := NULLIF(pg_catalog.btrim(COALESCE(p_observaciones, '')), '');
    v_new_id := pg_catalog.gen_random_uuid();
    v_now := GREATEST(v_now, v_old.fecha_vinculacion);

    -- Desactiva la vinculación anterior liberando los índices únicos parciales y enlazando reemplazada_por_id (FK diferida).
    -- tr_vb_auditar_operacion auditará incondicionalmente esta baja en la misma transacción.
    UPDATE public.vinculaciones_biometricas
       SET activo = false,
           desactivado_por_perfil_id = p_perfil_admin_id,
           motivo_baja = v_motivo_limpio,
           reemplazada_por_id = v_new_id
     WHERE id = v_old.id;

    -- Inserta la nueva vinculación activa en la misma transacción atómica.
    -- tr_vb_auditar_operacion auditará incondicionalmente esta alta en la misma transacción.
    INSERT INTO public.vinculaciones_biometricas (
        id,
        empleado_id,
        dispositivo_id,
        codigo_biometrico,
        activo,
        fecha_vinculacion,
        creado_por_perfil_id,
        observaciones,
        created_at,
        updated_at
    )
    VALUES (
        v_new_id,
        v_emp_id,
        v_disp_id,
        p_nuevo_codigo_biometrico,
        true,
        v_now,
        p_perfil_admin_id,
        v_obs_limpia,
        v_now,
        v_now
    );

    -- Registra además el evento consolidado de reemplazo vinculando ambos registros en la misma transacción.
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
        'VINCULACION_BIOMETRICA_REEMPLAZADA',
        'vinculaciones_biometricas',
        v_old.id,
        pg_catalog.jsonb_build_object(
            'id', v_old.id,
            'empleado_id', v_old.empleado_id,
            'dispositivo_id', v_old.dispositivo_id,
            'codigo_biometrico', v_old.codigo_biometrico,
            'activo', true
        ),
        pg_catalog.jsonb_build_object(
            'vinculacion_anterior_id', v_old.id,
            'nueva_vinculacion_id', v_new_id,
            'empleado_id', v_emp_id,
            'dispositivo_id', v_disp_id,
            'codigo_biometrico', p_nuevo_codigo_biometrico,
            'fecha_desactivacion', v_now,
            'motivo_baja', v_motivo_limpio,
            'observaciones', v_obs_limpia
        )
    );

    RETURN QUERY SELECT v_old.id, v_new_id;
END;
$$;

REVOKE ALL ON FUNCTION public.reemplazar_vinculacion_biometrica(
    UUID, UUID, TEXT, VARCHAR, UUID, UUID, TEXT
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.reemplazar_vinculacion_biometrica(
    UUID, UUID, TEXT, VARCHAR, UUID, UUID, TEXT
) TO service_role;

-- =============================================================================
-- 5. RLS, privilegios y guardia fail-closed
-- =============================================================================
ALTER TABLE public.vinculaciones_biometricas ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.vinculaciones_biometricas FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vinculaciones_biometricas TO authenticated;
GRANT ALL ON public.vinculaciones_biometricas TO service_role;

DROP POLICY IF EXISTS "vb_admin_select" ON public.vinculaciones_biometricas;
CREATE POLICY "vb_admin_select"
    ON public.vinculaciones_biometricas FOR SELECT
    TO authenticated
    USING (public.es_administrador());

DO $$
DECLARE
    v_prev_sp TEXT;
    v_rls_enabled BOOLEAN;
    v_total INTEGER;
    v_pol RECORD;
    v_qual_norm TEXT;
BEGIN
    v_prev_sp := pg_catalog.current_setting('search_path');
    PERFORM pg_catalog.set_config('search_path', 'pg_catalog, pg_temp', true);

    SELECT c.relrowsecurity
      INTO v_rls_enabled
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname = 'vinculaciones_biometricas';

    IF NOT COALESCE(v_rls_enabled, false) THEN
        PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);
        RAISE EXCEPTION 'RLS no habilitado en public.vinculaciones_biometricas';
    END IF;

    SELECT pg_catalog.count(*)
      INTO v_total
      FROM pg_catalog.pg_policies
     WHERE schemaname = 'public' AND tablename = 'vinculaciones_biometricas';

    IF v_total <> 1 THEN
        PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);
        RAISE EXCEPTION 'Se esperaba exactamente 1 política en public.vinculaciones_biometricas, encontradas: %', v_total;
    END IF;

    SELECT policyname, permissive, cmd, roles, qual, with_check
      INTO v_pol
      FROM pg_catalog.pg_policies
     WHERE schemaname = 'public' AND tablename = 'vinculaciones_biometricas'
     LIMIT 1;

    v_qual_norm := pg_catalog.regexp_replace(COALESCE(v_pol.qual, ''), '\s+', '', 'g');
    WHILE v_qual_norm ~ '^\(.*\)$' LOOP
        v_qual_norm := pg_catalog.substring(v_qual_norm, 2, pg_catalog.length(v_qual_norm) - 2);
    END LOOP;

    PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);

    IF v_pol.policyname <> 'vb_admin_select'
        OR v_pol.permissive <> 'PERMISSIVE'
        OR v_pol.cmd <> 'SELECT'
        OR v_pol.roles IS DISTINCT FROM ARRAY['authenticated']::name[]
        OR v_qual_norm <> 'public.es_administrador()'
        OR v_pol.with_check IS NOT NULL
    THEN
        RAISE EXCEPTION 'Política inválida en public.vinculaciones_biometricas: nombre=%, permissive=%, cmd=%, roles=%, qual=%, with_check=%',
            v_pol.policyname, v_pol.permissive, v_pol.cmd, v_pol.roles, v_pol.qual, v_pol.with_check;
    END IF;
END;
$$;

COMMIT;

