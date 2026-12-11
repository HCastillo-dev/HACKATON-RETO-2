const { FUENTE_URL, SCRAPE_TIMEOUT_MS, MONEDA, UNIDAD } = require('../config');
const { decodificarHtml, redondear } = require('../utils/text');
const { CATEGORIAS_POR_DEFECTO, resolverMaterial, categoriaIdDesdeNombre } = require('../data/material-map');

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 EconovaBot/1.0';

const MESES = {
  ene: 1,
  feb: 2,
  mar: 3,
  abr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  ago: 8,
  sep: 9,
  set: 9,
  oct: 10,
  nov: 11,
  dic: 12,
};

/** "may-25" -> "2025-05" */
function mesAIso(etiqueta) {
  const coincidencia = String(etiqueta || '')
    .trim()
    .toLowerCase()
    .match(/^([a-záéíóú]{3,})[\s/.-]*(\d{2,4})$/);
  if (!coincidencia) return null;
  const mes = MESES[coincidencia[1].slice(0, 3)];
  if (!mes) return null;
  let anio = Number(coincidencia[2]);
  if (anio < 100) anio += 2000;
  return `${anio}-${String(mes).padStart(2, '0')}`;
}

/** Extrae los nombres de las pestañas (JetTabs) en orden. */
function extraerPestanas(html) {
  const regex =
    /data-tab="(\d+)"[^>]*>\s*<div class="jet-tabs__control-inner"><div class="jet-tabs__label-text">([^<]+)<\/div>/g;
  const pestanas = [];
  let coincidencia;
  while ((coincidencia = regex.exec(html))) {
    pestanas.push({ tab: Number(coincidencia[1]), nombre: coincidencia[2].trim() });
  }
  return pestanas.sort((a, b) => a.tab - b.tab).map((pestana) => pestana.nombre);
}

/** Extrae las configuraciones Chart.js embebidas en `data-settings`. */
function extraerGraficas(html) {
  const regex = /<div class="jet-line-chart-container[^"]*" data-settings="([^"]*)"/g;
  const graficas = [];
  let coincidencia;
  while ((coincidencia = regex.exec(html))) {
    const crudo = decodificarHtml(coincidencia[1]);
    try {
      const configuracion = JSON.parse(crudo);
      const etiquetas = configuracion?.data?.labels;
      const series = configuracion?.data?.datasets;
      if (Array.isArray(etiquetas) && Array.isArray(series)) {
        graficas.push({ etiquetas, series });
      }
    } catch {
      // Se ignora una gráfica corrupta y se continúa con las demás.
    }
  }
  return graficas;
}

function ultimoValorNumerico(datos) {
  if (!Array.isArray(datos)) return null;
  for (let i = datos.length - 1; i >= 0; i -= 1) {
    const valor = datos[i];
    if (valor === null || valor === undefined || valor === '') continue;
    const numero = Number(valor);
    if (Number.isFinite(numero)) return numero;
  }
  return null;
}

/**
 * Convierte el HTML de plas-tic.org en un catálogo normalizado.
 * No hace peticiones de red: es fácil de probar con fixtures.
 */
function parsePreciosHtml(html) {
  const graficas = extraerGraficas(html);
  if (!graficas.length) {
    throw new Error('La página no contiene gráficas Chart.js reconocibles (data-settings).');
  }

  const pestanas = extraerPestanas(html);
  const etiquetasFecha = graficas[0].etiquetas || [];
  const mesReferencia = String(etiquetasFecha[etiquetasFecha.length - 1] || '').trim();
  const fechaReferencia = mesAIso(mesReferencia);

  const categorias = graficas.map((grafica, indice) => {
    const porDefecto = CATEGORIAS_POR_DEFECTO[indice];
    const nombreCategoria =
      pestanas[indice] || porDefecto?.nombre || `Categoría ${indice + 1}`;

    const materiales = grafica.series
      .map((serie) => {
        const precio = ultimoValorNumerico(serie?.data);
        if (precio === null) return null;
        const etiqueta = String(serie.label || '').replace(/\s+/g, ' ').trim();
        if (!etiqueta) return null;
        const { id, nombre, aliases } = resolverMaterial(nombreCategoria, etiqueta);
        return {
          id,
          nombre,
          precio_kg: redondear(precio),
          moneda: MONEDA,
          unidad: UNIDAD,
          aliases,
        };
      })
      .filter(Boolean);

    return {
      id: porDefecto?.id || categoriaIdDesdeNombre(nombreCategoria),
      nombre: nombreCategoria,
      materiales,
    };
  });

  const totalMateriales = categorias.reduce((total, categoria) => total + categoria.materiales.length, 0);
  if (!totalMateriales) {
    throw new Error('Las gráficas no contienen valores numéricos de precios.');
  }

  return {
    fecha_referencia: fechaReferencia,
    mes_referencia: mesReferencia,
    fuente: 'live_scrape',
    actualizado_en: new Date().toISOString(),
    origen_url: FUENTE_URL,
    categorias,
  };
}

/** Descarga y parsea la página de origen respetando el timeout configurado. */
async function scrapePrecios() {
  const controlador = new AbortController();
  const temporizador = setTimeout(() => controlador.abort(), SCRAPE_TIMEOUT_MS);

  try {
    const respuesta = await fetch(FUENTE_URL, {
      signal: controlador.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'es-CO,es;q=0.9',
      },
    });

    if (!respuesta.ok) {
      throw new Error(`La fuente respondió HTTP ${respuesta.status}`);
    }

    const html = await respuesta.text();
    return parsePreciosHtml(html);
  } finally {
    clearTimeout(temporizador);
  }
}

module.exports = {
  scrapePrecios,
  parsePreciosHtml,
  mesAIso,
  extraerGraficas,
  extraerPestanas,
};
