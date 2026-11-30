-- Querida · La manche du jour (course photo / vocal / texte, jugée par Romane)
-- Règles (validées par Naim le 30 nov. 2026) :
--   · une manche par jour ; Romane choisit le thème (liste ou le sien), sinon lancement automatique à 18 h (Paris)
--   · on peut envoyer tant que la manche est ouverte ; dès le 3e envoi, il reste 30 minutes
--   · si 3 envois ne sont pas atteints en 24 h, la manche se ferme avec ce qu'il y a
--   · Romane reçoit tout à la fin (sans les noms) et fait son podium ; ensuite tout le monde voit tout
--   · sans verdict au bout de 24 h : tout est dévoilé, pas de points d'humour pour cette manche
--   · points : vitesse 3 / 2 / 1 (petit bonus), humour (podium de Romane) 10 / 6 / 3 ; deux classements séparés
--   · le podium est gardé pour toujours (album) ; les autres envois disparaissent 7 jours après le verdict
-- Accès uniquement par fonctions (RLS sans politique sur les tables). La fonction Supabase « manche »
-- appelle manche_tick() chaque minute et envoie les notifications de manche_outbox.

create table if not exists public.manche_cfg (k text primary key, v jsonb not null);
insert into public.manche_cfg (k, v) values
  ('romane_code', '"romane-98ef57"'),
  -- amis tenus à l'écart du jeu (mêmes personnes que CONFIG.SANS_CARNET)
  ('sans_jeu_ids', '["4db9be0b-23db-4411-8020-a34dd7f6ec1d"]'),
  ('sans_jeu_noms', '["Clément"]'),
  ('heure_auto', '18')
on conflict (k) do nothing;

create table if not exists public.manche_themes (
  id serial primary key,
  cat text not null,          -- drole | maintenant | romane
  txt text not null unique
);

create table if not exists public.manche_rounds (
  id bigserial primary key,
  day date not null unique,                 -- jour (Paris) de la manche
  theme text not null,
  cat text,
  launched_by text not null default 'romane',   -- romane | auto
  opened_at timestamptz not null default now(),
  third_at timestamptz,                     -- moment du 3e envoi
  closes_at timestamptz,                    -- fin des envois
  reminded boolean not null default false,  -- rappel « plus que 5 minutes » envoyé
  status text not null default 'open' check (status in ('open','judging','revealed','void')),
  verdict_at timestamptz,
  auto_reveal boolean not null default false
);

create table if not exists public.manche_entries (
  id uuid primary key default gen_random_uuid(),
  round_id bigint not null references public.manche_rounds(id) on delete cascade,
  author_id text not null,
  author_name text not null,
  kind text not null check (kind in ('photo','vocal','texte')),
  txt text,
  media_path text,
  media_type text,
  created_at timestamptz not null default now(),
  speed_rank int,
  speed_pts int not null default 0,
  place int,
  vote_pts int not null default 0,
  expired boolean not null default false,
  unique (round_id, author_id)
);
create index if not exists manche_entries_round on public.manche_entries(round_id);

create table if not exists public.manche_outbox (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  target text not null check (target in ('ami','romane')),
  title text not null,
  body text not null,
  exclude jsonb not null default '[]',      -- prénoms à ne pas prévenir
  sent_at timestamptz
);

alter table public.manche_cfg enable row level security;
alter table public.manche_themes enable row level security;
alter table public.manche_rounds enable row level security;
alter table public.manche_entries enable row level security;
alter table public.manche_outbox enable row level security;

-- ---------- outils ----------
create or replace function public._manche_today() returns date language sql stable as
$$ select (now() at time zone 'Europe/Paris')::date $$;

create or replace function public._manche_is_romane(p_code text) returns boolean language sql stable security definer set search_path = public as
$$ select coalesce(p_code, '') <> '' and p_code = (select v #>> '{}' from manche_cfg where k = 'romane_code') $$;

create or replace function public._manche_banned(p_me text) returns boolean language sql stable security definer set search_path = public as
$$ select coalesce((select v ? coalesce(p_me, '') from manche_cfg where k = 'sans_jeu_ids'), false) $$;

create or replace function public._manche_noms_exclus() returns jsonb language sql stable security definer set search_path = public as
$$ select coalesce((select v from manche_cfg where k = 'sans_jeu_noms'), '[]'::jsonb) $$;

create or replace function public._manche_notify(p_target text, p_title text, p_body text, p_exclude jsonb default '[]') returns void
language sql security definer set search_path = public as $$
  insert into manche_outbox (target, title, body, exclude)
  values (p_target, left(p_title, 80), left(p_body, 140),
          case when p_target = 'ami' then coalesce(p_exclude, '[]'::jsonb) || _manche_noms_exclus() else coalesce(p_exclude, '[]'::jsonb) end)
$$;

-- fin des envois : classement de vitesse (3 / 2 / 1) et passage au jugement
create or replace function public._manche_close(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  select count(*) into n from manche_entries where round_id = p_id;
  if n = 0 then
    update manche_rounds set status = 'void', closes_at = coalesce(closes_at, now()) where id = p_id;
    return;
  end if;
  update manche_entries e set speed_rank = r.rk, speed_pts = greatest(0, 4 - r.rk)
    from (select id, row_number() over (order by created_at, id) rk from manche_entries where round_id = p_id) r
    where e.id = r.id;
  update manche_rounds set status = 'judging', closes_at = least(coalesce(closes_at, now()), now()) where id = p_id;
  perform _manche_notify('romane', 'Ton paquet est prêt',
    n || ' envoi' || case when n > 1 then 's' else '' end || ' de la bande t''attend' || case when n > 1 then 'ent' else '' end || '. À toi de faire le podium.');
end $$;

-- fait avancer toutes les manches selon l'heure (appelé partout, sans risque)
create or replace function public._manche_advance() returns void
language plpgsql security definer set search_path = public as $$
declare r record; senders jsonb;
begin
  for r in select * from manche_rounds where status in ('open','judging') order by id for update skip locked loop
    if r.status = 'open' then
      if r.closes_at is not null and now() >= r.closes_at then
        perform _manche_close(r.id);
      elsif r.third_at is null and now() >= r.opened_at + interval '24 hours' then
        perform _manche_close(r.id);
      elsif r.closes_at is not null and not r.reminded and now() >= r.closes_at - interval '5 minutes' then
        update manche_rounds set reminded = true where id = r.id;
        select coalesce(jsonb_agg(author_name), '[]') into senders from manche_entries where round_id = r.id;
        perform _manche_notify('ami', 'Plus que 5 minutes', 'Dernière chance pour la manche « ' || left(r.theme, 60) || ' ».', senders);
      end if;
    elsif r.status = 'judging' and now() >= r.closes_at + interval '24 hours' then
      update manche_rounds set status = 'revealed', verdict_at = now(), auto_reveal = true where id = r.id;
      perform _manche_notify('ami', 'Les envois sont dévoilés', 'Romane n''a pas fait de podium à temps : pas de points d''humour, mais tout est visible.');
    end if;
  end loop;
end $$;

-- lancement automatique à 18 h si Romane n'a rien lancé
create or replace function public._manche_auto() returns void
language plpgsql security definer set search_path = public as $$
declare t record; d date := _manche_today();
begin
  if extract(hour from (now() at time zone 'Europe/Paris')) < coalesce((select (v #>> '{}')::int from manche_cfg where k = 'heure_auto'), 18) then return; end if;
  if exists (select 1 from manche_rounds where day = d) then return; end if;
  select cat, txt into t from manche_themes
    where txt not in (select theme from manche_rounds order by id desc limit 30)
    order by random() limit 1;
  if t is null then select cat, txt into t from manche_themes order by random() limit 1; end if;
  if t is null then return; end if;
  insert into manche_rounds (day, theme, cat, launched_by) values (d, t.txt, t.cat, 'auto') on conflict (day) do nothing;
  if found then
    perform _manche_notify('ami', 'La manche du jour est lancée', 'Thème : ' || t.txt || '. Les 3 premiers déclenchent le compte à rebours.');
  end if;
end $$;

create or replace function public.manche_tick() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _manche_advance();
  perform _manche_auto();
end $$;

-- un envoi tel qu'on a le droit de le voir
create or replace function public._manche_entry_json(e manche_entries, p_names boolean, p_content boolean) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'id', e.id, 'kind', e.kind, 'at', e.created_at, 'speed_rank', e.speed_rank, 'speed_pts', e.speed_pts,
    'place', e.place, 'vote_pts', e.vote_pts, 'expired', e.expired,
    'author_id', case when p_names then e.author_id end,
    'author_name', case when p_names then e.author_name end,
    'txt', case when p_content and not e.expired then e.txt end,
    'media_path', case when p_content and not e.expired then e.media_path end,
    'media_type', case when p_content and not e.expired then e.media_type end)
$$;

create or replace function public._manche_round_json(r manche_rounds, p_me text, p_romane boolean) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare names boolean; content boolean; ents jsonb; n int; mine jsonb;
begin
  -- Romane : rien pendant les envois, tout sans les noms pendant le jugement, tout ensuite
  -- Amis : les prénoms et l'ordre d'arrivée pendant les envois, tout après le verdict
  if p_romane then
    names := r.status = 'revealed'; content := r.status in ('judging','revealed');
  else
    names := r.status in ('open','judging','revealed'); content := r.status = 'revealed';
  end if;
  select count(*) into n from manche_entries where round_id = r.id;
  if p_romane and r.status = 'open' then
    ents := '[]';
  else
    select coalesce(jsonb_agg(_manche_entry_json(e, names, content) order by
      case when p_romane and r.status = 'judging' then md5(e.id::text) else lpad(extract(epoch from e.created_at)::bigint::text, 12, '0') end), '[]')
      into ents from manche_entries e where e.round_id = r.id;
  end if;
  select _manche_entry_json(e, true, true) into mine from manche_entries e where e.round_id = r.id and e.author_id = p_me;
  return jsonb_build_object('id', r.id, 'day', r.day, 'theme', r.theme, 'cat', r.cat, 'launched_by', r.launched_by,
    'opened_at', r.opened_at, 'third_at', r.third_at, 'closes_at', r.closes_at, 'status', r.status,
    'verdict_at', r.verdict_at, 'auto_reveal', r.auto_reveal, 'count', n, 'entries', ents, 'mine', mine);
end $$;

-- état complet pour l'appli
create or replace function public.manche_state(p_me text default null, p_code text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ro boolean := _manche_is_romane(p_code); rounds jsonb; lb jsonb; th jsonb;
begin
  perform manche_tick();
  select coalesce(jsonb_agg(_manche_round_json(r, p_me, ro) order by r.id desc), '[]') into rounds
    from manche_rounds r where r.status <> 'void' and (r.day >= _manche_today() - 7 or r.status in ('open','judging'));
  select coalesce(jsonb_agg(x order by x.humour desc, x.vitesse desc), '[]') into lb from (
    select author_id as id, (array_agg(author_name order by created_at desc))[1] as name,
           sum(vote_pts)::int as humour, sum(speed_pts)::int as vitesse,
           count(*)::int as envois, count(*) filter (where place = 1)::int as victoires
      from manche_entries e join manche_rounds r on r.id = e.round_id
      where r.status = 'revealed'
      group by author_id) x;
  if ro then
    select coalesce(jsonb_agg(jsonb_build_object('cat', cat, 'txt', txt) order by id), '[]') into th from manche_themes;
  end if;
  return jsonb_build_object('now', now(), 'today', _manche_today(), 'romane', ro, 'banned', _manche_banned(p_me),
    'rounds', rounds, 'board', lb, 'themes', coalesce(th, '[]'::jsonb));
end $$;

-- l'album : tous les podiums, gardés pour toujours
create or replace function public.manche_album() returns jsonb
language sql security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('round', r.id, 'day', r.day, 'theme', r.theme, 'entry', _manche_entry_json(e, true, true))
    order by r.day desc, e.place), '[]')
  from manche_entries e join manche_rounds r on r.id = e.round_id
  where r.status = 'revealed' and e.place is not null
$$;

-- Romane lance la manche du jour
create or replace function public.manche_launch(p_code text, p_theme text, p_cat text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare th text := btrim(coalesce(p_theme, ''));
begin
  if not _manche_is_romane(p_code) then raise exception 'reserve_romane'; end if;
  if length(th) < 2 then raise exception 'theme_vide'; end if;
  th := left(th, 90);
  perform _manche_advance();
  if exists (select 1 from manche_rounds where day = _manche_today()) then raise exception 'deja_lancee'; end if;
  insert into manche_rounds (day, theme, cat, launched_by) values (_manche_today(), th, nullif(p_cat, ''), 'romane');
  perform _manche_notify('ami', 'Romane lance la manche du jour', 'Thème : ' || th || '. Les 3 premiers déclenchent le compte à rebours.');
  return manche_state(null, p_code);
end $$;

-- un ami envoie sa réponse
create or replace function public.manche_send(p_me text, p_name text, p_round bigint, p_kind text, p_txt text default null,
  p_path text default null, p_type text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r manche_rounds; n int; nm text := left(btrim(coalesce(p_name, '')), 40);
begin
  if coalesce(p_me, '') = '' or nm = '' then raise exception 'profil_manquant'; end if;
  if _manche_banned(p_me) then raise exception 'pas_dans_le_jeu'; end if;
  perform _manche_advance();
  select * into r from manche_rounds where id = p_round for update;
  if r.id is null or r.status <> 'open' then raise exception 'manche_fermee'; end if;
  if p_kind not in ('photo','vocal','texte') then raise exception 'type_inconnu'; end if;
  if p_kind = 'texte' and length(btrim(coalesce(p_txt, ''))) = 0 then raise exception 'texte_vide'; end if;
  if p_kind <> 'texte' and coalesce(p_path, '') !~ ('^manche/' || r.id || '/[A-Za-z0-9_-]+\.[a-z0-9]{2,5}$') then raise exception 'fichier_invalide'; end if;
  insert into manche_entries (round_id, author_id, author_name, kind, txt, media_path, media_type)
    values (r.id, p_me, nm, p_kind, nullif(left(btrim(coalesce(p_txt, '')), 280), ''),
            case when p_kind = 'texte' then null else p_path end, case when p_kind = 'texte' then null else left(p_type, 40) end)
    on conflict (round_id, author_id) do nothing;
  if not found then raise exception 'deja_envoye'; end if;
  select count(*) into n from manche_entries where round_id = r.id;
  if n = 1 then
    perform _manche_notify('ami', nm || ' a dégainé en premier', 'Manche « ' || left(r.theme, 60) || ' » : plus que 2 envois avant le compte à rebours.', jsonb_build_array(nm));
  elsif n = 3 and r.third_at is null then
    update manche_rounds set third_at = now(), closes_at = now() + interval '30 minutes' where id = r.id;
    perform _manche_notify('ami', 'Compte à rebours lancé : 30 minutes',
      '3 personnes ont déjà envoyé pour « ' || left(r.theme, 60) || ' ». À toi de jouer.',
      (select coalesce(jsonb_agg(author_name), '[]') from manche_entries where round_id = r.id));
  end if;
  return manche_state(p_me, null);
end $$;

-- Romane rend son verdict (podium de 1 à 3 envois, dans l'ordre or, argent, bronze)
create or replace function public.manche_vote(p_code text, p_round bigint, p_podium jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r manche_rounds; i int; eid uuid; n int; pts int[] := array[10, 6, 3];
begin
  if not _manche_is_romane(p_code) then raise exception 'reserve_romane'; end if;
  perform _manche_advance();
  select * into r from manche_rounds where id = p_round for update;
  if r.id is null or r.status <> 'judging' then raise exception 'pas_a_juger'; end if;
  select count(*) into n from manche_entries where round_id = r.id;
  if jsonb_typeof(p_podium) <> 'array' or jsonb_array_length(p_podium) <> least(3, n) then raise exception 'podium_incomplet'; end if;
  if (select count(distinct x) from jsonb_array_elements_text(p_podium) x) <> jsonb_array_length(p_podium) then raise exception 'podium_double'; end if;
  for i in 1 .. jsonb_array_length(p_podium) loop
    eid := (p_podium ->> (i - 1))::uuid;
    update manche_entries set place = i, vote_pts = pts[i] where id = eid and round_id = r.id;
    if not found then raise exception 'envoi_inconnu'; end if;
  end loop;
  update manche_rounds set status = 'revealed', verdict_at = now() where id = r.id;
  perform _manche_notify('ami', 'Romane a rendu son verdict', 'Manche « ' || left(r.theme, 60) || ' » : découvre le podium et tous les envois.');
  return manche_state(null, p_code);
end $$;

-- pour la fonction « manche » (clé de service) : envois à effacer 7 jours après le verdict, hors podium
create or replace function public.manche_to_expire() returns setof manche_entries
language sql security definer set search_path = public as $$
  select e.* from manche_entries e join manche_rounds r on r.id = e.round_id
  where not e.expired and e.place is null and r.status = 'revealed' and r.verdict_at < now() - interval '7 days'
  union all
  select e.* from manche_entries e join manche_rounds r on r.id = e.round_id
  where not e.expired and r.status = 'void'
  limit 200
$$;
create or replace function public.manche_mark_expired(p_ids uuid[]) returns void
language sql security definer set search_path = public as $$
  update manche_entries set expired = true, txt = null, media_path = null where id = any(p_ids)
$$;

revoke all on function public.manche_to_expire() from public, anon, authenticated;
revoke all on function public.manche_mark_expired(uuid[]) from public, anon, authenticated;
revoke all on function public.manche_tick() from public, anon, authenticated;
grant execute on function public.manche_state(text, text) to anon, authenticated;
grant execute on function public.manche_album() to anon, authenticated;
grant execute on function public.manche_launch(text, text, text) to anon, authenticated;
grant execute on function public.manche_send(text, text, bigint, text, text, text, text) to anon, authenticated;
grant execute on function public.manche_vote(text, bigint, jsonb) to anon, authenticated;
do $$ begin
  execute 'revoke all on function public._manche_close(bigint), public._manche_advance(), public._manche_auto(), public._manche_notify(text,text,text,jsonb) from public, anon, authenticated';
end $$;

-- ---------- thèmes tout prêts ----------
insert into public.manche_themes (cat, txt) values
  ('drole', 'Ta pire tête du jour'),
  ('drole', 'La photo la plus moche de ta galerie'),
  ('drole', 'Ton meilleur accent espagnol'),
  ('drole', 'Imite Romane en vocal'),
  ('drole', 'Ta plus grosse honte de la semaine'),
  ('drole', 'Le truc le plus bizarre autour de toi'),
  ('drole', 'Fais la pub de l''objet le plus nul de ta chambre'),
  ('drole', 'Ta meilleure blague'),
  ('drole', 'Recrée une photo connue de Romane'),
  ('drole', 'Imite un animal'),
  ('drole', 'Invente un surnom à Romane'),
  ('drole', 'Ton pire talent caché'),
  ('drole', 'Résume ta journée en une phrase dramatique'),
  ('drole', 'Ta meilleure imitation d''un prof'),
  ('maintenant', 'Montre ce que tu fais là, maintenant'),
  ('maintenant', 'Ce que tu manges'),
  ('maintenant', 'La vue de ta fenêtre'),
  ('maintenant', 'Ton ciel en ce moment'),
  ('maintenant', 'Ce que tu écoutes'),
  ('maintenant', 'Tes pieds, là, tout de suite'),
  ('maintenant', 'Le dernier truc que tu as acheté'),
  ('maintenant', 'Ton fond d''écran'),
  ('maintenant', 'Le bruit autour de toi'),
  ('maintenant', 'Ta tête en ce moment, sans filtre'),
  ('maintenant', 'Ce qu''il y a dans ta poche ou ton sac'),
  ('maintenant', 'Ton plus beau selfie du jour'),
  ('romane', 'Un souvenir avec Romane'),
  ('romane', 'Ce qui t''a fait penser à elle aujourd''hui'),
  ('romane', 'Un conseil pour sa vie en Espagne'),
  ('romane', 'Ce qu''elle rate en France cette semaine'),
  ('romane', 'Une chanson qui lui ressemble'),
  ('romane', 'Un mot en espagnol, sans tricher'),
  ('romane', 'Dis-lui ce qui te manque chez elle'),
  ('romane', 'Votre coin préféré, en photo')
on conflict (txt) do nothing;
