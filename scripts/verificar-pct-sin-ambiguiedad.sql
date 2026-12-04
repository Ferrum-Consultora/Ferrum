-- Verificación: % formal (indicadores) vs % trabajo (actividades) no deben confundirse.
-- Ejecutar en la BD del SGP (psql / cliente SQL). No modifica datos.

-- 1) Comentarios de columna (tras migración 1760000000004)
SELECT c.relname AS tabla, a.attname AS columna, d.description AS comentario
FROM pg_catalog.pg_description d
JOIN pg_catalog.pg_class c ON c.oid = d.objoid
JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attnum = d.objsubid
WHERE c.relname IN ('proyectos', 'resultados', 'iov', 'actividades')
  AND a.attname = 'cumplimiento_pct'
ORDER BY c.relname;

-- 2) Por proyecto: ambos porcentajes lado a lado
SELECT
  p.codigo,
  p.cumplimiento_pct AS cumplimiento_indicadores_pct,
  COALESCE(ROUND(AVG(a.cumplimiento_pct), 2), 0) AS avance_trabajo_pct,
  CASE
    WHEN p.cumplimiento_pct IS DISTINCT FROM COALESCE(ROUND(AVG(a.cumplimiento_pct), 2), 0)
      THEN 'diferentes (esperado si hay evidencias o trabajo desigual)'
    ELSE 'iguales'
  END AS comparacion
FROM proyectos p
LEFT JOIN resultados r ON r.proyecto_id = p.id
LEFT JOIN actividades a ON a.resultado_id = r.id
WHERE p.deleted_at IS NULL
GROUP BY p.id, p.codigo, p.cumplimiento_pct
ORDER BY p.codigo;

-- 3) Resultados sin objetivo específico (rompe la jerarquía OE → Resultado)
SELECT p.codigo AS proyecto, r.codigo AS resultado, r.descripcion
FROM resultados r
JOIN proyectos p ON p.id = r.proyecto_id
WHERE r.objetivo_especifico_id IS NULL
  AND p.deleted_at IS NULL
ORDER BY p.codigo, r.codigo;
