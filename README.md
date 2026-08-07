# AgroLog Vital — Bitácora de Empaque de Cebollín 🌿

Sistema de registro de producción para empaque de cebollín.

## Stack
- **Frontend:** HTML + CSS + JavaScript vanilla
- **Backend:** Node.js + Express
- **Base de datos:** Supabase (PostgreSQL)
- **Hosting backend:** Railway
- **Hosting frontend:** Vercel

## Estructura
```
agrolog-vital/
├── frontend/        → App HTML (subir a Vercel)
│   └── index.html
└── backend/         → API Node.js (subir a Railway)
    ├── server.js
    ├── package.json
    └── .env.example
```

## Variables de entorno (backend)
Crea un archivo `.env` basado en `.env.example`:
```
SUPABASE_URL=...
SUPABASE_ANON_KEY=...
PORT=3000
```

## Endpoints API
| Método | Ruta | Descripción |
|--------|------|-------------|
| POST | /api/auth/login | Iniciar sesión |
| POST | /api/auth/logout | Cerrar sesión |
| GET | /api/registros?fecha=YYYY-MM-DD | Obtener registros del día |
| POST | /api/registros | Agregar registro |
| DELETE | /api/registros/:id | Eliminar registro |
| GET | /api/resumen?fecha=YYYY-MM-DD | Obtener resumen del día |
| PUT | /api/resumen | Guardar resumen del día |
| GET | /api/registros/lotes-recientes | Últimos 2 lotes usados |
