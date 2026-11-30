// Querida — fonction "manche" (Supabase Edge Function)
// Appelée chaque minute par pg_cron (et par l'appli juste après un envoi / un verdict) :
//   1. fait avancer les manches (fin des envois, lancement auto de 18 h, dévoilement sans verdict)
//   2. envoie les notifications en attente (table manche_outbox)
//   3. efface les envois de plus de 7 jours qui ne sont pas sur le podium
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

let db: any = null;
let setupError = "";
try {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("Clés internes Supabase introuvables.");
  db = createClient(url, key);
  const pub = (Deno.env.get("VAPID_PUBLIC_KEY") || "").trim();
  const priv = (Deno.env.get("VAPID_PRIVATE_KEY") || "").trim();
  if (!pub || !priv) throw new Error("Secrets VAPID manquants.");
  webpush.setVapidDetails("mailto:querida@example.com", pub, priv);
} catch (e) {
  setupError = String((e as Error)?.message || e);
}
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type" };
const norm = (s: string) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
const json = (o: unknown) => new Response(JSON.stringify(o), { headers: { ...cors, "Content-Type": "application/json" } });

async function sendTo(role: string, title: string, body: string, exclude: string[]) {
  const { data, error } = await db.from("push_subs").select("*").eq("role", role);
  if (error) throw new Error(error.message);
  const ex = exclude.map(norm);
  let sent = 0;
  for (const s of data ?? []) {
    if (ex.includes(norm(s.name))) continue;
    try { await webpush.sendNotification(s.sub, JSON.stringify({ title, body })); sent++; }
    catch (e) { if ((e as any).statusCode === 404 || (e as any).statusCode === 410) await db.from("push_subs").delete().eq("endpoint", s.endpoint); }
  }
  return sent;
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (setupError) return json({ ok: false, probleme: setupError });
  const out: Record<string, unknown> = {};
  try {
    const t = await db.rpc("manche_tick");
    if (t.error) throw new Error("tick : " + t.error.message);

    // notifications en attente (on marque d'abord pour ne jamais envoyer deux fois)
    const { data: box } = await db.from("manche_outbox").select("*").is("sent_at", null).order("id").limit(20);
    let sent = 0;
    for (const m of box ?? []) {
      const { data: claimed } = await db.from("manche_outbox").update({ sent_at: new Date().toISOString() }).eq("id", m.id).is("sent_at", null).select("id");
      if (!claimed || !claimed.length) continue;
      sent += await sendTo(m.target, m.title, m.body, Array.isArray(m.exclude) ? m.exclude : []);
    }
    out.notifs = sent;

    // envois expirés : fichier effacé, envoi marqué « disparu »
    const { data: old } = await db.rpc("manche_to_expire");
    if (old && old.length) {
      const paths = old.map((e: any) => e.media_path).filter(Boolean);
      if (paths.length) await db.storage.from("capsules").remove(paths);
      await db.rpc("manche_mark_expired", { p_ids: old.map((e: any) => e.id) });
      out.effaces = old.length;
    }
  } catch (e) {
    return json({ ok: false, probleme: String((e as Error)?.message || e) });
  }
  return json({ ok: true, ...out });
});
