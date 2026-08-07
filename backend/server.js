require('dotenv').config();
const express = require('express');
const cors    = require('cors');
const { createClient } = require('@supabase/supabase-js');

const app  = express();
const PORT = process.env.PORT || 3000;

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://pzljfghuuvaiggyphkeq.supabase.co';
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB6bGpmZ2h1dXZhaWdneXBoa2VxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODU5ODgzMDksImV4cCI6MjEwMTU2NDMwOX0.6ikSqq8Cf6pSbqQQ8aYf_aDDb59Ys1xOwgVJ_MS56Wg';

// ─── Cliente base de Supabase (solo para auth) ────────────────────────────────
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// ─── Middlewares ──────────────────────────────────────────────────────────────
app.use(cors({ origin: '*' }));
app.use(express.json());

// ─── Health check ─────────────────────────────────────────────────────────────
app.get('/', (req, res) => {
  res.json({ status: 'ok', mensaje: 'AgroLog Vital API funcionando ✅' });
});

// ═════════════════════════════════════════════════════════════════════════════
// HELPER — Cliente Supabase autenticado con el token del usuario
// Esto garantiza que las políticas RLS se apliquen correctamente
// ═════════════════════════════════════════════════════════════════════════════
function clienteAutenticado(token) {
  return createClient(
    SUPABASE_URL,
    SUPABASE_ANON_KEY,
    { global: { headers: { Authorization: `Bearer ${token}` } } }
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// HELPER — Buscar o crear el registro del día en la tabla `dias`
// Cada fecha tiene exactamente una fila en `dias`
// ═════════════════════════════════════════════════════════════════════════════
async function obtenerOCrearDia(db, fecha) {
  // 1. Intentar encontrar el día existente
  const { data: diaExistente } = await db
    .from('dias')
    .select('id')
    .eq('fecha', fecha)
    .maybeSingle();

  if (diaExistente) return diaExistente.id;

  // 2. Si no existe, crearlo con entrada y desperdicio en cero
  const { data: diaNuevo, error } = await db
    .from('dias')
    .insert([{ fecha, entrada_doc: 0, desperdicio_doc: 0 }])
    .select('id')
    .single();

  if (error) throw new Error(`No se pudo crear el día: ${error.message}`);
  return diaNuevo.id;
}

// ═════════════════════════════════════════════════════════════════════════════
// MIDDLEWARE — Verificar que el usuario esté logueado
// Todas las rutas protegidas pasan por aquí primero
// ═════════════════════════════════════════════════════════════════════════════
async function requireAuth(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token)
    return res.status(401).json({ error: 'No autorizado — inicia sesión' });

  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user)
    return res.status(401).json({ error: 'Token inválido o expirado' });

  req.user  = data.user;
  req.token = token;
  next();
}

// ═════════════════════════════════════════════════════════════════════════════
// AUTH — Login y Logout
// ═════════════════════════════════════════════════════════════════════════════

// POST /api/auth/login
app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password)
    return res.status(400).json({ error: 'Email y contraseña requeridos' });

  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    console.error('Error de login en Supabase:', error.message);
    return res.status(401).json({ error: error.message });
  }

  // Obtener el rol del usuario desde la tabla profiles
  const { data: perfil } = await supabase
    .from('profiles')
    .select('nombre, rol')
    .eq('id', data.user.id)
    .maybeSingle();

  res.json({
    token: data.session.access_token,
    usuario: {
      id:     data.user.id,
      email:  data.user.email,
      nombre: perfil?.nombre || data.user.email,
      rol:    perfil?.rol    || 'capturista'
    }
  });
});

// POST /api/auth/logout
app.post('/api/auth/logout', async (req, res) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (token) {
    const db = clienteAutenticado(token);
    await db.auth.signOut();
  }
  res.json({ mensaje: 'Sesión cerrada' });
});

// ═════════════════════════════════════════════════════════════════════════════
// PRESENTACIONES — Catálogo de tipos de empaque
// ═════════════════════════════════════════════════════════════════════════════

// GET /api/presentaciones
// Devuelve los 9 tipos de empaque para poblar el <select> del frontend
app.get('/api/presentaciones', requireAuth, async (req, res) => {
  const db = clienteAutenticado(req.token);

  const { data, error } = await db
    .from('presentaciones')
    .select('id, nombre, tipo, doc_canasta, canastas_pallet, es_carton_hielo')
    .eq('activo', true)
    .order('id');

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// ═════════════════════════════════════════════════════════════════════════════
// REGISTROS DE PRODUCCIÓN
// ═════════════════════════════════════════════════════════════════════════════

// GET /api/registros?fecha=2026-08-07
// Devuelve todos los registros de un día junto con el nombre de la presentación
app.get('/api/registros', requireAuth, async (req, res) => {
  const fecha = req.query.fecha || new Date().toISOString().split('T')[0];
  const db    = clienteAutenticado(req.token);

  // Buscar el día correspondiente a esa fecha
  const { data: dia } = await db
    .from('dias')
    .select('id')
    .eq('fecha', fecha)
    .maybeSingle();

  // Si no hay día registrado, devolver lista vacía
  if (!dia) return res.json([]);

  // Traer registros del día con nombre de la presentación
  const { data, error } = await db
    .from('registros')
    .select(`
      id,
      lote,
      pallets_completos,
      canastas_parciales,
      total_docenas,
      creado_en,
      presentaciones ( id, nombre, tipo, doc_canasta, canastas_pallet, es_carton_hielo )
    `)
    .eq('dia_id', dia.id)
    .order('creado_en', { ascending: true });

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// GET /api/registros/lotes-recientes
// Devuelve los últimos 2 lotes distintos usados (para los botones de acceso rápido)
app.get('/api/registros/lotes-recientes', requireAuth, async (req, res) => {
  const db = clienteAutenticado(req.token);

  const { data, error } = await db
    .from('registros')
    .select('lote, creado_en')
    .order('creado_en', { ascending: false })
    .limit(30);

  if (error) return res.status(500).json({ error: error.message });

  // Filtrar lotes únicos, máximo 2
  const vistos = new Set();
  const lotes  = [];
  for (const row of data) {
    if (!vistos.has(row.lote)) {
      vistos.add(row.lote);
      lotes.push(row.lote);
      if (lotes.length === 2) break;
    }
  }
  res.json(lotes);
});

// POST /api/registros
// Agrega un nuevo registro de producción
// Body: { fecha, presentacion_id, lote, pallets_completos, canastas_parciales, total_docenas }
app.post('/api/registros', requireAuth, async (req, res) => {
  const {
    fecha,
    presentacion_id,
    lote,
    pallets_completos,
    canastas_parciales,
    total_docenas
  } = req.body;

  // Validaciones básicas
  if (!fecha)
    return res.status(400).json({ error: 'El campo fecha es requerido' });
  if (!presentacion_id)
    return res.status(400).json({ error: 'El campo presentacion_id es requerido' });
  if (!lote || lote.trim() === '')
    return res.status(400).json({ error: 'El campo lote es requerido' });
  if (!total_docenas || total_docenas <= 0)
    return res.status(400).json({ error: 'total_docenas debe ser mayor a cero' });

  const db = clienteAutenticado(req.token);

  try {
    // Obtener o crear la fila del día
    const diaId = await obtenerOCrearDia(db, fecha);

    // Insertar el registro
    const { data, error } = await db
      .from('registros')
      .insert([{
        dia_id:             diaId,
        presentacion_id:    presentacion_id,
        lote:               lote.trim().toUpperCase(),
        pallets_completos:  pallets_completos  || 0,
        canastas_parciales: canastas_parciales || 0,
        total_docenas:      total_docenas,
        usuario_id:         req.user.id
      }])
      .select(`
        id,
        lote,
        pallets_completos,
        canastas_parciales,
        total_docenas,
        creado_en,
        presentaciones ( id, nombre, tipo, doc_canasta, canastas_pallet, es_carton_hielo )
      `)
      .single();

    if (error) return res.status(500).json({ error: error.message });
    res.status(201).json(data);

  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/registros/:id
// Elimina un registro por su ID
app.delete('/api/registros/:id', requireAuth, async (req, res) => {
  const db = clienteAutenticado(req.token);

  const { error } = await db
    .from('registros')
    .delete()
    .eq('id', req.params.id);

  if (error) return res.status(500).json({ error: error.message });
  res.json({ mensaje: 'Registro eliminado correctamente' });
});

// ═════════════════════════════════════════════════════════════════════════════
// DÍA — Entrada y desperdicio
// Solo el administrador debería usar el PUT, pero la validación de rol
// se hará en el frontend por ahora (se puede reforzar aquí después)
// ═════════════════════════════════════════════════════════════════════════════

// GET /api/dia?fecha=2026-08-07
// Devuelve la entrada del día y el desperdicio registrados
app.get('/api/dia', requireAuth, async (req, res) => {
  const fecha = req.query.fecha || new Date().toISOString().split('T')[0];
  const db    = clienteAutenticado(req.token);

  const { data, error } = await db
    .from('dias')
    .select('id, fecha, entrada_doc, desperdicio_doc, actualizado_en')
    .eq('fecha', fecha)
    .maybeSingle();

  if (error) return res.status(500).json({ error: error.message });

  // Si no hay registro para ese día, devolver valores en cero
  res.json(data || { fecha, entrada_doc: 0, desperdicio_doc: 0 });
});

// PUT /api/dia
// Guarda o actualiza la entrada y desperdicio del día
// Body: { fecha, entrada_doc, desperdicio_doc }
app.put('/api/dia', requireAuth, async (req, res) => {
  const { fecha, entrada_doc, desperdicio_doc } = req.body;
  if (!fecha)
    return res.status(400).json({ error: 'El campo fecha es requerido' });

  const db = clienteAutenticado(req.token);

  const { data, error } = await db
    .from('dias')
    .upsert({
      fecha,
      entrada_doc:     entrada_doc     || 0,
      desperdicio_doc: desperdicio_doc || 0,
      actualizado_por: req.user.id,
      actualizado_en:  new Date().toISOString()
    }, { onConflict: 'fecha' })
    .select('id, fecha, entrada_doc, desperdicio_doc')
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// ─── Iniciar servidor ─────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n🌿 AgroLog Vital API corriendo en puerto ${PORT}`);
  console.log(`   Supabase URL: ${process.env.SUPABASE_URL ? '✅ conectado' : '❌ falta SUPABASE_URL'}`);
  console.log(`   Anon Key:     ${process.env.SUPABASE_ANON_KEY ? '✅ presente' : '❌ falta SUPABASE_ANON_KEY'}\n`);
});
