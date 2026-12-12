const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');

const EMPTY_STATE = {
  usuarios: [],
  lotes: [],
  ofertas_b2b: [],
  canjes_puntos: [],
  reportes_mapa_calor: [],
};
const DEFAULT_FILE = path.join(__dirname, '..', '..', 'data', 'local-store.json');

class DataStoreError extends Error {
  constructor(message, status = 400, code = 'VALIDACION') {
    super(message);
    this.name = 'DataStoreError';
    this.status = status;
    this.code = code;
  }
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function cleanState(state) {
  const base = Object.fromEntries(Object.keys(EMPTY_STATE).map((table) => [
    table,
    Array.isArray(state?.[table]) ? state[table] : [],
  ]));
  base.usuarios = base.usuarios.map((user) => ({
    ...user,
    organizacion_asociada: user.organizacion_asociada || '',
    puntos_verdes: Number.isFinite(Number(user.puntos_verdes)) ? Number(user.puntos_verdes) : 0,
  }));
  return base;
}

function normalizeUserInput(input) {
  return {
    cedula: String(input?.cedula || '').trim(),
    nombre: String(input?.nombre || '').trim(),
    rol: String(input?.rol || '').trim().toLowerCase(),
    organizacion_asociada: String(input?.organizacion_asociada || '').trim(),
    puntos_iniciales: Number.isInteger(Number(input?.puntos_iniciales)) ? Number(input.puntos_iniciales) : 0,
  };
}

class DataStore {
  constructor(options = {}) {
    this.useSupabase = options.useSupabase ?? process.env.USE_SUPABASE === 'true';
    const configuredFile = process.env.LOCAL_STORE_FILE;
    this.filePath = options.filePath === undefined
      ? (configuredFile ? path.resolve(configuredFile) : DEFAULT_FILE)
      : options.filePath;
    this.state = cleanState(null);
    this.client = options.client || null;

    if (this.useSupabase) {
      const url = options.url || process.env.SUPABASE_URL;
      const key = options.serviceRoleKey || process.env.SUPABASE_SERVICE_ROLE_KEY || options.anonKey || process.env.SUPABASE_ANON_KEY;
      if (!this.client && (!url || !key)) {
        throw new Error('USE_SUPABASE=true requiere SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY (o SUPABASE_ANON_KEY).');
      }
      if (!this.client) {
        this.client = createClient(url, key, {
          auth: { autoRefreshToken: false, persistSession: false },
        });
      }
    } else {
      this.loadLocalState();
    }
  }

  get mode() {
    return this.useSupabase ? 'supabase' : 'local';
  }

  loadLocalState() {
    if (!this.filePath) return;
    try {
      this.state = cleanState(JSON.parse(fs.readFileSync(this.filePath, 'utf8')));
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw new Error(`No se pudo leer el almacén local ${this.filePath}: ${error.message}`);
      }
      this.persistLocalState();
    }
  }

  persistLocalState() {
    if (!this.filePath) return;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, `${JSON.stringify(this.state, null, 2)}\n`, 'utf8');
  }

  async rpc(name, args) {
    const { data, error } = await this.client.rpc(name, args);
    if (error) {
      const conflict = error.code === '23505';
      const validation = error.code === 'P0001';
      throw new DataStoreError(
        error.message,
        conflict ? 409 : validation ? 400 : 502,
        conflict ? 'CONFLICTO' : validation ? 'VALIDACION' : 'SUPABASE_ERROR',
      );
    }
    return data;
  }

  async findUser(cedula) {
    if (this.useSupabase) return this.rpc('obtener_usuario_por_cedula', { p_cedula: cedula });
    return clone(this.state.usuarios.find((user) => user.cedula === cedula) || null);
  }

  async listUsers() {
    if (this.useSupabase) return this.rpc('listar_usuarios_admin', {});
    return clone([...this.state.usuarios].sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)));
  }

  async registerUser(input) {
    const userInput = normalizeUserInput(input);
    if (this.useSupabase) {
      return this.rpc('registrar_usuario_admin', {
        p_cedula: userInput.cedula,
        p_nombre: userInput.nombre,
        p_rol: userInput.rol,
        p_organizacion_asociada: userInput.organizacion_asociada,
        p_puntos_iniciales: userInput.puntos_iniciales,
      });
    }
    if (this.state.usuarios.some((user) => user.cedula === userInput.cedula)) {
      throw new DataStoreError('Ya existe un perfil con esa cédula.', 409, 'USUARIO_EXISTENTE');
    }
    const user = {
      cedula: userInput.cedula,
      nombre: userInput.nombre,
      rol: userInput.rol,
      organizacion_asociada: userInput.organizacion_asociada,
      puntos_verdes: userInput.puntos_iniciales,
      created_at: new Date().toISOString(),
    };
    this.state.usuarios.push(user);
    this.persistLocalState();
    return clone(user);
  }


  async registerUsersBatch(inputs) {
    const normalized = inputs.map(normalizeUserInput);
    if (this.useSupabase) {
      // Inserción en lote vía tabla (backend con service role). Si RLS/clave no lo permite,
      // caemos a registro fila por fila por RPC administrativa.
      try {
        const rows = normalized.map((user) => ({
          cedula: user.cedula,
          nombre: user.nombre,
          rol: user.rol,
          organizacion_asociada: user.organizacion_asociada,
          puntos_verdes: user.puntos_iniciales,
        }));
        const { data, error } = await this.client.from('usuarios').insert(rows).select();
        if (error) throw error;
        return { inserted: Array.isArray(data) ? data.length : rows.length, duplicates: 0, errors: [] };
      } catch (error) {
        let inserted = 0;
        let duplicates = 0;
        const errors = [];
        for (const user of normalized) {
          try {
            await this.registerUser(user);
            inserted += 1;
          } catch (err) {
            if (err?.status === 409 || err?.code === 'CONFLICTO' || err?.code === 'USUARIO_EXISTENTE') {
              duplicates += 1;
            } else {
              errors.push(`No se pudo registrar ${user.cedula}: ${err.message || 'error'}`);
            }
          }
        }
        return { inserted, duplicates, errors };
      }
    }

    let inserted = 0;
    let duplicates = 0;
    const errors = [];
    for (const user of normalized) {
      if (this.state.usuarios.some((item) => item.cedula === user.cedula)) {
        duplicates += 1;
        continue;
      }
      this.state.usuarios.push({
        cedula: user.cedula,
        nombre: user.nombre,
        rol: user.rol,
        organizacion_asociada: user.organizacion_asociada,
        puntos_verdes: user.puntos_iniciales,
        created_at: new Date().toISOString(),
      });
      inserted += 1;
    }
    if (inserted > 0) this.persistLocalState();
    return { inserted, duplicates, errors };
  }
  async listLots(filters = {}) {
    if (this.useSupabase) {
      return this.rpc('listar_lotes', {
        p_estado: filters.estado || null,
        p_categoria: filters.categoria || null,
        p_organizacion_cedula: filters.organizacion_cedula || null,
      });
    }
    return clone(this.state.lotes.filter((lot) =>
      (!filters.estado || lot.estado === filters.estado) &&
      (!filters.categoria || lot.categoria_id === filters.categoria || lot.categoria === filters.categoria) &&
      (!filters.organizacion_cedula || lot.organizacion_cedula === filters.organizacion_cedula),
    ));
  }

  async createLot(input) {
    if (this.useSupabase) {
      return this.rpc('crear_lote', {
        p_id: input.id,
        p_material_id: input.material_id,
        p_material_nombre: input.material_nombre,
        p_categoria: input.categoria,
        p_categoria_id: input.categoria_id,
        p_cantidad_kg: input.cantidad_kg,
        p_precio_kg: input.precio_kg,
        p_zona: input.zona,
        p_organizacion_cedula: input.organizacion_cedula,
        p_organizacion_nombre: input.organizacion_nombre,
        p_contribuyentes_cedulas: input.contribuyentes_cedulas,
        p_puntos_generados: input.puntos_generados,
      });
    }
    const organization = this.state.usuarios.find((user) => user.cedula === input.organizacion_cedula);
    if (!organization || organization.rol !== 'organizacion') {
      throw new DataStoreError('La cédula no corresponde a una organización registrada.', 403, 'ROL_INVALIDO');
    }
    const lot = {
      ...clone(input),
      id: input.id || crypto.randomUUID(),
      organizacion_nombre: organization.nombre,
      estado: 'disponible',
      created_at: new Date().toISOString(),
    };
    this.state.lotes.unshift(lot);
    this.persistLocalState();
    return clone(lot);
  }

  async createOffer(input) {
    if (this.useSupabase) {
      return this.rpc('crear_oferta_b2b', {
        p_id: input.id,
        p_lote_id: input.lote_id,
        p_empresa_nombre: input.empresa_nombre,
        p_precio_ofertado_kg: input.precio_ofertado_kg,
        p_comentario: input.comentario,
      });
    }
    const lot = this.state.lotes.find((item) => item.id === input.lote_id);
    if (!lot || lot.estado !== 'disponible') {
      throw new DataStoreError('Este lote ya no está disponible para recibir ofertas.', 409, 'LOTE_NO_DISPONIBLE');
    }
    const offer = { ...clone(input), id: crypto.randomUUID(), estado: 'pendiente', created_at: new Date().toISOString() };
    this.state.ofertas_b2b.push(offer);
    this.persistLocalState();
    return clone(offer);
  }

  async listOffersForOrganization(cedula) {
    if (this.useSupabase) {
      return this.rpc('listar_ofertas_organizacion', { p_organizacion_cedula: cedula });
    }
    const organizationLotIds = new Set(this.state.lotes.filter((lot) => lot.organizacion_cedula === cedula).map((lot) => lot.id));
    return clone(this.state.ofertas_b2b.filter((offer) => organizationLotIds.has(offer.lote_id)));
  }

  async respondToOffer({ offerId, organizationCedula, action, points }) {
    if (this.useSupabase) {
      return this.rpc('responder_oferta_b2b', {
        p_oferta_id: offerId,
        p_organizacion_cedula: organizationCedula,
        p_accion: action,
        p_puntos_generados: points,
      });
    }
    const offer = this.state.ofertas_b2b.find((item) => item.id === offerId);
    if (!offer || offer.estado !== 'pendiente') {
      throw new DataStoreError('La oferta ya fue atendida o no existe.', 404, 'OFERTA_NO_DISPONIBLE');
    }
    const lot = this.state.lotes.find((item) => item.id === offer.lote_id);
    if (!lot || lot.organizacion_cedula !== organizationCedula) {
      throw new DataStoreError('La oferta no pertenece a esta organización.', 403, 'ORGANIZACION_INVALIDA');
    }
    if (action === 'aceptar' && lot.estado !== 'disponible') {
      throw new DataStoreError('El lote ya fue vendido o reservado.', 409, 'LOTE_NO_DISPONIBLE');
    }
    offer.estado = action === 'aceptar' ? 'aceptada' : 'rechazada';
    offer.responded_at = new Date().toISOString();
    if (action === 'aceptar') {
      lot.precio_kg = offer.precio_ofertado_kg;
      lot.estado = 'vendido';
      lot.puntos_generados = points;
      this.creditContributors(lot, points);
    }
    this.persistLocalState();
    return clone({ oferta: offer, lote: lot });
  }

  async purchaseLot({ lotId, points }) {
    if (this.useSupabase) {
      return this.rpc('comprar_lote', { p_lote_id: lotId, p_puntos_generados: points });
    }
    const lot = this.state.lotes.find((item) => item.id === lotId);
    if (!lot || lot.estado !== 'disponible') {
      throw new DataStoreError('Este lote ya no está disponible.', 409, 'LOTE_NO_DISPONIBLE');
    }
    lot.estado = 'vendido';
    lot.puntos_generados = points;
    lot.vendido_at = new Date().toISOString();
    this.creditContributors(lot, points);
    this.persistLocalState();
    return clone(lot);
  }

  creditContributors(lot, points) {
    const recipients = this.state.usuarios.filter((user) =>
      lot.contribuyentes_cedulas.includes(user.cedula) && user.rol === 'reciclador',
    );
    if (!recipients.length) return;
    const share = Math.floor(points / recipients.length);
    let remainder = points - share * recipients.length;
    recipients.forEach((user) => {
      user.puntos_verdes += share + (remainder-- > 0 ? 1 : 0);
    });
  }

  async registerDelivery(input) {
    if (this.useSupabase) {
      return this.rpc('registrar_entrega', {
        p_cedula: input.cedula,
        p_material_id: input.material_id,
        p_material_nombre: input.material_nombre,
        p_categoria: input.categoria,
        p_cantidad_kg: input.cantidad_kg,
        p_puntos: input.puntos,
        p_zona: input.zona,
        p_latitud: input.latitud,
        p_longitud: input.longitud,
        p_intensidad: input.intensidad,
      });
    }
    const user = this.state.usuarios.find((item) => item.cedula === input.cedula && item.rol === 'reciclador');
    if (!user) throw new DataStoreError('No encontramos un perfil de reciclador con esa cédula.', 404, 'RECICLADOR_NO_ENCONTRADO');
    user.puntos_verdes += input.puntos;
    const report = {
      id: crypto.randomUUID(),
      fuente: 'recoleccion',
      cedula_reciclador: input.cedula,
      material_id: input.material_id,
      material_nombre: input.material_nombre,
      categoria: input.categoria,
      cantidad_kg: input.cantidad_kg,
      puntos_generados: input.puntos,
      zona: input.zona,
      latitud: input.latitud,
      longitud: input.longitud,
      intensidad: input.intensidad,
      created_at: new Date().toISOString(),
    };
    this.state.reportes_mapa_calor.push(report);
    this.persistLocalState();
    return clone({ usuario: user, reporte: report });
  }

  async redeemPoints(input) {
    if (this.useSupabase) {
      return this.rpc('canjear_puntos', {
        p_cedula: input.cedula,
        p_nombre_beneficio: input.nombre_beneficio,
        p_puntos: input.puntos,
        p_valor_cop: input.valor_cop,
        p_codigo: input.codigo,
      });
    }
    const user = this.state.usuarios.find((item) => item.cedula === input.cedula && item.rol === 'reciclador');
    if (!user) throw new DataStoreError('No encontramos un perfil de reciclador con esa cédula.', 404, 'RECICLADOR_NO_ENCONTRADO');
    if (user.puntos_verdes < input.puntos) {
      throw new DataStoreError('No tienes suficientes Puntos Verdes para este beneficio.', 409, 'PUNTOS_INSUFICIENTES');
    }
    user.puntos_verdes -= input.puntos;
    const redemption = { ...clone(input), id: crypto.randomUUID(), created_at: new Date().toISOString() };
    this.state.canjes_puntos.push(redemption);
    this.persistLocalState();
    return clone({ usuario: user, canje: redemption });
  }

  async createMapReport(input) {
    if (this.useSupabase) {
      return this.rpc('registrar_reporte_mapa', {
        p_fuente: input.fuente,
        p_tipo: input.tipo,
        p_zona: input.zona,
        p_latitud: input.latitud,
        p_longitud: input.longitud,
        p_intensidad: input.intensidad,
        p_cantidad_kg: input.cantidad_kg || null,
      });
    }
    const report = { ...clone(input), id: crypto.randomUUID(), created_at: new Date().toISOString() };
    this.state.reportes_mapa_calor.push(report);
    this.persistLocalState();
    return clone(report);
  }

  async listMapReports() {
    if (this.useSupabase) return this.rpc('listar_reportes_mapa', {});
    return clone(this.state.reportes_mapa_calor);
  }
}

module.exports = { DataStore, DataStoreError };
