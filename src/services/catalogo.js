const fs = require('fs');
const path = require('path');

const { CACHE_FILE, FALLBACK_FILE, CACHE_TTL_MS, MONEDA, UNIDAD, FUENTE_URL } = require('../config');
const { normalizarTexto } = require('../utils/text');
const { scrapePrecios } = require('./scraper');

let estado = null; // { catalogo, expira_en, origen }
let refrescoEnCurso = null;
let ultimoError = null;
let indiceMateriales = null;

function leerJson(archivo) {
  try {
    return JSON.parse(fs.readFileSync(archivo, 'utf8'));
  } catch {
    return null;
  }
}

function escribirCacheEnDisco(valor) {
  try {
    fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
    fs.writeFileSync(
      CACHE_FILE,
      JSON.stringify({ catalogo: valor.catalogo, expira_en: valor.expira_en }, null, 2),
      'utf8',
    );
  } catch (error) {
    // Un fallo de escritura nunca debe tumbar la API.
    console.warn(`[cache] No se pudo escribir ${CACHE_FILE}: ${error.message}`);
  }
}

function cargarFallback() {
  const fallback = leerJson(FALLBACK_FILE);
  if (!fallback || !Array.isArray(fallback.categorias) || !fallback.categorias.length) {
    throw new Error(`Fallback estático inválido o ausente: ${FALLBACK_FILE}`);
  }
  return { ...fallback, fuente: 'cached_reference', origen_url: fallback.origen_url || FUENTE_URL };
}

/**
 * Inicializa el catálogo en memoria:
 * 1) caché de disco vigente, 2) caché vencida (stale-while-revalidate) o 3) fallback.
 * El scrape inicial corre en segundo plano para que la primera petición sea instantánea.
 */
function iniciarCatalogo() {
  if (estado) return estado;

  const cache = leerJson(CACHE_FILE);
  if (cache && cache.catalogo && Array.isArray(cache.catalogo.categorias)) {
    estado = {
      catalogo: cache.catalogo,
      expira_en: Number(cache.expira_en) || 0,
      origen: 'disco',
    };
  } else {
    estado = { catalogo: cargarFallback(), expira_en: 0, origen: 'fallback' };
  }

  if (estado.expira_en <= Date.now()) {
    refrescarCatalogo().catch(() => {});
  }
  return estado;
}

/** Devuelve de inmediato el catálogo disponible y refresca en segundo plano si venció. */
function obtenerCatalogo() {
  if (!estado) iniciarCatalogo();
  if (estado.expira_en <= Date.now() && !refrescoEnCurso) {
    refrescarCatalogo().catch(() => {});
  }
  return estado;
}

/** Fuerza un scrape. Devuelve siempre el estado utilizable (nunca lanza). */
function refrescarCatalogo() {
  if (refrescoEnCurso) return refrescoEnCurso;

  refrescoEnCurso = (async () => {
    try {
      const catalogo = await scrapePrecios();
      estado = {
        catalogo,
        expira_en: Date.now() + CACHE_TTL_MS,
        origen: 'memoria',
      };
      indiceMateriales = null;
      ultimoError = null;
      escribirCacheEnDisco(estado);
    } catch (error) {
      ultimoError = { mensaje: error.message, en: new Date().toISOString() };
      if (!estado) {
        estado = { catalogo: cargarFallback(), expira_en: 0, origen: 'fallback' };
      }
      // Si seguimos con fallback, reintentamos en 15 minutos (no en cada request).
      estado.expira_en = Date.now() + Math.min(CACHE_TTL_MS, 15 * 60 * 1000);
      console.warn(`[scraper] Fuente no disponible, se usa caché/fallback: ${error.message}`);
    } finally {
      refrescoEnCurso = null;
    }
    return estado;
  })();

  return refrescoEnCurso;
}

function metaCache() {
  const { expira_en, origen } = obtenerCatalogo();
  const vencida = expira_en <= Date.now();
  return {
    ttl_horas: Math.round(CACHE_TTL_MS / (60 * 60 * 1000)),
    origen,
    expira_en: expira_en ? new Date(expira_en).toISOString() : null,
    vencida,
    ...(ultimoError ? { ultimo_error_scrape: ultimoError } : {}),
  };
}

/** Construye (y memoiza) el índice de búsqueda de materiales. */
function obtenerIndice() {
  if (indiceMateriales) return indiceMateriales;
  const { catalogo } = obtenerCatalogo();
  const indice = new Map();

  for (const categoria of catalogo.categorias) {
    for (const material of categoria.materiales) {
      const claves = [material.id, material.nombre, ...(material.aliases || [])];
      for (const clave of claves) {
        const normalizada = normalizarTexto(clave);
        if (normalizada && !indice.has(normalizada)) {
          indice.set(normalizada, { material, categoria });
        }
      }
    }
  }

  indiceMateriales = indice;
  return indice;
}

function buscarMaterial(entrada) {
  if (!entrada) return null;
  const indice = obtenerIndice();
  const clave = normalizarTexto(entrada);
  if (indice.has(clave)) return indice.get(clave);

  // Búsqueda por aproximación (ej. "pet compactado" -> "pet cristal compactado").
  for (const [nombre, valor] of indice) {
    if (nombre.includes(clave) || clave.includes(nombre)) return valor;
  }
  return null;
}

function serializarMaterial(material, catalogo) {
  return {
    id: material.id,
    nombre: material.nombre,
    precio_kg: material.precio_kg,
    moneda: material.moneda || MONEDA,
    unidad: material.unidad || UNIDAD,
    fecha_referencia: catalogo.fecha_referencia,
    fuente: catalogo.fuente,
  };
}

/**
 * Listado de precios con filtros opcionales por categoría y material.
 * Devuelve una estructura lista para JSON.
 */
function listarPrecios({ categoria, material } = {}) {
  const { catalogo, origen } = obtenerCatalogo();
  const filtroCategoria = normalizarTexto(categoria || '');
  const filtroMaterial = normalizarTexto(material || '');

  let categorias = catalogo.categorias;

  if (filtroCategoria) {
    const exactas = categorias.filter(
      (item) =>
        normalizarTexto(item.nombre) === filtroCategoria ||
        normalizarTexto(item.id) === filtroCategoria,
    );
    categorias = exactas.length
      ? exactas
      : categorias.filter(
          (item) =>
            normalizarTexto(item.nombre).includes(filtroCategoria) ||
            normalizarTexto(item.id).includes(filtroCategoria),
        );
  }

  const resultado = categorias
    .map((item) => {
      let materiales = item.materiales;
      if (filtroMaterial) {
        materiales = materiales.filter((m) =>
          [m.id, m.nombre, ...(m.aliases || [])]
            .map(normalizarTexto)
            .some((clave) => clave.includes(filtroMaterial)),
        );
      }
      return {
        id: item.id,
        categoria: item.nombre,
        materiales: materiales.map((m) => serializarMaterial(m, catalogo)),
      };
    })
    .filter((item) => item.materiales.length > 0);

  const totalMateriales = resultado.reduce((total, item) => total + item.materiales.length, 0);

  return {
    meta: {
      fecha_referencia: catalogo.fecha_referencia,
      mes_referencia: catalogo.mes_referencia,
      fuente: catalogo.fuente,
      actualizado_en: catalogo.actualizado_en,
      fuente_url: catalogo.origen_url || FUENTE_URL,
      total_materiales: totalMateriales,
      filtros: { categoria: categoria || null, material: material || null },
      cache: metaCache(),
      origen_memoria: origen,
    },
    categorias: resultado,
  };
}

module.exports = {
  iniciarCatalogo,
  obtenerCatalogo,
  refrescarCatalogo,
  listarPrecios,
  buscarMaterial,
  metaCache,
};
