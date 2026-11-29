require('dotenv').config();
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const pool = require('./db');

const app = express();
app.set('view engine', 'ejs');
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));
app.use(session({
  secret: 'solarplexus-secret',
  resave: false,
  saveUninitialized: false
}));

// Variabile globale disponibile în toate paginile EJS (header, butoane, roluri)
app.use((req, res, next) => {
  res.locals.nrCos = Object.values(req.session.cos || {}).reduce((s, c) => s + c, 0);
  res.locals.currentUser = req.session.user || null;
  next();
});

app.locals.icon = (c) =>
    c === 'Panouri Fotovoltaice' ? '☀️' : c === 'Invertoare' ? '⚡' : c === 'Acumulatori' ? '🔋' : '📦';

// Wrapper pentru erori async
const w = (fn) => (req, res, next) =>
    Promise.resolve(fn(req, res, next)).catch((e) => res.status(500).send('Error: ' + e.message));

// ---------- MIDDLEWARE AUTENTIFICARE & ROLURI ----------
function requireAuth(req, res, next) {
  if (!req.session.user) {
    return res.redirect('/login');
  }
  next();
}

function requireRole(...roluriPermise) {
  return (req, res, next) => {
    if (!req.session.user) {
      return res.redirect('/login');
    }
    if (!roluriPermise.includes(req.session.user.rol)) {
      return res.status(403).send(
          `<h2>403 - Acces interzis</h2>
         <p>Rolul tău actual este <strong>${req.session.user.rol}</strong>. Această secțiune necesită: <strong>${roluriPermise.join(' sau ')}</strong>.</p>
         <p><a href="/">Înapoi la pagina principală</a></p>`
      );
    }
    next();
  };
}

// ---------- RUTE AUTENTIFICARE (LOGIN / REGISTER / LOGOUT) ----------
app.get('/login', (req, res) => {
  if (req.session.user) return res.redirect('/cont');
  res.render('login', { eroare: null });
});

app.post('/login', w(async (req, res) => {
  const { email, parola } = req.body;
  const r = await pool.query('SELECT codu, nume, email, parola, rol FROM utilizator WHERE email = $1', [email.trim()]);
  if (!r.rows.length) {
    return res.render('login', { eroare: 'Email sau parolă incorectă.' });
  }

  const user = r.rows[0];
  let parolaValida = false;

  // Verifică dacă parola din DB este hash bcrypt ($2a$/$2b$) sau text simplu (pentru conturile vechi din Stage 1)
  if (user.parola && user.parola.startsWith('$2')) {
    parolaValida = await bcrypt.compare(parola, user.parola);
  } else {
    parolaValida = (parola === user.parola);
  }

  if (!parolaValida) {
    return res.render('login', { eroare: 'Email sau parolă incorectă.' });
  }

  req.session.user = {
    codu: user.codu,
    nume: user.nume,
    email: user.email,
    rol: user.rol || 'client'
  };

  if (user.rol === 'admin') return res.redirect('/admin');
  if (user.rol === 'operator_stoc') return res.redirect('/stoc');
  res.redirect('/cont');
}));

app.get('/register', (req, res) => {
  if (req.session.user) return res.redirect('/cont');
  res.render('register', { eroare: null });
});

app.post('/register', w(async (req, res) => {
  const { nume, email, parola } = req.body;
  const exista = await pool.query('SELECT codu FROM utilizator WHERE email = $1', [email.trim()]);
  if (exista.rows.length) {
    return res.render('register', { eroare: 'Există deja un cont înregistrat cu acest email.' });
  }

  const hash = await bcrypt.hash(parola, 10);
  const nou = await pool.query(
      `INSERT INTO utilizator (nume, email, parola, rol)
     VALUES ($1, $2, $3, 'client') RETURNING codu, nume, email, rol`,
      [nume.trim(), email.trim(), hash]
  );

  req.session.user = nou.rows[0];
  res.redirect('/cont');
}));

app.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.redirect('/login');
  });
});

// ---------- PAGINI PUBLICE (CLIENTI & VIZITATORI) ----------
app.get('/test', w(async (req, res) => {
  const r = await pool.query('SELECT COUNT(*) FROM produs');
  res.send('Connected! Products in database: ' + r.rows[0].count);
}));

app.get('/', w(async (req, res) => {
  const categorii = await pool.query(
      `SELECT c.codcat, c.denumire, c.descriere, COUNT(p.codp) AS nr
     FROM categorie c LEFT JOIN produs p ON p.codcat = c.codcat
     GROUP BY c.codcat ORDER BY c.codcat`
  );
  const populare = await pool.query(
      `SELECT p.codp, p.den, p.putere, p.stoc, p.pret, c.denumire AS categorie,
            COALESCE(SUM(d.cant), 0) AS vandute
     FROM produs p
     LEFT JOIN categorie c ON p.codcat = c.codcat
     LEFT JOIN detalii_comanda d ON d.codp = p.codp
     GROUP BY p.codp, c.denumire
     ORDER BY vandute DESC, p.codp DESC LIMIT 4`
  );
  res.render('home', { categorii: categorii.rows, populare: populare.rows });
}));

app.get('/catalog', w(async (req, res) => {
  const { cat, q, sort } = req.query;
  const params = [], where = [];
  if (cat) { params.push(cat); where.push(`p.codcat = $${params.length}`); }
  if (q) { params.push('%' + q + '%'); where.push(`p.den ILIKE $${params.length}`); }
  const orders = {
    nou: 'p.codp DESC',
    pret_asc: 'p.pret ASC',
    pret_desc: 'p.pret DESC',
    putere_desc: 'p.putere DESC NULLS LAST'
  };
  const produse = await pool.query(
      `SELECT p.codp, p.den, p.putere, p.stoc, p.pret, c.denumire AS categorie
     FROM produs p LEFT JOIN categorie c ON p.codcat = c.codcat
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY ${orders[sort] || orders.nou}`, params
  );
  const categorii = await pool.query('SELECT * FROM categorie ORDER BY codcat');
  res.render('catalog', {
    produse: produse.rows,
    categorii: categorii.rows,
    cat: cat || '',
    q: q || '',
    sort: sort || 'nou'
  });
}));

app.get('/produs/:id', w(async (req, res) => {
  const prod = await pool.query(
      `SELECT p.*, c.denumire AS categorie FROM produs p
     LEFT JOIN categorie c ON p.codcat = c.codcat WHERE p.codp = $1`, [req.params.id]
  );
  if (!prod.rows.length) return res.status(404).send('Produsul nu există');
  const rec = await pool.query(
      `SELECT r.codrec, r.codu, r.rating, r.comentariu, u.nume
     FROM recenzii r JOIN utilizator u ON r.codu = u.codu
     WHERE r.codp = $1 ORDER BY r.codrec DESC`, [req.params.id]
  );
  const medie = rec.rows.length
      ? (rec.rows.reduce((s, r) => s + r.rating, 0) / rec.rows.length).toFixed(1) : null;
  res.render('produs', { produs: prod.rows[0], recenzii: rec.rows, medie });
}));

// RECENZII (necesită autentificare; ștergere permisă doar autorului sau adminului)
app.post('/produs/:id/recenzie', requireAuth, w(async (req, res) => {
  await pool.query(
      'INSERT INTO recenzii (codp, codu, rating, comentariu) VALUES ($1, $2, $3, $4)',
      [req.params.id, req.session.user.codu, req.body.rating, req.body.comentariu]
  );
  res.redirect('/produs/' + req.params.id);
}));

app.post('/recenzii/:id/sterge', requireAuth, w(async (req, res) => {
  const check = await pool.query('SELECT codp, codu FROM recenzii WHERE codrec = $1', [req.params.id]);
  if (!check.rows.length) return res.redirect('/catalog');

  const isOwner = check.rows[0].codu === req.session.user.codu;
  const isAdmin = req.session.user.rol === 'admin';
  if (!isOwner && !isAdmin) {
    return res.status(403).send('Nu poți șterge recenzia altui utilizator.');
  }

  await pool.query('DELETE FROM recenzii WHERE codrec = $1', [req.params.id]);
  res.redirect(req.body.inapoi === 'admin' && isAdmin ? '/admin' : '/produs/' + check.rows[0].codp);
}));

// ---------- COȘ DE CUMPĂRĂTURI ----------
app.post('/cos/adauga/:id', w(async (req, res) => {
  const cant = parseInt(req.body.cant) || 1;
  const p = await pool.query('SELECT stoc FROM produs WHERE codp = $1', [req.params.id]);
  if (!p.rows.length) return res.status(404).send('Produsul nu există');
  if (p.rows[0].stoc < 1) return res.status(400).send('Stoc epuizat');
  const cos = req.session.cos || {};
  cos[req.params.id] = Math.min((cos[req.params.id] || 0) + cant, p.rows[0].stoc);
  req.session.cos = cos;
  res.redirect('/cos');
}));

app.get('/cos', w(async (req, res) => {
  const cos = req.session.cos || {};
  const ids = Object.keys(cos).map(Number);
  let linii = [], total = 0;
  if (ids.length) {
    const r = await pool.query(
        'SELECT codp, den, pret, stoc FROM produs WHERE codp = ANY($1::int[]) ORDER BY codp', [ids]
    );
    linii = r.rows.map((p) => {
      const cant = cos[p.codp], subtotal = Number(p.pret) * cant;
      total += subtotal;
      return { ...p, cant, subtotal };
    });
  }
  res.render('cos', { linii, total });
}));

app.post('/cos/sterge/:id', (req, res) => {
  const cos = req.session.cos || {};
  delete cos[req.params.id];
  req.session.cos = cos;
  res.redirect('/cos');
});

// PLASARE COMANDĂ (necesită cont logat; folosește req.session.user.codu)
app.post('/cos/comanda', requireAuth, async (req, res) => {
  const cos = req.session.cos || {};
  const ids = Object.keys(cos);
  if (!ids.length) return res.redirect('/cos');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let total = 0;
    const linii = [];
    for (const id of ids) {
      const r = await client.query(
          'UPDATE produs SET stoc = stoc - $1 WHERE codp = $2 AND stoc >= $1 RETURNING pret',
          [cos[id], id]
      );
      if (!r.rowCount) throw new Error('Stoc insuficient pentru produsul ' + id);
      const pret = Number(r.rows[0].pret);
      total += pret * cos[id];
      linii.push({ id, cant: cos[id], pret });
    }
    const com = await client.query(
        'INSERT INTO comanda (codu, valoare) VALUES ($1, $2) RETURNING codcom',
        [req.session.user.codu, total.toFixed(2)]
    );
    for (const l of linii) {
      await client.query(
          'INSERT INTO detalii_comanda (codcom, codp, cant, pret_unitar) VALUES ($1, $2, $3, $4)',
          [com.rows[0].codcom, l.id, l.cant, l.pret]
      );
    }
    await client.query('COMMIT');
    req.session.cos = {};
    res.redirect('/cont');
  } catch (e) {
    await client.query('ROLLBACK');
    res.status(500).send('Eroare la plasarea comenzii: ' + e.message);
  } finally {
    client.release();
  }
});

// ---------- CONTUL MEU (orice utilizator autentificat) ----------
app.get('/cont', requireAuth, w(async (req, res) => {
  const codu = req.session.user.codu;
  const user = await pool.query('SELECT codu, nume, email, rol FROM utilizator WHERE codu = $1', [codu]);
  const com = await pool.query('SELECT * FROM comanda WHERE codu = $1 ORDER BY data_comanda DESC', [codu]);
  const det = await pool.query(
      `SELECT d.codcom, d.cant, d.pret_unitar, p.den
     FROM detalii_comanda d LEFT JOIN produs p ON d.codp = p.codp
     WHERE d.codcom = ANY($1::int[])`, [com.rows.map((c) => c.codcom)]
  );
  const comenzi = com.rows.map((c) => ({ ...c, produse: det.rows.filter((d) => d.codcom === c.codcom) }));
  res.render('cont', { user: user.rows[0], comenzi });
}));

// ---------- ROL: OPERATOR STOC & ADMIN ----------
app.get('/stoc', requireRole('operator_stoc', 'admin'), w(async (req, res) => {
  const stocMic = await pool.query(
      `SELECT p.codp, p.den, p.stoc, c.denumire AS categorie
     FROM produs p LEFT JOIN categorie c ON p.codcat = c.codcat
     WHERE p.stoc < 10 ORDER BY p.stoc ASC`
  );
  const toateProdusele = await pool.query(
      `SELECT p.codp, p.den, p.putere, p.pret, p.stoc, c.denumire AS categorie
     FROM produs p LEFT JOIN categorie c ON p.codcat = c.codcat
     ORDER BY p.codp ASC`
  );
  res.render('stoc', { stocMic: stocMic.rows, toateProdusele: toateProdusele.rows });
}));

app.post('/stoc/:id/actualizeaza', requireRole('operator_stoc', 'admin'), w(async (req, res) => {
  const stocNou = Math.max(0, parseInt(req.body.stoc, 10) || 0);
  await pool.query('UPDATE produs SET stoc = $1 WHERE codp = $2', [stocNou, req.params.id]);
  res.redirect('/stoc');
}));

// CRUD PRODUSE (accesibil pentru operator_stoc și admin)
app.get('/produse', requireRole('operator_stoc', 'admin'), w(async (req, res) => {
  const r = await pool.query(
      `SELECT p.codp, p.den, p.putere, p.stoc, p.pret, c.denumire AS categorie
     FROM produs p LEFT JOIN categorie c ON p.codcat = c.codcat ORDER BY p.codp`
  );
  res.render('produse/index', { produse: r.rows });
}));

app.get('/produse/nou', requireRole('operator_stoc', 'admin'), w(async (req, res) => {
  const c = await pool.query('SELECT * FROM categorie ORDER BY denumire');
  res.render('produse/form', { produs: null, categorii: c.rows });
}));

app.post('/produse', requireRole('operator_stoc', 'admin'), w(async (req, res) => {
  const { codcat, den, putere, stoc, pret } = req.body;
  await pool.query('INSERT INTO produs (codcat, den, putere, stoc, pret) VALUES ($1, $2, $3, $4, $5)',
      [codcat, den, putere || null, stoc, pret]);
  res.redirect('/produse');
}));

app.get('/produse/:id/edit', requireRole('operator_stoc', 'admin'), w(async (req, res) => {
  const p = await pool.query('SELECT * FROM produs WHERE codp = $1', [req.params.id]);
  if (!p.rows.length) return res.status(404).send('Product not found');
  const c = await pool.query('SELECT * FROM categorie ORDER BY denumire');
  res.render('produse/form', { produs: p.rows[0], categorii: c.rows });
}));

app.post('/produse/:id', requireRole('operator_stoc', 'admin'), w(async (req, res) => {
  const { codcat, den, putere, stoc, pret } = req.body;
  await pool.query(
      'UPDATE produs SET codcat = $1, den = $2, putere = $3, stoc = $4, pret = $5 WHERE codp = $6',
      [codcat, den, putere || null, stoc, pret, req.params.id]
  );
  res.redirect('/produse');
}));

app.post('/produse/:id/sterge', requireRole('operator_stoc', 'admin'), w(async (req, res) => {
  await pool.query('DELETE FROM produs WHERE codp = $1', [req.params.id]);
  res.redirect('/produse');
}));

// ---------- ROL: ADMIN (CONTROLEAZĂ TOTUL) ----------
app.get('/admin', requireRole('admin'), w(async (req, res) => {
  const stats = await pool.query(
      `SELECT (SELECT COUNT(*) FROM produs) AS produse,
            (SELECT COUNT(*) FROM comanda) AS comenzi,
            (SELECT COUNT(*) FROM utilizator) AS utilizatori,
            (SELECT COALESCE(SUM(valoare), 0) FROM comanda) AS vanzari`
  );
  const comenzi = await pool.query(
      `SELECT c.codcom, c.data_comanda, c.status, c.valoare, u.nume
     FROM comanda c LEFT JOIN utilizator u ON c.codu = u.codu ORDER BY c.data_comanda DESC LIMIT 15`
  );
  const stocMic = await pool.query('SELECT codp, den, stoc FROM produs WHERE stoc < 10 ORDER BY stoc');
  const categorii = await pool.query(
      `SELECT c.*, COUNT(p.codp) AS nr FROM categorie c
     LEFT JOIN produs p ON p.codcat = c.codcat GROUP BY c.codcat ORDER BY c.codcat`
  );
  const recenzii = await pool.query(
      `SELECT r.codrec, r.rating, r.comentariu, u.nume, p.den
     FROM recenzii r JOIN utilizator u ON r.codu = u.codu JOIN produs p ON r.codp = p.codp
     ORDER BY r.codrec DESC LIMIT 10`
  );
  const utilizatori = await pool.query(
      'SELECT codu, nume, email, rol FROM utilizator ORDER BY codu ASC'
  );
  res.render('admin', {
    s: stats.rows[0],
    comenzi: comenzi.rows,
    stocMic: stocMic.rows,
    categorii: categorii.rows,
    recenzii: recenzii.rows,
    utilizatori: utilizatori.rows
  });
}));

app.post('/admin/utilizatori/:id/rol', requireRole('admin'), w(async (req, res) => {
  const roluriValide = ['client', 'operator_stoc', 'admin'];
  if (!roluriValide.includes(req.body.rol)) {
    return res.status(400).send('Rol invalid');
  }
  await pool.query('UPDATE utilizator SET rol = $1 WHERE codu = $2', [req.body.rol, req.params.id]);
  if (Number(req.params.id) === req.session.user.codu) {
    req.session.user.rol = req.body.rol;
  }
  res.redirect('/admin');
}));

app.post('/admin/comanda/:id/status', requireRole('admin'), w(async (req, res) => {
  await pool.query('UPDATE comanda SET status = $1 WHERE codcom = $2', [req.body.status, req.params.id]);
  res.redirect('/admin');
}));

app.post('/admin/categorii', requireRole('admin'), w(async (req, res) => {
  await pool.query('INSERT INTO categorie (denumire, descriere) VALUES ($1, $2)',
      [req.body.denumire, req.body.descriere]);
  res.redirect('/admin');
}));

app.post('/admin/categorii/:id', requireRole('admin'), w(async (req, res) => {
  await pool.query('UPDATE categorie SET denumire = $1, descriere = $2 WHERE codcat = $3',
      [req.body.denumire, req.body.descriere, req.params.id]);
  res.redirect('/admin');
}));

app.post('/admin/categorii/:id/sterge', requireRole('admin'), w(async (req, res) => {
  await pool.query('DELETE FROM categorie WHERE codcat = $1', [req.params.id]);
  res.redirect('/admin');
}));

app.listen(3000, () => console.log('Server running on http://localhost:3000'));