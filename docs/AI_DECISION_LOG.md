# AI Decision Log – SolarPlex

Document de sinteză privind deciziile tehnice adoptate în proiectul **SolarPlex** (Baze de Date Avansate – PostgreSQL pe Supabase) și modul în care a fost integrat suportul AI pe parcursul etapelor de dezvoltare.

---

## 1. Decizii tehnice și arhitecturale

### 1.1. PostgreSQL pe Supabase + driverul nativ `pg` (fără ORM)
- **Decizie:** S-a folosit PostgreSQL găzduit pe Supabase, conectat prin `Pool` din librăria `pg` (`db.js`, cu SSL activat), păstrând Express și șabloanele EJS fără ORM-uri (Prisma/Sequelize).
- **Motivație:** Proiectul urmărește demonstrarea conceptelor de baze de date relaționale (chei străine, constrângeri `CHECK`, agregări `SUM`/`COUNT`, `JOIN`-uri și planuri de execuție). Scrierea directă a interogărilor SQL parametrizate (`$1`, `$2`) previne SQL injection și permite analizarea exactă a fiecărei interogări în Supabase SQL Editor cu `EXPLAIN ANALYZE`.

### 1.2. Tranzacții SQL explicite la plasarea comenzilor
- **Decizie:** Ruta `POST /cos/comanda` din `app.js` utilizează un client dedicat din pool (`await pool.connect()`) și rulează într-o tranzacție explicită `BEGIN` / `COMMIT` / `ROLLBACK`.
- **Motivație:** Scăderea stocului se face atomic prin condiția `UPDATE produs SET stoc = stoc - $1 WHERE codp = $2 AND stoc >= $1 RETURNING pret`. Dacă oricare produs din coș nu mai are stoc suficient, se aruncă eroare și `ROLLBACK` anulează întreaga comandă, menținând consistența între tabelele `produs`, `comanda` și `detalii_comanda`.

### 1.3. Autentificare cu `express-session`, `bcryptjs` și control pe roluri
- **Decizie:** Sesiunile sunt gestionate cu `express-session`, parolele noi sunt hash-uite cu `bcryptjs` (cost `10`), iar autorizarea este implementată prin middleware-urile `requireAuth` și `requireRole(...roluriPermise)`.
- **Motivație:** Separarea clară a celor trei roluri (`client`, `operator_stoc`, `admin`) protejează atât rutele de modificare a stocurilor/produselor, cât și rutele administrative și de export. La autentificare (`POST /login`), s-a păstrat verificarea compatibilității pentru conturile inițiale din Etapa 1 (care nu aveau hash `$2`), fără a compromite conturile nou înregistrate.

### 1.4. Optimizarea performanței cu 11 indecși B-Tree (`docs/etapa4_performanta.sql`)
- **Decizie:** Definirea a 11 indecși B-Tree (`CREATE INDEX IF NOT EXISTS`) mapați direct pe clauzele `WHERE`, `JOIN` și `ORDER BY` din `app.js`:
  - Pe `produs`: `idx_produs_codcat`, `idx_produs_pret`, `idx_produs_codcat_pret`, `idx_produs_putere` (`DESC NULLS LAST`), `idx_produs_stoc`.
  - Pe `comanda`: `idx_comanda_codu_data` (`codu, data_comanda DESC`), `idx_comanda_data` (`data_comanda DESC`).
  - Pe `detalii_comanda`: `idx_detalii_comanda_codcom`, `idx_detalii_comanda_codp`.
  - Pe `recenzii`: `idx_recenzii_codp_codrec` (`codp, codrec DESC`), `idx_recenzii_codu`.
- **Motivație:** Accelerează filtrarea și sortarea din `/catalog`, identificarea produselor cu stoc redus (`stoc < 10`) în `/stoc` și `/admin`, afișarea istoricului comenzilor în `/cont`, calculul produselor populare pe pagina principală și încărcarea recenziilor pe `/produs/:id`. Pentru validarea cu `EXPLAIN ANALYZE`, scriptul include și generarea temporară a datelor de test (~5.000 produse, 5.000 comenzi, 10.000 detalii, 5.000 recenzii) urmată de `ANALYZE` și curățare prin `DELETE`.

### 1.5. Exporturi de rapoarte: CSV (UTF-8 BOM), Excel (`exceljs`) și PDF (`pdfkit`)
- **Decizie:** Implementarea a 5 rute protejate (`/rapoarte/vanzari.csv`, `/rapoarte/vanzari.xlsx`, `/rapoarte/vanzari.pdf` pentru `admin`; `/rapoarte/stoc.csv`, `/rapoarte/stoc.xlsx` pentru `operator_stoc` și `admin`).
- **Motivație:**
  - **CSV:** Prependarea caracterului BOM `\uFEFF` și escaparea valorilor care conțin virgule, ghilimele sau linii noi asigură deschiderea corectă a diacriticelor în Microsoft Excel pe Windows.
  - **Excel (`.xlsx`):** `exceljs` permite structurarea raportului de vânzări în două foi (`Comenzi` și `Produse Vandute`) cu totaluri și formatare numerică `#,##0.00`, iar în raportul de stoc evidențiază vizual produsele critice (`stoc < 10`) cu fundal roșu deschis (`#FADBD8`) și text `#922B21`.
  - **PDF:** `pdfkit` generează raportul direct în stream-ul HTTP cu antetul `SolarPlex - Raport Vanzari`, data generării, totalul comenzilor/veniturilor și paginare automată A4, folosind normalizare ASCII (`asciiText`) pentru compatibilitate sigură cu fontul standard `Helvetica`.

### 1.6. Testarea de sarcină și API (Node.js `load-test.js` + Locust `locustfile.py`)
- **Decizie:** Completarea testului minimal `load-test.js` cu o suită `Locust` (`locustfile.py`) care verifică atât rutele publice (`/` , `/catalog?cat=1&sort=pret_asc`, `/catalog?q=panou`, `/produs/1`, `/test`), cât și protecția rutei `/admin` (`302 -> /login` cu `allow_redirects=False`).
- **Motivație:** Permite măsurarea latenței (medie, p95, RPS) sub trafic concurent și generarea automată a unui raport HTML inspectabil (`docs/locust_report.html`).

---

## 2. Modul în care a fost utilizat AI-ul pe etape

1. **Etapele 0–3 (Structură, CRUD, Autentificare și Roluri):** AI-ul a asistat la definirea schemelor inițiale, structurarea rutelor Express/EJS, implementarea tranzacției SQL pentru coș și introducerea middleware-ului de autorizare pe roluri (`client`, `operator_stoc`, `admin`).
2. **Etapa 4 (Performanță):** AI-ul a analizat toate interogările din `app.js` pentru a propune setul exact de 11 indecși B-Tree în `docs/etapa4_performanta.sql`, a scris scriptul de generare și curățare a datelor de test pentru `EXPLAIN ANALYZE`, precum și scripturile `load-test.js` și `locustfile.py`.
3. **Etapa 5 (Rapoarte și Documentație):** AI-ul a implementat rutele de export CSV/Excel/PDF în `app.js`, butoanele din `views/admin.ejs` și `views/stoc.ejs`, a actualizat documentația din `docs/Documentatie_solarplexus.docx` și a realizat testele automate de verificare.
4. **Control și siguranță:** Modificările SQL nu au fost rulate distructiv în mod automat asupra bazei de date de producție, fișierul `.env` nu a fost modificat, iar codul a fost menținut minimal și ușor de auditat la nivel de proiect universitar.
