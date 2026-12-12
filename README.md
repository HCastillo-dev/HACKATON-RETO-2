# HACKATON-RETO-2

Plataforma de economía circular y marketplace de reciclaje B2B de Cartagena, con frontend de demo y API REST.

Extrae los precios de referencia de [Estudios de mercado · plas-tic.org](https://plas-tic.org/estudios-de-mercado/)
(categorías: Papel y cartón, Vidrio, PET, Plástico rígido, Plástico flexible, Otros plásticos y Metales)
y expone endpoints para calcular el precio y el reparto de valor de un lote.

## Stack

- **Node.js 18+** (probado con Node 22) + **Express 4**
- `cors` habilitado para todos los orígenes
- Almacén unificado `DataStore`: JSON local por defecto o Supabase opcional
- Supabase con acceso solo desde el backend y funciones SQL transaccionales
- Fallback estático con los datos reales de **mayo 2025** (`data/fallback-2025-05.json`)
- Parser propio del HTML: lee los `data-settings` de Chart.js embebidos por Elementor/JetElements

## Instalación y ejecución

```bash
npm install
npm start          # frontend + API: http://localhost:3000
npm run dev        # recarga automática
npm test           # pruebas de API y flujos locales
```

### Frontend

El frontend ofrece cuatro portales independientes por hash: Inicio, Reciclador, Organización
y Empresa. Reciclador y Organización piden cédula; el catálogo empresarial es de acceso libre.
Los mapas usan Leaflet y Leaflet.heat desde CDN. Las compras directas y ofertas B2B se registran
en el almacén activo.

Para servir solo los archivos de interfaz en `http://localhost:4173`, usa `npm run frontend`;
la API de datos debe seguir activa en `http://localhost:3000`. Configura `API_URL` si la API se
encuentra en otra dirección.

### Persistencia local o Supabase

Por defecto, `USE_SUPABASE=false` guarda usuarios, lotes, ofertas, canjes y reportes en
`data/local-store.json` (archivo ignorado por Git, sin datos de muestra). `LOCAL_STORE_FILE`
permite cambiar esa ruta. Para usar Supabase:

1. Ejecuta [supabase/schema.sql](./supabase/schema.sql) en el SQL Editor del proyecto.
2. Configura `USE_SUPABASE=true`, `SUPABASE_URL` y `SUPABASE_ANON_KEY` en el entorno del servidor.
3. Reinicia `npm start`; si faltan las variables requeridas, el servidor falla con un mensaje claro.

El cliente Supabase solo se instancia en el backend. El frontend nunca recibe la clave. La
configuración de cédula funciona como identificación de demo, no como autenticación fuerte; antes
de exponer los portales con datos personales en producción se debe agregar autenticación y RLS
vinculado al usuario autenticado.

El mapa incluye siete puntos críticos de Cartagena y reportes creados en la plataforma. Se consultó
el catálogo de datos.gov.co y no se encontró un conjunto de reportes de residuos para Cartagena;
si se identifica uno, `DATOS_GOV_DATASET_ID` permite configurar su recurso Socrata. Sin este valor,
los reportes dinámicos son los registros de entregas y reportes ambientales de la plataforma.

Variables opcionales (ver `.env.example`): `PORT`, `API_URL`, `USE_SUPABASE`, `SUPABASE_URL`,
`SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (recomendada en Supabase), `LOCAL_STORE_FILE`,
`ADMIN_SECRET_KEY`, `DATOS_GOV_DATASET_ID`, `FUENTE_URL`, `SCRAPE_TIMEOUT_MS` y `CACHE_TTL_HORAS`.

## Panel administrativo (censo oficial)

- Ruta oculta (no aparece en men?): `#admin-panel-ctg`
- Al entrar pide **Clave Maestra de Administrador** (validada en backend con `POST /api/admin/login`).
- Clave por defecto de pruebas locales: `CTG-ADMIN-2026` (configurable con `ADMIN_SECRET_KEY`).
- Endpoints protegidos con header `x-admin-key`:
  - `POST /api/admin/usuarios` (registro manual individual)
  - `POST /api/admin/usuarios/csv` (carga masiva CSV)
  - `GET /api/admin/usuarios` (listado de censo)
- Formato CSV (coma o punto y coma): `cedula,nombre,rol,organizacion`
  - Ejemplo:
    - `1047412345,Carlos Perez,reciclador,Asociacion Recicla Cartagena`
    - `1047498765,Maria Gomez,organizacion,Centro Acopio El Bosque`

## Acceso por rol

- **Reciclador / Organizaci?n**: acceso solo con c?dula registrada en censo oficial. No hay autoregistro p?blico.
- Si la c?dula no existe o no corresponde al rol: se muestra acceso denegado con instrucci?n de solicitar alta al administrador.
- **Empresa**: mantiene acceso libre (sin c?dula).

## Endpoints

### `GET /api/precios`

Listado completo de categorías, materiales, precio vigente por kg, fecha de referencia y fuente.

Query params opcionales:

- `categoria` (ej. `PET`, `plastico-flexible`)
- `material` (ej. `compactado`)

```bash
curl "http://localhost:3000/api/precios?categoria=PET"
```

```json
{
  "meta": {
    "fecha_referencia": "2025-05",
    "mes_referencia": "may-25",
    "fuente": "cached_reference",
    "total_materiales": 8,
    "cache": { "ttl_horas": 12, "origen": "disco", "vencida": false }
  },
  "categorias": [
    {
      "id": "pet",
      "categoria": "PET",
      "materiales": [
        {
          "id": "pet_cristal_compactado",
          "nombre": "PET cristal compactado",
          "precio_kg": 2512,
          "moneda": "COP",
          "unidad": "kg",
          "fecha_referencia": "2025-05",
          "fuente": "cached_reference"
        }
      ]
    }
  ]
}
```

`fuente` es `live_scrape` cuando se acaba de leer la página y `cached_reference` cuando se usa caché o fallback.

### `POST /api/marketplace/calcular-lote`

```bash
curl -X POST http://localhost:3000/api/marketplace/calcular-lote \
  -H "Content-Type: application/json" \
  -d '{"material":"pet_cristal_compactado","cantidad_kg":500,"precio_personalizado_kg":null}'
```

Respuesta (resumida):

```json
{
  "transaccion": {
    "material": { "id": "pet_cristal_compactado", "nombre": "PET cristal compactado", "categoria": "PET" },
    "cantidad_kg": 500,
    "precio_kg": 2512,
    "origen_precio": "referencia_web",
    "moneda": "COP",
    "fecha_referencia": "2025-05",
    "fuente": "cached_reference"
  },
  "subtotal_lote": 1256000,
  "fee_impacto_empresa": 125600,
  "total_a_pagar_empresa": 1381600,
  "desglose_fee": {
    "fondo_puntos_recicladores": 75360,
    "ingreso_neto_plataforma": 50240,
    "porcentaje_fondo": "6%",
    "porcentaje_plataforma": "4%",
    "total_distribuido": 125600
  },
  "puntos_verdes_generados": {
    "valor_punto_cop": 10,
    "base_calculo_cop": 75360,
    "total_puntos": 7536,
    "puntos_por_kg": 15.07
  },
  "vba_estimado_veolia": {
    "valor_base_cop_kg": 174.94,
    "cantidad_kg": 500,
    "total_estimado_cop": 87470
  }
}
```

Reglas del modelo:

| Concepto | Fórmula |
|---|---|
| `subtotal_lote` | `cantidad_kg × precio_kg` (100% al Centro de Acopio) |
| `fee_impacto_empresa` | 10% del subtotal (trazabilidad / Ley REP) |
| `total_a_pagar_empresa` | subtotal + fee de impacto |
| `fondo_puntos_recicladores` | 6% del subtotal |
| `ingreso_neto_plataforma` | 4% del subtotal |
| `puntos_verdes_generados` | fondo / 10 COP por punto, y puntos por kg |
| `vba_estimado_veolia` | `cantidad_kg × 174,94 COP/kg` (informativo) |

Si `precio_personalizado_kg` es `null` se usa el precio de referencia; si se envía, se usa ese valor.

### Otros

- `GET /api/health`: estado del servicio y de la caché.
- `POST /api/precios/refrescar`: fuerza un scrape inmediato (útil para la demo).
- `GET /`: índice de endpoints.

## Estrategia anti-fallo (hackathon)

1. Al arrancar se carga la caché JSON vigente o, si no existe, el fallback de mayo 2025.
2. La API responde **inmediatamente** con esos datos y refresca en segundo plano.
3. El scrape real tiene timeout de **5 s**; si la web bloquea, falla o tarda más, se mantiene
   la caché/fallback y **nunca se devuelve un error 500**.
4. Tras un scrape exitoso se actualiza la memoria y `data/cache/precios-cache.json` (TTL 12 h).

## Estructura

```
server.js                  Bootstrap de Express, frontend estático, CORS y manejo de errores
public/                    Frontend responsive de Cartagena Circular
scripts/frontend.js        Servidor frontend independiente para la demo sin API
src/config.js              Configuración y reglas de negocio
src/data/material-map.js   Mapeo etiquetas de la web -> IDs del marketplace
src/services/scraper.js    Fetch + parser de Chart.js embebido
src/services/catalogo.js   Caché TTL, fallback y filtros
src/services/marketplace.js Cálculo del lote y reparto de valor
src/routes/                Rutas /api/precios y /api/marketplace
scripts/verify.js          Pruebas de humo de la API
scripts/seed-fallback.js   Regenera el fallback desde la web
data/fallback-2025-05.json Datos reales de mayo 2025
```

## Nota sobre los datos

Los precios son valores de referencia publicados por plas-tic.org (Acoplásticos) y pueden variar
con el tiempo. El fallback incluido corresponde a la serie **may-25** publicada por la fuente.
