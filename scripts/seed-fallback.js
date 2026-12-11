/**
 * Genera data/fallback-2025-05.json a partir de la página real.
 *
 * Uso:
 *   node scripts/seed-fallback.js                 # descarga la página
 *   node scripts/seed-fallback.js ruta/local.html # usa un HTML guardado
 */
const fs = require('fs');
const path = require('path');

const { FALLBACK_FILE, FUENTE_URL } = require('../src/config');
const { parsePreciosHtml } = require('../src/services/scraper');

async function obtenerHtml() {
  const rutaLocal = process.argv[2];
  if (rutaLocal) {
    return fs.readFileSync(path.resolve(rutaLocal), 'utf8');
  }

  const respuesta = await fetch(FUENTE_URL, {
    headers: { 'User-Agent': 'Mozilla/5.0 EconovaBot/1.0' },
  });
  if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);
  return respuesta.text();
}

async function main() {
  const html = await obtenerHtml();
  const catalogo = parsePreciosHtml(html);

  const fallback = {
    ...catalogo,
    fuente: 'cached_reference',
    actualizado_en: new Date().toISOString(),
    notas:
      'Fallback estático generado desde la página de Estudios de mercado de plas-tic.org. ' +
      'Se usa cuando el scrape en vivo falla o supera el timeout.',
  };

  fs.mkdirSync(path.dirname(FALLBACK_FILE), { recursive: true });
  fs.writeFileSync(FALLBACK_FILE, `${JSON.stringify(fallback, null, 2)}\n`, 'utf8');

  const total = fallback.categorias.reduce((n, c) => n + c.materiales.length, 0);
  console.log(`Fallback escrito en ${FALLBACK_FILE}`);
  console.log(`Referencia: ${fallback.fecha_referencia} (${fallback.mes_referencia}) · ${total} materiales`);
}

main().catch((error) => {
  console.error(`No se pudo generar el fallback: ${error.message}`);
  process.exit(1);
});
