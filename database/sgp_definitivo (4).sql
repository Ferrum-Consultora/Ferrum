-- =====================================================================
-- SGP Serfamilia · Base de datos DEFINITIVA (PostgreSQL 16)
--
-- Un solo archivo con todo: esquema + datos de desarrollo.
--   PARTE 1 · Esquema  (sin financiador: roles ADMINISTRADOR, SUPERVISOR y TECNICO; supervisión por proyecto)
--   PARTE 2 · Datos de desarrollo (nunca en producción). Contraseña de todas las cuentas: Serfamilia2026
--
-- Cómo usarlo (pgAdmin → Query Tool, con una base NUEVA y VACÍA):
--   1. Crear la base:   CREATE DATABASE serfamilia;
--   2. Conectarse a esa base, abrir este archivo y ejecutarlo completo (F5).
--   3. Si algo falla: borrar la base, crearla de nuevo y repetir. No se ejecuta sobre una base con tablas.
--
-- Para una base que ya existe y tiene datos, usar en su lugar upgrade_modelo_actual.sql.
-- La PARTE 2 se puede ejecutar sola y varias veces: no duplica nada.
-- =====================================================================

-- Seguridad: este archivo crea todo desde cero
DO $$
BEGIN
  IF to_regclass('public.usuarios') IS NOT NULL THEN
    RAISE EXCEPTION 'Esta base ya tiene tablas. Usa una base nueva y vacía, o upgrade_modelo_actual.sql para actualizar la existente.';
  END IF;
END $$;

-- =====================================================================
-- PARTE 1 · ESQUEMA
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS citext;     -- emails sin distinguir mayúsculas
CREATE EXTENSION IF NOT EXISTS pgcrypto;   -- crypt() para el seed de desarrollo

-- ---------------------------------------------------------------------
-- 1. TIPOS ENUMERADOS
-- ---------------------------------------------------------------------
CREATE TYPE rol_usuario      AS ENUM ('ADMINISTRADOR', 'SUPERVISOR', 'TECNICO');
CREATE TYPE moneda_tipo      AS ENUM ('BOB', 'USD', 'EUR');    -- RF-02
CREATE TYPE estado_proyecto  AS ENUM ('PLANIFICACION', 'EN_EJECUCION', 'PAUSADO', 'CERRADO');
CREATE TYPE estado_actividad AS ENUM ('PENDIENTE', 'EN_CURSO', 'COMPLETADA', 'RETRASADA');
CREATE TYPE estado_tarea     AS ENUM ('PENDIENTE', 'EN_CURSO', 'COMPLETADA');
CREATE TYPE estado_avance    AS ENUM ('BORRADOR', 'ENVIADO', 'APROBADO', 'OBSERVADO', 'ANULADO');
CREATE TYPE estado_solicitud AS ENUM ('PENDIENTE', 'APROBADA', 'RECHAZADA');
CREATE TYPE estado_tramo     AS ENUM ('PENDIENTE', 'HABILITADO', 'DESEMBOLSADO');
CREATE TYPE tipo_condicion   AS ENUM ('IOV', 'RESULTADO', 'PROYECTO');
CREATE TYPE tipo_cronograma  AS ENUM ('CONTINUO', 'DISCRETO');  -- RF-06 / cronograma de actividades

-- ---------------------------------------------------------------------
-- 2. FUNCIÓN GENÉRICA updated_at
-- ---------------------------------------------------------------------
CREATE FUNCTION fn_set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------------
-- 3. IDENTIDAD Y ACCESO
-- ---------------------------------------------------------------------
CREATE TABLE usuarios (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email                 citext       NOT NULL,
  password_hash         varchar(100) NOT NULL,            -- bcrypt, costo >= 12 (ADR-004)
  nombre                varchar(150) NOT NULL,
  rol                   rol_usuario  NOT NULL,
  activo                boolean      NOT NULL DEFAULT true,
  intentos_fallidos     smallint     NOT NULL DEFAULT 0 CHECK (intentos_fallidos >= 0),
  bloqueado_hasta       timestamptz,
  debe_cambiar_password boolean      NOT NULL DEFAULT false,
  ultimo_login_at       timestamptz,
  created_at            timestamptz  NOT NULL DEFAULT now(),
  updated_at            timestamptz  NOT NULL DEFAULT now(),
  deleted_at            timestamptz
);
CREATE UNIQUE INDEX uq_usuarios_email ON usuarios (email) WHERE deleted_at IS NULL;
CREATE INDEX ix_usuarios_rol ON usuarios (rol) WHERE deleted_at IS NULL;

-- Refresh tokens rotativos (ADR-004). familia_id permite revocar toda la
-- cadena si se detecta reutilización de un token ya rotado.
CREATE TABLE refresh_tokens (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id      uuid        NOT NULL REFERENCES usuarios (id) ON DELETE CASCADE,
  familia_id      uuid        NOT NULL,
  token_hash      char(64)    NOT NULL UNIQUE,              -- SHA-256 hex del token
  expira_at       timestamptz NOT NULL,
  revocado_at     timestamptz,
  reemplazado_por uuid REFERENCES refresh_tokens (id) ON DELETE SET NULL,
  ip              inet,
  user_agent      varchar(300),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_refresh_usuario ON refresh_tokens (usuario_id);
CREATE INDEX ix_refresh_familia ON refresh_tokens (familia_id);

CREATE TABLE password_reset_tokens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id uuid        NOT NULL REFERENCES usuarios (id) ON DELETE CASCADE,
  token_hash char(64)    NOT NULL UNIQUE,
  expira_at  timestamptz NOT NULL,
  usado_at   timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_reset_usuario ON password_reset_tokens (usuario_id);

-- ---------------------------------------------------------------------
-- 4. PROYECTOS Y EQUIPO
-- ---------------------------------------------------------------------
CREATE TABLE proyectos (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo            varchar(30)      NOT NULL,
  nombre            varchar(250)     NOT NULL,
  descripcion       text,
  objetivo_general  text,
  presupuesto_total numeric(14,2)    NOT NULL DEFAULT 0 CHECK (presupuesto_total >= 0),
  moneda            moneda_tipo      NOT NULL DEFAULT 'BOB',
  fecha_inicio      date             NOT NULL,
  fecha_fin         date             NOT NULL,
  estado            estado_proyecto  NOT NULL DEFAULT 'PLANIFICACION',
  cumplimiento_pct  numeric(5,2)     NOT NULL DEFAULT 0 CHECK (cumplimiento_pct BETWEEN 0 AND 100),
  creado_por        uuid             NOT NULL REFERENCES usuarios (id) ON DELETE RESTRICT,
  created_at        timestamptz      NOT NULL DEFAULT now(),
  updated_at        timestamptz      NOT NULL DEFAULT now(),
  deleted_at        timestamptz,
  CONSTRAINT ck_proyecto_fechas CHECK (fecha_fin >= fecha_inicio)
);
CREATE UNIQUE INDEX uq_proyectos_codigo ON proyectos (codigo) WHERE deleted_at IS NULL;
CREATE INDEX ix_proyectos_estado ON proyectos (estado) WHERE deleted_at IS NULL;

-- Equipo: asignar y retirar técnicos conservando el historial.
CREATE TABLE proyecto_equipo (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proyecto_id  uuid        NOT NULL REFERENCES proyectos (id) ON DELETE RESTRICT,
  usuario_id   uuid        NOT NULL REFERENCES usuarios (id)  ON DELETE RESTRICT,
  asignado_por uuid        NOT NULL REFERENCES usuarios (id)  ON DELETE RESTRICT,
  asignado_at  timestamptz NOT NULL DEFAULT now(),
  retirado_at  timestamptz,
  CONSTRAINT ck_equipo_retiro CHECK (retirado_at IS NULL OR retirado_at >= asignado_at)
);
-- Solo una asignación activa por (proyecto, usuario)
CREATE UNIQUE INDEX uq_equipo_activo ON proyecto_equipo (proyecto_id, usuario_id)
  WHERE retirado_at IS NULL;
CREATE INDEX ix_equipo_usuario ON proyecto_equipo (usuario_id) WHERE retirado_at IS NULL;
CREATE INDEX ix_equipo_proyecto_historial ON proyecto_equipo (proyecto_id);   -- historial completo

-- Supervisión: el Supervisor solo ve y supervisa los proyectos donde está asignado (el Administrador ve todos).
-- Un supervisor puede estar en muchos proyectos y un proyecto puede tener varios supervisores.
CREATE TABLE proyecto_supervisores (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proyecto_id  uuid        NOT NULL REFERENCES proyectos (id) ON DELETE RESTRICT,
  usuario_id   uuid        NOT NULL REFERENCES usuarios (id)  ON DELETE RESTRICT,
  asignado_por uuid        NOT NULL REFERENCES usuarios (id)  ON DELETE RESTRICT,
  asignado_at  timestamptz NOT NULL DEFAULT now(),
  retirado_at  timestamptz,
  CONSTRAINT ck_supervisor_retiro CHECK (retirado_at IS NULL OR retirado_at >= asignado_at)
);
CREATE UNIQUE INDEX uq_supervisor_activo ON proyecto_supervisores (proyecto_id, usuario_id)
  WHERE retirado_at IS NULL;
CREATE INDEX ix_supervisor_usuario ON proyecto_supervisores (usuario_id) WHERE retirado_at IS NULL;
CREATE INDEX ix_supervisor_proyecto_historial ON proyecto_supervisores (proyecto_id);

-- ---------------------------------------------------------------------
-- 5. MARCO LÓGICO: Proyecto → Obj. Específico → Resultado → I.O.V. / Actividad
--     (SGP-162: objetivos_especificos; resultados viven a nivel de proyecto)
-- ---------------------------------------------------------------------
CREATE TABLE objetivos_especificos (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proyecto_id      uuid          NOT NULL REFERENCES proyectos (id) ON DELETE RESTRICT,
  codigo           varchar(20)   NOT NULL,
  descripcion      text          NOT NULL,
  created_at       timestamptz   NOT NULL DEFAULT now(),
  updated_at       timestamptz   NOT NULL DEFAULT now(),
  UNIQUE (proyecto_id, codigo)
);

CREATE TABLE resultados (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proyecto_id            uuid          NOT NULL REFERENCES proyectos (id) ON DELETE RESTRICT,
  -- Jerarquía obligatoria: todo resultado cuelga de un OE. Pesos de hermanos bajo el mismo OE Σ=100.
  objetivo_especifico_id uuid          NOT NULL REFERENCES objetivos_especificos (id) ON DELETE RESTRICT,
  codigo                 varchar(20)   NOT NULL,
  descripcion            text          NOT NULL,
  peso                   numeric(5,2)  NOT NULL DEFAULT 0 CHECK (peso BETWEEN 0 AND 100),
  cumplimiento_pct       numeric(5,2)  NOT NULL DEFAULT 0 CHECK (cumplimiento_pct BETWEEN 0 AND 100),
  created_at             timestamptz   NOT NULL DEFAULT now(),
  updated_at             timestamptz   NOT NULL DEFAULT now(),
  UNIQUE (proyecto_id, codigo)
);
CREATE UNIQUE INDEX uq_resultados_oe_codigo
  ON resultados (objetivo_especifico_id, codigo);

-- I.O.V. = Indicador Objetivamente Verificable
CREATE TABLE iov (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resultado_id             uuid          NOT NULL REFERENCES resultados (id) ON DELETE RESTRICT,
  codigo                   varchar(20)   NOT NULL,
  descripcion              text          NOT NULL,
  unidad                   varchar(50)   NOT NULL,
  linea_base               numeric(14,2) NOT NULL DEFAULT 0,
  meta                     numeric(14,2) NOT NULL,
  peso                     numeric(5,2)  NOT NULL DEFAULT 0 CHECK (peso BETWEEN 0 AND 100),
  tipo_fuente_verificacion text          NOT NULL,       -- p. ej. "Acta firmada", "Informe técnico"
  responsable_id           uuid REFERENCES usuarios (id) ON DELETE RESTRICT,
  valor_actual             numeric(14,2) NOT NULL DEFAULT 0, -- acumulado de avances aprobados
  cumplimiento_pct         numeric(5,2)  NOT NULL DEFAULT 0 CHECK (cumplimiento_pct BETWEEN 0 AND 100),
  created_at               timestamptz   NOT NULL DEFAULT now(),
  updated_at               timestamptz   NOT NULL DEFAULT now(),
  UNIQUE (resultado_id, codigo),
  CONSTRAINT ck_iov_meta CHECK (meta <> linea_base),
  UNIQUE (id, resultado_id)                       -- habilita la FK compuesta de actividades
);
CREATE INDEX ix_iov_responsable ON iov (responsable_id);

CREATE TABLE actividades (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resultado_id             uuid             NOT NULL REFERENCES resultados (id) ON DELETE RESTRICT,
  iov_id                   uuid,                                          -- opcional: indicador que alimenta
  codigo                   varchar(20)      NOT NULL,
  nombre                   varchar(250)     NOT NULL,
  descripcion              text,
  responsable_id           uuid REFERENCES usuarios (id) ON DELETE RESTRICT,
  fecha_inicio             date             NOT NULL,
  fecha_fin                date             NOT NULL,
  fecha_real_inicio        date,
  fecha_real_fin           date,
  externalidad             text,                                          -- justificación si hay desfase
  estado                   estado_actividad NOT NULL DEFAULT 'PENDIENTE',
  tipo_cronograma          tipo_cronograma  NOT NULL DEFAULT 'CONTINUO',
  meta_cuantitativa        numeric(14,2),                                 -- meta de la actividad (ej. 5 talleres)
  unidad_meta              varchar(150),
  fuentes_verificacion     text,
  -- Peso en el avance de trabajo del resultado (hermanos Σ=100). El % no se pone a mano sin respaldo.
  peso                     numeric(5,2)     NOT NULL DEFAULT 0 CHECK (peso BETWEEN 0 AND 100),
  cumplimiento_pct         numeric(5,2)     NOT NULL DEFAULT 0 CHECK (cumplimiento_pct BETWEEN 0 AND 100),
  created_at               timestamptz      NOT NULL DEFAULT now(),
  updated_at               timestamptz      NOT NULL DEFAULT now(),
  UNIQUE (resultado_id, codigo),
  CONSTRAINT ck_actividad_fechas_planificadas CHECK (fecha_fin >= fecha_inicio),
  CONSTRAINT ck_actividad_fechas_reales CHECK (fecha_real_fin IS NULL OR fecha_real_inicio IS NULL OR fecha_real_fin >= fecha_real_inicio),
  -- el I.O.V. debe pertenecer al MISMO resultado que la actividad (si iov_id es NULL no se evalúa)
  FOREIGN KEY (iov_id, resultado_id) REFERENCES iov (id, resultado_id) ON DELETE RESTRICT
);
CREATE INDEX ix_actividades_iov ON actividades (iov_id);
CREATE INDEX ix_actividades_responsable ON actividades (responsable_id);
CREATE INDEX ix_actividades_vencimiento ON actividades (fecha_fin)
  WHERE estado IN ('PENDIENTE', 'EN_CURSO');

-- Sesiones puntuales de una actividad DISCRETA (talleres, reuniones…).
CREATE TABLE actividad_sesiones (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actividad_id  uuid        NOT NULL REFERENCES actividades (id) ON DELETE CASCADE,
  fecha         date        NOT NULL,
  realizada     boolean     NOT NULL DEFAULT false,
  realizada_at  timestamptz,
  realizada_por uuid        REFERENCES usuarios (id) ON DELETE RESTRICT,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (actividad_id, fecha),
  CONSTRAINT ck_sesion_realizada CHECK (realizada = (realizada_at IS NOT NULL))
);

CREATE TABLE tareas (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actividad_id   uuid         NOT NULL REFERENCES actividades (id) ON DELETE RESTRICT,
  nombre         varchar(250) NOT NULL,
  -- Peso en el avance de la actividad (hermanos Σ=100). Completar tareas determina el %.
  peso           numeric(5,2) NOT NULL DEFAULT 0 CHECK (peso BETWEEN 0 AND 100),
  responsable_id uuid         REFERENCES usuarios (id) ON DELETE RESTRICT,
  estado         estado_tarea NOT NULL DEFAULT 'PENDIENTE',
  fecha_limite   date,
  cerrado_at     timestamptz,
  created_at     timestamptz  NOT NULL DEFAULT now(),
  updated_at     timestamptz  NOT NULL DEFAULT now()
);
CREATE INDEX ix_tareas_actividad ON tareas (actividad_id);

-- ---------------------------------------------------------------------
-- 6. SEGUIMIENTO: AVANCES Y EVIDENCIAS
-- ---------------------------------------------------------------------
CREATE TABLE avances (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  iov_id          uuid REFERENCES iov (id)         ON DELETE RESTRICT,
  actividad_id    uuid REFERENCES actividades (id) ON DELETE RESTRICT,
  autor_id        uuid          NOT NULL REFERENCES usuarios (id) ON DELETE RESTRICT,
  valor_reportado numeric(14,2) CHECK (valor_reportado >= 0),   -- aporte cuantitativo (solo I.O.V.)
  fecha_corte     date          NOT NULL DEFAULT current_date,
  descripcion     text,
  estado          estado_avance NOT NULL DEFAULT 'BORRADOR',
  enviado_at      timestamptz,
  revisado_por    uuid REFERENCES usuarios (id) ON DELETE RESTRICT,
  revisado_at     timestamptz,
  observacion     text,
  created_at      timestamptz   NOT NULL DEFAULT now(),
  updated_at      timestamptz   NOT NULL DEFAULT now(),
  -- un avance pertenece a un I.O.V. o a una actividad, nunca a ambos ni a ninguno
  CONSTRAINT ck_avance_objetivo CHECK ((iov_id IS NOT NULL) <> (actividad_id IS NOT NULL)),
  CONSTRAINT ck_avance_valor CHECK (iov_id IS NULL OR valor_reportado IS NOT NULL),
  CONSTRAINT ck_avance_revision CHECK (
    estado NOT IN ('APROBADO', 'OBSERVADO')
    OR (revisado_por IS NOT NULL AND revisado_at IS NOT NULL)),
  CONSTRAINT ck_avance_observacion CHECK (estado <> 'OBSERVADO' OR observacion IS NOT NULL)
);
CREATE INDEX ix_avances_iov       ON avances (iov_id);
CREATE INDEX ix_avances_actividad ON avances (actividad_id);
CREATE INDEX ix_avances_autor     ON avances (autor_id);
CREATE INDEX ix_avances_estado    ON avances (estado);

-- Fuentes de verificación
CREATE TABLE evidencias (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  avance_id       uuid         NOT NULL REFERENCES avances (id) ON DELETE RESTRICT,
  version         integer      NOT NULL DEFAULT 1 CHECK (version >= 1),
  reemplaza_a     uuid,
  storage_key     varchar(300) NOT NULL UNIQUE,              -- nombre UUID del objeto
  nombre_original varchar(255) NOT NULL,
  mime            varchar(100) NOT NULL
                  CHECK (mime IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  tamano_bytes    bigint       NOT NULL CHECK (tamano_bytes > 0 AND tamano_bytes <= 26214400), -- 25 MB
  sha256          char(64)     NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  subido_por      uuid         NOT NULL REFERENCES usuarios (id) ON DELETE RESTRICT,
  created_at      timestamptz  NOT NULL DEFAULT now(),
  -- SGP-135: el Administrador puede anularla con un motivo; el archivo original se conserva.
  anulada_at       timestamptz,
  anulada_por      uuid         REFERENCES usuarios (id) ON DELETE RESTRICT,
  motivo_anulacion text,
  UNIQUE (avance_id, id),
  CONSTRAINT ck_evidencia_anulacion CHECK (
    (anulada_at IS NULL AND anulada_por IS NULL AND motivo_anulacion IS NULL)
    OR (anulada_at IS NOT NULL AND anulada_por IS NOT NULL AND btrim(coalesce(motivo_anulacion, '')) <> '')
  ),
  FOREIGN KEY (avance_id, reemplaza_a) REFERENCES evidencias (avance_id, id) ON DELETE RESTRICT,
  CONSTRAINT ck_evidencia_version CHECK ((version = 1) = (reemplaza_a IS NULL))
);
CREATE UNIQUE INDEX uq_evidencia_reemplazo ON evidencias (reemplaza_a) WHERE reemplaza_a IS NOT NULL;
CREATE INDEX ix_evidencias_avance ON evidencias (avance_id);

-- ---------------------------------------------------------------------
-- 7. FINANZAS Y DESEMBOLSOS
-- ---------------------------------------------------------------------
CREATE TABLE partidas (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proyecto_id    uuid          NOT NULL REFERENCES proyectos (id) ON DELETE RESTRICT,
  nombre         varchar(200)  NOT NULL,
  monto_asignado numeric(14,2) NOT NULL CHECK (monto_asignado >= 0),
  created_at     timestamptz   NOT NULL DEFAULT now(),
  updated_at     timestamptz   NOT NULL DEFAULT now(),
  UNIQUE (proyecto_id, nombre)
);

CREATE TABLE solicitudes_desembolso (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actividad_id     uuid             NOT NULL REFERENCES actividades (id) ON DELETE RESTRICT,
  solicitante_id   uuid             NOT NULL REFERENCES usuarios (id) ON DELETE RESTRICT,
  partida_id       uuid             REFERENCES partidas (id) ON DELETE RESTRICT,
  monto_solicitado numeric(14,2)    NOT NULL CHECK (monto_solicitado > 0),
  estado           estado_solicitud NOT NULL DEFAULT 'PENDIENTE',
  aprobador_id     uuid             REFERENCES usuarios (id) ON DELETE RESTRICT,
  observaciones    text,
  fecha_solicitud  date             NOT NULL DEFAULT current_date,
  fecha_aprobacion date,
  created_at       timestamptz      NOT NULL DEFAULT now(),
  updated_at       timestamptz      NOT NULL DEFAULT now(),
  CONSTRAINT ck_solicitud_aprobador CHECK (
    estado = 'PENDIENTE' OR aprobador_id IS NOT NULL
  )
);
CREATE INDEX ix_solicitudes_actividad ON solicitudes_desembolso (actividad_id);
CREATE INDEX ix_solicitudes_partida   ON solicitudes_desembolso (partida_id);

-- SGP-117: el gasto se imputa a una actividad; la partida presupuestaria es opcional
CREATE TABLE gastos (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partida_id     uuid          REFERENCES partidas (id)    ON DELETE RESTRICT,
  actividad_id   uuid          NOT NULL REFERENCES actividades (id) ON DELETE RESTRICT,
  monto          numeric(14,2) NOT NULL CHECK (monto > 0),
  fecha          date          NOT NULL,
  descripcion    varchar(500)  NOT NULL,
  registrado_por uuid          NOT NULL REFERENCES usuarios (id)    ON DELETE RESTRICT,
  created_at     timestamptz   NOT NULL DEFAULT now(),
  updated_at     timestamptz   NOT NULL DEFAULT now()
);
CREATE INDEX ix_gastos_partida   ON gastos (partida_id);
CREATE INDEX ix_gastos_actividad ON gastos (actividad_id) WHERE actividad_id IS NOT NULL;

-- Tramos de desembolso del proyecto
CREATE TABLE tramos (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proyecto_id     uuid          NOT NULL REFERENCES proyectos (id) ON DELETE RESTRICT,
  numero          integer       NOT NULL CHECK (numero >= 1),
  descripcion     varchar(300),
  monto           numeric(14,2) NOT NULL CHECK (monto > 0),
  fecha_prevista  date,
  estado          estado_tramo  NOT NULL DEFAULT 'PENDIENTE',
  habilitado_at   timestamptz,
  desembolsado_at timestamptz,
  created_at      timestamptz   NOT NULL DEFAULT now(),
  updated_at      timestamptz   NOT NULL DEFAULT now(),
  UNIQUE (proyecto_id, numero),
  CONSTRAINT ck_tramo_fechas CHECK (desembolsado_at IS NULL OR habilitado_at IS NOT NULL)
);

-- Condiciones que habilitan un tramo automáticamente
CREATE TABLE tramo_condiciones (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tramo_id     uuid            NOT NULL REFERENCES tramos (id) ON DELETE CASCADE,
  tipo         tipo_condicion  NOT NULL,
  iov_id       uuid REFERENCES iov (id)        ON DELETE RESTRICT,
  resultado_id uuid REFERENCES resultados (id) ON DELETE RESTRICT,
  umbral_pct   numeric(5,2)    NOT NULL CHECK (umbral_pct BETWEEN 0 AND 100),
  created_at   timestamptz     NOT NULL DEFAULT now(),
  -- IOV → iov_id · RESULTADO → resultado_id · PROYECTO → ninguno (usa el proyecto del tramo)
  CONSTRAINT ck_condicion_referencia CHECK (
    (tipo = 'IOV'       AND iov_id IS NOT NULL AND resultado_id IS NULL) OR
    (tipo = 'RESULTADO' AND resultado_id IS NOT NULL AND iov_id IS NULL) OR
    (tipo = 'PROYECTO'  AND iov_id IS NULL AND resultado_id IS NULL))
);
CREATE INDEX ix_condiciones_tramo ON tramo_condiciones (tramo_id);
CREATE INDEX ix_condiciones_iov ON tramo_condiciones (iov_id) WHERE iov_id IS NOT NULL;
CREATE INDEX ix_condiciones_resultado ON tramo_condiciones (resultado_id) WHERE resultado_id IS NOT NULL;

-- Desembolsos recibidos por tramo
-- SGP-117: un desembolso por tramo; registra lo que el financiador transfirió de verdad
CREATE TABLE desembolsos (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tramo_id       uuid          NOT NULL UNIQUE REFERENCES tramos (id) ON DELETE RESTRICT,
  monto          numeric(14,2) NOT NULL CHECK (monto > 0),
  fecha          date          NOT NULL,
  registrado_por uuid          NOT NULL REFERENCES usuarios (id) ON DELETE RESTRICT,
  created_at     timestamptz   NOT NULL DEFAULT now()
);
CREATE INDEX ix_desembolsos_tramo ON desembolsos (tramo_id);

-- Respaldos documentales de gastos y desembolsos
CREATE TABLE documentos_soporte (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gasto_id        uuid REFERENCES gastos      (id) ON DELETE RESTRICT,
  desembolso_id   uuid REFERENCES desembolsos (id) ON DELETE RESTRICT,
  storage_key     varchar(300) NOT NULL UNIQUE,
  nombre_original varchar(255) NOT NULL,
  mime            varchar(100) NOT NULL
                  CHECK (mime IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  tamano_bytes    bigint       NOT NULL CHECK (tamano_bytes > 0 AND tamano_bytes <= 26214400),
  sha256          char(64)     NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  subido_por      uuid         NOT NULL REFERENCES usuarios (id) ON DELETE RESTRICT,
  created_at      timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT ck_soporte_dueno CHECK ((gasto_id IS NOT NULL) <> (desembolso_id IS NOT NULL))
);
CREATE INDEX ix_soporte_gasto      ON documentos_soporte (gasto_id);
CREATE INDEX ix_soporte_desembolso ON documentos_soporte (desembolso_id);

-- ---------------------------------------------------------------------
-- 7.1 NOTIFICACIONES POR CORREO (SGP-85, RF-35)
--     Cola de salida (outbox): los triggers de la sección 9.12 escriben aquí en la MISMA transacción
--     que el cambio de estado, así que ningún aviso se pierde aunque el servidor de correo esté caído.
--     Un proceso del backend la recorre, envía y reintenta con espera creciente (CP-35).
-- ---------------------------------------------------------------------
CREATE TYPE evento_notificacion AS ENUM ('AVANCE_ENVIADO', 'AVANCE_OBSERVADO', 'AVANCE_APROBADO', 'TRAMO_HABILITADO', 'ACTIVIDAD_RETRASADA');
CREATE TYPE estado_notificacion AS ENUM ('PENDIENTE', 'ENVIADA', 'FALLIDA');

CREATE TABLE notificaciones (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  evento           evento_notificacion NOT NULL,
  referencia_id    uuid        NOT NULL,                 -- avance, tramo o actividad que originó el aviso
  proyecto_id      uuid        NOT NULL REFERENCES proyectos (id) ON DELETE CASCADE,
  destinatario_id  uuid        NOT NULL REFERENCES usuarios (id) ON DELETE CASCADE,
  datos            jsonb       NOT NULL DEFAULT '{}',    -- foto del momento (p. ej. la observación)
  estado           estado_notificacion NOT NULL DEFAULT 'PENDIENTE',
  intentos         smallint    NOT NULL DEFAULT 0 CHECK (intentos >= 0),
  proximo_intento  timestamptz NOT NULL DEFAULT now(),
  ultimo_error     text,
  enviada_at       timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_notificacion_enviada CHECK ((estado = 'ENVIADA') = (enviada_at IS NOT NULL))
);
CREATE INDEX ix_notificaciones_cola ON notificaciones (proximo_intento) WHERE estado = 'PENDIENTE';
CREATE INDEX ix_notificaciones_fecha ON notificaciones (created_at DESC);

-- ---------------------------------------------------------------------
-- 8. AUDITORÍA (bitácora append-only)
-- ---------------------------------------------------------------------
CREATE TABLE audit_log (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  usuario_id    uuid REFERENCES usuarios (id) ON DELETE RESTRICT,
  usuario_email citext,
  accion        varchar(60)  NOT NULL,
  entidad       varchar(60)  NOT NULL,
  entidad_id    varchar(64),
  -- Proyecto al que pertenece el cambio, para filtrar la bitácora (RF-34).
  -- Sin FK: el registro debe sobrevivir intacto aunque cambie el proyecto.
  proyecto_id    uuid,
  valor_anterior jsonb,
  valor_nuevo    jsonb,
  ip             inet,
  user_agent     varchar(300),
  created_at     timestamptz  NOT NULL DEFAULT now()
);
CREATE INDEX ix_audit_entidad ON audit_log (entidad, entidad_id);
CREATE INDEX ix_audit_usuario ON audit_log (usuario_id, created_at DESC);
CREATE INDEX ix_audit_fecha   ON audit_log (created_at DESC);
CREATE INDEX ix_audit_proyecto ON audit_log (proyecto_id, created_at DESC) WHERE proyecto_id IS NOT NULL;

-- ---------------------------------------------------------------------
-- 9. TRIGGERS DE REGLAS DE NEGOCIO (defensa en profundidad)
-- ---------------------------------------------------------------------

-- 9.1 updated_at automático
CREATE TRIGGER trg_usuarios_upd      BEFORE UPDATE ON usuarios      FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
CREATE TRIGGER trg_proyectos_upd     BEFORE UPDATE ON proyectos     FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
CREATE TRIGGER trg_objetivos_esp_upd BEFORE UPDATE ON objetivos_especificos FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
CREATE TRIGGER trg_resultados_upd    BEFORE UPDATE ON resultados    FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
CREATE TRIGGER trg_iov_upd           BEFORE UPDATE ON iov           FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
CREATE TRIGGER trg_actividades_upd   BEFORE UPDATE ON actividades   FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
CREATE TRIGGER trg_tareas_upd        BEFORE UPDATE ON tareas        FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
CREATE TRIGGER trg_avances_upd       BEFORE UPDATE ON avances       FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
CREATE TRIGGER trg_partidas_upd      BEFORE UPDATE ON partidas      FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
CREATE TRIGGER trg_solicitudes_upd   BEFORE UPDATE ON solicitudes_desembolso FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
CREATE TRIGGER trg_gastos_upd        BEFORE UPDATE ON gastos        FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
CREATE TRIGGER trg_tramos_upd        BEFORE UPDATE ON tramos        FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();

-- 9.2 Máquina de estados del avance (ADR-007)
CREATE FUNCTION fn_avance_transicion() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.estado = 'APROBADO' AND NEW.valor_reportado IS DISTINCT FROM OLD.valor_reportado THEN
    RAISE EXCEPTION 'Un avance aprobado no puede modificar su valor reportado'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.estado = OLD.estado OR NEW.estado = 'ANULADO' THEN
    RETURN NEW;
  END IF;

  IF (OLD.estado::text || '>' || NEW.estado::text) IN
     ('BORRADOR>ENVIADO', 'ENVIADO>APROBADO', 'ENVIADO>OBSERVADO', 'OBSERVADO>ENVIADO') THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Transición de avance no permitida: % -> %', OLD.estado, NEW.estado
    USING ERRCODE = '23514';
END $$;
CREATE TRIGGER trg_avance_transicion BEFORE UPDATE OF estado, valor_reportado ON avances
  FOR EACH ROW EXECUTE FUNCTION fn_avance_transicion();

-- 9.3 Un avance ENVIADO o APROBADO exige al menos una evidencia válida:
--     ni anulada (SGP-135) ni reemplazada por una versión más nueva (SGP-136).
CREATE FUNCTION fn_avance_requiere_evidencia() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.estado IN ('ENVIADO', 'APROBADO')
     AND NOT EXISTS (SELECT 1 FROM evidencias e
                      WHERE e.avance_id = NEW.id
                        AND e.anulada_at IS NULL
                        AND NOT EXISTS (SELECT 1 FROM evidencias r WHERE r.reemplaza_a = e.id)) THEN
    RAISE EXCEPTION 'El avance % no puede estar % sin al menos una fuente de verificación',
      NEW.id, NEW.estado USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER trg_avance_requiere_evidencia
  AFTER INSERT OR UPDATE OF estado ON avances
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION fn_avance_requiere_evidencia();

-- 9.4 Evidencias inmutables
-- RN-08 (SGP-134): una evidencia nunca se modifica. Solo se agrega a un avance en borrador u observado,
-- y solo se borra mientras el avance es borrador; una vez enviado, queda tal cual para siempre.
-- SGP-135: el único cambio permitido es anularla (una sola vez, en un avance ya enviado), sin tocar nada más.
-- SGP-136: para corregirla se sube una versión nueva (reemplaza_a); la anterior queda en el historial.
CREATE FUNCTION fn_evidencia_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_estado  estado_avance;
  v_version integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    SELECT estado INTO v_estado FROM avances WHERE id = OLD.avance_id;
    IF OLD.anulada_at IS NULL AND NEW.anulada_at IS NOT NULL
       AND v_estado <> 'BORRADOR'
       AND (NEW.id, NEW.avance_id, NEW.version, NEW.reemplaza_a, NEW.storage_key, NEW.nombre_original,
            NEW.mime, NEW.tamano_bytes, NEW.sha256, NEW.subido_por, NEW.created_at)
           IS NOT DISTINCT FROM
           (OLD.id, OLD.avance_id, OLD.version, OLD.reemplaza_a, OLD.storage_key, OLD.nombre_original,
            OLD.mime, OLD.tamano_bytes, OLD.sha256, OLD.subido_por, OLD.created_at) THEN
      RETURN NEW;
    END IF;
    IF OLD.anulada_at IS NOT NULL THEN
      RAISE EXCEPTION 'La evidencia ya está anulada: no admite más cambios'
        USING ERRCODE = '23514';
    END IF;
    RAISE EXCEPTION 'Las evidencias no se pueden modificar: para corregir una, sube una nueva versión'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT estado INTO v_estado FROM avances WHERE id = NEW.avance_id;
    IF v_estado NOT IN ('BORRADOR', 'OBSERVADO') THEN
      RAISE EXCEPTION 'Solo se agregan evidencias a un avance en borrador u observado (este está %)', lower(v_estado::text)
        USING ERRCODE = '23514';
    END IF;
    -- SGP-136: una nueva versión corrige una evidencia ya enviada (avance observado) y lleva el número siguiente.
    IF NEW.reemplaza_a IS NOT NULL THEN
      IF v_estado <> 'OBSERVADO' THEN
        RAISE EXCEPTION 'Solo se sube una nueva versión de una evidencia en un avance observado'
          USING ERRCODE = '23514';
      END IF;
      SELECT version INTO v_version FROM evidencias WHERE id = NEW.reemplaza_a;
      IF NEW.version IS DISTINCT FROM v_version + 1 THEN
        RAISE EXCEPTION 'La nueva versión de la evidencia debe ser la %', v_version + 1
          USING ERRCODE = '23514';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  SELECT estado INTO v_estado FROM avances WHERE id = OLD.avance_id;
  IF v_estado IS DISTINCT FROM 'BORRADOR' THEN
    RAISE EXCEPTION 'Las evidencias de un avance enviado no se pueden borrar'
      USING ERRCODE = '23514';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER trg_evidencia_guard BEFORE INSERT OR UPDATE OR DELETE ON evidencias
  FOR EACH ROW EXECUTE FUNCTION fn_evidencia_guard();

-- RN-08 (SGP-134): solo se elimina un avance en borrador; uno enviado queda como registro.
CREATE FUNCTION fn_avance_borrado() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.estado <> 'BORRADOR' THEN
    RAISE EXCEPTION 'Solo se puede eliminar un avance en borrador (este está %)', lower(OLD.estado::text)
      USING ERRCODE = '23514';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER trg_avance_borrado BEFORE DELETE ON avances
  FOR EACH ROW EXECUTE FUNCTION fn_avance_borrado();

-- 9.5 Estados del proyecto
CREATE FUNCTION fn_proyecto_transicion() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.estado = OLD.estado THEN
    RETURN NEW;
  END IF;
  IF (OLD.estado::text || '>' || NEW.estado::text) IN
     ('PLANIFICACION>EN_EJECUCION', 'EN_EJECUCION>PAUSADO', 'PAUSADO>EN_EJECUCION',
      'EN_EJECUCION>CERRADO', 'PAUSADO>CERRADO') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Transición de proyecto no permitida: % -> %', OLD.estado, NEW.estado
    USING ERRCODE = '23514';
END $$;
CREATE TRIGGER trg_proyecto_transicion BEFORE UPDATE OF estado ON proyectos
  FOR EACH ROW EXECUTE FUNCTION fn_proyecto_transicion();

-- 9.6 Estados del tramo (ADR-007): Pendiente → Habilitado → Desembolsado
--     SGP-84: se habilitan en orden; el tramo N no pasa antes que un tramo anterior siga pendiente.
CREATE FUNCTION fn_tramo_transicion() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_previo integer;
BEGIN
  IF NEW.estado = OLD.estado THEN
    RETURN NEW;
  END IF;
  IF OLD.estado = 'PENDIENTE' AND NEW.estado = 'HABILITADO' THEN
    SELECT min(numero) INTO v_previo FROM tramos
     WHERE proyecto_id = NEW.proyecto_id AND numero < NEW.numero AND estado = 'PENDIENTE';
    IF v_previo IS NOT NULL THEN
      RAISE EXCEPTION 'Los tramos se habilitan en orden: el tramo % sigue pendiente', v_previo
        USING ERRCODE = '23514';
    END IF;
    NEW.habilitado_at := coalesce(NEW.habilitado_at, now());
    RETURN NEW;
  END IF;
  IF (OLD.estado::text || '>' || NEW.estado::text) = 'HABILITADO>DESEMBOLSADO' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Transición de tramo no permitida: % -> %', OLD.estado, NEW.estado
    USING ERRCODE = '23514';
END $$;
CREATE TRIGGER trg_tramo_transicion BEFORE UPDATE OF estado ON tramos
  FOR EACH ROW EXECUTE FUNCTION fn_tramo_transicion();

-- 9.7 Solo usuarios TECNICO activos pueden integrar el equipo de un proyecto
CREATE FUNCTION fn_equipo_solo_tecnicos() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_rol    rol_usuario;
  v_activo boolean;
BEGIN
  SELECT rol, (activo AND deleted_at IS NULL) INTO v_rol, v_activo
    FROM usuarios WHERE id = NEW.usuario_id;
  IF v_rol IS DISTINCT FROM 'TECNICO' THEN
    RAISE EXCEPTION 'Solo los usuarios con rol TECNICO pueden asignarse a un proyecto'
      USING ERRCODE = '23514';
  END IF;
  IF NOT v_activo THEN
    RAISE EXCEPTION 'No se puede asignar un usuario inactivo' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_equipo_solo_tecnicos BEFORE INSERT ON proyecto_equipo
  FOR EACH ROW EXECUTE FUNCTION fn_equipo_solo_tecnicos();

-- 9.7b Solo usuarios SUPERVISOR activos pueden supervisar un proyecto
CREATE FUNCTION fn_supervisor_solo_supervisores() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_rol    rol_usuario;
  v_activo boolean;
BEGIN
  SELECT rol, (activo AND deleted_at IS NULL) INTO v_rol, v_activo
    FROM usuarios WHERE id = NEW.usuario_id;
  IF v_rol IS DISTINCT FROM 'SUPERVISOR' THEN
    RAISE EXCEPTION 'Solo los usuarios con rol SUPERVISOR pueden supervisar un proyecto'
      USING ERRCODE = '23514';
  END IF;
  IF NOT v_activo THEN
    RAISE EXCEPTION 'No se puede asignar un usuario inactivo' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_supervisor_solo_supervisores BEFORE INSERT ON proyecto_supervisores
  FOR EACH ROW EXECUTE FUNCTION fn_supervisor_solo_supervisores();

-- 9.8 Una condición de tramo solo puede referir I.O.V. o resultados de SU proyecto
CREATE FUNCTION fn_condicion_mismo_proyecto() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_proy_tramo uuid;
  v_proy_ref   uuid;
BEGIN
  SELECT proyecto_id INTO v_proy_tramo FROM tramos WHERE id = NEW.tramo_id;

  IF NEW.tipo = 'IOV' THEN
    SELECT r.proyecto_id INTO v_proy_ref
      FROM iov i
      JOIN resultados r ON r.id = i.resultado_id
     WHERE i.id = NEW.iov_id;
  ELSIF NEW.tipo = 'RESULTADO' THEN
    SELECT r.proyecto_id INTO v_proy_ref
      FROM resultados r
     WHERE r.id = NEW.resultado_id;
  ELSE
    RETURN NEW;                       -- tipo PROYECTO: usa el proyecto del tramo
  END IF;

  IF v_proy_ref IS DISTINCT FROM v_proy_tramo THEN
    RAISE EXCEPTION 'La condición del tramo debe referir elementos del mismo proyecto'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_condicion_mismo_proyecto BEFORE INSERT OR UPDATE ON tramo_condiciones
  FOR EACH ROW EXECUTE FUNCTION fn_condicion_mismo_proyecto();

-- 9.9 RN-06: la suma de montos de tramos no puede exceder el presupuesto del proyecto
CREATE FUNCTION fn_tramos_presupuesto() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_presupuesto numeric(14,2);
  v_suma        numeric(14,2);
BEGIN
  -- FOR UPDATE: dos tramos creados a la vez no pueden pasarse juntos del presupuesto
  SELECT presupuesto_total INTO v_presupuesto
    FROM proyectos WHERE id = NEW.proyecto_id FOR UPDATE;
  SELECT COALESCE(SUM(monto), 0) INTO v_suma
    FROM tramos WHERE proyecto_id = NEW.proyecto_id
      AND id IS DISTINCT FROM NEW.id;
  IF v_suma + NEW.monto > v_presupuesto THEN
    RAISE EXCEPTION 'La suma de tramos (% + %) supera el presupuesto del proyecto (%)',
      v_suma, NEW.monto, v_presupuesto USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_tramos_presupuesto BEFORE INSERT OR UPDATE OF monto ON tramos
  FOR EACH ROW EXECUTE FUNCTION fn_tramos_presupuesto();

-- 9.9b SGP-84: el presupuesto no puede quedar por debajo de lo ya asignado en tramos
CREATE FUNCTION fn_presupuesto_cubre_tramos() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_suma numeric(14,2);
BEGIN
  SELECT COALESCE(SUM(monto), 0) INTO v_suma FROM tramos WHERE proyecto_id = NEW.id;
  IF NEW.presupuesto_total < v_suma THEN
    RAISE EXCEPTION 'El presupuesto no puede ser menor que lo asignado en tramos (%)', v_suma
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_presupuesto_cubre_tramos BEFORE UPDATE OF presupuesto_total ON proyectos
  FOR EACH ROW EXECUTE FUNCTION fn_presupuesto_cubre_tramos();

-- 9.9c SGP-84: un tramo ya habilitado o desembolsado no se modifica ni se borra, ni sus condiciones
CREATE FUNCTION fn_tramo_editable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.estado <> 'PENDIENTE' THEN
      RAISE EXCEPTION 'Solo se puede eliminar un tramo pendiente (este está %)', lower(OLD.estado::text)
        USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.estado <> 'PENDIENTE' AND (NEW.monto, NEW.numero, NEW.proyecto_id, NEW.fecha_prevista, NEW.descripcion)
       IS DISTINCT FROM (OLD.monto, OLD.numero, OLD.proyecto_id, OLD.fecha_prevista, OLD.descripcion) THEN
    RAISE EXCEPTION 'Un tramo % ya no se modifica', lower(OLD.estado::text)
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_tramo_editable BEFORE UPDATE OR DELETE ON tramos
  FOR EACH ROW EXECUTE FUNCTION fn_tramo_editable();

CREATE FUNCTION fn_condicion_editable() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_estado estado_tramo;
BEGIN
  SELECT estado INTO v_estado FROM tramos WHERE id = coalesce(NEW.tramo_id, OLD.tramo_id);
  -- Si el tramo ya no existe (borrado en cascada de un tramo pendiente), no hay nada que proteger
  IF v_estado IS NOT NULL AND v_estado <> 'PENDIENTE' THEN
    RAISE EXCEPTION 'Las condiciones de un tramo % ya no se modifican', lower(v_estado::text)
      USING ERRCODE = '23514';
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;
CREATE TRIGGER trg_condicion_editable BEFORE INSERT OR UPDATE OR DELETE ON tramo_condiciones
  FOR EACH ROW EXECUTE FUNCTION fn_condicion_editable();

-- 9.10 RN-07 (CP-16): un gasto no puede superar el saldo desembolsado acumulado del proyecto.
--      El proyecto sale de la actividad; se bloquea su fila para que dos gastos a la vez no se pasen juntos.
CREATE FUNCTION fn_gastos_saldo() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_proyecto_id uuid;
  v_desembolsado numeric(14,2);
  v_gastado      numeric(14,2);
BEGIN
  SELECT r.proyecto_id INTO v_proyecto_id
    FROM actividades a JOIN resultados r ON r.id = a.resultado_id
   WHERE a.id = NEW.actividad_id;
  PERFORM 1 FROM proyectos WHERE id = v_proyecto_id FOR UPDATE;
  SELECT COALESCE(SUM(d.monto), 0) INTO v_desembolsado
    FROM desembolsos d JOIN tramos t ON t.id = d.tramo_id
   WHERE t.proyecto_id = v_proyecto_id;
  SELECT COALESCE(SUM(g.monto), 0) INTO v_gastado
    FROM gastos g
    JOIN actividades a ON a.id = g.actividad_id
    JOIN resultados r  ON r.id = a.resultado_id
   WHERE r.proyecto_id = v_proyecto_id
     AND g.id IS DISTINCT FROM NEW.id;
  IF v_gastado + NEW.monto > v_desembolsado THEN
    RAISE EXCEPTION 'El gasto supera el saldo desembolsado disponible (desembolsado: %, gastado: %, nuevo gasto: %)',
      v_desembolsado, v_gastado, NEW.monto USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_gastos_saldo BEFORE INSERT OR UPDATE OF monto, actividad_id ON gastos
  FOR EACH ROW EXECUTE FUNCTION fn_gastos_saldo();

-- 9.10b SGP-117 (CP-31): solo se desembolsa un tramo Habilitado, por hasta su monto.
--       Un desembolso es un registro contable: no se modifica ni se borra.
CREATE FUNCTION fn_desembolso_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_estado estado_tramo;
  v_monto  numeric(14,2);
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Un desembolso registrado no se modifica ni se elimina'
      USING ERRCODE = '23514';
  END IF;
  SELECT estado, monto INTO v_estado, v_monto FROM tramos WHERE id = NEW.tramo_id FOR UPDATE;
  IF v_estado <> 'HABILITADO' THEN
    RAISE EXCEPTION 'Solo se registra el desembolso de un tramo habilitado (este está %)', lower(v_estado::text)
      USING ERRCODE = '23514';
  END IF;
  IF NEW.monto > v_monto THEN
    RAISE EXCEPTION 'El desembolso (%) no puede superar el monto del tramo (%)', NEW.monto, v_monto
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_desembolso_guard BEFORE INSERT OR UPDATE OR DELETE ON desembolsos
  FOR EACH ROW EXECUTE FUNCTION fn_desembolso_guard();

-- 9.10c SGP-117: un comprobante no se modifica; el de un desembolso tampoco se borra
--       (el de un gasto sí, junto con el gasto registrado por error).
CREATE FUNCTION fn_soporte_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Un comprobante no se modifica'
      USING ERRCODE = '23514';
  END IF;
  IF OLD.desembolso_id IS NOT NULL THEN
    RAISE EXCEPTION 'El comprobante de un desembolso no se elimina'
      USING ERRCODE = '23514';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER trg_soporte_guard BEFORE UPDATE OR DELETE ON documentos_soporte
  FOR EACH ROW EXECUTE FUNCTION fn_soporte_guard();

-- 9.11 audit_log append-only
CREATE FUNCTION fn_audit_inmutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log es de solo inserción (append-only)' USING ERRCODE = '42501';
END $$;
CREATE TRIGGER trg_audit_no_modificar BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION fn_audit_inmutable();
CREATE TRIGGER trg_audit_no_truncate BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION fn_audit_inmutable();
-- Segunda barrera: sin privilegios de modificación, ni siquiera para el dueño de la tabla
REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM PUBLIC;
REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM CURRENT_USER;

-- 9.12 Avisos por correo (SGP-85): cada cambio de estado relevante deja su notificación en la cola.
--      Con SET sgp.sin_notificar = 'on' no se encola nada (lo usa la carga de datos de desarrollo).
CREATE FUNCTION fn_notificar_admins(p_evento evento_notificacion, p_ref uuid, p_proyecto uuid)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO notificaciones (evento, referencia_id, proyecto_id, destinatario_id)
  SELECT p_evento, p_ref, p_proyecto, u.id
    FROM usuarios u
   WHERE u.rol = 'ADMINISTRADOR' AND u.activo AND u.deleted_at IS NULL;
$$;

CREATE FUNCTION fn_notificar_avance() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_proyecto uuid;
BEGIN
  IF current_setting('sgp.sin_notificar', true) = 'on' OR NEW.estado IS NOT DISTINCT FROM OLD.estado THEN
    RETURN NULL;
  END IF;
  SELECT r.proyecto_id INTO v_proyecto
    FROM resultados r
   WHERE r.id = COALESCE((SELECT resultado_id FROM iov WHERE id = NEW.iov_id),
                         (SELECT resultado_id FROM actividades WHERE id = NEW.actividad_id));
  IF NEW.estado = 'ENVIADO' THEN
    -- El técnico lo envió: avisar a los administradores para que lo revisen
    PERFORM fn_notificar_admins('AVANCE_ENVIADO', NEW.id, v_proyecto);
  ELSIF NEW.estado IN ('APROBADO', 'OBSERVADO') THEN
    -- Revisado: avisar a quien lo registró, con la observación si la hay
    INSERT INTO notificaciones (evento, referencia_id, proyecto_id, destinatario_id, datos)
    SELECT CASE NEW.estado WHEN 'APROBADO' THEN 'AVANCE_APROBADO' ELSE 'AVANCE_OBSERVADO' END::evento_notificacion,
           NEW.id, v_proyecto, u.id,
           jsonb_build_object('observacion', NEW.observacion)
      FROM usuarios u
     WHERE u.id = NEW.autor_id AND u.activo AND u.deleted_at IS NULL;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER trg_notificar_avance AFTER UPDATE OF estado ON avances
  FOR EACH ROW EXECUTE FUNCTION fn_notificar_avance();

CREATE FUNCTION fn_notificar_tramo() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('sgp.sin_notificar', true) = 'on' THEN RETURN NULL; END IF;
  IF NEW.estado = 'HABILITADO' AND OLD.estado IS DISTINCT FROM 'HABILITADO' THEN
    PERFORM fn_notificar_admins('TRAMO_HABILITADO', NEW.id, NEW.proyecto_id);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER trg_notificar_tramo AFTER UPDATE OF estado ON tramos
  FOR EACH ROW EXECUTE FUNCTION fn_notificar_tramo();

CREATE FUNCTION fn_notificar_actividad() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('sgp.sin_notificar', true) = 'on' THEN RETURN NULL; END IF;
  IF NEW.estado = 'RETRASADA' AND OLD.estado IS DISTINCT FROM 'RETRASADA' AND NEW.responsable_id IS NOT NULL THEN
    INSERT INTO notificaciones (evento, referencia_id, proyecto_id, destinatario_id, datos)
    SELECT 'ACTIVIDAD_RETRASADA', NEW.id, r.proyecto_id, u.id, jsonb_build_object('fechaFin', NEW.fecha_fin)
      FROM resultados r
      JOIN usuarios u ON u.id = NEW.responsable_id AND u.activo AND u.deleted_at IS NULL
     WHERE r.id = NEW.resultado_id;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER trg_notificar_actividad AFTER UPDATE OF estado ON actividades
  FOR EACH ROW EXECUTE FUNCTION fn_notificar_actividad();

-- ---------------------------------------------------------------------
-- 10. VISTAS DE APOYO
-- ---------------------------------------------------------------------

-- Versión vigente de cada evidencia
CREATE VIEW vw_evidencias_vigentes AS
SELECT e.*
  FROM evidencias e
 WHERE NOT EXISTS (SELECT 1 FROM evidencias r WHERE r.reemplaza_a = e.id);

-- Resumen por proyecto para el panel del Administrador y del Supervisor
CREATE VIEW vw_proyecto_resumen AS
SELECT p.id,
       p.codigo,
       p.nombre,
       p.estado,
       p.moneda,
       p.presupuesto_total,
       p.cumplimiento_pct,
       COALESCE((SELECT SUM(g.monto)
                   FROM gastos g
                   JOIN actividades a ON a.id = g.actividad_id
                   JOIN resultados r  ON r.id = a.resultado_id
                  WHERE r.proyecto_id = p.id), 0)                        AS gastado,
       COALESCE((SELECT SUM(d.monto) FROM desembolsos d JOIN tramos t ON t.id = d.tramo_id
                  WHERE t.proyecto_id = p.id), 0)                        AS desembolsado,
       (SELECT COUNT(*) FROM tramos t
         WHERE t.proyecto_id = p.id AND t.estado = 'HABILITADO')         AS tramos_habilitados,
       (SELECT COUNT(*)
          FROM avances a
          LEFT JOIN iov i         ON i.id  = a.iov_id
          LEFT JOIN actividades c ON c.id  = a.actividad_id
          JOIN resultados r       ON r.id  = COALESCE(i.resultado_id, c.resultado_id)
         WHERE r.proyecto_id = p.id AND a.estado = 'ENVIADO')            AS avances_por_revisar
  FROM proyectos p
 WHERE p.deleted_at IS NULL;


-- =====================================================================
-- PARTE 2 · DATOS DE DESARROLLO (nunca en producción)
-- Contraseña de todas las cuentas:  Serfamilia2026
-- Idempotente: se puede ejecutar varias veces sin duplicar nada.
-- =====================================================================

-- La carga de datos no genera correos (SGP-85): los triggers de aviso no encolan nada mientras esté activo.
SET sgp.sin_notificar = 'on';

-- ---------------------------------------------------------------------
-- 2.1 Cuentas principales: una por rol (admin, supervisor y técnico)
--     Si ya existen, solo se restablece la contraseña conocida y se desbloquean.
-- ---------------------------------------------------------------------
INSERT INTO usuarios (id, email, password_hash, nombre, rol) VALUES
  ('22222222-2222-4222-8222-222222222221', 'admin@serfamilia.test',
   crypt('Serfamilia2026', gen_salt('bf', 12)), 'Andrea Quispe', 'ADMINISTRADOR'),
  ('22222222-2222-4222-8222-222222222222', 'tecnico@serfamilia.test',
   crypt('Serfamilia2026', gen_salt('bf', 12)), 'Lucía Condori', 'TECNICO'),
  ('22222222-2222-4222-8222-222222222224', 'supervisor@serfamilia.test',
   crypt('Serfamilia2026', gen_salt('bf', 12)), 'Rodrigo Mamani', 'SUPERVISOR')
ON CONFLICT DO NOTHING;

UPDATE usuarios
   SET password_hash     = crypt('Serfamilia2026', gen_salt('bf', 12)),
       intentos_fallidos = 0,
       bloqueado_hasta   = NULL,
       activo            = true
 WHERE email IN ('admin@serfamilia.test', 'supervisor@serfamilia.test', 'tecnico@serfamilia.test');

-- ---------------------------------------------------------------------
-- 2.1b Resto del personal: una supervisora, cinco técnicos y una cuenta desactivada
-- ---------------------------------------------------------------------
INSERT INTO usuarios (id, email, password_hash, nombre, rol, ultimo_login_at)
VALUES
  ('55555555-5555-4555-8555-000000000001', 'gabriela.choque@serfamilia.test',  crypt('Serfamilia2026', gen_salt('bf', 12)), 'Gabriela Choque Apaza',   'SUPERVISOR', now() - interval '2 days'),
  ('55555555-5555-4555-8555-000000000002', 'marco.huanca@serfamilia.test',     crypt('Serfamilia2026', gen_salt('bf', 12)), 'Marco Huanca Ticona',     'TECNICO',    now() - interval '1 day'),
  ('55555555-5555-4555-8555-000000000003', 'rosa.mamani@serfamilia.test',      crypt('Serfamilia2026', gen_salt('bf', 12)), 'Rosa Mamani Quispe',      'TECNICO',    now() - interval '5 hours'),
  ('55555555-5555-4555-8555-000000000004', 'jhonny.limachi@serfamilia.test',   crypt('Serfamilia2026', gen_salt('bf', 12)), 'Jhonny Limachi Cruz',     'TECNICO',    NULL),
  ('55555555-5555-4555-8555-000000000005', 'veronica.aruquipa@serfamilia.test', crypt('Serfamilia2026', gen_salt('bf', 12)), 'Verónica Aruquipa Poma',  'TECNICO',    now() - interval '12 days')
ON CONFLICT DO NOTHING;

-- Una cuenta desactivada, para ver cómo se muestra en Usuarios
INSERT INTO usuarios (id, email, password_hash, nombre, rol, activo)
VALUES ('55555555-5555-4555-8555-000000000006', 'freddy.condori@serfamilia.test', crypt('Serfamilia2026', gen_salt('bf', 12)), 'Freddy Condori Ramos', 'TECNICO', false)
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------
-- 2.2 Proyectos sociales de ejemplo, con su equipo y su marco lógico
--     Las fechas son relativas a HOY, así el avance y los atrasos siempre se ven actuales.
--     El avance de cada proyecto NO se escribe: se calcula desde sus actividades.
--     Variedad: en ejecución, en planificación, pausado, cerrado, y uno sin marco lógico.
-- ---------------------------------------------------------------------
-- Funciones auxiliares temporales (solo existen mientras corre este archivo)
CREATE OR REPLACE FUNCTION pg_temp.u(p_email text) RETURNS uuid
LANGUAGE sql STABLE AS $$ SELECT id FROM usuarios WHERE email = p_email AND deleted_at IS NULL $$;

CREATE OR REPLACE FUNCTION pg_temp.d_proyecto(p_codigo text, p_nombre text, p_desc text, p_obj text,
                                              p_presupuesto numeric, p_ini int, p_fin int, p_estado estado_proyecto)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  INSERT INTO proyectos (codigo, nombre, descripcion, objetivo_general, presupuesto_total, moneda,
                         fecha_inicio, fecha_fin, estado, creado_por)
  VALUES (p_codigo, p_nombre, p_desc, p_obj, p_presupuesto, 'BOB',
          CURRENT_DATE + p_ini, CURRENT_DATE + p_fin, p_estado, pg_temp.u('admin@serfamilia.test'))
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.d_equipo(p_proyecto uuid, p_email text, p_desde int, p_hasta int DEFAULT NULL)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO proyecto_equipo (proyecto_id, usuario_id, asignado_por, asignado_at, retirado_at)
  VALUES (p_proyecto, pg_temp.u(p_email), pg_temp.u('admin@serfamilia.test'),
          (CURRENT_DATE + p_desde)::timestamp + interval '9 hours',
          CASE WHEN p_hasta IS NULL THEN NULL ELSE (CURRENT_DATE + p_hasta)::timestamp + interval '18 hours' END)
$$;

CREATE OR REPLACE FUNCTION pg_temp.d_oe(p_proyecto uuid, p_codigo text, p_desc text) RETURNS uuid
LANGUAGE sql AS $$
  INSERT INTO objetivos_especificos (proyecto_id, codigo, descripcion) VALUES (p_proyecto, p_codigo, p_desc) RETURNING id
$$;

-- Reparte 100 % en partes iguales entre filas hermanas (ajusta la última por redondeo).
CREATE OR REPLACE FUNCTION pg_temp.igualar_pesos(p_tabla text, p_fk text, p_fk_val uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE n int; base numeric; i int := 0; rec record; sql text;
BEGIN
  EXECUTE format('SELECT COUNT(*) FROM %I WHERE %I = $1', p_tabla, p_fk) INTO n USING p_fk_val;
  IF n <= 0 THEN RETURN; END IF;
  base := FLOOR(10000.0 / n) / 100.0;
  sql := format('SELECT id FROM %I WHERE %I = $1 ORDER BY codigo NULLS LAST, id', p_tabla, p_fk);
  IF p_tabla = 'tareas' THEN
    sql := format('SELECT id FROM %I WHERE %I = $1 ORDER BY fecha_limite NULLS LAST, id', p_tabla, p_fk);
  END IF;
  FOR rec IN EXECUTE sql USING p_fk_val LOOP
    i := i + 1;
    EXECUTE format('UPDATE %I SET peso = $1 WHERE id = $2', p_tabla)
      USING CASE WHEN i = n THEN ROUND(100 - base * (n - 1), 2) ELSE base END, rec.id;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.d_resultado(p_proyecto uuid, p_codigo text, p_desc text, p_oe uuid)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  IF p_oe IS NULL THEN
    RAISE EXCEPTION 'Todo resultado requiere un objetivo específico (OE).';
  END IF;
  INSERT INTO resultados (proyecto_id, objetivo_especifico_id, codigo, descripcion, peso)
  VALUES (p_proyecto, p_oe, p_codigo, p_desc, 0)
  RETURNING id INTO v_id;
  PERFORM pg_temp.igualar_pesos('resultados', 'objetivo_especifico_id', p_oe);
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.d_iov(p_resultado uuid, p_codigo text, p_desc text, p_unidad text,
                                         p_meta numeric, p_peso numeric, p_fuente text)
RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO iov (resultado_id, codigo, descripcion, unidad, linea_base, meta, peso, tipo_fuente_verificacion)
  VALUES (p_resultado, p_codigo, p_desc, p_unidad, 0, p_meta, p_peso, p_fuente) RETURNING id
$$;

-- Actividad CONTINUA: avance por tareas ponderadas o evidencia aprobada (no % libre).
CREATE OR REPLACE FUNCTION pg_temp.d_continua(p_resultado uuid, p_codigo text, p_nombre text, p_resp text,
                                              p_ini int, p_fin int, p_estado estado_actividad, p_pct numeric,
                                              p_meta numeric, p_unidad text)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  INSERT INTO actividades (resultado_id, codigo, nombre, responsable_id, fecha_inicio, fecha_fin,
                           fecha_real_inicio, fecha_real_fin, estado, tipo_cronograma,
                           meta_cuantitativa, unidad_meta, cumplimiento_pct, peso)
  VALUES (p_resultado, p_codigo, p_nombre, pg_temp.u(p_resp), CURRENT_DATE + p_ini, CURRENT_DATE + p_fin,
          CASE WHEN p_estado <> 'PENDIENTE' THEN CURRENT_DATE + p_ini END,
          CASE WHEN p_estado = 'COMPLETADA' THEN CURRENT_DATE + p_fin END,
          p_estado, 'CONTINUO', p_meta, p_unidad, p_pct, 0)
  RETURNING id INTO v_id;
  PERFORM pg_temp.igualar_pesos('actividades', 'resultado_id', p_resultado);
  RETURN v_id;
END $$;

-- Actividad DISCRETA: ocurre en sesiones puntuales; el avance sale de marcar cada sesión.
CREATE OR REPLACE FUNCTION pg_temp.d_discreta(p_resultado uuid, p_codigo text, p_nombre text, p_resp text,
                                              p_primera int, p_cada int, p_cantidad int, p_hasta int,
                                              p_meta numeric, p_unidad text)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  INSERT INTO actividades (resultado_id, codigo, nombre, responsable_id, fecha_inicio, fecha_fin,
                           estado, tipo_cronograma, meta_cuantitativa, unidad_meta, peso)
  VALUES (p_resultado, p_codigo, p_nombre, pg_temp.u(p_resp),
          CURRENT_DATE + p_primera - 2, CURRENT_DATE + p_primera + p_cada * (p_cantidad - 1) + 2,
          'PENDIENTE', 'DISCRETO', p_meta, p_unidad, 0)
  RETURNING id INTO v_id;

  INSERT INTO actividad_sesiones (actividad_id, fecha, realizada, realizada_at, realizada_por)
  SELECT v_id, f::date, f::date <= CURRENT_DATE + p_hasta,
         CASE WHEN f::date <= CURRENT_DATE + p_hasta THEN f + interval '17 hours' END,
         CASE WHEN f::date <= CURRENT_DATE + p_hasta THEN pg_temp.u(p_resp) END
    FROM generate_series((CURRENT_DATE + p_primera)::timestamp,
                         (CURRENT_DATE + p_primera + p_cada * (p_cantidad - 1))::timestamp,
                         make_interval(days => p_cada)) AS f;

  UPDATE actividades a SET
         cumplimiento_pct = s.pct,
         estado = (CASE WHEN s.pct >= 100 THEN 'COMPLETADA' WHEN s.pct > 0 THEN 'EN_CURSO' ELSE 'PENDIENTE' END)::estado_actividad,
         fecha_real_inicio = s.primera,
         fecha_real_fin    = CASE WHEN s.pct >= 100 THEN s.ultima END
    FROM (SELECT ROUND(100.0 * COUNT(*) FILTER (WHERE realizada) / COUNT(*), 2) AS pct,
                 MIN(fecha) FILTER (WHERE realizada) AS primera,
                 MAX(fecha) FILTER (WHERE realizada) AS ultima
            FROM actividad_sesiones WHERE actividad_id = v_id) s
   WHERE a.id = v_id;
  PERFORM pg_temp.igualar_pesos('actividades', 'resultado_id', p_resultado);
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.d_tarea(p_actividad uuid, p_nombre text, p_resp text, p_estado estado_tarea, p_limite int)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO tareas (actividad_id, nombre, responsable_id, estado, fecha_limite, cerrado_at, peso)
  VALUES (p_actividad, p_nombre, pg_temp.u(p_resp), p_estado, CURRENT_DATE + p_limite,
          CASE WHEN p_estado = 'COMPLETADA' THEN LEAST(CURRENT_DATE + p_limite, CURRENT_DATE - 1)::timestamp + interval '12 hours' END,
          0);
  PERFORM pg_temp.igualar_pesos('tareas', 'actividad_id', p_actividad);
END $$;

DO $proyectos$
DECLARE
  p uuid; oe uuid; r uuid; a uuid;
BEGIN
  -- ===== PRY-DEMO-001 · Escuela de padres y madres en Pampahasi (en ejecución, con objetivo específico) =====
  IF NOT EXISTS (SELECT 1 FROM proyectos WHERE codigo = 'PRY-DEMO-001') THEN
    p := pg_temp.d_proyecto('PRY-DEMO-001', 'Escuela de padres y madres en Pampahasi',
           'Ciclo de talleres de crianza positiva y formación de promotores comunitarios en tres zonas de Pampahasi.',
           'Fortalecer las habilidades de crianza de 80 familias y dejar promotores formados en la comunidad.',
           214500.00, -120, 90, 'EN_EJECUCION');
    PERFORM pg_temp.d_equipo(p, 'tecnico@serfamilia.test', -118);
    PERFORM pg_temp.d_equipo(p, 'marco.huanca@serfamilia.test', -118);
    oe := pg_temp.d_oe(p, 'OE.1', 'Fortalecer las habilidades de crianza de las familias participantes');

    r := pg_temp.d_resultado(p, 'R.1', '80 familias aplican prácticas de crianza positiva en su hogar', oe);
    PERFORM pg_temp.d_iov(r, 'I.O.V. 1.1', 'Al final del proyecto, al menos 60 familias completan el ciclo de talleres', 'familias', 60, 50, 'Listas de asistencia firmadas por taller');
    PERFORM pg_temp.d_iov(r, 'I.O.V. 1.2', 'El 80 % de las familias participantes reporta una mejora en el trato familiar', '%', 80, 50, 'Encuesta inicial y final aplicada por el equipo técnico');
    a := pg_temp.d_continua(r, 'A.1.1', 'Diagnóstico familiar con promotores de la zona', 'tecnico@serfamilia.test', -115, -80, 'COMPLETADA', 100, 80, 'familias diagnosticadas');
    PERFORM pg_temp.d_tarea(a, 'Reunirse con los dirigentes de las tres zonas', 'tecnico@serfamilia.test', 'COMPLETADA', -110);
    PERFORM pg_temp.d_tarea(a, 'Aplicar la encuesta inicial a las familias', 'tecnico@serfamilia.test', 'COMPLETADA', -90);
    a := pg_temp.d_discreta(r, 'A.1.2', 'Talleres de crianza positiva', 'tecnico@serfamilia.test', -85, 14, 8, -10, 8, 'talleres');
    PERFORM pg_temp.d_tarea(a, 'Imprimir el material del siguiente taller', 'tecnico@serfamilia.test', 'EN_CURSO', 8);
    a := pg_temp.d_continua(r, 'A.1.3', 'Visitas domiciliarias de seguimiento', 'marco.huanca@serfamilia.test', -60, -5, 'EN_CURSO', 45, 80, 'visitas');
    PERFORM pg_temp.d_tarea(a, 'Completar las visitas pendientes de la zona alta', 'marco.huanca@serfamilia.test', 'EN_CURSO', -3);

    oe := pg_temp.d_oe(p, 'OE.2', 'Formar promotores comunitarios que sostengan el trabajo de crianza');
    r := pg_temp.d_resultado(p, 'R.2', 'Promotores comunitarios formados para sostener el trabajo', oe);
    PERFORM pg_temp.d_iov(r, 'I.O.V. 2.1', '12 promotores concluyen su formación y reciben certificado', 'promotores', 12, 100, 'Registro de formación y certificados entregados');
    PERFORM pg_temp.d_continua(r, 'A.2.1', 'Selección de promotores con las juntas vecinales', 'marco.huanca@serfamilia.test', -110, -85, 'COMPLETADA', 100, 12, 'promotores seleccionados');
    PERFORM pg_temp.d_discreta(r, 'A.2.2', 'Formación de promotores', 'marco.huanca@serfamilia.test', -70, 7, 6, -10, 6, 'sesiones de formación');
    PERFORM pg_temp.d_continua(r, 'A.2.3', 'Informe final y entrega de certificados', 'tecnico@serfamilia.test', 60, 88, 'PENDIENTE', 0, 1, 'informe');
  END IF;

  -- ===== PRY-2026-002 · Huertos escolares en el Distrito 8 de El Alto =====
  IF NOT EXISTS (SELECT 1 FROM proyectos WHERE codigo = 'PRY-2026-002') THEN
    p := pg_temp.d_proyecto('PRY-2026-002', 'Huertos escolares en el Distrito 8 de El Alto',
           'Instalación de huertos en seis unidades educativas, con capacitación a docentes y participación de las familias.',
           'Mejorar la alimentación de los niños y acercar a las familias a la producción de hortalizas.',
           168900.00, -75, 135, 'EN_EJECUCION');
    PERFORM pg_temp.d_equipo(p, 'rosa.mamani@serfamilia.test', -73);
    PERFORM pg_temp.d_equipo(p, 'tecnico@serfamilia.test', -60);
    oe := pg_temp.d_oe(p, 'OE.1', 'Instalar y poner en marcha huertos escolares en seis unidades educativas');

    r := pg_temp.d_resultado(p, 'R.1', 'Seis unidades educativas cuentan con un huerto escolar en funcionamiento', oe);
    PERFORM pg_temp.d_iov(r, 'I.O.V. 1.1', '6 unidades educativas con huerto instalado y en uso', 'unidades educativas', 6, 60, 'Actas de entrega e informe fotográfico');
    PERFORM pg_temp.d_iov(r, 'I.O.V. 1.2', 'El 70 % de los huertos produce hortalizas durante el año escolar', '%', 70, 40, 'Registro de producción por huerto');
    PERFORM pg_temp.d_continua(r, 'A.1.1', 'Convenios con las unidades educativas', 'rosa.mamani@serfamilia.test', -72, -30, 'COMPLETADA', 100, 6, 'convenios firmados');
    a := pg_temp.d_continua(r, 'A.1.2', 'Instalación de los huertos', 'rosa.mamani@serfamilia.test', -40, 60, 'EN_CURSO', 30, 6, 'huertos');
    PERFORM pg_temp.d_tarea(a, 'Comprar semillas y herramientas', 'rosa.mamani@serfamilia.test', 'COMPLETADA', -30);
    PERFORM pg_temp.d_tarea(a, 'Preparar el terreno de la segunda escuela', 'rosa.mamani@serfamilia.test', 'EN_CURSO', 10);
    PERFORM pg_temp.d_tarea(a, 'Instalar el riego por goteo', 'rosa.mamani@serfamilia.test', 'PENDIENTE', 35);
    PERFORM pg_temp.d_discreta(r, 'A.1.3', 'Capacitación a docentes en manejo de huertos', 'tecnico@serfamilia.test', -55, 14, 5, -10, 5, 'talleres');

    oe := pg_temp.d_oe(p, 'OE.2', 'Involucrar a las familias en la producción y comercialización de hortalizas');
    r := pg_temp.d_resultado(p, 'R.2', 'Las familias participan en la producción y venta de hortalizas', oe);
    PERFORM pg_temp.d_iov(r, 'I.O.V. 2.1', '90 familias participan en jornadas de siembra y cosecha', 'familias', 90, 100, 'Listas de participación por jornada');
    PERFORM pg_temp.d_discreta(r, 'A.2.1', 'Jornadas de siembra con las familias', 'rosa.mamani@serfamilia.test', 10, 21, 4, -10, 4, 'jornadas');
    PERFORM pg_temp.d_continua(r, 'A.2.2', 'Feria de hortalizas del distrito', 'tecnico@serfamilia.test', 100, 130, 'PENDIENTE', 0, 1, 'feria');
  END IF;

  -- ===== PRY-2026-003 · Agua segura para la comunidad de Chuquiaguillo =====
  IF NOT EXISTS (SELECT 1 FROM proyectos WHERE codigo = 'PRY-2026-003') THEN
    p := pg_temp.d_proyecto('PRY-2026-003', 'Agua segura para la comunidad de Chuquiaguillo',
           'Captación, tanque de almacenamiento y 60 conexiones domiciliarias con medidor, administradas por un comité de agua.',
           'Garantizar el acceso a agua potable para 60 hogares durante todo el año.',
           672000.00, -50, 160, 'EN_EJECUCION');
    PERFORM pg_temp.d_equipo(p, 'jhonny.limachi@serfamilia.test', -48);
    PERFORM pg_temp.d_equipo(p, 'veronica.aruquipa@serfamilia.test', -45);
    PERFORM pg_temp.d_equipo(p, 'rosa.mamani@serfamilia.test', -48, -10);   -- historial: estuvo y fue retirada
    oe := pg_temp.d_oe(p, 'OE.1', 'Construir la red de agua potable con medidores domiciliarios');

    r := pg_temp.d_resultado(p, 'R.1', '60 hogares reciben agua potable con medidor', oe);
    PERFORM pg_temp.d_iov(r, 'I.O.V. 1.1', '60 hogares conectados a la red con medidor instalado', 'hogares', 60, 70, 'Actas de recepción por conexión y planilla de medidores');
    PERFORM pg_temp.d_iov(r, 'I.O.V. 1.2', 'El agua cumple la norma de calidad en 3 análisis consecutivos', 'análisis', 3, 30, 'Informes de laboratorio');
    PERFORM pg_temp.d_continua(r, 'A.1.1', 'Diseño técnico y permisos de captación', 'jhonny.limachi@serfamilia.test', -48, -20, 'COMPLETADA', 100, 1, 'proyecto aprobado');
    a := pg_temp.d_continua(r, 'A.1.2', 'Construcción de la captación y el tanque', 'jhonny.limachi@serfamilia.test', -25, 50, 'EN_CURSO', 40, 1, 'sistema construido');
    PERFORM pg_temp.d_tarea(a, 'Pedir el cemento y la tubería', 'jhonny.limachi@serfamilia.test', 'COMPLETADA', -15);
    PERFORM pg_temp.d_tarea(a, 'Excavar la zanja de la línea de aducción', 'jhonny.limachi@serfamilia.test', 'EN_CURSO', 12);
    PERFORM pg_temp.d_continua(r, 'A.1.3', 'Instalación de conexiones domiciliarias', 'veronica.aruquipa@serfamilia.test', 30, 140, 'PENDIENTE', 0, 60, 'conexiones');

    oe := pg_temp.d_oe(p, 'OE.2', 'Consolidar la gestión comunitaria del servicio de agua');
    r := pg_temp.d_resultado(p, 'R.2', 'El comité de agua administra el servicio con reglas claras', oe);
    PERFORM pg_temp.d_iov(r, 'I.O.V. 2.1', 'El comité sesiona y rinde cuentas cada mes', 'reuniones', 6, 100, 'Actas del comité de agua');
    PERFORM pg_temp.d_discreta(r, 'A.2.1', 'Reuniones mensuales del comité de agua', 'veronica.aruquipa@serfamilia.test', -20, 30, 5, -10, 5, 'reuniones');
    a := pg_temp.d_continua(r, 'A.2.2', 'Reglamento y tarifas del servicio', 'jhonny.limachi@serfamilia.test', -30, -2, 'EN_CURSO', 70, 1, 'reglamento');
    PERFORM pg_temp.d_tarea(a, 'Consultar el borrador del reglamento con las familias', 'jhonny.limachi@serfamilia.test', 'EN_CURSO', -5);
  END IF;

  -- ===== PRY-2026-004 · Formación en oficios para jóvenes de Senkata (en planificación) =====
  IF NOT EXISTS (SELECT 1 FROM proyectos WHERE codigo = 'PRY-2026-004') THEN
    p := pg_temp.d_proyecto('PRY-2026-004', 'Formación en oficios para jóvenes de Senkata',
           'Cursos de electricidad, gastronomía y confección con certificación técnica y prácticas en talleres aliados.',
           'Mejorar la inserción laboral de 90 jóvenes entre 16 y 24 años.',
           358000.00, 15, 225, 'PLANIFICACION');
    PERFORM pg_temp.d_equipo(p, 'veronica.aruquipa@serfamilia.test', 5);
    oe := pg_temp.d_oe(p, 'OE.1', 'Certificar a jóvenes en oficios con prácticas laborales');

    r := pg_temp.d_resultado(p, 'R.1', '90 jóvenes concluyen un curso de oficio con certificación', oe);
    PERFORM pg_temp.d_iov(r, 'I.O.V. 1.1', '90 jóvenes certificados en electricidad, gastronomía o confección', 'jóvenes', 90, 100, 'Certificados entregados y actas de cierre');
    PERFORM pg_temp.d_continua(r, 'A.1.1', 'Convocatoria e inscripción de jóvenes', 'veronica.aruquipa@serfamilia.test', 15, 45, 'PENDIENTE', 0, 120, 'jóvenes inscritos');
    PERFORM pg_temp.d_discreta(r, 'A.1.2', 'Clases de los cursos de oficio', 'veronica.aruquipa@serfamilia.test', 60, 7, 12, -10, 12, 'clases');

    oe := pg_temp.d_oe(p, 'OE.2', 'Articular prácticas laborales con talleres aliados');
    r := pg_temp.d_resultado(p, 'R.2', 'Talleres aliados reciben a los jóvenes para sus prácticas laborales', oe);
    PERFORM pg_temp.d_iov(r, 'I.O.V. 2.1', '30 jóvenes realizan prácticas en talleres aliados', 'jóvenes', 30, 100, 'Convenios firmados y registro de prácticas');
    PERFORM pg_temp.d_continua(r, 'A.2.1', 'Convenios con talleres aliados', 'veronica.aruquipa@serfamilia.test', 30, 120, 'PENDIENTE', 0, 8, 'convenios');
  END IF;

  -- ===== PRY-2026-005 · Centro de apoyo escolar en Villa Ingenio (pausado) =====
  IF NOT EXISTS (SELECT 1 FROM proyectos WHERE codigo = 'PRY-2026-005') THEN
    p := pg_temp.d_proyecto('PRY-2026-005', 'Centro de apoyo escolar en Villa Ingenio',
           'Refacción de un ambiente comunal y tutorías por las tardes para niños de primaria.',
           'Reducir el abandono escolar en niños de 6 a 12 años de la zona.',
           74800.00, -150, 30, 'PAUSADO');
    PERFORM pg_temp.d_equipo(p, 'rosa.mamani@serfamilia.test', -148);
    oe := pg_temp.d_oe(p, 'OE.1', 'Ofrecer refuerzo escolar vespertino a niños de primaria');

    r := pg_temp.d_resultado(p, 'R.1', 'Los niños de primaria reciben refuerzo escolar durante la tarde', oe);
    PERFORM pg_temp.d_iov(r, 'I.O.V. 1.1', '45 niños asisten al refuerzo al menos 3 veces por semana', 'niños', 45, 100, 'Registro de asistencia diaria');
    PERFORM pg_temp.d_continua(r, 'A.1.1', 'Refacción del ambiente comunal', 'rosa.mamani@serfamilia.test', -148, -40, 'EN_CURSO', 80, 1, 'ambiente refaccionado');
    a := pg_temp.d_discreta(r, 'A.1.2', 'Tutorías por las tardes', 'rosa.mamani@serfamilia.test', -50, 7, 10, -36, 10, 'tutorías');
    PERFORM pg_temp.d_tarea(a, 'Reprogramar las tutorías cuando se reanude el proyecto', 'rosa.mamani@serfamilia.test', 'PENDIENTE', 5);
  END IF;

  -- ===== PRY-2026-006 · Radio comunitaria juvenil en Alto Lima (planificación, SIN marco lógico todavía) =====
  IF NOT EXISTS (SELECT 1 FROM proyectos WHERE codigo = 'PRY-2026-006') THEN
    PERFORM pg_temp.d_proyecto('PRY-2026-006', 'Radio comunitaria juvenil en Alto Lima',
           'Equipamiento de una cabina y formación de jóvenes locutores y productores.',
           'Dar a los jóvenes un espacio para producir contenidos sobre su barrio.',
           129600.00, 40, 250, 'PLANIFICACION');
  END IF;

  -- ===== PRY-2025-011 · Iluminación de calles en la zona Alto Lima (cerrado, todo completado) =====
  IF NOT EXISTS (SELECT 1 FROM proyectos WHERE codigo = 'PRY-2025-011') THEN
    p := pg_temp.d_proyecto('PRY-2025-011', 'Iluminación de calles en la zona Alto Lima',
           'Instalación de 140 luminarias LED en calles y pasajes sin alumbrado.',
           'Mejorar la seguridad de los vecinos al transitar de noche.',
           126300.00, -270, -60, 'CERRADO');
    PERFORM pg_temp.d_equipo(p, 'marco.huanca@serfamilia.test', -268);
    oe := pg_temp.d_oe(p, 'OE.1', 'Instalar alumbrado LED en calles y pasajes sin luz');

    r := pg_temp.d_resultado(p, 'R.1', '140 luminarias LED instaladas en calles y pasajes sin alumbrado', oe);
    PERFORM pg_temp.d_iov(r, 'I.O.V. 1.1', '140 luminarias instaladas y funcionando', 'luminarias', 140, 60, 'Actas de recepción por calle');
    PERFORM pg_temp.d_iov(r, 'I.O.V. 1.2', 'El 75 % de los vecinos dice sentirse más seguro de noche', '%', 75, 40, 'Encuesta de percepción de seguridad');
    PERFORM pg_temp.d_continua(r, 'A.1.1', 'Relevamiento de calles sin alumbrado', 'marco.huanca@serfamilia.test', -268, -230, 'COMPLETADA', 100, 25, 'calles relevadas');
    a := pg_temp.d_continua(r, 'A.1.2', 'Compra e instalación de las luminarias', 'marco.huanca@serfamilia.test', -225, -90, 'COMPLETADA', 100, 140, 'luminarias');
    PERFORM pg_temp.d_tarea(a, 'Recibir y contar las luminarias del proveedor', 'marco.huanca@serfamilia.test', 'COMPLETADA', -200);
    PERFORM pg_temp.d_discreta(r, 'A.1.3', 'Reuniones de socialización con los vecinos', 'marco.huanca@serfamilia.test', -250, 30, 4, 1000, 4, 'reuniones');
  END IF;
END
$proyectos$;

-- ---------------------------------------------------------------------
-- 2.3 Marco lógico real: Producción agroecológica en los municipios de Coroico y Yanacachi
--     3 resultados, 15 indicadores y 14 actividades con sus sesiones y tareas (proyecto de 7 meses).
--     Si el proyecto PRY-AGRO-2026 ya existe, no hace nada.
-- ---------------------------------------------------------------------
DO $carga$
DECLARE
  v_admin uuid := '22222222-2222-4222-8222-222222222221';
  v_tecnico uuid; v_marco uuid; v_rosa uuid;
  v_proy uuid; v_oe uuid; v_res uuid; v_act uuid; v_iov uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM proyectos WHERE codigo = 'PRY-AGRO-2026') THEN
    RAISE NOTICE 'PRY-AGRO-2026 ya existe: no se carga de nuevo.';
    RETURN;
  END IF;

  SELECT id INTO v_tecnico FROM usuarios WHERE email = 'tecnico@serfamilia.test';
  SELECT id INTO v_marco   FROM usuarios WHERE email = 'marco.huanca@serfamilia.test';
  SELECT id INTO v_rosa    FROM usuarios WHERE email = 'rosa.mamani@serfamilia.test';
  IF v_tecnico IS NULL OR v_marco IS NULL OR v_rosa IS NULL THEN
    RAISE EXCEPTION 'Faltan usuarios de demostración: ejecute antes 03_usuarios_demo.sql y 04_datos_demo.sql';
  END IF;

  INSERT INTO proyectos (codigo, nombre, descripcion, objetivo_general, presupuesto_total, moneda, fecha_inicio, fecha_fin, estado, creado_por)
  VALUES ('PRY-AGRO-2026',
          'Producción agroecológica en los municipios de Coroico y Yanacachi',
          'Proyecto de cooperación para fortalecer la producción agroecológica y agroforestal de 150 familias productoras y la gobernanza de dos Gobiernos Municipales.',
          'Mejorar la seguridad alimentaria y los ingresos de las familias productoras de Coroico y Yanacachi, contribuyendo a la recuperación de sus ecosistemas.',
          1850000.00, 'BOB', '2026-09-01', '2027-03-31', 'EN_EJECUCION', v_admin)
  RETURNING id INTO v_proy;

  INSERT INTO proyecto_equipo (proyecto_id, usuario_id, asignado_por, asignado_at) VALUES
    (v_proy, v_tecnico, v_admin, '2026-09-01 08:00-04'),
    (v_proy, v_marco,   v_admin, '2026-09-01 08:05-04'),
    (v_proy, v_rosa,    v_admin, '2026-09-01 08:10-04');


  -- ================= R.1 =================
  INSERT INTO objetivos_especificos (proyecto_id, codigo, descripcion)
  VALUES (v_proy, 'OE.1', 'Fortalecer sistemas de producción agroecológica y agroforestal resilientes')
  RETURNING id INTO v_oe;
  INSERT INTO resultados (proyecto_id, objetivo_especifico_id, codigo, descripcion, peso)
  VALUES (v_proy, v_oe, $q$R.1$q$, $q$Implementados y fortalecidos sistemas de producción agroecológica y agroforestal, libres de deforestación y resilientes al cambio climático, combinados con otros servicios ambientalmente responsables, consolidados como un modelo alternativo. Este modelo asegura la seguridad alimentaria de las familias productoras, fomenta la creación de medios de vida sostenibles y contribuye a la recuperación de los ecosistemas de Los Municipios de Coroico y Yanacachi.$q$, 100)
  RETURNING id INTO v_res;
  INSERT INTO iov (resultado_id, codigo, descripcion, unidad, linea_base, meta, peso, tipo_fuente_verificacion)
  VALUES (v_res, $q$I.O.V. 1.1$q$, $q$Al final del proyecto, al menos el 80 % de los cultivos priorizados por cada comunidad, se han caracterizado, garantizando una descripción detallada de sus propiedades nutricionales y agroecológicas y su relación con el ecosistema. (indicador vinculado a la meta iAE1.1)$q$, $q$%$q$, 0, 80.0, 25.0, $q$Informes de caracterización agronómica con anexos, estudios y análisis de suelos, ambientales y otros específicos.$q$);
  INSERT INTO iov (resultado_id, codigo, descripcion, unidad, linea_base, meta, peso, tipo_fuente_verificacion)
  VALUES (v_res, $q$I.O.V. 1.2$q$, $q$Al final del proyecto, al menos 130 beneficiarios (jefes y jefas de familia), que representa el 86 % del total de beneficiarios (as), de los cuales 78 son mujeres jefas de hogar y 52 hombres jefes de hogar, han implementado sistemas agroecológicos y/o agroforestales en sus parcelas familiares, en combinación con otros servicios ambientalmente responsables (indicador vinculado a la meta iAE3.1)$q$, $q$beneficiarios$q$, 0, 130.0, 25.0, $q$Informe técnico de Inventariación y georreferenciación de 130 parcelas agroecológicas implementadas.$q$);
  INSERT INTO iov (resultado_id, codigo, descripcion, unidad, linea_base, meta, peso, tipo_fuente_verificacion)
  VALUES (v_res, $q$I.O.V. 1.3$q$, $q$Al final del proyecto las y los 150 beneficiarios productoras (jefes y jefas de familia) de los cuales 90 son mujeres y 60 son hombres, han logrado mejoran su acceso y disponibilidad de alimentos como consecuencia de la diversificación productiva agrícola, así como su resiliencia a los efectos cambio climático (indicador vinculado a la meta iAE3.1)$q$, $q$beneficiarios$q$, 0, 150.0, 25.0, $q$Informes de medición y asistencia técnica sobre diversificación agroecológica. Registro audiovisual e Histórias de Vida.$q$);
  INSERT INTO iov (resultado_id, codigo, descripcion, unidad, linea_base, meta, peso, tipo_fuente_verificacion)
  VALUES (v_res, $q$I.O.V. 1.4$q$, $q$Al final del proyecto, al menos 90 mujeres han culminado el programa de capacitación y asistencia técnica que ha permitido diversifican sus ingresos y han sido fortalecidas como titulares de derechos y empoderadas en igualdad de género y capacidades económicas y de participación comunitaria o asociativa. (indicador vinculado a la meta iAE3.5)$q$, $q$mujeres$q$, 0, 90.0, 25.0, $q$Listas de participación en capacitaciones. Registro audiovisual e Histórias de Vida. Medición de la línea base y línea final sobre ingresos diversificados.$q$);
  INSERT INTO actividades (resultado_id, codigo, nombre, descripcion, responsable_id, fecha_inicio, fecha_fin, estado, tipo_cronograma, meta_cuantitativa, unidad_meta, fuentes_verificacion, cumplimiento_pct)
  VALUES (v_res, $q$A.1.1$q$, $q$Identificación y priorización de cultivos agroecológicos y agroforestales resilientes al cambio climático complementadas con otros servicios ambientalmente responsables, junto a sus actores principales$q$, $q$Identificación y priorización de cultivos agroecológicos y agroforestales resilientes al cambio climático complementadas con otros servicios ambientalmente responsables, junto a sus actores principales. Para el cumplimiento de esta actividad se desarrollará un trabajo participativo con las asociaciones de productores y el equipo técnico de los GAM’s para la identificación y priorización conjunta de cultivos en sistemas agroecológicos y agroforestales resilientes al cambio climático, que puedan ser complementados con servicios ambientalmente responsables, como el turismo y la gastronomía, para garantizar la seguridad alimentaria de las familias productoras, mejorar sus ingresos económicos y al mismo tiempo contribuir a la protección y restauración de los recursos naturales, minimizando los impactos negativos sobre el medio ambiente.$q$, v_tecnico, '2026-09-01', '2026-10-15', 'EN_CURSO', 'CONTINUO', 10.0, $q$cultivos agroecológicos y/o agroforestales$q$, $q$Actas de reunión de sesiones de trabajo. Informes de actualización y levantamiento de información.$q$, 85)
  RETURNING id INTO v_act;
  INSERT INTO tareas (actividad_id, nombre, responsable_id, estado, fecha_limite, cerrado_at) VALUES (v_act, $q$Reunirse con los jefes de manzana de cada comunidad$q$, v_tecnico, 'COMPLETADA', '2026-09-18', '2026-09-18'::date + interval '12 hours');
  INSERT INTO tareas (actividad_id, nombre, responsable_id, estado, fecha_limite, cerrado_at) VALUES (v_act, $q$Aplicar la encuesta de cultivos priorizados$q$, v_tecnico, 'COMPLETADA', '2026-09-30', '2026-09-30'::date + interval '12 hours');
  INSERT INTO tareas (actividad_id, nombre, responsable_id, estado, fecha_limite, cerrado_at) VALUES (v_act, $q$Redactar el acta de priorización de cultivos$q$, v_tecnico, 'EN_CURSO', '2026-10-15', NULL);
  INSERT INTO actividades (resultado_id, codigo, nombre, descripcion, responsable_id, fecha_inicio, fecha_fin, estado, tipo_cronograma, meta_cuantitativa, unidad_meta, fuentes_verificacion, cumplimiento_pct)
  VALUES (v_res, $q$A.1.2$q$, $q$Caracterización agroecológica de los cultivos priorizados y determinación de su aporte ecológico y nutricional en la restauración del suelo y su contribución a la seguridad alimentaria$q$, $q$Caracterización agroecológica de los cultivos priorizados y determinación de su aporte ecológico y nutricional en la restauración del suelo y su contribución a la seguridad alimentaria. El desarrollo de esta actividad contempla las siguientes tareas: Descripción agronómica y agroecológica de los cultivos priorizados, evaluación de su presencia histórica y su papel en la agricultura local, así como el perfil agronómico, es decir, la descripción de los ciclos de producción, evaluación de la resistencia a enfermedades y adaptabilidad a condiciones climáticas específicas. Estudio de la estructura del suelo para determinar la capacidad de retención de agua y nutrientes. Este estudio permitirá identificar las posibles limitaciones físicas del terreno, así como la identificación de soluciones de biofertilización en zonas críticas. Análisis de laboratorio de suelos que permitan estimar el potencial de secuestro de CO2 basados en datos de suelo y de vegetación, según las características del sistema agroecológico priorizado. Para ello será necesaria la integración de variables como la materia orgánica y otros componentes del suelo.$q$, v_tecnico, '2026-10-01', '2026-12-18', 'EN_CURSO', 'CONTINUO', 2.0, $q$estudios$q$, $q$Estudio agronómico y ecológico de los cultivos priorizados entregados a los Gobiernos Municipales beneficiarios. Estudio de caracterización de los suelos en los Gobiernos Municipales beneficiarios.$q$, 45)
  RETURNING id INTO v_act;
  INSERT INTO tareas (actividad_id, nombre, responsable_id, estado, fecha_limite, cerrado_at) VALUES (v_act, $q$Tomar muestras de suelo en las parcelas$q$, v_tecnico, 'COMPLETADA', '2026-10-20', '2026-10-20'::date + interval '12 hours');
  INSERT INTO tareas (actividad_id, nombre, responsable_id, estado, fecha_limite, cerrado_at) VALUES (v_act, $q$Enviar las muestras al laboratorio$q$, v_tecnico, 'EN_CURSO', '2026-11-06', NULL);
  INSERT INTO tareas (actividad_id, nombre, responsable_id, estado, fecha_limite, cerrado_at) VALUES (v_act, $q$Redactar el estudio agronómico y ecológico$q$, v_tecnico, 'PENDIENTE', '2026-12-11', NULL);
  INSERT INTO actividades (resultado_id, codigo, nombre, descripcion, responsable_id, fecha_inicio, fecha_fin, estado, tipo_cronograma, meta_cuantitativa, unidad_meta, fuentes_verificacion, cumplimiento_pct)
  VALUES (v_res, $q$A.1.3$q$, $q$Intercambio y transferencia de técnicas y conocimientos en la implementación de sistemas agroecológicos y/o agroforestales$q$, $q$Intercambio y transferencia de técnicas y conocimientos en la implementación de sistemas agroecológicos y/o agroforestales. Para dar cumplimiento a la actividad, se promoverán espacios participativos con los productores con las siguientes tareas: Recopilación y documentación de saberes ancestrales y conocimientos locales en la producción agroecológica de los cultivos priorizados. Transferencia de nuevos conocimientos e innovación tecnológica para mejorar la productividad en sistemas agroecológicos y agroforestales con la implementación de herramientas digitales. c)Establecimiento de incentivos económicos y/o en especie, para la adopción de prácticas sostenibles.$q$, v_tecnico, '2026-10-05', '2026-12-15', 'PENDIENTE', 'DISCRETO', 5.0, $q$talleres de intercambio desarrollados con las asociaciones$q$, $q$Listas de asistencia. Registro audiovisual de entrevistas y testimonios. Manuales de agroecología.$q$, 0)
  RETURNING id INTO v_act;
  INSERT INTO actividad_sesiones (actividad_id, fecha, realizada, realizada_at, realizada_por)
  SELECT v_act, f::date, f::date < '2026-10-15', CASE WHEN f::date < '2026-10-15' THEN f::timestamptz + interval '17 hours' END, CASE WHEN f::date < '2026-10-15' THEN v_tecnico END
    FROM generate_series('2026-10-06'::date, '2026-10-06'::date + (4 * 14), interval '14 days') AS f;
  INSERT INTO actividades (resultado_id, codigo, nombre, descripcion, responsable_id, fecha_inicio, fecha_fin, estado, tipo_cronograma, meta_cuantitativa, unidad_meta, fuentes_verificacion, cumplimiento_pct)
  VALUES (v_res, $q$A.1.4$q$, $q$Capacitación en prácticas y técnicas agroecológicas y agroforestales, desarrolladas desde la Academia, priorizando la participación femenina$q$, $q$Capacitación en prácticas y técnicas agroecológicas y agroforestales, desarrolladas desde la Academia, priorizando la participación femenina. Las sesiones de capacitación se desarrollarán en campo, desarrollando las siguientes tareas: Capacitación, asistencia técnica y acompañamiento durante la transferencia de conocimiento en la implementación de las nuevas técnicas de producción agroecológica y agroforestal. Capacitación en las nuevas formas de prestación de servicios que sean ambientalmente responsables, es decir que incorporen un enfoque sostenible como el de la economía circular.$q$, v_marco, '2026-10-12', '2027-01-29', 'PENDIENTE', 'DISCRETO', 10.0, $q$sesiones de capacitación in situ$q$, $q$Certificados de asistencia. Documento de sistematización de las 5 propuestas de implementación de sistemas agroecológicos/agroforestales en complemento a servicios responsables con el medio ambiente (1 por comunidad).$q$, 0)
  RETURNING id INTO v_act;
  INSERT INTO actividad_sesiones (actividad_id, fecha, realizada, realizada_at, realizada_por)
  SELECT v_act, f::date, f::date < '2026-10-15', CASE WHEN f::date < '2026-10-15' THEN f::timestamptz + interval '17 hours' END, CASE WHEN f::date < '2026-10-15' THEN v_marco END
    FROM generate_series('2026-10-13'::date, '2026-10-13'::date + (9 * 7), interval '7 days') AS f;
  INSERT INTO actividades (resultado_id, codigo, nombre, descripcion, responsable_id, fecha_inicio, fecha_fin, estado, tipo_cronograma, meta_cuantitativa, unidad_meta, fuentes_verificacion, cumplimiento_pct)
  VALUES (v_res, $q$A.1.5$q$, $q$Implementación de talleres de sensibilización y capacitación de género, y transversal en el enfoque de derechos$q$, $q$Implementación de talleres de sensibilización y capacitación de género, y transversal en el enfoque de derechos. Las siguientes tareas contribuirán a fortalecer el enfoque de género del Proyecto: Para asegurar la participación de las beneficiarias/os, las capacitaciones en género serán relacionadas en actividades de “alto interés”, como las rendiciones de cuenta de medio término o en las acciones de sensibilización ambiental o intercambios de experiencia. Estás capacitación se desarrollarán bajo los siguientes enfoques En el marco de la normativa de la ley Nº 348 “Ley integral para garantizar a las mujeres una vida libre de violencia”. Fortalecimiento y empoderamiento de las mujeres como agentes de cambio en la transformación de los roles desiguales en los espacios de decisión, gestión de recursos a través de la sensibilización. Talleres de diálogo y reflexión en torno a la construcción de la masculinidad. b) Por otro lado, la temática género se desarrollará de manera transversal en todas las acciones del proyecto, bajo el enfoque “aprender haciendo”, poniendo ejemplos claros en la igualdad de roles y la corresponsabilidad.$q$, v_marco, '2026-11-02', '2027-02-26', 'PENDIENTE', 'DISCRETO', 4.0, $q$sesiones de capacitación$q$, $q$Listas de asistencia. Anexo fotográfico Historias de vida Bitácoras de Asistencia técnica y seguimiento para el enfoque transversal de género$q$, 0)
  RETURNING id INTO v_act;
  INSERT INTO actividad_sesiones (actividad_id, fecha, realizada, realizada_at, realizada_por)
  SELECT v_act, f::date, f::date < '2026-10-15', CASE WHEN f::date < '2026-10-15' THEN f::timestamptz + interval '17 hours' END, CASE WHEN f::date < '2026-10-15' THEN v_marco END
    FROM generate_series('2026-11-10'::date, '2026-11-10'::date + (3 * 28), interval '28 days') AS f;

  -- ================= R.2 =================
  INSERT INTO objetivos_especificos (proyecto_id, codigo, descripcion)
  VALUES (v_proy, 'OE.2', 'Impulsar la participación familiar y el valor agregado agroecológico')
  RETURNING id INTO v_oe;
  INSERT INTO resultados (proyecto_id, objetivo_especifico_id, codigo, descripcion, peso)
  VALUES (v_proy, v_oe, $q$R.2$q$, $q$150 familias productoras participan activamente en los sistemas agroecológicos, agroforestales y/o en la prestación de servicios ambientalmente responsables seleccionados (turismo, gastronomía y otros). Estas familias optimizan de manera sostenible la rentabilidad de sus actividades, generando valor agregado in situ mediante la aplicación de innovación y tecnología de bajo costo, y adoptando un enfoque de economía circular para aprovechar los residuos y transformar productos y servicios en beneficio de las mismas familias productoras.$q$, 100)
  RETURNING id INTO v_res;
  INSERT INTO iov (resultado_id, codigo, descripcion, unidad, linea_base, meta, peso, tipo_fuente_verificacion)
  VALUES (v_res, $q$I.O.V. 2.1$q$, $q$Al final del proyecto 150 beneficiarios de las cuales al menos 90 son mujeres jefas de hogar (60 % de representación femenina) participan activamente de los sistemas agroecológicos y servicios ambientalmente responsables.$q$, $q$beneficiarios$q$, 0, 150.0, 16.67, $q$Actas y listas de participación de espacios de concertación. Informes de asistencia técnica.$q$);
  INSERT INTO iov (resultado_id, codigo, descripcion, unidad, linea_base, meta, peso, tipo_fuente_verificacion)
  VALUES (v_res, $q$I.O.V. 2.2$q$, $q$Al final del proyecto se han implementado o impulsado al menos 5 asociaciones, generando valor agregado in situ con innovación y tecnología de bajo coste (bioemprendimientos), al menos 5 son asociativos comunitarios (indicador vinculado a la meta iAE3.4)$q$, $q$asociaciones$q$, 0, 5.0, 16.67, $q$Planes de negocio formulados y aprobados.$q$);
  INSERT INTO iov (resultado_id, codigo, descripcion, unidad, linea_base, meta, peso, tipo_fuente_verificacion)
  VALUES (v_res, $q$I.O.V. 2.3$q$, $q$Al final del proyecto se cuenta con al menos 3 estrategias para implementación de prácticas de economía circular para el aprovechamiento de residuos, como compostaje, biofertilización y su reutilización en prácticas agroecológicas /agroforestales y/o de transformación de productos. (indicador vinculado a la meta iAE3.5)$q$, $q$estrategias$q$, 0, 3.0, 16.67, $q$3 manuales de aprovechamiento de residuos.$q$);
  INSERT INTO iov (resultado_id, codigo, descripcion, unidad, linea_base, meta, peso, tipo_fuente_verificacion)
  VALUES (v_res, $q$I.O.V. 2.4$q$, $q$Al final del proyecto se ha incrementado en promedio un 20 % en los ingresos agrícolas por familia productora (donde el ingreso actual es de 38400 bs anuales) como resultado del fortalecimiento y consolidación de los sistemas agroecológicos, agroforestales y servicios ambientalmente responsables seleccionados. (indicador vinculado a la meta iAE3.1)$q$, $q$Bs anual$q$, 0, 7680.0, 16.67, $q$Documento de evaluación socioeconómica de las familias beneficiarias. Medición línea base y actualización línea final$q$);
  INSERT INTO iov (resultado_id, codigo, descripcion, unidad, linea_base, meta, peso, tipo_fuente_verificacion)
  VALUES (v_res, $q$I.O.V. 2.5$q$, $q$Al final del proyecto se conforma una red intermunicipal de emprendimientos productivos liderados por mujeres, donde se realizan intercambios de experiencia y encuentros sobre la toma de decisiones relacionadas las estrategias de género, integración familiar, protección del medio ambiente, reducción del impacto ambiental y economía circular. (indicador vinculado a la meta iAE3.8)$q$, $q$red intermunicipal$q$, 0, 1.0, 16.67, $q$Actas de intención de la conformación de la Red. Reglamentos, estatutos, mecanismos de funcionamiento$q$);
  INSERT INTO iov (resultado_id, codigo, descripcion, unidad, linea_base, meta, peso, tipo_fuente_verificacion)
  VALUES (v_res, $q$I.O.V. 2.6$q$, $q$Al finalizar el proyecto 100% de las mujeres beneficiarias (al menos 90) pertenecientes a las 5 asociaciones productivas han alcanzado al menos 4 cambios que les procura autonomía en su vida como producto de su conciencia de género y las acciones positivas del proyecto.$q$, $q$cambios de autonomía$q$, 0, 4.0, 16.65, $q$Línea de Base Cartillas Medición de Cambios en las Relaciones de Género$q$);
  INSERT INTO actividades (resultado_id, codigo, nombre, descripcion, responsable_id, fecha_inicio, fecha_fin, estado, tipo_cronograma, meta_cuantitativa, unidad_meta, fuentes_verificacion, cumplimiento_pct)
  VALUES (v_res, $q$A.2.1$q$, $q$Implementación de los sistemas agroecológicos y/o agroforestales según características de cada comunidad$q$, $q$Implementación de los sistemas agroecológicos y/o agroforestales según características de cada comunidad. Esta actividad se refiere al establecimiento de los sistemas agroecológicos y/o agroforestales en combinación con servicios ambientalmente responsables, en cada comunidad, con involucramiento directo de las familias productoras. Se prevé la implementación de: jardines botánicos y parcelas agroecológicas. cosecha de agua para riego. banco de semillas. microtúneles de semilla botánica. Protección y mejoras en el manejo de suelos agrícolas.$q$, v_rosa, '2026-10-15', '2027-02-26', 'EN_CURSO', 'CONTINUO', 5.0, $q$sistemas (asociativos) consolidados agroecológicos y/o agroforestales$q$, $q$Actas y listas de asistencia Registros fotográficos$q$, 20)
  RETURNING id INTO v_act;
  INSERT INTO actividades (resultado_id, codigo, nombre, descripcion, responsable_id, fecha_inicio, fecha_fin, estado, tipo_cronograma, meta_cuantitativa, unidad_meta, fuentes_verificacion, cumplimiento_pct)
  VALUES (v_res, $q$A.2.2$q$, $q$Actualización de las rutas de desarrollo de bioemprendimientos potenciales a partir de los sistemas agroecológicos, agroforestales y/o de servicios ambientalmente responsables que se hayan implementado$q$, $q$Actualización de las rutas de desarrollo de bioemprendimientos potenciales a partir de los sistemas agroecológicos, agroforestales y/o de servicios ambientalmente responsables que se hayan implementado. Identificación de potenciales bioemprendimientos que incorporan los cultivos priorizados y servicios seleccionados, en los que se identificarán buenas prácticas y oportunidades de mejora; mapeo de recursos y capacidades emprendedoras existentes en los municipios de Coroico y Yanacachi, evaluando la existencia de infraestructura y acceso a mercados; evaluación de los residuos derivados de los sistemas agroforestales y servicios implementados, para clasificarlos según su composición y volumen; estudio para la identificación de las mejores alternativas de aplicación y aprovechamiento de los residuos (compostaje, biofertilizantes, lombricultura, entre otros) que puedan generar valor agregado; Diseño de estrategias circulares que integren los residuos en nuevos procesos productivos como la reutilización en prácticas agrícolas y nuevos procesos de transformación. f) Implementación de tecnologías de bajo costo para optimizar los procesos como por ejemplo la gestión de residuos o la incorporación de algún dispositivo que pueda utilizar energía renovable$q$, v_rosa, '2026-11-16', '2027-03-12', 'PENDIENTE', 'CONTINUO', 5.0, $q$bioemprendimientos asociativos$q$, $q$Planes de negocio elaborados Documento con el relevamiento de información sobre emprendimientos en los municipios. Documento de identificación y descripción de los residuos generados en cada sistema agroecológico/agroforestal y en cada servicio de responsabilidad ambiental, con la propuesta de aprovechamiento bajo el enfoque de economía circular.$q$, 0)
  RETURNING id INTO v_act;
  INSERT INTO actividades (resultado_id, codigo, nombre, descripcion, responsable_id, fecha_inicio, fecha_fin, estado, tipo_cronograma, meta_cuantitativa, unidad_meta, fuentes_verificacion, cumplimiento_pct)
  VALUES (v_res, $q$A.2.3$q$, $q$Capacitación y asistencia técnica para facilitar el acceso a mercados locales y regionales para la venta de productos de valor agregado, acompañado con el manejo de herramientas digitales en la agroecología, educación financiera, marketing…$q$, $q$Capacitación y asistencia técnica para facilitar el acceso a mercados locales y regionales para la venta de productos de valor agregado, acompañado con el manejo de herramientas digitales en la agroecología, educación financiera, marketing digital, seguridad alimentaria con enfoque de género. Para el cumplimiento de esta actividad y con el objetivo de facilitar la participación de las mujeres productoras, el Proyecto contempla la presencia de un responsable que pueda cuidar a los niños menores de 5 años. Adicionalmente, el programa de capacitación integral está conformado por las siguientes temáticas: Capacitación en la aplicación de herramientas digitales para la optimización de la producción agroecológica, el acceso a mercados mediante el marketing digital. Educación financiera y posibilidades de acceso a crédito. c) Capacitación en nutrición y seguridad alimentaria.$q$, v_rosa, '2026-12-01', '2027-03-19', 'PENDIENTE', 'CONTINUO', 1.0, $q$programa de capacitación integral$q$, $q$Manual de uso para los productores. Certificados de capacitación.$q$, 0)
  RETURNING id INTO v_act;
  INSERT INTO actividades (resultado_id, codigo, nombre, descripcion, responsable_id, fecha_inicio, fecha_fin, estado, tipo_cronograma, meta_cuantitativa, unidad_meta, fuentes_verificacion, cumplimiento_pct)
  VALUES (v_res, $q$A.2.4$q$, $q$Fortalecimiento asociativo, enfoque de corresponsabilidad en lo productivo y familiar, enfoque de derechos humanos y participación de la mujer en espacios directivos de las asociaciones$q$, $q$Fortalecimiento asociativo, enfoque de corresponsabilidad en lo productivo y familiar, enfoque de derechos humanos y participación de la mujer en espacios directivos de las asociaciones. Se fortalecerán inicialmente con acciones se sensibilización y formación a las directivas de las asociaciones y posteriormente se realizarán formaciones a todos los asociados de 5 asociaciones de productores que permitan visibilizar el rol de la mujer y la importancia en la producción y en la dirección asociativa, finalmente se trabajara en la reformulación de sus estatutos y directivas con indicadores para favorecer la presencia y participación de la mujer y grupos con riesgo de exclusión.$q$, v_rosa, '2026-11-02', '2027-03-26', 'EN_CURSO', 'CONTINUO', 1.0, $q$programa de Asistencia Técnica$q$, $q$Informes de Asistencia Técnica. Nuevos estatutos de las asociaciones Actas de elección de juntas directivas.$q$, 10)
  RETURNING id INTO v_act;

  -- ================= R.3 =================
  INSERT INTO objetivos_especificos (proyecto_id, codigo, descripcion)
  VALUES (v_proy, 'OE.3', 'Fortalecer la gobernanza municipal para sistemas agroecológicos')
  RETURNING id INTO v_oe;
  INSERT INTO resultados (proyecto_id, objetivo_especifico_id, codigo, descripcion, peso)
  VALUES (v_proy, v_oe, $q$R.3$q$, $q$Dos Gobiernos Municipales fortalecen su gobernanza mediante el empoderamiento y el desarrollo de capacidades de sus funcionarios municipales. Este fortalecimiento se enfoca en el diseño y transferencia de herramientas que permitan identificar, apoyar, difundir e impulsar los sistemas agroecológicos, agroforestales, en complemento con servicios ambientalmente responsables, con el objetivo de fomentar la generación de medios de vida sostenibles para mejorar la calidad de vida y el bienestar social y económico de las familias productoras$q$, 100)
  RETURNING id INTO v_res;
  INSERT INTO iov (resultado_id, codigo, descripcion, unidad, linea_base, meta, peso, tipo_fuente_verificacion)
  VALUES (v_res, $q$I.O.V. 3.1$q$, $q$Al final del proyecto 4 funcionarios de Gobierno Municipal de Coroico y 4 funcionarios del Gobierno Municipal de Yanacachi, son capacitados para la réplica de sistemas agroecológicos y agroforestales. (indicador vinculado a la meta iAE1.7)$q$, $q$funcionarios$q$, 0, 8.0, 20.0, $q$Informes de procesos de capacitación y listas de asistencia. Certificación a funcionarios$q$);
  INSERT INTO iov (resultado_id, codigo, descripcion, unidad, linea_base, meta, peso, tipo_fuente_verificacion)
  VALUES (v_res, $q$I.O.V. 3.2$q$, $q$Al final del proyecto se han realizado 5 ferias que promuevan los bioemprendimientos y generen mayores mercados. (indicador vinculado a la meta iAE1.9)$q$, $q$ferias$q$, 0, 5.0, 20.0, $q$Informes de realización de ferias. Registro audiovisual.$q$);
  INSERT INTO iov (resultado_id, codigo, descripcion, unidad, linea_base, meta, peso, tipo_fuente_verificacion)
  VALUES (v_res, $q$I.O.V. 3.3$q$, $q$Al final del proyecto se han realizado 2 encuentros en coordinación con los Gobiernos Municipales y las comunidades para la promoción de la soberanía alimentaria con enfoque de género y empoderamiento de la mujer en igualdad de condiciones y respeto de sus derechos. (indicador vinculado a la meta iAE2.4)$q$, $q$encuentros$q$, 0, 2.0, 20.0, $q$Informes de realización de encuentros.$q$);
  INSERT INTO iov (resultado_id, codigo, descripcion, unidad, linea_base, meta, peso, tipo_fuente_verificacion)
  VALUES (v_res, $q$I.O.V. 3.4$q$, $q$Al final del proyecto se ha transferido un modelo de gestión a dos Gobiernos Municipales. (indicador vinculado a la meta iAE2.4)$q$, $q$modelos de gestión$q$, 0, 2.0, 20.0, $q$Actas de recepción de herramientas.$q$);
  INSERT INTO iov (resultado_id, codigo, descripcion, unidad, linea_base, meta, peso, tipo_fuente_verificacion)
  VALUES (v_res, $q$I.O.V. 3.5$q$, $q$Al finalizar el proyecto las Municipalidad de Coroico y Yanacachi, titular de obligaciones, ha incrementado en un 20% las acciones que favorecen la Seguridad Alimentaria y la igualdad de Género$q$, $q$%$q$, 0, 20.0, 20.0, $q$Línea de Base Presupuestos Municipales Planes y programas municipales$q$);
  INSERT INTO actividades (resultado_id, codigo, nombre, descripcion, responsable_id, fecha_inicio, fecha_fin, estado, tipo_cronograma, meta_cuantitativa, unidad_meta, fuentes_verificacion, cumplimiento_pct)
  VALUES (v_res, $q$A.3.1$q$, $q$Reuniones de coordinación interinstitucional para promover la implementación de sistemas agroecológicos y/o agroforestales que puedan ser complementados con servicios ambientalmente responsables en las comunidades beneficiarias$q$, $q$Reuniones de coordinación interinstitucional para promover la implementación de sistemas agroecológicos y/o agroforestales que puedan ser complementados con servicios ambientalmente responsables en las comunidades beneficiarias. Para desarrollar esta actividad, se gestionará con los responsables de los GAMs y los representantes de las asociaciones, el calendario para llevar a cabo las reuniones que permitan viabilizar la implementación del proyecto. Por otro lado, se llevarán a cabo reuniones periódicas de seguimiento y acompañamiento a la intervención. Todos estos encuentros priorizarán la participación femenina. Se contempla la realización de dos encuentros para la presentación de rendición de cuentas del Proyecto a los beneficiarios, que se llevarán a cabo en directa coordinación con los responsables de los GAMs$q$, v_marco, '2026-09-14', '2027-01-29', 'PENDIENTE', 'DISCRETO', 10.0, $q$reuniones de coordinación$q$, $q$Listas de asistencia. Actas de compromiso.$q$, 0)
  RETURNING id INTO v_act;
  INSERT INTO actividad_sesiones (actividad_id, fecha, realizada, realizada_at, realizada_por)
  SELECT v_act, f::date, f::date < '2026-10-15', CASE WHEN f::date < '2026-10-15' THEN f::timestamptz + interval '17 hours' END, CASE WHEN f::date < '2026-10-15' THEN v_marco END
    FROM generate_series('2026-09-15'::date, '2026-09-15'::date + (9 * 14), interval '14 days') AS f;
  INSERT INTO tareas (actividad_id, nombre, responsable_id, estado, fecha_limite, cerrado_at) VALUES (v_act, $q$Convocar a los Gobiernos Municipales a la reunión de coordinación$q$, v_marco, 'COMPLETADA', '2026-10-09', '2026-10-09'::date + interval '12 hours');
  INSERT INTO tareas (actividad_id, nombre, responsable_id, estado, fecha_limite, cerrado_at) VALUES (v_act, $q$Preparar el acta de compromisos$q$, v_marco, 'PENDIENTE', '2026-10-30', NULL);
  INSERT INTO actividades (resultado_id, codigo, nombre, descripcion, responsable_id, fecha_inicio, fecha_fin, estado, tipo_cronograma, meta_cuantitativa, unidad_meta, fuentes_verificacion, cumplimiento_pct)
  VALUES (v_res, $q$A.3.2$q$, $q$Talleres de sensibilización a servidores públicos del área para promover e intensificar la producción agroecológica agroforestal en combinación a temas transversales como género, medio ambiente y gobernanza$q$, $q$Talleres de sensibilización a servidores públicos del área para promover e intensificar la producción agroecológica agroforestal en combinación a temas transversales como género, medio ambiente y gobernanza. Se llevarán a cabo talleres participativos con autoridades y técnicos de los GAMs para identificar estrategias de apoyo a la producción agroecológica como ser mecanismos de apoyo a la comercialización de productos agroecológicos locales, acceso a compras estatales de productos agroecológicos, apoyo para la difusión e implementación de la certificación agroecológica, entre otros.$q$, v_marco, '2026-11-02', '2026-12-18', 'PENDIENTE', 'DISCRETO', 2.0, $q$talleres$q$, $q$Listas de asistencia. Certificados. Acciones aprobadas desde los GAMs. Plan de aplicación de género en el proyecto$q$, 0)
  RETURNING id INTO v_act;
  INSERT INTO actividad_sesiones (actividad_id, fecha, realizada, realizada_at, realizada_por)
  SELECT v_act, f::date, f::date < '2026-10-15', CASE WHEN f::date < '2026-10-15' THEN f::timestamptz + interval '17 hours' END, CASE WHEN f::date < '2026-10-15' THEN v_marco END
    FROM generate_series('2026-11-12'::date, '2026-11-12'::date + (1 * 28), interval '28 days') AS f;
  INSERT INTO actividades (resultado_id, codigo, nombre, descripcion, responsable_id, fecha_inicio, fecha_fin, estado, tipo_cronograma, meta_cuantitativa, unidad_meta, fuentes_verificacion, cumplimiento_pct)
  VALUES (v_res, $q$A.3.3$q$, $q$Ferias intermunicipales que promuevan a los bioemprendimientos y puedan generar mayores y mejores mercados$q$, $q$Ferias intermunicipales que promuevan a los bioemprendimientos y puedan generar mayores y mejores mercados. Conjuntamente con los técnicos encargados de los GAMs se realizarán las gestiones pertinentes para la promoción y desarrollo de 5 ferias intercomunales y 2 ferias intermunicipales que visibilicen a los bioemprendimientos conformados, mejoren el acceso a mercados, amplíen sus redes de contacto y se constituyan en puntos de encuentro de intercambio de experiencias y conocimientos entre los productores y oferentes de servicios de la región de Los Yungas.$q$, v_marco, '2027-01-11', '2027-03-19', 'PENDIENTE', 'DISCRETO', 5.0, $q$ferias intercomunales$q$, $q$Registro audiovisual. Informe de resultados.$q$, 0)
  RETURNING id INTO v_act;
  INSERT INTO actividad_sesiones (actividad_id, fecha, realizada, realizada_at, realizada_por)
  SELECT v_act, f::date, f::date < '2026-10-15', CASE WHEN f::date < '2026-10-15' THEN f::timestamptz + interval '17 hours' END, CASE WHEN f::date < '2026-10-15' THEN v_marco END
    FROM generate_series('2027-01-14'::date, '2027-01-14'::date + (4 * 14), interval '14 days') AS f;
  INSERT INTO actividades (resultado_id, codigo, nombre, descripcion, responsable_id, fecha_inicio, fecha_fin, estado, tipo_cronograma, meta_cuantitativa, unidad_meta, fuentes_verificacion, cumplimiento_pct)
  VALUES (v_res, $q$A.3.4$q$, $q$Eventos y espacios para rendición de cuentas y socialización de objetivos, resultados y logros de la intervención$q$, $q$Eventos y espacios para rendición de cuentas y socialización de objetivos, resultados y logros de la intervención. Bajo enfoque de derechos el proyecto actuara bajo la lógica de consulta previa, para ello se planifica generar espacios de socialización, sensibilización, difundir los alcances del proyecto y animar la participación comprometida de los beneficiarios en las siguientes etapas: El primer mes del proyecto se realizarán las consultas previas que confirmen el interés de participar de los beneficiarios. El primer mes se realizará la socialización junto a los Gobiernos Municipales y actores de interés que se invitará. A los 12 meses del proyecto se llevará adelante un evento abierto para informar del avance del proyecto y rendir cuentas. A los 24 meses del proyecto se llevará adelante un evento abierto para informar del avance del proyecto y rendir cuentas.$q$, v_marco, '2026-12-14', '2027-03-26', 'PENDIENTE', 'DISCRETO', 4.0, $q$eventos de socialización y rendición de cuentas$q$, $q$Memorias de cada evento. Anexos fotográficos.$q$, 0)
  RETURNING id INTO v_act;
  INSERT INTO actividad_sesiones (actividad_id, fecha, realizada, realizada_at, realizada_por)
  SELECT v_act, f::date, f::date < '2026-10-15', CASE WHEN f::date < '2026-10-15' THEN f::timestamptz + interval '17 hours' END, CASE WHEN f::date < '2026-10-15' THEN v_marco END
    FROM generate_series('2026-12-17'::date, '2026-12-17'::date + (3 * 28), interval '28 days') AS f;
  INSERT INTO actividades (resultado_id, codigo, nombre, descripcion, responsable_id, fecha_inicio, fecha_fin, estado, tipo_cronograma, meta_cuantitativa, unidad_meta, fuentes_verificacion, cumplimiento_pct)
  VALUES (v_res, $q$AT$q$, $q$Seguimiento y monitoreo del proyecto e implementación de un Plan de Difusión y comunicación en España – Madrid y Bolivia.$q$, $q$Seguimiento y monitoreo del proyecto e implementación de un Plan de Difusión y comunicación en España – Madrid y Bolivia.$q$, v_tecnico, '2026-09-01', '2027-03-31', 'EN_CURSO', 'CONTINUO', 1.0, $q$informe intermedio$q$, $q$Informes de seguimiento y finales.$q$, 30)
  RETURNING id INTO v_act;

  -- Estado y avance de las actividades discretas, a partir de sus sesiones realizadas
  UPDATE actividades a SET
    cumplimiento_pct = s.pct,
    estado = CASE WHEN s.pct >= 100 THEN 'COMPLETADA' WHEN s.pct > 0 THEN 'EN_CURSO' ELSE 'PENDIENTE' END::estado_actividad
  FROM (SELECT actividad_id, ROUND(100.0 * COUNT(*) FILTER (WHERE realizada) / COUNT(*), 2) AS pct
          FROM actividad_sesiones GROUP BY actividad_id) s
  WHERE a.id = s.actividad_id
    AND a.resultado_id IN (SELECT id FROM resultados WHERE proyecto_id = v_proy);

  -- Pesos Σ=100: actividades por resultado y tareas por actividad (partes iguales).
  FOR v_res IN SELECT id FROM resultados WHERE proyecto_id = v_proy LOOP
    UPDATE actividades a SET peso = s.peso
      FROM (
        SELECT id,
               CASE WHEN rn = cnt THEN ROUND(100 - FLOOR(10000.0 / cnt) / 100.0 * (cnt - 1), 2)
                    ELSE FLOOR(10000.0 / cnt) / 100.0 END AS peso
          FROM (
            SELECT id,
                   ROW_NUMBER() OVER (ORDER BY codigo) AS rn,
                   COUNT(*) OVER () AS cnt
              FROM actividades WHERE resultado_id = v_res
          ) x
      ) s
     WHERE a.id = s.id;
  END LOOP;

  FOR v_act IN
    SELECT a.id FROM actividades a
      JOIN resultados r ON r.id = a.resultado_id
     WHERE r.proyecto_id = v_proy
  LOOP
    UPDATE tareas t SET peso = s.peso
      FROM (
        SELECT id,
               CASE WHEN rn = cnt THEN ROUND(100 - FLOOR(10000.0 / cnt) / 100.0 * (cnt - 1), 2)
                    ELSE FLOOR(10000.0 / cnt) / 100.0 END AS peso
          FROM (
            SELECT id,
                   ROW_NUMBER() OVER (ORDER BY fecha_limite NULLS LAST, id) AS rn,
                   COUNT(*) OVER () AS cnt
              FROM tareas WHERE actividad_id = v_act
          ) x
      ) s
     WHERE t.id = s.id;
  END LOOP;

  RAISE NOTICE 'Marco lógico de PRY-AGRO-2026 cargado.';
END
$carga$;

-- ---------------------------------------------------------------------
-- 2.4 Supervisión: qué proyectos supervisa cada supervisor (uno puede estar en varios, y un proyecto en varios)
--     PRY-2026-004 tiene dos supervisores; PRY-2026-006 todavía no tiene ninguno.
-- ---------------------------------------------------------------------
INSERT INTO proyecto_supervisores (proyecto_id, usuario_id, asignado_por, asignado_at)
SELECT p.id, u.id, adm.id, LEAST(p.fecha_inicio::timestamp - interval '3 days', now())
  FROM (VALUES
          ('PRY-DEMO-001',  'supervisor@serfamilia.test'),
          ('PRY-2026-002',  'supervisor@serfamilia.test'),
          ('PRY-AGRO-2026', 'supervisor@serfamilia.test'),
          ('PRY-2026-004',  'supervisor@serfamilia.test'),
          ('PRY-2026-003',  'gabriela.choque@serfamilia.test'),
          ('PRY-2026-004',  'gabriela.choque@serfamilia.test'),
          ('PRY-2026-005',  'gabriela.choque@serfamilia.test'),
          ('PRY-2025-011',  'gabriela.choque@serfamilia.test')
       ) AS a(codigo, email)
  JOIN proyectos p ON p.codigo = a.codigo AND p.deleted_at IS NULL
  JOIN usuarios  u ON u.email  = a.email  AND u.deleted_at IS NULL
  CROSS JOIN (SELECT id FROM usuarios WHERE email = 'admin@serfamilia.test') adm
 WHERE NOT EXISTS (
         SELECT 1 FROM proyecto_supervisores s
          WHERE s.proyecto_id = p.id AND s.usuario_id = u.id AND s.retirado_at IS NULL
       );

-- ---------------------------------------------------------------------
-- 2.5 Fechas reales y retrasos (SGP-113), para que los datos queden como los dejaría el sistema
--     - Discretas: empiezan con la primera sesión realizada y se cierran con la última.
--     - Continuas ya iniciadas: fecha real de inicio = la planificada (y de cierre = la de fin, si están completadas).
--     - Lo vencido y sin completar queda guardado como RETRASADA (lo mismo que hace el proceso diario).
-- ---------------------------------------------------------------------
UPDATE actividades a
   SET fecha_real_inicio = s.primera,
       fecha_real_fin    = CASE WHEN s.hechas = s.total THEN s.ultima END
  FROM (SELECT actividad_id, COUNT(*) AS total, COUNT(*) FILTER (WHERE realizada) AS hechas,
               MIN(fecha) FILTER (WHERE realizada) AS primera, MAX(fecha) FILTER (WHERE realizada) AS ultima
          FROM actividad_sesiones GROUP BY actividad_id) s
 WHERE a.id = s.actividad_id AND a.tipo_cronograma = 'DISCRETO' AND a.fecha_real_inicio IS NULL AND s.hechas > 0;

UPDATE actividades
   SET fecha_real_inicio = fecha_inicio,
       fecha_real_fin    = CASE WHEN estado = 'COMPLETADA' THEN fecha_fin END
 WHERE tipo_cronograma = 'CONTINUO' AND estado <> 'PENDIENTE' AND fecha_real_inicio IS NULL;

UPDATE actividades a SET estado = 'RETRASADA'
  FROM resultados r JOIN proyectos p ON p.id = r.proyecto_id
 WHERE a.resultado_id = r.id
   AND a.estado IN ('PENDIENTE', 'EN_CURSO')
   AND a.fecha_fin < CURRENT_DATE
   AND p.deleted_at IS NULL AND p.estado <> 'CERRADO';

-- ---------------------------------------------------------------------
-- 2.6 Responsable de cada indicador (SGP-82: solo el técnico responsable registra sus avances)
--     Para cada indicador sin responsable: el técnico con más actividades a su cargo en ese mismo resultado,
--     siempre que siga en el equipo del proyecto.
-- ---------------------------------------------------------------------
UPDATE iov i
   SET responsable_id = elegido.tecnico
  FROM (SELECT DISTINCT ON (a.resultado_id) a.resultado_id, a.responsable_id AS tecnico
          FROM actividades a
          JOIN resultados r ON r.id = a.resultado_id
          JOIN proyecto_equipo pe ON pe.proyecto_id = r.proyecto_id AND pe.usuario_id = a.responsable_id AND pe.retirado_at IS NULL
         WHERE a.responsable_id IS NOT NULL
         GROUP BY a.resultado_id, a.responsable_id
         ORDER BY a.resultado_id, COUNT(*) DESC, a.responsable_id) elegido
 WHERE i.resultado_id = elegido.resultado_id AND i.responsable_id IS NULL;

-- Fin de la carga de datos: desde aquí los cambios de estado sí avisan por correo.
RESET sgp.sin_notificar;
