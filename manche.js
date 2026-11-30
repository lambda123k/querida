/* Querida · La manche du jour
   Une course quotidienne : Romane choisit un thème (ou lancement automatique à 18 h), les amis envoient
   une photo, un vocal ou un texte ; dès le 3e envoi il reste 30 minutes. Romane reçoit tout d'un coup
   (sans les noms), fait son podium, puis tout le monde découvre les envois et les classements
   (Humour = podium de Romane, Vitesse = ordre d'arrivée). Podiums gardés pour toujours (album),
   autres envois effacés 7 jours après le verdict.
   Serveur : supabase/manche_01.sql + fonction « manche ». Préfixe « qd- » ; une erreur ici ne casse jamais l'appli. */
(function(){
"use strict";
try{

const Q = window.QUERIDA;
if (!Q || (Q.role() !== "ami" && Q.role() !== "romane") || Q.demo()) return;
const RO = Q.role() === "romane";
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const db = () => Q.store().client;
const url = p => p ? Q.store().url(p) : "";
const lsGet = (k, d) => { try{ const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); }catch(e){ return d; } };
const lsSet = (k, v) => { try{ localStorage.setItem(k, JSON.stringify(v)); }catch(e){} };
const P = "Romane";
const MAX_VOCAL = 30;

/* ---------- icônes (traits sobres, pas d'emojis) ---------- */
const sv = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = {
  bolt: sv('<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>'),
  cup: sv('<path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3M12 14v4M8 21h8M10 18h4"/>'),
  cam: sv('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>'),
  img: sv('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>'),
  mic: sv('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'),
  txt: sv('<path d="M5 6h14M5 11h14M5 16h9"/>'),
  back: sv('<path d="m15 5-7 7 7 7"/>'),
  clock: sv('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  check: sv('<path d="m5 12 5 5 9-10"/>'),
  box: sv('<path d="M3 8h18v4H3zM5 12h14v9H5zM12 8v13"/><path d="M12 8c-2-4-6-4-6-1.5S9 8 12 8c3 0 6-.5 6-1.5S14 4 12 8z"/>'),
  album: sv('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 7h8M8 11h8M8 15h5"/>'),
  stop: sv('<rect x="7" y="7" width="10" height="10" rx="1.5"/>'),
  redo: sv('<path d="M4 12a8 8 0 1 0 2.5-5.8M4 4v4h4"/>'),
  info: sv('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>'),
  play: sv('<path d="M8 5v14l11-7z"/>'),
  pause: sv('<path d="M8 5v14M16 5v14"/>')
};
const PLACE = { 1: "Or", 2: "Argent", 3: "Bronze" };
const PTS = { 1: 10, 2: 6, 3: 3 };
const CATS = [["drole", "Drôle"], ["maintenant", "Maintenant"], ["defi", "Défis"], ["miens", "Les miens"]];
const ERR = {
  reserve_romane: `Seule ${P} peut faire ça.`, theme_vide: "Écris un thème d'abord.", deja_lancee: "La manche d'aujourd'hui est déjà lancée.",
  profil_manquant: "Crée d'abord ton profil dans Querida.", pas_dans_le_jeu: "Tu ne participes pas à la manche du jour.",
  manche_fermee: "Trop tard, cette manche est fermée.", deja_envoye: "Tu as déjà envoyé pour cette manche.",
  texte_vide: "Écris quelque chose d'abord.", fichier_invalide: "Le fichier n'a pas pu être envoyé, réessaie.",
  podium_incomplet: "Complète ton podium avant de valider.", podium_double: "Un envoi ne peut avoir qu'une place.", pas_a_juger: "Cette manche a déjà été jugée."
};
const errMsg = e => { const m = String(e && (e.message || e) || ""); const k = Object.keys(ERR).find(x => m.includes(x)); return k ? ERR[k] : "Ça n'a pas marché. Vérifie ta connexion et réessaie."; };

/* ---------- état ---------- */
let S = null, offset = 0, busy = false, lastLoad = 0;
const now = () => Date.now() + offset;
const me = () => Q.me() || {};
async function load(){
  if (busy) return; busy = true;
  try{
    const { data, error } = await db().rpc("manche_state", { p_me: RO ? null : (me().id || null), p_code: RO ? (Q.code ? Q.code() : null) : null });
    if (error) throw error;
    S = data; offset = new Date(S.now).getTime() - Date.now(); lastLoad = Date.now();
  }catch(e){} finally { busy = false; }
  paint();
}
function ping(){
  try{ const c = Q.sb(); fetch(c.url + "/functions/v1/manche", { method:"POST", headers:{ "Content-Type":"application/json", "apikey":c.key }, body:"{}" }).catch(() => {}); }catch(e){}
}
const rounds = () => (S && S.rounds) || [];
const openRound = () => rounds().find(r => r.status === "open");
const judging = () => rounds().filter(r => r.status === "judging").sort((a, b) => a.id - b.id);
const todayRound = () => rounds().find(r => r.day === (S && S.today));
const lastRevealed = () => rounds().find(r => r.status === "revealed");
const seen = id => (lsGet("qd_seen", []) || []).includes(id);
const markSeen = id => { const a = lsGet("qd_seen", []) || []; if (!a.includes(id)){ a.push(id); lsSet("qd_seen", a.slice(-60)); } };

const two = n => String(n).padStart(2, "0");
const mmss = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ":" + two(s % 60); };
const hhmm = ms => { const m = Math.max(0, Math.ceil(ms / 60000)); return m >= 60 ? Math.floor(m / 60) + " h " + two(m % 60) : m + " min"; };
const ord = n => n === 1 ? "1er" : n + "e";
const dayLabel = d => { try{ return new Date(d + "T12:00:00").toLocaleDateString("fr-FR", { weekday:"long", day:"numeric", month:"long" }); }catch(e){ return d; } };

/* ---------- styles ---------- */
const STYLE = `
#qd-card{background:var(--card);border-radius:20px;padding:18px;display:flex;flex-direction:column;gap:12px;position:relative;overflow:hidden}
#qd-card.qd-hot{background:linear-gradient(160deg,var(--accent),var(--rind));color:#fff}
#qd-card.qd-hot .eyebrow,#qd-card.qd-hot .qd-sub{color:rgba(255,255,255,.85)}
#qd-card .qd-top{display:flex;align-items:center;justify-content:space-between;gap:10px}
#qd-card .qd-theme{font-family:var(--f-display);font-style:italic;font-size:28px;line-height:1.08;margin:0;text-wrap:balance}
.qd-sub{color:var(--label2);font-size:14px;line-height:1.35;margin:0}
.qd-badge{display:inline-flex;align-items:center;gap:5px;font-size:13px;font-weight:700;padding:5px 10px;border-radius:999px;background:var(--fill2);color:var(--accent);font-variant-numeric:tabular-nums;white-space:nowrap}
.qd-badge svg{width:14px;height:14px}
#qd-card.qd-hot .qd-badge{background:rgba(255,255,255,.22);color:#fff}
#qd-card .qd-cta{background:#fff;color:var(--accent)}
#qd-card:not(.qd-hot) .qd-cta{background:var(--accent);color:var(--on-accent)}
.qd-links{display:flex;gap:8px}
.qd-link{flex:1;display:flex;align-items:center;justify-content:center;gap:6px;height:38px;border-radius:12px;background:var(--fill);color:var(--accent);font-weight:600;font-size:14px}
#qd-card.qd-hot .qd-link{background:rgba(255,255,255,.18);color:#fff}
.qd-link svg{width:16px;height:16px}
.qd-dots{display:flex;gap:6px;align-items:center}
.qd-dots i{width:26px;height:6px;border-radius:3px;background:var(--fill2)}
.qd-dots i.on{background:var(--accent)}
#qd-card.qd-hot .qd-dots i{background:rgba(255,255,255,.3)} #qd-card.qd-hot .qd-dots i.on{background:#fff}
.qd-chips{display:flex;flex-wrap:wrap;gap:6px}
.qd-chips span{font-size:13px;padding:4px 10px;border-radius:999px;background:var(--fill);color:var(--label)}
#qd-card.qd-hot .qd-chips span{background:rgba(255,255,255,.2);color:#fff}

.qd-wrap{position:fixed;inset:0;z-index:60;background:var(--bg);display:flex;flex-direction:column;animation:qdIn .28s var(--ease)}
@keyframes qdIn{from{transform:translateY(24px);opacity:0}to{transform:none;opacity:1}}
.qd-nav{display:flex;align-items:center;gap:8px;padding:calc(env(safe-area-inset-top) + 8px) 12px 8px;background:var(--bar);backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px)}
.qd-nav button{display:flex;align-items:center;gap:2px;color:var(--accent);font-size:17px;min-height:40px;padding:0 4px}
.qd-nav button svg{width:22px;height:22px}
.qd-nav b{flex:1;text-align:center;font-weight:600;font-size:17px;margin-right:60px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.qd-body>*{flex-shrink:0}
.qd-body{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:12px 16px calc(env(safe-area-inset-bottom) + 28px);display:flex;flex-direction:column;gap:16px;max-width:560px;width:100%;margin:0 auto;box-sizing:border-box}
.qd-h{font-family:var(--f-display);font-style:italic;font-size:34px;line-height:1.05;margin:0;text-wrap:balance}
.qd-seg{display:flex;background:var(--fill);border-radius:10px;padding:2px}
.qd-seg button{flex:1;height:34px;border-radius:8px;font-size:14px;font-weight:600;color:var(--label2)}
.qd-seg button[aria-pressed="true"]{background:var(--card);color:var(--label);box-shadow:0 1px 3px rgba(0,0,0,.12)}
.qd-list{background:var(--card);border-radius:14px;overflow:hidden}
.qd-opt{display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:13px 16px;font-size:16px;position:relative}
.qd-opt + .qd-opt::before{content:"";position:absolute;top:0;left:16px;right:0;height:1px;background:var(--sep);transform:scaleY(.5)}
.qd-opt span{flex:1}
.qd-opt i{width:22px;height:22px;border-radius:50%;border:2px solid var(--sep);display:grid;place-items:center;flex:none}
.qd-opt[aria-pressed="true"] i{background:var(--accent);border-color:var(--accent);color:#fff}
.qd-opt i svg{width:14px;height:14px}
.qd-field{width:100%;box-sizing:border-box;border:0;border-radius:14px;background:var(--card);color:var(--label);font:inherit;font-size:16px;padding:14px 16px;resize:none}
.qd-field:focus{outline:2px solid var(--accent)}
.qd-err{color:var(--danger);font-size:14px;text-align:center;min-height:18px;margin:0}
.qd-modes{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.qd-mode{display:flex;flex-direction:column;align-items:center;gap:6px;padding:14px 6px;border-radius:14px;background:var(--card);font-size:14px;font-weight:600;color:var(--label2)}
.qd-mode svg{width:24px;height:24px}
.qd-mode[aria-pressed="true"]{background:var(--accent);color:var(--on-accent)}
.qd-zone{background:var(--card);border-radius:16px;padding:16px;display:flex;flex-direction:column;gap:12px;align-items:center;text-align:center}
.qd-zone img{max-width:100%;max-height:40vh;border-radius:12px;display:block}
.qd-rec{width:84px;height:84px;border-radius:50%;background:var(--accent);color:#fff;display:grid;place-items:center;box-shadow:0 6px 18px color-mix(in srgb,var(--accent) 40%,transparent)}
.qd-rec svg{width:34px;height:34px}
.qd-rec.on{animation:qdPulse 1.2s infinite}
@keyframes qdPulse{50%{transform:scale(1.07)}}
.qd-time{font-variant-numeric:tabular-nums;font-size:15px;color:var(--label2)}
.qd-row2{display:flex;gap:8px;width:100%}
.qd-row2 .btn{flex:1}
.qd-status{display:flex;align-items:center;gap:10px;background:var(--card);border-radius:14px;padding:12px 14px}
.qd-status svg{width:20px;height:20px;color:var(--accent);flex:none}
.qd-status div{flex:1;font-size:14px;line-height:1.35}
.qd-status b{font-variant-numeric:tabular-nums}
.qd-rules{background:var(--card);border-radius:14px;padding:4px 16px}
.qd-rules summary{display:flex;align-items:center;gap:8px;padding:10px 0;font-weight:600;color:var(--accent);cursor:pointer;list-style:none}
.qd-rules summary::-webkit-details-marker{display:none}
.qd-rules summary svg{width:18px;height:18px}
.qd-rules ol{margin:0 0 12px;padding-left:20px;color:var(--label2);font-size:14px;line-height:1.45;display:flex;flex-direction:column;gap:4px}

.qd-entry{background:var(--card);border-radius:16px;overflow:hidden;display:flex;flex-direction:column;position:relative}
.qd-entry img{width:100%;display:block;max-height:60vh;object-fit:cover}
.qd-entry .qd-tx{font-family:var(--f-letter);font-size:20px;line-height:1.35;padding:22px 18px;margin:0;white-space:pre-wrap;word-break:break-word}
.qd-entry .qd-meta{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 14px;font-size:14px;border-top:1px solid var(--sep)}
.qd-entry .qd-meta b{font-weight:600}
.qd-entry .qd-meta small{color:var(--label2);font-size:13px;display:flex;gap:8px}
.qd-gone{padding:26px 16px;text-align:center;color:var(--label2);font-size:14px}
.qd-voc{display:flex;align-items:center;gap:12px;padding:18px 16px}
.qd-voc button{width:52px;height:52px;border-radius:50%;background:var(--accent);color:#fff;display:grid;place-items:center;flex:none}
.qd-voc button svg{width:22px;height:22px}
.qd-voc .qd-bar{flex:1;height:6px;border-radius:3px;background:var(--fill2);overflow:hidden}
.qd-voc .qd-bar i{display:block;height:100%;width:0;background:var(--accent)}
.qd-medal{position:absolute;top:10px;left:10px;z-index:2;display:inline-flex;align-items:center;gap:6px;padding:6px 11px;border-radius:999px;font-weight:700;font-size:13px;color:#3a2a00;box-shadow:0 2px 8px rgba(0,0,0,.18)}
.qd-medal svg{width:15px;height:15px}
.qd-m1{background:linear-gradient(135deg,#F9D976,#E3A92B)} .qd-m2{background:linear-gradient(135deg,#ECECEC,#B9B9B9)} .qd-m3{background:linear-gradient(135deg,#F0B98A,#B86E3C);color:#2d1405}
.qd-entry.qd-plain .qd-medal{position:static;margin:12px 14px 0;align-self:flex-start}

.qd-gift{display:flex;flex-direction:column;align-items:center;gap:14px;padding:30px 10px;text-align:center}
.qd-box{width:150px;height:150px;position:relative;cursor:pointer;animation:qdWob 2.4s ease-in-out infinite}
@keyframes qdWob{0%,100%{transform:rotate(0)}10%{transform:rotate(-4deg)}20%{transform:rotate(4deg)}30%{transform:rotate(0)}}
.qd-box .b{position:absolute;left:10px;right:10px;bottom:0;height:96px;border-radius:10px;background:linear-gradient(160deg,var(--accent),var(--deep))}
.qd-box .l{position:absolute;left:0;right:0;top:30px;height:34px;border-radius:9px;background:linear-gradient(160deg,var(--rind),var(--accent));transition:transform .5s var(--ease)}
.qd-box .r1{position:absolute;left:50%;width:18px;margin-left:-9px;top:30px;bottom:0;background:#F9D976}
.qd-box .k{position:absolute;left:50%;top:6px;width:60px;height:30px;margin-left:-30px;border:8px solid #F9D976;border-bottom:0;border-radius:30px 30px 0 0;box-sizing:border-box}
.qd-box.open{animation:none}.qd-box.open .l,.qd-box.open .k{transform:translateY(-40px) rotate(-14deg)}
.qd-step{font-size:13px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--label2);text-align:center}
.qd-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.qd-pick{position:relative;border-radius:14px;overflow:hidden;background:var(--card);min-height:120px;display:flex;flex-direction:column;text-align:left;border:3px solid transparent}
.qd-pick img{width:100%;height:150px;object-fit:cover;display:block}
.qd-pick .qd-tx{font-family:var(--f-letter);font-size:15px;line-height:1.3;padding:14px 12px;margin:0;display:-webkit-box;-webkit-line-clamp:5;-webkit-box-orient:vertical;overflow:hidden}
.qd-pick .qd-voc{padding:22px 12px}
.qd-pick .qd-voc button{width:42px;height:42px}
.qd-pick .qd-lab{font-size:12px;font-weight:700;color:var(--label2);padding:8px 12px;margin-top:auto}
.qd-pick .qd-medal{top:auto;left:auto;bottom:6px;right:6px}
.qd-pick[data-place="1"]{border-color:#E3A92B}.qd-pick[data-place="2"]{border-color:#B9B9B9}.qd-pick[data-place="3"]{border-color:#B86E3C}
.qd-slots{display:flex;gap:8px}
.qd-slots div{flex:1;border-radius:12px;padding:8px;text-align:center;font-size:13px;font-weight:700;background:var(--card);color:var(--label2);border:2px dashed var(--sep)}
.qd-slots div.on{border-style:solid;color:var(--label)}
.qd-slots .s1.on{border-color:#E3A92B}.qd-slots .s2.on{border-color:#B9B9B9}.qd-slots .s3.on{border-color:#B86E3C}

.qd-board{background:var(--card);border-radius:14px;overflow:hidden}
.qd-li{display:flex;align-items:center;gap:12px;padding:12px 16px;position:relative}
.qd-li + .qd-li::before{content:"";position:absolute;top:0;left:56px;right:0;height:1px;background:var(--sep);transform:scaleY(.5)}
.qd-li .n{width:28px;height:28px;border-radius:50%;display:grid;place-items:center;font-weight:700;font-size:14px;background:var(--fill);color:var(--label2);flex:none}
.qd-li .n.m1{background:linear-gradient(135deg,#F9D976,#E3A92B);color:#3a2a00}.qd-li .n.m2{background:linear-gradient(135deg,#ECECEC,#B9B9B9);color:#333}.qd-li .n.m3{background:linear-gradient(135deg,#F0B98A,#B86E3C);color:#2d1405}
.qd-li .t{flex:1;min-width:0}.qd-li .t b{display:block;font-weight:600}.qd-li .t small{color:var(--label2);font-size:13px}
.qd-li .p{font-weight:700;font-variant-numeric:tabular-nums;color:var(--accent)}
.qd-li.me{background:var(--fill)}
.qd-empty{background:var(--card);border-radius:14px;padding:26px 18px;text-align:center;color:var(--label2);font-size:15px;line-height:1.4}
.qd-day{font-size:13px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:var(--label2);margin:6px 0 -6px}
`;
const st = document.createElement("style"); st.textContent = STYLE; document.head.appendChild(st);

/* ---------- couches plein écran ---------- */
const stack = [];
function layer(title, html){
  const el = document.createElement("div");
  el.className = "qd-wrap"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true");
  el.innerHTML = `<div class="qd-nav"><button data-qd="back">${I.back}<span>Retour</span></button><b>${esc(title)}</b></div><div class="qd-body">${html}</div>`;
  document.body.appendChild(el); stack.push(el); document.body.style.overflow = "hidden";
  el.querySelector('[data-qd="back"]').onclick = () => closeLayer(el);
  return el;
}
function closeLayer(el){
  const i = stack.indexOf(el); if (i >= 0) stack.splice(i, 1);
  el.querySelectorAll("audio").forEach(a => { try{ a.pause(); }catch(e){} });
  if (el._cleanup) try{ el._cleanup(); }catch(e){}
  el.remove(); if (!stack.length && !document.querySelector(".sheet,.player,.qa-game,.bn-wrap,#qa-arcade")) document.body.style.overflow = "";
}
const top = () => stack[stack.length - 1];

/* ---------- rendu d'un envoi ---------- */
let vocN = 0;
function vocHTML(src){ const id = "qdv" + (++vocN); return `<div class="qd-voc"><button data-qd-play="${id}" aria-label="Écouter">${I.play}</button><div class="qd-bar"><i id="${id}-b"></i></div><audio id="${id}" preload="none" src="${esc(src)}"></audio></div>`; }
function bodyHTML(e, small){
  if (e.expired || (!e.txt && !e.media_path)) return `<div class="qd-gone">Cet envoi a disparu (gardé 7 jours seulement).</div>`;
  if (e.kind === "photo") return `<img src="${esc(url(e.media_path))}" alt="" loading="lazy">`;
  if (e.kind === "vocal") return vocHTML(url(e.media_path));
  return `<p class="qd-tx">${esc(e.txt)}</p>`;
}
function medal(p){ return p ? `<span class="qd-medal qd-m${p}">${I.cup}${PLACE[p]}</span>` : ""; }
function entryCard(e, { showPlace = true } = {}){
  const meta = [];
  if (e.place) meta.push(`+${e.vote_pts} humour`);
  if (e.speed_rank) meta.push(`arrivé ${ord(e.speed_rank)}${e.speed_pts ? " · +" + e.speed_pts + " vitesse" : ""}`);
  return `<div class="qd-entry ${e.kind !== "photo" ? "qd-plain" : ""}">${showPlace ? medal(e.place) : ""}${bodyHTML(e)}
    <div class="qd-meta"><b>${esc(e.author_name || "")}</b><small>${meta.map(esc).join(" · ")}</small></div></div>`;
}
// lecteur vocal maison (un seul à la fois)
document.addEventListener("click", ev => {
  const b = ev.target.closest && ev.target.closest("[data-qd-play]"); if (!b) return;
  ev.preventDefault(); ev.stopPropagation();
  const a = document.getElementById(b.dataset.qdPlay); if (!a) return;
  document.querySelectorAll(".qd-wrap audio, #qd-card audio").forEach(x => { if (x !== a && !x.paused){ x.pause(); } });
  if (a.paused){
    a.play().catch(() => {}); b.innerHTML = I.pause;
    a.ontimeupdate = () => { const bar = document.getElementById(a.id + "-b"); if (bar && a.duration) bar.style.width = (a.currentTime / a.duration * 100) + "%"; };
    a.onpause = a.onended = () => { b.innerHTML = I.play; };
  } else a.pause();
}, true);

/* ---------- la carte sur l'accueil ---------- */
function statusLine(r){
  if (r.status !== "open") return "";
  if (r.closes_at) return `<span class="qd-badge" data-qd-cd="${esc(r.closes_at)}">${I.clock}<span>${mmss(new Date(r.closes_at).getTime() - now())}</span></span>`;
  return `<span class="qd-badge">${Math.min(3, r.count)} / 3</span>`;
}
function dots(r){ return `<div class="qd-dots" aria-label="${Math.min(3, r.count)} envois sur 3">${[0,1,2].map(i => `<i class="${i < r.count ? "on" : ""}"></i>`).join("")}</div>`; }
const links = () => `<div class="qd-links"><button class="qd-link" data-qd="board">${I.cup}Classements</button><button class="qd-link" data-qd="album">${I.album}Meilleurs moments</button></div>`;

function cardFriend(){
  const o = openRound(), j = judging(), t = todayRound(), lr = lastRevealed();
  if (o){
    const mine = o.mine;
    const sent = (o.entries || []).map(e => e.author_name).filter(Boolean);
    return { hot: !mine, html: `<div class="qd-top"><span class="eyebrow">La manche du jour</span>${statusLine(o)}</div>
      <h3 class="qd-theme">${esc(o.theme)}</h3>
      ${o.closes_at ? `<p class="qd-sub">Le compte à rebours tourne : ${mine ? "les envois se ferment bientôt." : "envoie vite ta réponse."}</p>`
        : `${dots(o)}<p class="qd-sub">${o.count === 0 ? "Personne n'a encore envoyé. Sois le premier !" : `Encore ${3 - o.count} envoi${3 - o.count > 1 ? "s" : ""} et le compte à rebours de 30 minutes démarre.`}</p>`}
      ${sent.length ? `<div class="qd-chips">${sent.map((n, i) => `<span>${ord(i + 1)} · ${esc(n)}</span>`).join("")}</div>` : ""}
      <button class="btn qd-cta" data-qd="send" data-r="${o.id}">${mine ? I.check + "Envoyé · tu es " + ord(mine.rank || (sent.indexOf(me().name) + 1) || 1) : I.bolt + "Répondre"}</button>${links()}` };
  }
  if (j.length){
    const r = j[j.length - 1];
    return { hot: false, html: `<div class="qd-top"><span class="eyebrow">La manche du jour</span><span class="qd-badge">${I.clock}${P} juge</span></div>
      <h3 class="qd-theme">${esc(r.theme)}</h3><p class="qd-sub">Les envois sont fermés. ${P} fait son podium : tout sera dévoilé à son verdict (ou au plus tard dans ${hhmm(new Date(r.closes_at).getTime() + 864e5 - now())}).</p>${links()}` };
  }
  if (lr && !seen(lr.id) && (lr.mine || lr.day >= (S.today || ""))){
    return { hot: true, html: `<div class="qd-top"><span class="eyebrow">Verdict rendu</span></div><h3 class="qd-theme">${esc(lr.theme)}</h3>
      <p class="qd-sub">${lr.auto_reveal ? `Pas de podium cette fois, mais tous les envois sont visibles.` : `${P} a fait son podium. Qui a gagné ?`}</p>
      <button class="btn qd-cta" data-qd="results" data-r="${lr.id}">Voir les résultats</button>${links()}` };
  }
  return { hot: false, html: `<div class="qd-top"><span class="eyebrow">La manche du jour</span></div>
    <p class="qd-sub">${t ? `La manche d'aujourd'hui est terminée.` : `${P} choisit le thème du jour. Sinon, la manche se lance toute seule à 18 h.`} Tu seras prévenu par une notification.</p>
    ${lr ? `<button class="btn tinted" data-qd="results" data-r="${lr.id}">Résultats d'hier : ${esc(lr.theme)}</button>` : ""}${links()}` };
}
function cardRomane(){
  const o = openRound(), j = judging(), t = todayRound(), lr = lastRevealed();
  if (j.length){
    const r = j[0];
    return { hot: true, html: `<div class="qd-top"><span class="eyebrow">La manche du jour</span><span class="qd-badge">${r.count} envoi${r.count > 1 ? "s" : ""}</span></div>
      <h3 class="qd-theme">Ton paquet est prêt</h3><p class="qd-sub">Thème : ${esc(r.theme)}. Ouvre-le et choisis ton podium.</p>
      <button class="btn qd-cta" data-qd="judge" data-r="${r.id}">${I.box}Ouvrir</button>${links()}` };
  }
  if (o){
    return { hot: false, html: `<div class="qd-top"><span class="eyebrow">Manche en cours</span>${statusLine(o)}</div>
      <h3 class="qd-theme">${esc(o.theme)}</h3>${o.closes_at ? "" : dots(o)}
      <p class="qd-sub">${o.count} envoi${o.count > 1 ? "s" : ""} pour l'instant. ${o.closes_at ? "Les envois se ferment à la fin du compte à rebours." : "Le compte à rebours de 30 minutes démarre au 3e envoi."} Tu découvriras tout à la fin, d'un coup.</p>${links()}` };
  }
  if (!t){
    return { hot: true, html: `<div class="qd-top"><span class="eyebrow">La manche du jour</span></div>
      <h3 class="qd-theme">Lance la manche du jour</h3><p class="qd-sub">Choisis un thème, la bande fait la course pour te répondre. Sinon, un thème est tiré au sort à 18 h.</p>
      <button class="btn qd-cta" data-qd="launch">${I.bolt}Choisir le thème</button>${links()}` };
  }
  return { hot: false, html: `<div class="qd-top"><span class="eyebrow">La manche du jour</span></div>
    <p class="qd-sub">C'est fini pour aujourd'hui. Prochaine manche demain.</p>
    ${lr ? `<button class="btn tinted" data-qd="results" data-r="${lr.id}">Revoir : ${esc(lr.theme)}</button>` : ""}${links()}` };
}
function anchor(){
  const main = document.querySelector("main.screen"); if (!main) return null;
  const ok = RO ? main.querySelector('[data-act="open-cafard"]') : main.querySelector('[data-act="new-capsule"]');
  return ok ? main.querySelector(".head") : null;
}
function paint(){
  const a = anchor();
  let card = document.getElementById("qd-card");
  if (!a || !S || S.banned){ if (card && !a) card.remove(); return; }
  if (!card || card.previousElementSibling !== a){ if (card) card.remove(); card = document.createElement("section"); card.id = "qd-card"; a.insertAdjacentElement("afterend", card); }
  const c = RO ? cardRomane() : cardFriend();
  card.className = c.hot ? "qd-hot" : "";
  if (card._html !== c.html){ card.innerHTML = c.html; card._html = c.html; }
  // une couche ouverte se redessine aussi
  const t = top(); if (t && t._refresh) try{ t._refresh(); }catch(e){}
}
let qd = false;
new MutationObserver(() => { if (qd) return; qd = true; requestAnimationFrame(() => { qd = false; try{ if (anchor() && !document.getElementById("qd-card")) paint(); }catch(e){} }); }).observe(document.body, { childList:true, subtree:true });

// compte à rebours vivant + recharge automatique
setInterval(() => {
  try{
    let expired = false;
    document.querySelectorAll("[data-qd-cd]").forEach(el => {
      const left = new Date(el.dataset.qdCd).getTime() - now();
      const s = el.querySelector("span") || el; s.textContent = mmss(left);
      if (left <= 0) expired = true;
    });
    if (expired && Date.now() - lastLoad > 4000){ ping(); setTimeout(load, 1500); }
  }catch(e){}
}, 1000);
setInterval(() => { if (!document.hidden && (document.getElementById("qd-card") || stack.length)) load(); }, 20000);
document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - lastLoad > 5000) load(); });

document.addEventListener("click", ev => {
  const b = ev.target.closest && ev.target.closest("[data-qd]"); if (!b || b.dataset.qd === "back") return;
  const r = b.dataset.r ? rounds().find(x => String(x.id) === b.dataset.r) : null;
  switch (b.dataset.qd){
    case "send": if (r) sendLayer(r.id); break;
    case "launch": launchLayer(); break;
    case "judge": if (r) judgeLayer(r.id); break;
    case "results": if (r) resultsLayer(r.id); break;
    case "board": boardLayer(); break;
    case "album": albumLayer(); break;
  }
});

const RULES = `<details class="qd-rules"><summary>${I.info}Comment ça marche</summary><ol>
  <li>Chaque jour, ${P} choisit un thème (sinon il est tiré au sort à 18 h). Tout le monde reçoit une notification.</li>
  <li>Réponds avec une photo, un vocal (30 s) ou un texte. Un seul envoi par manche.</li>
  <li>Dès que 3 personnes ont envoyé, il reste 30 minutes aux autres.</li>
  <li>${P} reçoit tout d'un coup, sans les noms, et fait son podium : 10, 6 et 3 points d'humour.</li>
  <li>Les 3 plus rapides gagnent aussi 3, 2 et 1 points de vitesse. Deux classements séparés.</li>
  <li>Le podium est gardé pour toujours dans les meilleurs moments. Les autres envois disparaissent 7 jours après le verdict.</li></ol></details>`;

/* ---------- Romane : choisir le thème ---------- */
function launchLayer(){
  let cat = "drole", pick = null, custom = "";
  const el = layer("La manche du jour", "");
  const body = el.querySelector(".qd-body");
  const draw = () => {
    let list = (S.themes || []).filter(t => t.cat === cat);
    if (cat === "miens") list = list.slice().reverse();
    body.innerHTML = `<div><span class="eyebrow">Choisis le thème</span><h2 class="qd-h">De quoi la bande doit-elle te parler ?</h2></div>
      <div class="qd-seg">${CATS.map(([k, l]) => `<button data-cat="${k}" aria-pressed="${k === cat}">${l}</button>`).join("")}</div>
      ${cat === "miens" && !list.length ? `<div class="qd-empty">Les thèmes que tu écris toi-même seront gardés ici, pour les relancer quand tu veux.</div>` : ""}${list.length ? `<div class="qd-list">${list.map(t => `<button class="qd-opt" data-t="${esc(t.txt)}" aria-pressed="${pick === t.txt && !custom}"><span>${esc(t.txt)}</span><i>${pick === t.txt && !custom ? I.check : ""}</i></button>`).join("")}</div>` : ""}
      <div><span class="eyebrow">Ou écris le tien</span></div>
      <textarea class="qd-field" id="qd-custom" rows="2" maxlength="90" placeholder="Ex. : Montre-moi ton pire pull (gardé dans « Les miens »)">${esc(custom)}</textarea>
      <p class="qd-err" id="qd-err"></p>
      <button class="btn" id="qd-go" ${pick || custom.trim().length > 1 ? "" : "disabled"}>${I.bolt}Lancer la manche</button>
      ${RULES}`;
    body.querySelectorAll("[data-cat]").forEach(b => b.onclick = () => { cat = b.dataset.cat; draw(); });
    body.querySelectorAll("[data-t]").forEach(b => b.onclick = () => { pick = b.dataset.t; custom = ""; draw(); });
    const ta = body.querySelector("#qd-custom");
    ta.oninput = () => { custom = ta.value; body.querySelector("#qd-go").disabled = !(custom.trim().length > 1 || pick);
      if (custom.trim()) body.querySelectorAll(".qd-opt").forEach(o => { o.setAttribute("aria-pressed", "false"); o.querySelector("i").innerHTML = ""; }); };
    body.querySelector("#qd-go").onclick = async ev => {
      const btn = ev.currentTarget; btn.disabled = true; btn.textContent = "Lancement…";
      const theme = custom.trim() || pick, c = (custom.trim() || cat === "miens") ? "perso" : cat;
      try{
        const { data, error } = await db().rpc("manche_launch", { p_code: Q.code(), p_theme: theme, p_cat: c });
        if (error) throw error;
        S = data; ping(); closeLayer(el); paint();
      }catch(e){ body.querySelector("#qd-err").textContent = errMsg(e); btn.disabled = false; btn.innerHTML = I.bolt + "Lancer la manche"; }
    };
  };
  draw();
}

/* ---------- amis : répondre ---------- */
async function compress(file){
  try{
    const img = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = URL.createObjectURL(file); });
    const s = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(img.src);
    return (await new Promise(ok => c.toBlob(ok, "image/jpeg", .78))) || file;
  }catch(e){ return file; }
}
const audioMime = () => ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg"].find(m => window.MediaRecorder && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) || "";
const extOf = t => /jpe?g/.test(t) ? "jpg" : /png/.test(t) ? "png" : /mp4|m4a|aac/.test(t) ? "m4a" : /webm/.test(t) ? "webm" : /ogg/.test(t) ? "ogg" : /mpeg|mp3/.test(t) ? "mp3" : "bin";

function sendLayer(rid){
  let mode = "photo", blob = null, blobUrl = "", txt = "", rec = null, sending = false, err = "";
  const el = layer("La manche du jour", "");
  const body = el.querySelector(".qd-body");
  const R = () => rounds().find(x => x.id === rid);
  const setBlob = b => { if (blobUrl) URL.revokeObjectURL(blobUrl); blob = b; blobUrl = b ? URL.createObjectURL(b) : ""; draw(); };
  const stopRec = () => { if (rec && rec.mr.state !== "inactive") rec.mr.stop(); };
  el._cleanup = () => { stopRec(); if (rec) rec.stream.getTracks().forEach(t => t.stop()); if (blobUrl) URL.revokeObjectURL(blobUrl); };
  const status = r => {
    const sent = (r.entries || []).map(e => e.author_name).filter(Boolean);
    if (r.status !== "open") return `<div class="qd-status">${I.clock}<div>Les envois sont fermés.</div></div>`;
    return `<div class="qd-status">${I.clock}<div>${r.closes_at ? `Plus que <b data-qd-cd="${esc(r.closes_at)}"><span>${mmss(new Date(r.closes_at).getTime() - now())}</span></b> avant la fin des envois.`
      : `<b>${r.count} / 3</b> envois. Au 3e, il reste 30 minutes aux autres.`}${sent.length ? `<br>Déjà envoyé : ${sent.map((n, i) => ord(i + 1) + " " + esc(n)).join(", ")}.` : ""}</div></div>`;
  };
  const zone = () => {
    if (mode === "texte") return `<textarea class="qd-field" id="qd-txt" rows="5" maxlength="280" placeholder="Ta réponse…">${esc(txt)}</textarea>`;
    if (mode === "photo"){
      if (blob) return `<div class="qd-zone"><img src="${blobUrl}" alt="Ta photo"><button class="btn gray" id="qd-reset">${I.redo}Changer de photo</button></div>`;
      return `<div class="qd-zone"><div class="qd-row2"><button class="btn" id="qd-cam">${I.cam}Prendre</button><button class="btn tinted" id="qd-gal">${I.img}Galerie</button></div>
        <input type="file" accept="image/*" capture="environment" id="qd-fcam" hidden><input type="file" accept="image/*" id="qd-fgal" hidden></div>`;
    }
    if (rec) return `<div class="qd-zone"><button class="qd-rec on" id="qd-stop" aria-label="Arrêter">${I.stop}</button><span class="qd-time" id="qd-rt">0:00 / 0:${MAX_VOCAL}</span><span class="qd-sub">Touche pour arrêter</span></div>`;
    if (blob) return `<div class="qd-zone" style="align-items:stretch">${vocHTML(blobUrl)}<button class="btn gray" id="qd-reset">${I.redo}Recommencer</button></div>`;
    return `<div class="qd-zone"><button class="qd-rec" id="qd-start" aria-label="Enregistrer">${I.mic}</button><span class="qd-sub">Touche pour enregistrer (30 secondes max)</span></div>`;
  };
  const ready = () => mode === "texte" ? txt.trim().length > 0 : !!blob && !rec;
  const draw = () => {
    const r = R(); if (!r){ body.innerHTML = `<div class="qd-empty">Cette manche n'existe plus.</div>`; return; }
    if (r.mine){
      const sent = (r.entries || []).map(e => e.author_name).filter(Boolean), rank = sent.indexOf(r.mine.author_name) + 1;
      body.innerHTML = `<div><span class="eyebrow">Thème</span><h2 class="qd-h">${esc(r.theme)}</h2></div>
        <div class="qd-status">${I.check}<div><b>Envoyé${rank ? `, tu es ${ord(rank)}` : ""}.</b> ${r.status === "open" ? `${P} découvrira tout à la fin.` : r.status === "judging" ? `${P} est en train de juger.` : "Le verdict est tombé."}</div></div>
        ${status(r)}${entryCard(Object.assign({}, r.mine, { speed_rank: null, place: null }), { showPlace:false })}${RULES}`;
      return;
    }
    body.innerHTML = `<div><span class="eyebrow">Thème${r.launched_by === "auto" ? " tiré au sort" : ` choisi par ${P}`}</span><h2 class="qd-h">${esc(r.theme)}</h2></div>
      ${status(r)}
      ${r.status === "open" ? `<div class="qd-modes">${[["photo", "Photo", I.cam], ["vocal", "Vocal", I.mic], ["texte", "Texte", I.txt]].map(([k, l, ic]) => `<button class="qd-mode" data-mode="${k}" aria-pressed="${mode === k}">${ic}${l}</button>`).join("")}</div>
      ${zone()}<p class="qd-err" id="qd-err">${esc(err)}</p>
      <button class="btn" id="qd-send" ${ready() && !sending ? "" : "disabled"}>${sending ? "Envoi…" : I.bolt + "Envoyer"}</button>` : ""}
      ${RULES}`;
    body.querySelectorAll("[data-mode]").forEach(b => b.onclick = () => { if (rec) return; if (b.dataset.mode !== mode){ mode = b.dataset.mode; err = ""; setBlob(null); } });
    const $ = id => body.querySelector("#" + id);
    if ($("qd-cam")) $("qd-cam").onclick = () => $("qd-fcam").click();
    if ($("qd-gal")) $("qd-gal").onclick = () => $("qd-fgal").click();
    ["qd-fcam", "qd-fgal"].forEach(id => { if ($(id)) $(id).onchange = async e => { const f = e.target.files && e.target.files[0]; if (f) setBlob(await compress(f)); }; });
    if ($("qd-reset")) $("qd-reset").onclick = () => setBlob(null);
    if ($("qd-txt")) $("qd-txt").oninput = e => { txt = e.target.value; $("qd-send").disabled = !ready(); };
    if ($("qd-stop")) $("qd-stop").onclick = stopRec;
    if ($("qd-start")) $("qd-start").onclick = async () => {
      err = "";
      try{
        const stream = await navigator.mediaDevices.getUserMedia({ audio:true });
        const mime = audioMime(), mr = new MediaRecorder(stream, mime ? { mimeType:mime, audioBitsPerSecond:64000 } : {}), chunks = [];
        rec = { stream, mr, t0: Date.now() };
        mr.ondataavailable = e => e.data && e.data.size && chunks.push(e.data);
        mr.onstop = () => { stream.getTracks().forEach(t => t.stop()); clearInterval(rec && rec.tick); rec = null; setBlob(new Blob(chunks, { type:(mr.mimeType || mime || "audio/mp4").split(";")[0] })); };
        mr.start(500);
        rec.tick = setInterval(() => { const s = Math.floor((Date.now() - rec.t0) / 1000); const t = body.querySelector("#qd-rt"); if (t) t.textContent = `0:${two(s)} / 0:${MAX_VOCAL}`; if (s >= MAX_VOCAL) stopRec(); }, 250);
        draw();
      }catch(e){ rec = null; err = "Impossible d'accéder au micro. Autorise-le dans les réglages du téléphone."; draw(); }
    };
    if ($("qd-send")) $("qd-send").onclick = async () => {
      if (!ready() || sending) return; sending = true; err = ""; draw();
      try{
        let path = null, type = null;
        if (mode !== "texte"){
          type = blob.type || (mode === "photo" ? "image/jpeg" : "audio/mp4");
          path = `manche/${r.id}/${(crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)).replace(/[^a-zA-Z0-9-]/g, "")}.${extOf(type)}`;
          const up = await db().storage.from("capsules").upload(path, blob, { contentType:type, upsert:false });
          if (up.error) throw up.error;
        }
        const { data, error } = await db().rpc("manche_send", { p_me: me().id, p_name: me().name, p_round: r.id, p_kind: mode, p_txt: mode === "texte" ? txt.trim() : null, p_path: path, p_type: type });
        if (error) throw error;
        S = data; sending = false; ping(); paint(); draw();
      }catch(e){ sending = false; err = errMsg(e); draw(); }
    };
  };
  el._refresh = () => { if (!rec && !blob && !sending && mode !== "texte") draw(); else if (!rec && !sending){ const r = R(); if (r && (r.mine || r.status !== "open")) draw(); } };
  draw();
}

/* ---------- Romane : ouvrir le paquet et faire le podium ---------- */
function judgeLayer(rid){
  const r0 = rounds().find(x => x.id === rid); if (!r0) return;
  const ents = (r0.entries || []).slice();
  const need = Math.min(3, ents.length);
  const label = i => "Envoi " + String.fromCharCode(65 + i);
  let stage = "gift", idx = 0, podium = [], err = "", sending = false;
  const el = layer("Ton paquet", "");
  const body = el.querySelector(".qd-body");
  const draw = () => {
    if (stage === "gift"){
      body.innerHTML = `<div class="qd-gift"><span class="eyebrow">${esc(r0.theme)}</span>
        <div class="qd-box" id="qd-box" role="button" aria-label="Ouvrir le paquet"><div class="k"></div><div class="l"></div><div class="b"></div><div class="r1"></div></div>
        <h2 class="qd-h">${ents.length} envoi${ents.length > 1 ? "s" : ""} pour toi</h2><p class="qd-sub">Les noms restent cachés jusqu'à ton verdict : juge seulement ce que tu vois.</p>
        <button class="btn" id="qd-open">${I.box}Ouvrir le paquet</button></div>`;
      const open = () => { body.querySelector("#qd-box").classList.add("open"); setTimeout(() => { stage = "view"; draw(); }, 550); };
      body.querySelector("#qd-box").onclick = open; body.querySelector("#qd-open").onclick = open;
      return;
    }
    if (stage === "view"){
      const e = ents[idx];
      body.innerHTML = `<div class="qd-step">${label(idx)} · ${idx + 1} sur ${ents.length}</div>
        <div class="qd-entry ${e.kind !== "photo" ? "qd-plain" : ""}">${bodyHTML(e)}</div>
        <div class="qd-row2">${idx > 0 ? `<button class="btn gray" id="qd-prev">Précédent</button>` : ""}<button class="btn" id="qd-next">${idx < ents.length - 1 ? "Suivant" : "Faire mon podium"}</button></div>`;
      if (body.querySelector("#qd-prev")) body.querySelector("#qd-prev").onclick = () => { idx--; draw(); };
      body.querySelector("#qd-next").onclick = () => { if (idx < ents.length - 1) idx++; else stage = "pick"; draw(); };
      return;
    }
    body.innerHTML = `<div><span class="eyebrow">Ton podium</span><h2 class="qd-h">Qui t'a le plus fait rire ?</h2>
      <p class="qd-sub" style="margin-top:6px">Touche les envois dans l'ordre : d'abord l'or, puis l'argent, puis le bronze. Touche à nouveau pour retirer.</p></div>
      <div class="qd-slots">${[1, 2, 3].slice(0, need).map(p => `<div class="s${p} ${podium[p - 1] ? "on" : ""}">${PLACE[p]}<br><small>${podium[p - 1] ? label(ents.findIndex(e => e.id === podium[p - 1])) : "à choisir"}</small></div>`).join("")}</div>
      <div class="qd-grid">${ents.map((e, i) => { const p = podium.indexOf(e.id) + 1;
        return `<div class="qd-pick" data-pick="${e.id}" role="button" ${p ? `data-place="${p}"` : ""}>${p ? `<span class="qd-medal qd-m${p}">${I.cup}${PLACE[p]}</span>` : ""}${e.kind === "photo" && !e.expired ? `<img src="${esc(url(e.media_path))}" alt="">` : e.kind === "vocal" ? vocHTML(url(e.media_path)) : `<p class="qd-tx">${esc(e.txt)}</p>`}<span class="qd-lab">${label(i)}</span></div>`; }).join("")}</div>
      <p class="qd-err">${esc(err)}</p>
      <button class="btn" id="qd-vote" ${podium.length === need && !sending ? "" : "disabled"}>${sending ? "Envoi…" : I.cup + "Rendre mon verdict"}</button>
      <button class="btn gray" id="qd-again">Revoir les envois</button>`;
    body.querySelectorAll("[data-pick]").forEach(c => c.onclick = ev => {
      if (ev.target.closest("[data-qd-play]")) return;
      const id = c.dataset.pick, i = podium.indexOf(id);
      if (i >= 0) podium.splice(i, 1); else if (podium.length < need) podium.push(id);
      draw();
    });
    body.querySelector("#qd-again").onclick = () => { stage = "view"; idx = 0; draw(); };
    body.querySelector("#qd-vote").onclick = async () => {
      if (podium.length !== need || sending) return; sending = true; err = ""; draw();
      try{
        const { data, error } = await db().rpc("manche_vote", { p_code: Q.code(), p_round: rid, p_podium: podium });
        if (error) throw error;
        S = data; ping(); closeLayer(el); paint(); resultsLayer(rid);
      }catch(e){ sending = false; err = errMsg(e); draw(); }
    };
  };
  draw();
}

/* ---------- résultats d'une manche ---------- */
function resultsLayer(rid){
  const r = rounds().find(x => x.id === rid); if (!r) return;
  markSeen(rid); paint();
  const ents = (r.entries || []).slice();
  const pod = ents.filter(e => e.place).sort((a, b) => a.place - b.place);
  const rest = ents.filter(e => !e.place).sort((a, b) => (a.speed_rank || 99) - (b.speed_rank || 99));
  const fast = ents.slice().sort((a, b) => (a.speed_rank || 99) - (b.speed_rank || 99))[0];
  layer("Résultats", `<div><span class="eyebrow">${esc(dayLabel(r.day))}</span><h2 class="qd-h">${esc(r.theme)}</h2></div>
    ${r.auto_reveal ? `<div class="qd-status">${I.info}<div>${P} n'a pas fait de podium à temps : pas de points d'humour pour cette manche.</div></div>` : ""}
    ${fast ? `<div class="qd-status">${I.bolt}<div><b>${esc(fast.author_name)}</b> a été le plus rapide.</div></div>` : ""}
    ${pod.length ? `<div class="qd-day">Le podium de ${P}</div>${pod.map(e => entryCard(e)).join("")}` : ""}
    ${rest.length ? `<div class="qd-day">${pod.length ? "Les autres envois" : "Les envois"}</div>${rest.map(e => entryCard(e)).join("")}` : ""}
    <p class="qd-sub" style="text-align:center">Le podium est gardé pour toujours dans les meilleurs moments. Les autres envois disparaissent 7 jours après le verdict.</p>
    <button class="btn tinted" data-qd="board">${I.cup}Voir les classements</button>`);
}

/* ---------- classements ---------- */
function boardLayer(){
  let tab = "humour";
  const el = layer("Classements", "");
  const body = el.querySelector(".qd-body");
  const draw = () => {
    const b = ((S && S.board) || []).slice().sort((x, y) => (y[tab] - x[tab]) || (y[tab === "humour" ? "vitesse" : "humour"] - x[tab === "humour" ? "vitesse" : "humour"]));
    const myId = RO ? null : me().id;
    body.innerHTML = `<div class="qd-seg"><button data-tab="humour" aria-pressed="${tab === "humour"}">Humour</button><button data-tab="vitesse" aria-pressed="${tab === "vitesse"}">Vitesse</button></div>
      <p class="qd-sub">${tab === "humour" ? `Les points du podium de ${P} : 10 pour l'or, 6 pour l'argent, 3 pour le bronze.` : "Les 3 plus rapides de chaque manche : 3, 2 et 1 points."}</p>
      ${b.length ? `<div class="qd-board">${b.map((x, i) => `<div class="qd-li ${x.id === myId ? "me" : ""}"><span class="n ${i < 3 && x[tab] > 0 ? "m" + (i + 1) : ""}">${i + 1}</span>
        <span class="t"><b>${esc(x.name)}</b><small>${x.envois} envoi${x.envois > 1 ? "s" : ""}${x.victoires ? ` · ${x.victoires} victoire${x.victoires > 1 ? "s" : ""}` : ""}</small></span><span class="p">${x[tab]} pt${x[tab] > 1 ? "s" : ""}</span></div>`).join("")}</div>`
        : `<div class="qd-empty">Pas encore de classement. Il apparaîtra après le premier verdict de ${P}.</div>`}`;
    body.querySelectorAll("[data-tab]").forEach(x => x.onclick = () => { tab = x.dataset.tab; draw(); });
  };
  el._refresh = draw;
  draw();
}

/* ---------- les meilleurs moments (tous les podiums) ---------- */
async function albumLayer(){
  const el = layer("Meilleurs moments", `<div class="qd-empty">Chargement…</div>`);
  const body = el.querySelector(".qd-body");
  try{
    const { data, error } = await db().rpc("manche_album"); if (error) throw error;
    if (!data || !data.length){ body.innerHTML = `<div class="qd-empty">Les podiums de chaque manche seront rangés ici, pour toujours.</div>`; return; }
    const by = []; data.forEach(x => { let g = by.find(y => y.round === x.round); if (!g){ g = { round:x.round, day:x.day, theme:x.theme, list:[] }; by.push(g); } g.list.push(x.entry); });
    body.innerHTML = by.map(g => `<div class="qd-day">${esc(dayLabel(g.day))}</div><h3 class="qd-h" style="font-size:26px">${esc(g.theme)}</h3>${g.list.map(e => entryCard(e)).join("")}`).join("");
  }catch(e){ body.innerHTML = `<div class="qd-empty">Impossible de charger pour l'instant.</div>`; }
}

load();
}catch(e){ try{ console.warn("manche", e); }catch(x){} }
})();
