create extension if not exists pgcrypto;

create table if not exists public.usuarios (
  cedula text primary key check (cedula ~ '^[0-9]{5,12}$'),
  nombre text not null check (char_length(nombre) between 2 and 80),
  rol text not null check (rol in ('reciclador', 'organizacion')),
  puntos_verdes integer not null default 0 check (puntos_verdes >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.lotes (
  id uuid primary key default gen_random_uuid(),
  material_id text not null,
  material_nombre text not null,
  categoria text not null,
  categoria_id text not null,
  cantidad_kg numeric(14, 2) not null check (cantidad_kg > 0),
  precio_kg numeric(14, 2) not null check (precio_kg > 0),
  zona text not null,
  organizacion_cedula text not null references public.usuarios(cedula),
  organizacion_nombre text not null,
  contribuyentes_cedulas text[] not null default '{}',
  puntos_generados integer not null default 0 check (puntos_generados >= 0),
  estado text not null default 'disponible' check (estado in ('disponible', 'vendido')),
  created_at timestamptz not null default now(),
  vendido_at timestamptz
);

create table if not exists public.ofertas_b2b (
  id uuid primary key default gen_random_uuid(),
  lote_id uuid not null references public.lotes(id),
  empresa_nombre text not null,
  precio_ofertado_kg numeric(14, 2) not null check (precio_ofertado_kg > 0),
  comentario text not null default '',
  estado text not null default 'pendiente' check (estado in ('pendiente', 'aceptada', 'rechazada')),
  created_at timestamptz not null default now(),
  responded_at timestamptz
);

create table if not exists public.canjes_puntos (
  id uuid primary key default gen_random_uuid(),
  cedula text not null references public.usuarios(cedula),
  nombre_beneficio text not null,
  puntos integer not null check (puntos > 0),
  valor_cop integer not null check (valor_cop > 0),
  codigo text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.reportes_mapa_calor (
  id uuid primary key default gen_random_uuid(),
  fuente text not null,
  tipo text not null,
  zona text not null default '',
  latitud double precision not null check (latitud between -90 and 90),
  longitud double precision not null check (longitud between -180 and 180),
  intensidad double precision not null check (intensidad between 0.1 and 1),
  cantidad_kg numeric(14, 2),
  cedula_reciclador text references public.usuarios(cedula),
  material_id text,
  material_nombre text,
  categoria text,
  puntos_generados integer not null default 0,
  created_at timestamptz not null default now()
);

alter table public.usuarios enable row level security;
alter table public.lotes enable row level security;
alter table public.ofertas_b2b enable row level security;
alter table public.canjes_puntos enable row level security;
alter table public.reportes_mapa_calor enable row level security;

-- Sin policies: acceso anon/authenticated bloqueado por defecto (RLS habilitado).
-- El backend usa funciones SECURITY DEFINER controladas / service role.

create or replace function public.obtener_usuario_por_cedula(p_cedula text)
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
  select to_jsonb(u) from public.usuarios u where u.cedula = p_cedula;
$$;

create or replace function public.registrar_usuario(p_cedula text, p_nombre text, p_rol text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  resultado public.usuarios;
begin
  insert into public.usuarios (cedula, nombre, rol)
  values (p_cedula, p_nombre, p_rol)
  returning * into resultado;
  return to_jsonb(resultado);
end;
$$;

create or replace function public.listar_lotes(
  p_estado text default null, p_categoria text default null, p_organizacion_cedula text default null
)
returns setof public.lotes
language sql
security definer
set search_path = public
stable
as $$
  select l.* from public.lotes l
  where (p_estado is null or l.estado = p_estado)
    and (p_categoria is null or l.categoria_id = p_categoria or l.categoria = p_categoria)
    and (p_organizacion_cedula is null or l.organizacion_cedula = p_organizacion_cedula)
  order by l.created_at desc;
$$;

create or replace function public.crear_lote(
  p_id uuid, p_material_id text, p_material_nombre text, p_categoria text, p_categoria_id text,
  p_cantidad_kg numeric, p_precio_kg numeric, p_zona text, p_organizacion_cedula text,
  p_organizacion_nombre text, p_contribuyentes_cedulas text[], p_puntos_generados integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  nombre_organizacion text;
  resultado public.lotes;
begin
  select u.nombre into nombre_organizacion from public.usuarios u
  where u.cedula = p_organizacion_cedula and u.rol = 'organizacion';
  if nombre_organizacion is null then raise exception using errcode = 'P0001', message = 'La cédula no corresponde a una organización registrada.'; end if;

  insert into public.lotes (
    id, material_id, material_nombre, categoria, categoria_id, cantidad_kg, precio_kg, zona,
    organizacion_cedula, organizacion_nombre, contribuyentes_cedulas, puntos_generados
  )
  values (
    coalesce(p_id, gen_random_uuid()), p_material_id, p_material_nombre, p_categoria, p_categoria_id,
    p_cantidad_kg, p_precio_kg, p_zona, p_organizacion_cedula, nombre_organizacion,
    coalesce(p_contribuyentes_cedulas, '{}'), coalesce(p_puntos_generados, 0)
  )
  returning * into resultado;
  return to_jsonb(resultado);
end;
$$;

create or replace function public.acreditar_puntos_lote(p_lote_id uuid, p_puntos integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  total integer;
  base integer;
  restante integer;
  persona record;
begin
  select count(*) into total
  from public.usuarios u
  join public.lotes l on u.cedula = any(l.contribuyentes_cedulas)
  where l.id = p_lote_id and u.rol = 'reciclador';
  if total = 0 then return; end if;
  base := floor(p_puntos::numeric / total);
  restante := p_puntos - (base * total);
  for persona in
    select u.cedula from public.usuarios u
    join public.lotes l on u.cedula = any(l.contribuyentes_cedulas)
    where l.id = p_lote_id and u.rol = 'reciclador'
    order by u.cedula
  loop
    update public.usuarios set puntos_verdes = puntos_verdes + base + case when restante > 0 then 1 else 0 end
    where cedula = persona.cedula;
    restante := greatest(0, restante - 1);
  end loop;
end;
$$;

create or replace function public.comprar_lote(p_lote_id uuid, p_puntos_generados integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  resultado public.lotes;
begin
  update public.lotes set estado = 'vendido', vendido_at = now(), puntos_generados = p_puntos_generados
  where id = p_lote_id and estado = 'disponible'
  returning * into resultado;
  if not found then raise exception using errcode = 'P0001', message = 'Este lote ya no está disponible.'; end if;
  perform public.acreditar_puntos_lote(p_lote_id, p_puntos_generados);
  return to_jsonb(resultado);
end;
$$;

create or replace function public.crear_oferta_b2b(
  p_id uuid, p_lote_id uuid, p_empresa_nombre text, p_precio_ofertado_kg numeric, p_comentario text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  resultado public.ofertas_b2b;
begin
  if not exists (select 1 from public.lotes where id = p_lote_id and estado = 'disponible') then
    raise exception using errcode = 'P0001', message = 'Este lote ya no está disponible para recibir ofertas.';
  end if;
  insert into public.ofertas_b2b (id, lote_id, empresa_nombre, precio_ofertado_kg, comentario)
  values (coalesce(p_id, gen_random_uuid()), p_lote_id, p_empresa_nombre, p_precio_ofertado_kg, coalesce(p_comentario, ''))
  returning * into resultado;
  return to_jsonb(resultado);
end;
$$;

create or replace function public.listar_ofertas_organizacion(p_organizacion_cedula text)
returns setof public.ofertas_b2b
language sql
security definer
set search_path = public
stable
as $$
  select o.* from public.ofertas_b2b o
  join public.lotes l on l.id = o.lote_id
  where l.organizacion_cedula = p_organizacion_cedula
  order by o.created_at desc;
$$;

create or replace function public.responder_oferta_b2b(
  p_oferta_id uuid, p_organizacion_cedula text, p_accion text, p_puntos_generados integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  oferta public.ofertas_b2b;
  lote public.lotes;
begin
  if p_accion not in ('aceptar', 'rechazar') then
    raise exception using errcode = 'P0001', message = 'La respuesta debe ser aceptar o rechazar.';
  end if;
  select o.* into oferta from public.ofertas_b2b o
  join public.lotes l on l.id = o.lote_id
  where o.id = p_oferta_id and l.organizacion_cedula = p_organizacion_cedula and o.estado = 'pendiente'
  for update of o;
  if not found then raise exception using errcode = 'P0001', message = 'La oferta ya fue atendida o no pertenece a esta organización.'; end if;

  update public.ofertas_b2b set estado = case when p_accion = 'aceptar' then 'aceptada' else 'rechazada' end, responded_at = now()
  where id = p_oferta_id returning * into oferta;
  if p_accion = 'aceptar' then
    update public.lotes set estado = 'vendido', precio_kg = oferta.precio_ofertado_kg,
      puntos_generados = p_puntos_generados, vendido_at = now()
    where id = oferta.lote_id and estado = 'disponible' returning * into lote;
    if not found then raise exception using errcode = 'P0001', message = 'El lote ya fue vendido o reservado.'; end if;
    perform public.acreditar_puntos_lote(lote.id, p_puntos_generados);
  else
    select * into lote from public.lotes where id = oferta.lote_id;
  end if;
  return jsonb_build_object('oferta', to_jsonb(oferta), 'lote', to_jsonb(lote));
end;
$$;

create or replace function public.registrar_entrega(
  p_cedula text, p_material_id text, p_material_nombre text, p_categoria text,
  p_cantidad_kg numeric, p_puntos integer, p_zona text, p_latitud double precision,
  p_longitud double precision, p_intensidad double precision
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  perfil public.usuarios;
  reporte public.reportes_mapa_calor;
begin
  update public.usuarios set puntos_verdes = puntos_verdes + p_puntos
  where cedula = p_cedula and rol = 'reciclador'
  returning * into perfil;
  if not found then raise exception using errcode = 'P0001', message = 'No encontramos un perfil de reciclador con esa cédula.'; end if;

  insert into public.reportes_mapa_calor (
    fuente, tipo, zona, latitud, longitud, intensidad, cantidad_kg, cedula_reciclador,
    material_id, material_nombre, categoria, puntos_generados
  )
  values (
    'recoleccion', 'Recolección validada', p_zona, p_latitud, p_longitud, p_intensidad,
    p_cantidad_kg, p_cedula, p_material_id, p_material_nombre, p_categoria, p_puntos
  )
  returning * into reporte;
  return jsonb_build_object('usuario', to_jsonb(perfil), 'reporte', to_jsonb(reporte));
end;
$$;

create or replace function public.canjear_puntos(
  p_cedula text, p_nombre_beneficio text, p_puntos integer, p_valor_cop integer, p_codigo text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  perfil public.usuarios;
  canje public.canjes_puntos;
begin
  update public.usuarios set puntos_verdes = puntos_verdes - p_puntos
  where cedula = p_cedula and rol = 'reciclador' and puntos_verdes >= p_puntos
  returning * into perfil;
  if not found then
    if not exists (select 1 from public.usuarios where cedula = p_cedula and rol = 'reciclador') then
      raise exception using errcode = 'P0001', message = 'No encontramos un perfil de reciclador con esa cédula.';
    end if;
    raise exception using errcode = 'P0001', message = 'No tienes suficientes Puntos Verdes para este beneficio.';
  end if;
  insert into public.canjes_puntos (cedula, nombre_beneficio, puntos, valor_cop, codigo)
  values (p_cedula, p_nombre_beneficio, p_puntos, p_valor_cop, p_codigo)
  returning * into canje;
  return jsonb_build_object('usuario', to_jsonb(perfil), 'canje', to_jsonb(canje));
end;
$$;

create or replace function public.registrar_reporte_mapa(
  p_fuente text, p_tipo text, p_zona text, p_latitud double precision, p_longitud double precision,
  p_intensidad double precision, p_cantidad_kg numeric
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  reporte public.reportes_mapa_calor;
begin
  insert into public.reportes_mapa_calor (fuente, tipo, zona, latitud, longitud, intensidad, cantidad_kg)
  values (p_fuente, p_tipo, coalesce(p_zona, ''), p_latitud, p_longitud, p_intensidad, p_cantidad_kg)
  returning * into reporte;
  return to_jsonb(reporte);
end;
$$;

create or replace function public.listar_reportes_mapa()
returns table (
  id uuid,
  fuente text,
  tipo text,
  zona text,
  latitud double precision,
  longitud double precision,
  intensidad double precision,
  cantidad_kg numeric(14, 2),
  material_id text,
  material_nombre text,
  categoria text,
  puntos_generados integer,
  created_at timestamptz
)
language sql
security definer
set search_path = public
stable
as 
  select
    r.id,
    r.fuente,
    r.tipo,
    r.zona,
    r.latitud,
    r.longitud,
    r.intensidad,
    r.cantidad_kg,
    r.material_id,
    r.material_nombre,
    r.categoria,
    r.puntos_generados,
    r.created_at
  from public.reportes_mapa_calor r
  order by r.created_at desc
  limit 2000;
;

-- Endurecimiento: estas funciones se ejecutan solo desde backend controlado.
-- Si migras a acceso directo desde cliente, reemplaza por RLS + auth.uid() y revoca SECURITY DEFINER.
revoke all on function public.acreditar_puntos_lote(uuid, integer) from public;
revoke all on function public.obtener_usuario_por_cedula(text) from public;
revoke all on function public.registrar_usuario_admin(text, text, text, text, integer) from public;
revoke all on function public.listar_usuarios_admin() from public;
revoke all on function public.listar_lotes(text, text, text) from public;
revoke all on function public.crear_lote(uuid, text, text, text, text, numeric, numeric, text, text, text, text[], integer) from public;
revoke all on function public.comprar_lote(uuid, integer) from public;
revoke all on function public.crear_oferta_b2b(uuid, uuid, text, numeric, text) from public;
revoke all on function public.listar_ofertas_organizacion(text) from public;
revoke all on function public.responder_oferta_b2b(uuid, text, text, integer) from public;
revoke all on function public.registrar_entrega(text, text, text, text, numeric, integer, text, double precision, double precision, double precision) from public;
revoke all on function public.canjear_puntos(text, text, integer, integer, text) from public;
revoke all on function public.registrar_reporte_mapa(text, text, text, double precision, double precision, double precision, numeric) from public;
revoke all on function public.listar_reportes_mapa() from public;

grant execute on function public.obtener_usuario_por_cedula(text) to anon, authenticated, service_role;
grant execute on function public.registrar_usuario_admin(text, text, text, text, integer) to service_role;
grant execute on function public.listar_usuarios_admin() to service_role;
grant execute on function public.listar_lotes(text, text, text) to anon, authenticated, service_role;
grant execute on function public.crear_lote(uuid, text, text, text, text, numeric, numeric, text, text, text, text[], integer) to anon, authenticated, service_role;
grant execute on function public.comprar_lote(uuid, integer) to anon, authenticated, service_role;
grant execute on function public.crear_oferta_b2b(uuid, uuid, text, numeric, text) to anon, authenticated, service_role;
grant execute on function public.listar_ofertas_organizacion(text) to anon, authenticated, service_role;
grant execute on function public.responder_oferta_b2b(uuid, text, text, integer) to anon, authenticated, service_role;
grant execute on function public.registrar_entrega(text, text, text, text, numeric, integer, text, double precision, double precision, double precision) to anon, authenticated, service_role;
grant execute on function public.canjear_puntos(text, text, integer, integer, text) to anon, authenticated, service_role;
grant execute on function public.registrar_reporte_mapa(text, text, text, double precision, double precision, double precision, numeric) to anon, authenticated, service_role;
grant execute on function public.listar_reportes_mapa() to anon, authenticated, service_role;