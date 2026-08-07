require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { createClient } = require('@supabase/supabase-js');

const app = express();
const PORT = process.env.PORT || 3000;

// ─── Supabase ─────────────────────────────────────────────────────────────────
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_ANON_KEY
);

// ─── Middlewares ──────────────────────────────────────────────────────────────
app.use(cors({ origin: '*' }));
app.use(express.json());

// ─── Ruta de verificación ────────────────────────────────────────────────────
app.get('/', (req, res) => {
  res.json({ status: 'ok', mensaje: 'AgroLog Vital API funcionando ✅' });
});

// ═════════════════════════════════════════════════════════════════════════════
// AUTH — Login y Logout
// ═════════════════════════════════════════════════════════════════════════════

// POST /api/auth/login
app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password)
    return res.status(400).json({ error: 'Email y contraseña requeridos' });

  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return res.status(401).json({ error: 'Credenciales incorrectas' });

  res.json({
    token: data.session.access_token,
    usuario: {
      id: data.user.id,
      email: data.user.email,
      nombre: data.user.user_metadata?.nombre || data.user.email
    }
  });
});

// POST /api/auth/logout
app.post('/api/auth/logout', async (req, res) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (token) {
    const userSupabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: `Bearer ${token}` } }
    });
    await userSupabase.auth.signOut();
  }
  res.json({ mensaje: 'Sesión cerrada' });
});

// ─── Middleware de autenticación ─────────────────────────────────────────────
async function requireAuth(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'No autorizado — inicia sesión' });

  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) return res.status(401).json({ error: 'Token inválido o expirado' });

  req.user = data.user;
  req.token = token;
  next();
}

// ═════════════════════════════════════════════════════════════════════════════
// REGISTROS DE PRODUCCIÓN
// ═════════════════════════════════════════════════════════════════════════════

// GET /api/registros?fecha=2025-07-13
app.get('/api/registros', requireAuth, async (req, res) => {
  const fecha = req.query.fecha || new Date().toISOString().split('T')[0];

  const userSupabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${req.token}` } }
  });

  const { data, error } = await userSupabase
    .from('registros_produccion')
    .select('*')
    .eq('fecha', fecha)
    .order('created_at', { ascending: true });

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// GET /api/registros/lotes-recientes — últimos 2 lotes usados
app.get('/api/registros/lotes-recientes', requireAuth, async (req, res) => {
  const userSupabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${req.token}` } }
  });

  const { data, error } = await userSupabase
    .from('registros_produccion')
    .select('lote, created_at')
    .order('created_at', { ascending: false })
    .limit(20);

  if (error) return res.status(500).json({ error: error.message });

  // Extraer lotes únicos, máximo 2
  const vistos = new Set();
  const lotes = [];
  for (const row of data) {
    if (!vistos.has(row.lote)) {
      vistos.add(row.lote);
      lotes.push(row.lote);
      if (lotes.length === 2) break;
    }
  }
  res.json(lotes);
});

// POST /api/registros — crear un registro
app.post('/api/registros', requireAuth, async (req, res) => {
  const { fecha, lote, presentacion, pallets, canastas, docenas_por_canasta, total_docenas } = req.body;

  if (!fecha || !lote || !presentacion)
    return res.status(400).json({ error: 'fecha, lote y presentacion son requeridos' });

  const userSupabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${req.token}` } }
  });

  const { data, error } = await userSupabase
    .from('registros_produccion')
    .insert([{
      fecha,
      lote,
      presentacion,
      pallets: pallets || 0,
      canastas: canastas || 0,
      docenas_por_canasta: docenas_por_canasta || 0,
      total_docenas: total_docenas || 0,
      usuario_id: req.user.id
    }])
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(data);
});

// DELETE /api/registros/:id
app.delete('/api/registros/:id', requireAuth, async (req, res) => {
  const userSupabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${req.token}` } }
  });

  const { error } = await userSupabase
    .from('registros_produccion')
    .delete()
    .eq('id', req.params.id);

  if (error) return res.status(500).json({ error: error.message });
  res.json({ mensaje: 'Registro eliminado' });
});

// ═════════════════════════════════════════════════════════════════════════════
// RESUMEN DEL DÍA
// ═════════════════════════════════════════════════════════════════════════════

// GET /api/resumen?fecha=2025-07-13
app.get('/api/resumen', requireAuth, async (req, res) => {
  const fecha = req.query.fecha || new Date().toISOString().split('T')[0];

  const userSupabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${req.token}` } }
  });

  const { data, error } = await userSupabase
    .from('resumen_dia')
    .select('*')
    .eq('fecha', fecha)
    .maybeSingle();

  if (error) return res.status(500).json({ error: error.message });
  res.json(data || { fecha, entrada_dia: 0, desperdicio: 0 });
});

// PUT /api/resumen — guardar o actualizar resumen del día
app.put('/api/resumen', requireAuth, async (req, res) => {
  const { fecha, entrada_dia, desperdicio } = req.body;
  if (!fecha) return res.status(400).json({ error: 'fecha es requerida' });

  const userSupabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${req.token}` } }
  });

  const { data, error } = await userSupabase
    .from('resumen_dia')
    .upsert({
      fecha,
      entrada_dia: entrada_dia || 0,
      desperdicio: desperdicio || 0,
      usuario_id: req.user.id,
      updated_at: new Date().toISOString()
    }, { onConflict: 'fecha' })
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// ─── Iniciar servidor ─────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n🌿 AgroLog Vital API corriendo en puerto ${PORT}`);
  console.log(`   Supabase: ${process.env.SUPABASE_URL ? '✅ conectado' : '❌ falta SUPABASE_URL'}`);
});
