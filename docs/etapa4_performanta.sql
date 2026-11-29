-- ============================================================
-- SolarPlex - Etapa 4: Performanta (Indecsi & EXPLAIN ANALYZE)
-- Ruleaza acest script in Supabase SQL Editor.
-- ============================================================

-- 1. Crearea indecsilor adaptati interogarilor din app.js
CREATE INDEX IF NOT EXISTS idx_produs_codcat
    ON produs (codcat);

CREATE INDEX IF NOT EXISTS idx_produs_pret
    ON produs (pret);

CREATE INDEX IF NOT EXISTS idx_produs_codcat_pret
    ON produs (codcat, pret);

CREATE INDEX IF NOT EXISTS idx_produs_putere
    ON produs (putere DESC NULLS LAST);

CREATE INDEX IF NOT EXISTS idx_produs_stoc
    ON produs (stoc);

CREATE INDEX IF NOT EXISTS idx_comanda_codu_data
    ON comanda (codu, data_comanda DESC);

CREATE INDEX IF NOT EXISTS idx_comanda_data
    ON comanda (data_comanda DESC);

CREATE INDEX IF NOT EXISTS idx_detalii_comanda_codcom
    ON detalii_comanda (codcom);

CREATE INDEX IF NOT EXISTS idx_detalii_comanda_codp
    ON detalii_comanda (codp);

CREATE INDEX IF NOT EXISTS idx_recenzii_codp_codrec
    ON recenzii (codp, codrec DESC);

CREATE INDEX IF NOT EXISTS idx_recenzii_codu
    ON recenzii (codu);

-- ============================================================
-- 2. Generare date de test (~5.000-10.000 randuri) pentru EXPLAIN ANALYZE
-- ============================================================

INSERT INTO produs (codcat, den, putere, stoc, pret)
SELECT
    (SELECT codcat FROM categorie ORDER BY codcat LIMIT 1),
    '[TEST] Echipament Solar ' || g,
    (300 + (g % 500)),
    (g % 50),
    ROUND((150 + (g % 2500))::numeric, 2)
FROM generate_series(1, 5000) AS g;

INSERT INTO comanda (codu, data_comanda, status, valoare)
SELECT
    (SELECT codu FROM utilizator ORDER BY codu LIMIT 1),
    NOW() - (g || ' minutes')::interval,
    'test_perf',
    ROUND((500 + (g % 3000))::numeric, 2)
FROM generate_series(1, 5000) AS g;

INSERT INTO detalii_comanda (codcom, codp, cant, pret_unitar)
SELECT
    c.codcom,
    p.codp,
    1 + (c.codcom % 3),
    p.pret
FROM (
    SELECT codcom, ROW_NUMBER() OVER (ORDER BY codcom) AS rn
    FROM comanda
    WHERE status = 'test_perf'
) c
JOIN (
    SELECT codp, pret, ROW_NUMBER() OVER (ORDER BY codp) AS rn
    FROM produs
    WHERE den LIKE '[TEST]%'
) p ON p.rn = ((c.rn - 1) % 5000) + 1;

INSERT INTO detalii_comanda (codcom, codp, cant, pret_unitar)
SELECT
    c.codcom,
    p.codp,
    2,
    p.pret
FROM (
    SELECT codcom, ROW_NUMBER() OVER (ORDER BY codcom) AS rn
    FROM comanda
    WHERE status = 'test_perf'
) c
JOIN (
    SELECT codp, pret, ROW_NUMBER() OVER (ORDER BY codp) AS rn
    FROM produs
    WHERE den LIKE '[TEST]%'
) p ON p.rn = (c.rn % 5000) + 1;

INSERT INTO recenzii (codp, codu, rating, comentariu)
SELECT
    p.codp,
    (SELECT codu FROM utilizator ORDER BY codu LIMIT 1),
    1 + (p.rn % 5),
    '[TEST] Recenzie performanta ' || p.rn
FROM (
    SELECT codp, ROW_NUMBER() OVER (ORDER BY codp) AS rn
    FROM produs
    WHERE den LIKE '[TEST]%'
) p;

ANALYZE;

-- ============================================================
-- 3. Interogari EXPLAIN ANALYZE (similare cu cele din app.js)
-- ============================================================

-- Catalog filtrat pe categorie si sortat dupa pret (/catalog?cat=1&sort=pret_asc)
EXPLAIN ANALYZE
SELECT p.codp, p.den, p.putere, p.stoc, p.pret, c.denumire AS categorie
FROM produs p
LEFT JOIN categorie c ON p.codcat = c.codcat
WHERE p.codcat = (SELECT codcat FROM categorie ORDER BY codcat LIMIT 1)
ORDER BY p.pret ASC
LIMIT 50;

-- Alerte stoc redus (/stoc si /admin)
EXPLAIN ANALYZE
SELECT p.codp, p.den, p.stoc, c.denumire AS categorie
FROM produs p
LEFT JOIN categorie c ON p.codcat = c.codcat
WHERE p.stoc < 10
ORDER BY p.stoc ASC;

-- Recenzii pentru un produs (/produs/:id)
EXPLAIN ANALYZE
SELECT r.codrec, r.codu, r.rating, r.comentariu, u.nume
FROM recenzii r
JOIN utilizator u ON r.codu = u.codu
WHERE r.codp = (SELECT codp FROM produs ORDER BY codp DESC LIMIT 1)
ORDER BY r.codrec DESC;

-- Istoric comenzi utilizator (/cont)
EXPLAIN ANALYZE
SELECT *
FROM comanda
WHERE codu = (SELECT codu FROM utilizator ORDER BY codu LIMIT 1)
ORDER BY data_comanda DESC;

-- Detalii comenzi (/cont)
EXPLAIN ANALYZE
SELECT d.codcom, d.cant, d.pret_unitar, p.den
FROM detalii_comanda d
LEFT JOIN produs p ON d.codp = p.codp
WHERE d.codcom = ANY(
    ARRAY(SELECT codcom FROM comanda ORDER BY codcom DESC LIMIT 20)
);

-- ============================================================
-- 4. Curatare date de test (ruleaza dupa testare pentru a sterge randurile de test)
-- ============================================================

DELETE FROM detalii_comanda
WHERE codcom IN (SELECT codcom FROM comanda WHERE status = 'test_perf')
   OR codp IN (SELECT codp FROM produs WHERE den LIKE '[TEST]%');

DELETE FROM recenzii
WHERE comentariu LIKE '[TEST]%'
   OR codp IN (SELECT codp FROM produs WHERE den LIKE '[TEST]%');

DELETE FROM comanda
WHERE status = 'test_perf';

DELETE FROM produs
WHERE den LIKE '[TEST]%';

ANALYZE;
