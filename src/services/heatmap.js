const HOTSPOTS = [
  { id: 'caño-juan-angola', nombre: 'Caño Juan Angola', zona: 'Caño Juan Angola', latitud: 10.4285, longitud: -75.5250, intensidad: 0.94, fuente: 'punto_critico_documentado' },
  { id: 'cienaga-la-boquilla', nombre: 'Ciénaga de la Virgen / La Boquilla', zona: 'La Boquilla / Playas', latitud: 10.4740, longitud: -75.4920, intensidad: 1.0, fuente: 'punto_critico_documentado' },
  { id: 'bocagrande-laguito', nombre: 'Playas de Bocagrande / El Laguito', zona: 'Centro Histórico / Bocagrande', latitud: 10.3970, longitud: -75.5600, intensidad: 0.72, fuente: 'punto_critico_documentado' },
  { id: 'bazurto-quintas', nombre: 'Mercado de Bazurto / Ciénaga de las Quintas', zona: 'Mercado de Bazurto', latitud: 10.4130, longitud: -75.5240, intensidad: 0.88, fuente: 'punto_critico_documentado' },
  { id: 'canal-ricaurte-olaya', nombre: 'Canal Ricaurte / Olaya Herrera', zona: 'Canal Ricaurte / Olaya Herrera', latitud: 10.4020, longitud: -75.4910, intensidad: 0.83, fuente: 'punto_critico_documentado' },
  { id: 'mamonal', nombre: 'Zona Industrial Mamonal', zona: 'Zona Industrial / Mamonal', latitud: 10.3340, longitud: -75.4980, intensidad: 0.58, fuente: 'punto_critico_documentado' },
  { id: 'centro-muelle-pegasos', nombre: 'Centro Histórico / Muelle de los Pegasos', zona: 'Centro Histórico / Bocagrande', latitud: 10.4220, longitud: -75.5480, intensidad: 0.68, fuente: 'punto_critico_documentado' },
];
const OPEN_DATA_TTL_MS = 10 * 60 * 1000;
let openDataCache = { expiresAt: 0, points: [], status: 'sin_configurar' };

const ZONE_COORDINATES = {
  'La Boquilla / Playas': [10.4740, -75.4920],
  'Caño Juan Angola': [10.4285, -75.5250],
  'Ciénaga de la Virgen': [10.4740, -75.4920],
  'Centro Histórico / Bocagrande': [10.3970, -75.5600],
  'Zona Industrial / Mamonal': [10.3340, -75.4980],
  'Mercado de Bazurto': [10.4130, -75.5240],
  'Canal Ricaurte / Olaya Herrera': [10.4020, -75.4910],
};

function coordinatesForZone(zone) {
  const coordinates = ZONE_COORDINATES[zone];
  if (!coordinates) return null;
  return { latitud: coordinates[0], longitud: coordinates[1] };
}

function toCoordinate(value) {
  if (value == null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

async function getOpenDataPoints() {
  const datasetId = process.env.DATOS_GOV_DATASET_ID;
  if (!datasetId) return { points: [], status: 'sin_conjunto_configurado' };
  if (!/^[a-z0-9-]{8,20}$/i.test(datasetId)) {
    console.warn('[datos.gov.co] DATOS_GOV_DATASET_ID no tiene un formato de recurso Socrata válido.');
    return { points: [], status: 'id_invalido' };
  }
  if (openDataCache.expiresAt > Date.now()) {
    return { points: openDataCache.points, status: openDataCache.status };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3500);
  try {
    const url = new URL(`https://www.datos.gov.co/resource/${datasetId}.json`);
    url.searchParams.set('$limit', '100');
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const records = await response.json();
    const points = records.map((record, index) => {
      const location = record.geocoded_column || record.location || {};
      const latitud = toCoordinate(record.latitud ?? record.latitude ?? record.lat ?? location.latitude);
      const longitud = toCoordinate(record.longitud ?? record.longitude ?? record.lon ?? location.longitude);
      if (latitud == null || longitud == null || latitud < -90 || latitud > 90 || longitud < -180 || longitud > 180) return null;
      return {
        id: `datos-gov-${index}`,
        nombre: String(record.nombre || record.name || record.titulo || record.title || 'Reporte público ambiental'),
        zona: String(record.zona || record.municipio || 'Cartagena'),
        latitud,
        longitud,
        intensidad: Math.min(1, Math.max(0.1, toCoordinate(record.intensidad || record.densidad) || 0.5)),
        fuente: 'datos.gov.co',
      };
    }).filter(Boolean);
    openDataCache = { expiresAt: Date.now() + OPEN_DATA_TTL_MS, points, status: 'consultado' };
    return { points, status: 'consultado' };
  } catch (error) {
    console.warn(`[datos.gov.co] No se pudieron consultar los reportes abiertos: ${error.message}`);
    openDataCache = { expiresAt: Date.now() + 60_000, points: [], status: 'no_disponible' };
    return { points: [], status: 'no_disponible' };
  } finally {
    clearTimeout(timeout);
  }
}

async function getHeatmap(store) {
  const [reports, openData] = await Promise.all([store.listMapReports(), getOpenDataPoints()]);
  const platformPoints = reports.map((report) => ({
    id: report.id,
    latitud: report.latitud,
    longitud: report.longitud,
    intensidad: report.intensidad,
    zona: report.zona || '',
    nombre: report.tipo || 'Reporte ciudadano / recolecci�n',
    fuente: report.fuente || 'reporte_plataforma',
    cantidad_kg: report.cantidad_kg ?? null,
    material_nombre: report.material_nombre || null,
    categoria: report.categoria || null,
    created_at: report.created_at || null,
  }));
  return {
    centro: { latitud: 10.3910, longitud: -75.4794 },
    actualizado_en: new Date().toISOString(),
    fuentes: {
      puntos_criticos: HOTSPOTS.length,
      reportes_plataforma: platformPoints.length,
      datos_gov_co: openData.status,
    },
    puntos: [...HOTSPOTS, ...platformPoints, ...openData.points],
  };
}

module.exports = { HOTSPOTS, coordinatesForZone, getHeatmap };
