# HACKATON-RETO-2

Plataforma de economía circular y marketplace de reciclaje B2B de Cartagena, con frontend de demo y API REST.

Extrae los precios de referencia de [Estudios de mercado · plas-tic.org](https://plas-tic.org/estudios-de-mercado/)
(categorías: Papel y cartón, Vidrio, PET, Plástico rígido, Plástico flexible, Otros plásticos y Metales)
y expone endpoints para calcular el precio y el reparto de valor de un lote.

## Stack

- **Node.js 18+** (probado con Node 22) + **Express 4**
- `cors` habilitado para todos los orígenes
- Sin base de datos: caché en memoria + archivo JSON local con TTL de 12 h
- Fallback estático con los datos reales de **mayo 2025** (`data/fallback-2025-05.json`)
- Parser propio del HTML: lee los `data-settings` de Chart.js embebidos por Elementor/JetElements

## Instalación y ejecución

```bash
npm install
npm start          # frontend + API: http://localhost:3000
npm run dev        # recarga automática
npm run verify     # prueba ambos endpoints contra un servidor efímero
```

### Frontend

La demo se sirve en `http://localhost:3000` junto con la API. Para ejecutar la interfaz
sin levantar el backend (usa los precios de respaldo y cálculos locales), ejecuta
`npm run frontend` y abre `http://localhost:4173`.

La aplicación consulta `GET /api/precios` y `POST /api/marketplace/calcular-lote`.
Si la API no está disponible, utiliza `data/fallback-2025-05.json` y replica localmente
el cálculo de subtotal, tasa de impacto, Puntos Verdes y VBA. La URL de la API se configura
con la variable de entorno `API_URL` (por defecto `http://localhost:3000/api`).

La demo permite cambiar entre Inicio, Reciclador, Organización y Empresas sin iniciar sesión.
Los lotes, canjes y compras son demostrativos y se mantienen en memoria durante la sesión;
la compra permite imprimir o guardar el certificado como PDF desde el navegador.

Variables opcionales (ver `.env.example`): `PORT`, `FUENTE_URL`, `SCRAPE_TIMEOUT_MS`, `CACHE_TTL_HORAS`.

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
