const API_URL = window.ECONOVA_API_URL || '/api';
const ROUTES = ['inicio', 'reciclador', 'organizacion', 'empresa', 'admin-panel-ctg'];
const ROLE_LABELS = { reciclador: 'reciclador', organizacion: 'organización' };
const ZONES = [
  'La Boquilla / Playas',
  'Caño Juan Angola',
  'Ciénaga de la Virgen',
  'Centro Histórico / Bocagrande',
  'Zona Industrial / Mamonal',
  'Mercado de Bazurto',
  'Canal Ricaurte / Olaya Herrera',
];
const ACCESS_DENIED_MESSAGE = 'C�dula no registrada en el censo oficial. Solicita tu alta con el administrador de tu organizaci�n o del programa.';
const state = {
  route: 'inicio',
  categories: [],
  materials: [],
  user: null,
  activeRole: null,
  lots: [],
  rewards: [],
  maps: {},
  selectedLot: null,
  adminKey: sessionStorage.getItem('cartagena-circular:admin-key') || '',
  adminUsers: [],
};
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
const formatNumber = (value) => Math.round(Number(value) || 0).toLocaleString('es-CO');
const formatMoney = (value) => `$ ${formatNumber(value)} COP`;
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);

async function request(path, options = {}) {
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`El servidor respondió con un formato no válido (${response.status}).`);
  }
  if (!response.ok) {
    const error = new Error(payload?.error?.mensaje || `Error HTTP ${response.status}`);
    error.status = response.status;
    error.code = payload?.error?.codigo;
    throw error;
  }
  return payload;
}

function showToast(message, type = 'success') {
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  $('#toast-region').appendChild(toast);
  window.setTimeout(() => toast.remove(), 4200);
}

function renderQr(container, text) {
  if (!container) return;
  container.textContent = 'Generando…';
  fetch(`/demo-qr?text=${encodeURIComponent(text)}`)
    .then((response) => {
      if (!response.ok) throw new Error(`No fue posible generar el QR (${response.status}).`);
      return response.text();
    })
    .then((svg) => {
      container.innerHTML = svg;
      const code = $('svg', container);
      if (code) {
        code.setAttribute('role', 'img');
        code.setAttribute('aria-label', `Código QR ${text}`);
      }
    })
    .catch((error) => {
      container.textContent = 'QR no disponible';
      console.error('[Cartagena Circular] Error generando QR:', error);
    });
}

function routeFromHash() {
  const requested = window.location.hash.replace(/^#/, '') || 'inicio';
  return ROUTES.includes(requested) ? requested : 'inicio';
}

function navigate(route) {
  if (!ROUTES.includes(route)) return;
  if (routeFromHash() === route) renderRoute();
  else window.location.hash = route;
}

function renderRoute() {
  state.route = routeFromHash();
  $$('.view').forEach((view) => view.classList.toggle('active', view.id === `view-${state.route}`));
  $$('.main-nav [data-route]').forEach((link) => link.classList.toggle('active', link.dataset.route === state.route));
  $('#logout-button').hidden = !(state.user && state.activeRole === state.route);

  if (state.route === 'reciclador' || state.route === 'organizacion') {
    const role = state.route;
    const sessionCedula = sessionStorage.getItem(`cartagena-circular:${role}`);
    if (state.activeRole === role && state.user) showRoleContent(role);
    else if (sessionCedula) restoreSession(role, sessionCedula);
    else showAuthGate(role);
  }
  if (state.route === 'empresa') loadLots();
  if (state.route === 'reciclador' && state.user?.rol === 'reciclador') {
    window.setTimeout(() => initHeatMap('recycler-map'), 150);
  }
  if (state.route === 'organizacion' && state.user?.rol === 'organizacion' && $('#org-pane-mapa').classList.contains('active')) {
    window.setTimeout(() => initHeatMap('organization-map'), 150);
  }
  if (state.route === 'admin-panel-ctg') {
    renderAdminPanel();
  }
}

async function restoreSession(role, cedula) {
  try {
    const result = await request('/usuarios/consultar', {
      method: 'POST',
      body: JSON.stringify({ cedula, rol: role }),
    });
    const profile = result.usuario;
    if (!profile || profile.rol !== role) {
      sessionStorage.removeItem(`cartagena-circular:${role}`);
      showAuthGate(role, ACCESS_DENIED_MESSAGE);
      return;
    }
    enterRole(profile);
  } catch (error) {
    sessionStorage.removeItem(`cartagena-circular:${role}`);
    showAuthGate(role, error.message || ACCESS_DENIED_MESSAGE);
  }
}

function showAuthGate(role, message = '') {
  $(`[data-auth-gate="${role}"]`).hidden = false;
  $(`#${role === 'reciclador' ? 'recycler' : 'organization'}-content`).hidden = true;
  const form = $(`[data-auth-form="${role}"]`);
  $('.form-error', form).textContent = message;
  $('#logout-button').hidden = true;
}

function showRoleContent(role) {
  $(`[data-auth-gate="${role}"]`).hidden = true;
  $(`#${role === 'reciclador' ? 'recycler' : 'organization'}-content`).hidden = false;
  $('#logout-button').hidden = false;
}

async function handleLogin(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const role = form.dataset.authForm;
  const cedula = new FormData(form).get('cedula').toString().trim();
  const errorNode = $('.form-error', form);
  const submit = $('button[type="submit"]', form);
  errorNode.textContent = '';
  submit.disabled = true;

  try {
    const result = await request('/usuarios/consultar', {
      method: 'POST',
      body: JSON.stringify({ cedula, rol: role }),
    });
    const profile = result.usuario;
    if (!profile || profile.rol !== role) {
      throw new Error(ACCESS_DENIED_MESSAGE);
    }
    enterRole(profile);
  } catch (error) {
    errorNode.textContent = error.message || ACCESS_DENIED_MESSAGE;
  } finally {
    submit.disabled = false;
  }
}

function enterRole(profile) {
  state.user = profile;
  state.activeRole = profile.rol;
  sessionStorage.setItem(`cartagena-circular:${profile.rol}`, profile.cedula);
  if (profile.rol === 'reciclador') {
    $('#recycler-name').textContent = profile.nombre;
    $('#recycler-cedula').textContent = profile.cedula;
    updateRecyclerBalance(profile);
    renderQr($('#recycler-qr'), profile.cedula);
    loadRewards();
  } else {
    $('#organization-name').textContent = profile.nombre;
    loadOrganizationLots();
    loadOffers();
  }
  showRoleContent(profile.rol);
  if (routeFromHash() !== profile.rol) navigate(profile.rol);
  else renderRoute();
}

function updateRecyclerBalance(profile) {
  $('#recycler-points').textContent = formatNumber(profile.puntos_verdes);
  $('#recycler-cop').textContent = `${formatMoney(profile.puntos_verdes * 10)}`;
}

function logOut() {
  if (!state.activeRole) return;
  sessionStorage.removeItem(`cartagena-circular:${state.activeRole}`);
  if (state.activeRole === state.route) {
    state.user = null;
    state.activeRole = null;
  }
  showAuthGate(state.route);
}

async function loadCatalog() {
  try {
    const response = await request('/precios');
    state.categories = response.categorias || [];
    state.materials = state.categories.flatMap((category) => category.materiales.map((material) => ({
      ...material,
      categoria: category.categoria,
      categoria_id: category.id,
    })));
    const options = state.categories.map((category) => `<option value="${escapeHtml(category.id)}">${escapeHtml(category.categoria)}</option>`).join('');
    $('#category-filter').insertAdjacentHTML('beforeend', options);
    populateMaterialSelect($('#delivery-material'));
    populateMaterialSelect($('#lot-material'));
    updateLotReferencePrice();
    $('#mode-badge').textContent = 'Almacén local';
    const config = await request('/config');
    $('#mode-badge').textContent = config.persistencia === 'supabase' ? 'Supabase' : 'Datos locales';
  } catch (error) {
    $('#mode-badge').textContent = 'API sin conexión';
    showToast(`No se pudo cargar el catálogo: ${error.message}`, 'error');
  }
}

function populateMaterialSelect(select) {
  if (!select) return;
  select.innerHTML = state.categories.map((category) =>
    `<optgroup label="${escapeHtml(category.categoria)}">${category.materiales.map((material) =>
      `<option value="${escapeHtml(material.id)}">${escapeHtml(material.nombre)} · ${formatMoney(material.precio_kg)}/kg</option>`,
    ).join('')}</optgroup>`,
  ).join('');
  const preferred = state.materials.find((material) => material.id === 'pet_cristal_compactado') || state.materials[0];
  if (preferred) select.value = preferred.id;
}

function selectedMaterial(id) {
  return state.materials.find((material) => material.id === id);
}

function updateLotReferencePrice() {
  const material = selectedMaterial($('#lot-material').value);
  if (!material) return;
  $('input[name="precio_kg"]', $('#lot-form')).value = material.precio_kg;
  $('#lot-reference-price').textContent = `Referencia Acoplásticos: ${formatMoney(material.precio_kg)} / kg`;
}

function validateContributorIds(value) {
  return value.split(',').map((item) => item.trim()).filter((item) => /^\d{5,12}$/.test(item));
}

function setFormFeedback(form, message, isError = false) {
  const node = $('.form-feedback', form);
  if (!node) return;
  node.textContent = message;
  node.style.color = isError ? '#aa4639' : '';
}

async function submitDelivery(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = Object.fromEntries(new FormData(form));
  setFormFeedback(form, 'Validando entrega…');
  try {
    const result = await request('/entregas', { method: 'POST', body: JSON.stringify(data) });
    updateRecyclerBalance(result.usuario);
    setFormFeedback(form, `Entrega validada: +${formatNumber(result.calculo.puntos_verdes_generados.total_puntos)} puntos para ${result.usuario.nombre}.`);
    form.reset();
    populateMaterialSelect($('#delivery-material'));
    await refreshHeatMaps();
    showToast('Entrega validada y registrada en el mapa operativo.');
  } catch (error) {
    setFormFeedback(form, error.message, true);
  }
}

async function submitLot(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = Object.fromEntries(new FormData(form));
  const lot = {
    material_id: data.material_id,
    cantidad_kg: Number(data.cantidad_kg),
    precio_kg: Number(data.precio_kg),
    zona: data.zona,
    organizacion_cedula: state.user.cedula,
    contribuyentes_cedulas: validateContributorIds(data.contribuyentes || ''),
  };
  setFormFeedback(form, 'Calculando y publicando…');
  try {
    const result = await request('/marketplace/lotes', { method: 'POST', body: JSON.stringify(lot) });
    setFormFeedback(form, `Lote ${result.id} publicado con referencia ${formatMoney(result.precio_kg)}/kg.`);
    form.reset();
    populateMaterialSelect($('#lot-material'));
    updateLotReferencePrice();
    await Promise.all([loadOrganizationLots(), loadLots()]);
    showToast('Lote publicado en el marketplace.');
  } catch (error) {
    setFormFeedback(form, error.message, true);
  }
}

async function loadOrganizationLots() {
  if (!state.user || state.user.rol !== 'organizacion') return;
  try {
    const response = await request(`/marketplace/lotes?organizacion_cedula=${encodeURIComponent(state.user.cedula)}`);
    renderOrganizationLots(response.lotes || []);
  } catch (error) {
    showToast(`No se pudieron cargar tus lotes: ${error.message}`, 'error');
  }
}

function renderOrganizationLots(lots) {
  const tbody = $('#organization-lots');
  if (!lots.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="empty-row">Aún no tienes lotes publicados.</td></tr>';
    return;
  }
  tbody.innerHTML = lots.map((lot) => `<tr><td>${escapeHtml(lot.material_nombre)}<small>${escapeHtml(lot.id)}</small></td><td>${escapeHtml(lot.zona)}</td><td>${formatNumber(lot.cantidad_kg)} kg</td><td>${formatMoney(lot.precio_kg)}</td><td><span class="status-pill ${lot.estado === 'vendido' ? 'sold' : ''}">${lot.estado === 'vendido' ? 'Vendido' : 'Disponible'}</span></td></tr>`).join('');
}

async function loadOffers() {
  if (!state.user || state.user.rol !== 'organizacion') return;
  try {
    const response = await request(`/marketplace/ofertas?organizacion_cedula=${encodeURIComponent(state.user.cedula)}`);
    renderOffers(response.ofertas || []);
  } catch (error) {
    showToast(`No se pudieron cargar las ofertas: ${error.message}`, 'error');
  }
}

function renderOffers(offers) {
  const pending = offers.filter((offer) => offer.estado === 'pendiente');
  $('#offer-count').textContent = String(pending.length);
  if (!offers.length) {
    $('#organization-offers').innerHTML = '<p class="empty-state">Todavía no tienes ofertas recibidas.</p>';
    return;
  }
  $('#organization-offers').innerHTML = offers.map((offer) => `<article class="offer-card"><div><h3>${escapeHtml(offer.empresa_nombre)} · Lote ${escapeHtml(offer.lote_id)}</h3><span class="offer-price">${formatMoney(offer.precio_ofertado_kg)} / kg</span><p>${escapeHtml(offer.comentario || 'Sin comentario')}</p></div><div class="offer-actions">${offer.estado === 'pendiente' ? `<button data-offer-action="aceptar" data-offer-id="${escapeHtml(offer.id)}">Aceptar</button><button data-offer-action="rechazar" data-offer-id="${escapeHtml(offer.id)}">Rechazar</button>` : `<span class="status-pill ${offer.estado === 'aceptada' ? 'sold' : ''}">${offer.estado}</span>`}</div></article>`).join('');
}

async function respondToOffer(offerId, action) {
  try {
    const result = await request(`/marketplace/ofertas/${encodeURIComponent(offerId)}/responder`, {
      method: 'PATCH',
      body: JSON.stringify({ organizacion_cedula: state.user.cedula, accion: action }),
    });
    showToast(action === 'aceptar' ? `Oferta aceptada. Venta cerrada a ${formatMoney(result.lote.precio_kg)}/kg.` : 'Oferta rechazada.');
    await Promise.all([loadOffers(), loadOrganizationLots(), loadLots()]);
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function loadLots() {
  const category = $('#category-filter').value;
  const params = new URLSearchParams({ estado: 'disponible' });
  if (category) params.set('categoria', category);
  try {
    const response = await request(`/marketplace/lotes?${params}`);
    state.lots = response.lotes || [];
    renderMarketLots(state.lots);
  } catch (error) {
    $('#market-lots').innerHTML = `<p class="empty-state">No se pudieron cargar los lotes: ${escapeHtml(error.message)}</p>`;
  }
}

function renderMarketLots(lots) {
  if (!lots.length) {
    $('#market-lots').innerHTML = '<p class="empty-state">No hay lotes publicados en esta categoría todavía.</p>';
    return;
  }
  $('#market-lots').innerHTML = lots.map((lot) => `<article class="lot-card"><div class="lot-card-top"><span class="lot-category">${escapeHtml(lot.categoria)}</span><span class="lot-state">Trazable</span></div><h3>${escapeHtml(lot.material_nombre)}</h3><span class="lot-org">${escapeHtml(lot.organizacion_nombre)} · Decreto 1381/2024</span><div class="lot-metrics"><span>CANTIDAD<b>${formatNumber(lot.cantidad_kg)} kg</b></span><span>PRECIO / KG<b>${formatMoney(lot.precio_kg)}</b></span></div><p class="lot-trace"><b>♻ Origen auditado</b> · ${escapeHtml(lot.zona)}<br>${(lot.contribuyentes_cedulas || []).length} recicladores vinculados</p><button class="button button-primary" data-open-lot="${escapeHtml(lot.id)}"><span>Ver lote y opciones</span><b>→</b></button></article>`).join('');
}

async function openLot(lotId) {
  const lot = state.lots.find((item) => item.id === lotId);
  if (!lot) return;
  state.selectedLot = lot;
  $('#modal-backdrop').hidden = false;
  $('#modal-content').innerHTML = '<span class="eyebrow">MARKETPLACE B2B</span><h2 id="modal-title">Calculando compra…</h2><p class="modal-subtitle">Consultando precio publicado y desglose de impacto.</p>';
  try {
    const result = await request('/marketplace/calcular-lote', {
      method: 'POST',
      body: JSON.stringify({ material: lot.material_id, cantidad_kg: lot.cantidad_kg, precio_personalizado_kg: null }),
    });
    if (state.selectedLot?.id !== lotId) return;
    renderPurchaseOptions(lot, result);
  } catch (error) {
    showToast(error.message, 'error');
    closeModal();
  }
}

function renderPurchaseOptions(lot, calc) {
  $('#modal-content').innerHTML = `<span class="eyebrow">COMPRA CON TRAZABILIDAD</span><h2 id="modal-title">${escapeHtml(lot.material_nombre)}</h2><p class="modal-subtitle">${formatNumber(lot.cantidad_kg)} kg · ${escapeHtml(lot.organizacion_nombre)} · ${escapeHtml(lot.zona)}</p><div class="money-breakdown"><div class="money-row"><span>Valor del lote · 100% para la organización</span><strong>${formatMoney(calc.subtotal_lote)}</strong></div><div class="money-row"><span>Fee de impacto y trazabilidad · 10%</span><strong>+ ${formatMoney(calc.fee_impacto_empresa)}</strong></div><div class="money-row sub"><span>6% fondo Puntos Verdes</span><strong>${formatMoney(calc.desglose_fee.fondo_puntos_recicladores)}</strong></div><div class="money-row sub"><span>4% plataforma</span><strong>${formatMoney(calc.desglose_fee.ingreso_neto_plataforma)}</strong></div></div><div class="money-total"><span>Total a pagar</span><strong>${formatMoney(calc.total_a_pagar_empresa)}</strong></div><p class="modal-subtitle">Impacto: ${formatNumber(calc.puntos_verdes_generados.total_puntos)} puntos · VBA estimado ${formatMoney(calc.vba_estimado_veolia.total_estimado_cop)}.</p><div class="modal-actions"><button class="button button-primary" id="buy-direct">Comprar al precio publicado <span>→</span></button><button class="button button-outline" id="show-offer-form">Hacer una oferta</button></div>`;
  $('#buy-direct').addEventListener('click', () => buyLot(lot));
  $('#show-offer-form').addEventListener('click', () => renderOfferForm(lot));
}

async function buyLot(lot) {
  const button = $('#buy-direct');
  button.disabled = true;
  button.textContent = 'Confirmando compra…';
  try {
    const response = await request(`/marketplace/lotes/${encodeURIComponent(lot.id)}/comprar`, { method: 'POST', body: JSON.stringify({}) });
    showCertificate(response.lote, response.calculo);
    await loadLots();
    showToast('Compra confirmada; puntos acreditados a los recicladores vinculados.');
  } catch (error) {
    button.disabled = false;
    button.textContent = 'Comprar al precio publicado →';
    showToast(error.message, 'error');
  }
}

function renderOfferForm(lot) {
  const suggested = Math.max(1, Math.floor(lot.precio_kg * 0.94));
  $('#modal-content').innerHTML = `<span class="eyebrow">NEGOCIACIÓN DIRECTA</span><h2 id="modal-title">Proponer otro precio</h2><p class="modal-subtitle">${escapeHtml(lot.material_nombre)} · ${formatNumber(lot.cantidad_kg)} kg · Publicado a ${formatMoney(lot.precio_kg)}/kg</p><form id="offer-form" class="offer-form"><label class="field"><span>Tu precio propuesto por kg</span><div class="input-suffix"><span>$</span><input name="precio_ofertado_kg" type="number" min="1" required value="${suggested}"><span>COP</span></div></label><label class="field"><span>Comentario (opcional)</span><input name="comentario" maxlength="500" placeholder="Condiciones o vigencia de la oferta"></label><p class="form-feedback" aria-live="polite"></p><button class="button button-primary" type="submit">Enviar oferta a la organización <span>→</span></button><button class="button button-outline" type="button" id="back-to-purchase">Volver a compra directa</button></form>`;
  $('#offer-form').addEventListener('submit', (event) => submitOffer(event, lot));
  $('#back-to-purchase').addEventListener('click', () => openLot(lot.id));
}

async function submitOffer(event, lot) {
  event.preventDefault();
  const form = event.currentTarget;
  const body = Object.fromEntries(new FormData(form));
  body.empresa_nombre = 'Empresa compradora';
  body.precio_ofertado_kg = Number(body.precio_ofertado_kg);
  setFormFeedback(form, 'Enviando propuesta…');
  try {
    await request(`/marketplace/lotes/${encodeURIComponent(lot.id)}/ofertas`, { method: 'POST', body: JSON.stringify(body) });
    closeModal();
    showToast('Oferta enviada. La organización podrá aceptarla o rechazarla.');
  } catch (error) {
    setFormFeedback(form, error.message, true);
  }
}

function showCertificate(lot, calc) {
  const certificateId = `REP-CTG-${new Date().getFullYear()}-${cryptoId()}`;
  $('#modal-content').innerHTML = `<div class="certificate"><span class="certificate-seal">✓</span><span class="eyebrow">CERTIFICADO DIGITAL · ECONOMÍA CIRCULAR</span><h2 id="modal-title">Compra confirmada</h2><p class="modal-subtitle">Registro demostrativo de trazabilidad y aprovechamiento para Cartagena.</p><span class="status-pill">${certificateId}</span><div class="certificate-grid"><div><small>MATERIAL</small><b>${escapeHtml(lot.material_nombre)}</b></div><div><small>CANTIDAD</small><b>${formatNumber(lot.cantidad_kg)} kg · ${(lot.cantidad_kg / 1000).toFixed(3)} t</b></div><div><small>ORGANIZACIÓN</small><b>${escapeHtml(lot.organizacion_nombre)}</b></div><div><small>ORIGEN</small><b>${escapeHtml(lot.zona)}</b></div><div><small>RECICLADORES VINCULADOS</small><b>${(lot.contribuyentes_cedulas || []).length}</b></div><div><small>PUNTOS GENERADOS</small><b>${formatNumber(calc.puntos_verdes_generados.total_puntos)}</b></div></div><div class="qr-code" id="certificate-qr"></div><p class="modal-subtitle">QR de auditoría · ${certificateId} · Soporte Ley REP</p><div class="certificate-actions"><button class="button button-primary" id="print-certificate">Imprimir / guardar PDF</button><button class="button button-outline" id="finish-certificate">Cerrar</button></div></div>`;
  renderQr($('#certificate-qr'), certificateId);
  $('#print-certificate').addEventListener('click', () => window.print());
  $('#finish-certificate').addEventListener('click', closeModal);
}

function cryptoId() {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

function closeModal() {
  $('#modal-backdrop').hidden = true;
  state.selectedLot = null;
}

function initHeatMap(mapId) {
  const container = document.getElementById(mapId);
  if (!container || !container.offsetParent) return;
  if (!window.L || !window.L.heatLayer) {
    container.innerHTML = '<p class="map-fallback">No se pudo cargar Leaflet. Revisa la conexión y vuelve a actualizar.</p>';
    return;
  }
  if (!state.maps[mapId]) {
    const map = window.L.map(container, { scrollWheelZoom: false }).setView([10.3910, -75.4794], 12);
    window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18,
      attribution: '&copy; OpenStreetMap',
    }).addTo(map);
    const heat = window.L.heatLayer([], {
      radius: 34,
      blur: 24,
      maxZoom: 16,
      gradient: { 0.2: '#ffe17c', 0.45: '#f39b45', 0.7: '#dc583d', 1: '#9a2340' },
    }).addTo(map);
    const markers = window.L.layerGroup().addTo(map);
    state.maps[mapId] = { map, heat, markers };
  }
  window.setTimeout(() => state.maps[mapId].map.invalidateSize(), 100);
  refreshHeatMap(mapId);
}

async function refreshHeatMap(mapId) {
  const mapState = state.maps[mapId];
  if (!mapState) return;
  try {
    const response = await request('/mapa-calor');
    const points = response.puntos || [];
    mapState.heat.setLatLngs(points.map((point) => [point.latitud, point.longitud, point.intensidad]));
    mapState.markers.clearLayers();
    points.forEach((point) => {
      if (point.fuente === 'punto_critico_documentado') {
        window.L.circleMarker([point.latitud, point.longitud], {
          radius: 4, color: '#b65336', weight: 1, fillColor: '#f0a16b', fillOpacity: .8,
        }).bindPopup(`<strong>${escapeHtml(point.nombre)}</strong><br>${escapeHtml(point.zona)}`).addTo(mapState.markers);
      }
    });
    const date = new Date(response.actualizado_en);
    const text = `Actualizado ${date.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })} · ${points.length} puntos`;
    const status = $(`#${mapId}-updated`);
    if (status) status.textContent = text;
  } catch (error) {
    showToast(`No se pudo actualizar el mapa: ${error.message}`, 'error');
  }
}

async function refreshHeatMaps() {
  await Promise.all(Object.keys(state.maps).map((mapId) => refreshHeatMap(mapId)));
}

async function reportHotspot(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const body = Object.fromEntries(new FormData(form));
  body.latitud = Number(body.latitud);
  body.longitud = Number(body.longitud);
  body.intensidad = .7;
  setFormFeedback(form, 'Publicando reporte…');
  try {
    await request('/mapa-calor/reportes', { method: 'POST', body: JSON.stringify(body) });
    setFormFeedback(form, 'Reporte agregado al mapa de calor.');
    await refreshHeatMaps();
    showToast('Foco ambiental reportado y agregado al mapa.');
  } catch (error) {
    setFormFeedback(form, error.message, true);
  }
}

function renderMapTabs(mapId) {
  if (mapId === 'organization-map') {
    window.setTimeout(() => initHeatMap(mapId), 100);
  }
}

function updateRoleTabs() {
  $$('.section-tabs [data-org-tab]').forEach((button) => {
    button.addEventListener('click', () => {
      const tab = button.dataset.orgTab;
      $$('.section-tabs [data-org-tab]').forEach((item) => item.classList.toggle('selected', item === button));
      $$('.org-pane').forEach((pane) => pane.classList.toggle('active', pane.id === `org-pane-${tab}`));
      if (tab === 'ofertas') loadOffers();
      if (tab === 'operacion') loadOrganizationLots();
      if (tab === 'mapa') renderMapTabs('organization-map');
    });
  });
}

document.addEventListener('click', (event) => {
  const routeLink = event.target.closest('[data-route]');
  if (routeLink) {
    event.preventDefault();
    navigate(routeLink.dataset.route);
  }
  const lotButton = event.target.closest('[data-open-lot]');
  if (lotButton) openLot(lotButton.dataset.openLot);
  const offerButton = event.target.closest('[data-offer-action]');
  if (offerButton) respondToOffer(offerButton.dataset.offerId, offerButton.dataset.offerAction);
  const refreshButton = event.target.closest('[data-refresh-map]');
  if (refreshButton) {
    initHeatMap(refreshButton.dataset.refreshMap);
    showToast('Datos del mapa actualizados.');
  }
});

$$('[data-auth-form]').forEach((form) => form.addEventListener('submit', handleLogin));
$('#logout-button').addEventListener('click', logOut);
$('#delivery-form').addEventListener('submit', submitDelivery);
$('#lot-form').addEventListener('submit', submitLot);
$('#report-form').addEventListener('submit', reportHotspot);
$('#lot-material').addEventListener('change', updateLotReferencePrice);
$('#category-filter').addEventListener('change', loadLots);
$('#refresh-lots').addEventListener('click', loadOrganizationLots);
$('#refresh-offers').addEventListener('click', loadOffers);
$('#modal-close').addEventListener('click', closeModal);
$('#modal-backdrop').addEventListener('click', (event) => { if (event.target.id === 'modal-backdrop') closeModal(); });
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeModal(); });
const adminLoginForm = $('#admin-login-form');
if (adminLoginForm) adminLoginForm.addEventListener('submit', adminLogin);
const adminLogoutBtn = $('#admin-logout');
if (adminLogoutBtn) adminLogoutBtn.addEventListener('click', adminLogout);
const adminUserForm = $('#admin-user-form');
if (adminUserForm) adminUserForm.addEventListener('submit', submitAdminUser);
const adminDownloadTemplate = $('#admin-download-template');
if (adminDownloadTemplate) adminDownloadTemplate.addEventListener('click', downloadAdminCsvTemplate);
const adminImportCsvBtn = $('#admin-import-csv');
if (adminImportCsvBtn) adminImportCsvBtn.addEventListener('click', importAdminCsv);
const adminRefreshUsersBtn = $('#admin-refresh-users');
if (adminRefreshUsersBtn) adminRefreshUsersBtn.addEventListener('click', loadAdminUsers);
window.addEventListener('hashchange', renderRoute);
updateRoleTabs();

function renderAdminPanel() {
  const gate = $('#admin-gate');
  const content = $('#admin-content');
  if (!gate || !content) return;
  const logged = Boolean(state.adminKey);
  gate.hidden = logged;
  content.hidden = !logged;
  if (logged) loadAdminUsers();
}

async function adminLogin(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const clave = new FormData(form).get('clave').toString();
  const errorNode = $('.form-error', form);
  const submit = $('button[type="submit"]', form);
  errorNode.textContent = '';
  submit.disabled = true;
  try {
    await request('/admin/login', { method: 'POST', body: JSON.stringify({ clave }) });
    state.adminKey = clave;
    sessionStorage.setItem('cartagena-circular:admin-key', clave);
    form.reset();
    renderAdminPanel();
    showToast('Acceso administrativo concedido.');
  } catch (error) {
    errorNode.textContent = error.message || 'Clave maestra incorrecta.';
  } finally {
    submit.disabled = false;
  }
}

function adminLogout() {
  state.adminKey = '';
  state.adminUsers = [];
  sessionStorage.removeItem('cartagena-circular:admin-key');
  renderAdminPanel();
}

async function loadAdminUsers() {
  const tbody = $('#admin-users-table');
  if (!tbody || !state.adminKey) return;
  try {
    const response = await request('/admin/usuarios', { headers: { 'x-admin-key': state.adminKey } });
    state.adminUsers = response.usuarios || [];
    renderAdminUsers();
  } catch (error) {
    if (error.status === 401) {
      showToast('Sesión administrativa inválida. Ingresa la clave nuevamente.', 'error');
      adminLogout();
      return;
    }
    tbody.innerHTML = '<tr><td colspan="5" class="empty-row">No se pudo cargar el censo.</td></tr>';
    showToast(error.message, 'error');
  }
}

function renderAdminUsers() {
  const tbody = $('#admin-users-table');
  if (!tbody) return;
  if (!state.adminUsers.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="empty-row">No hay usuarios autorizados registrados.</td></tr>';
    return;
  }
  tbody.innerHTML = state.adminUsers.map((user) => '<tr><td>' + escapeHtml(user.cedula) + '</td><td>' + escapeHtml(user.nombre) + '</td><td>' + escapeHtml(user.rol) + '</td><td>' + escapeHtml(user.organizacion_asociada || '-') + '</td><td>' + formatNumber(user.puntos_verdes || 0) + '</td></tr>').join('');
}

async function submitAdminUser(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = Object.fromEntries(new FormData(form));
  data.puntos_iniciales = Number(data.puntos_iniciales || 0);
  setFormFeedback(form, 'Guardando usuario autorizado…');
  try {
    await request('/admin/usuarios', {
      method: 'POST',
      headers: { 'x-admin-key': state.adminKey },
      body: JSON.stringify(data),
    });
    form.reset();
    const pointsInput = form.querySelector('[name="puntos_iniciales"]');
    if (pointsInput) pointsInput.value = '0';
    setFormFeedback(form, 'Usuario autorizado registrado correctamente.');
    await loadAdminUsers();
    showToast('Usuario autorizado registrado.');
  } catch (error) {
    if (error.status === 401) { adminLogout(); }
    setFormFeedback(form, error.message, true);
  }
}

function downloadAdminCsvTemplate() {
  const sample = 'cedula,nombre,rol,organizacion\n1047412345,Carlos Perez,reciclador,Asociacion Recicla Cartagena\n1047498765,Maria Gomez,organizacion,Centro Acopio El Bosque\n';
  const blob = new Blob([sample], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'plantilla-censo-cartagena.csv';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

async function importAdminCsv() {
  const input = $('#admin-csv-input');
  const feedback = $('#admin-csv-feedback');
  const button = $('#admin-import-csv');
  if (!input || !feedback) return;
  const file = input.files && input.files[0];
  if (!file) {
    feedback.textContent = 'Selecciona un archivo CSV para importar.';
    feedback.style.color = '#aa4639';
    return;
  }
  feedback.textContent = 'Importando censo CSV…';
  feedback.style.color = '';
  if (button) button.disabled = true;
  try {
    const csv = await file.text();
    const result = await request('/admin/usuarios/csv', {
      method: 'POST',
      headers: { 'x-admin-key': state.adminKey },
      body: JSON.stringify({ csv }),
    });
    feedback.textContent = result.mensaje + (result.resumen && result.resumen.errores && result.resumen.errores.length ? ' Detalles: ' + result.resumen.errores.slice(0, 4).join(' | ') : '');
    feedback.style.color = result.resumen && result.resumen.invalidos ? '#aa4639' : '';
    input.value = '';
    await loadAdminUsers();
    showToast(result.mensaje);
  } catch (error) {
    if (error.status === 401) { adminLogout(); }
    feedback.textContent = error.message;
    feedback.style.color = '#aa4639';
  } finally {
    if (button) button.disabled = false;
  }
}


$$('.zone-select').forEach((select) => {
  select.innerHTML = ZONES.map((zone) => `<option value="${escapeHtml(zone)}">${escapeHtml(zone)}</option>`).join('');
});

async function loadRewards() {
  try {
    const response = await request('/canjes/catalogo');
    state.rewards = response.recompensas || [];
    $('#rewards-grid').innerHTML = state.rewards.map((reward) => `<article class="reward-card"><span class="reward-icon">✧</span><h3>${escapeHtml(reward.nombre)}</h3><small>${formatMoney(reward.valor_cop)} · ${formatNumber(reward.puntos)} pts</small><button data-claim="${escapeHtml(reward.id)}">Reclamar</button></article>`).join('');
  } catch (error) {
    showToast(`No se pudieron cargar los beneficios: ${error.message}`, 'error');
  }
}

async function claimReward(rewardId) {
  try {
    const response = await request('/canjes', {
      method: 'POST',
      body: JSON.stringify({ cedula: state.user.cedula, recompensa_id: rewardId }),
    });
    updateRecyclerBalance(response.usuario);
    showToast(`Canje listo: ${response.canje.codigo} · ${response.recompensa.nombre}`);
  } catch (error) {
    showToast(error.message, 'error');
  }
}

document.addEventListener('click', (event) => {
  const claimButton = event.target.closest('[data-claim]');
  if (claimButton) claimReward(claimButton.dataset.claim);
});

loadCatalog();
if (!window.location.hash) window.location.hash = 'inicio';
renderRoute();
