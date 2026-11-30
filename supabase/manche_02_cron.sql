-- Querida · La manche du jour : réveil chaque minute (à lancer SEULEMENT à la mise en ligne, après manche_01.sql
-- et le déploiement de la fonction « manche »). Sans ce réveil, aucune manche automatique ni notification de fin.
select cron.unschedule('querida-manche') where exists (select 1 from cron.job where jobname = 'querida-manche');
select cron.schedule('querida-manche', '* * * * *', $$
  select net.http_post(
    url := 'https://hslnyzbpuhmqekjbusrl.supabase.co/functions/v1/manche',
    headers := '{"Content-Type":"application/json","apikey":"sb_publishable_TQSglO05NtQHZ1TVF8xpdQ_l66-kAJI"}'::jsonb,
    body := '{}'::jsonb
  );
$$);
