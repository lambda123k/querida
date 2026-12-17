/* Querida · La petite discussion privée sous chaque capsule.
   Seules deux personnes la voient : Romane et l'ami qui a fait la capsule.
   · Romane : sous une capsule ouverte (après la rangée de réactions), le fil et une case pour écrire.
   · L'ami : dans la fiche « colis » de sa capsule (touche la tuile sur l'accueil), le fil et une case pour répondre.
     Une pastille sur la tuile signale une réponse de Romane pas encore lue.
   Messages : capchat/<capsule>/<date 14 chiffres>__<r|a>__<hasard>.txt (r = Romane, a = l'auteur ; le texte est dans le fichier).
   Préfixe « qy- » ; une erreur ici ne casse jamais l'appli. */
(function(){
"use strict";
try{

const Q = window.QUERIDA;
if (!Q || (Q.role() !== "ami" && Q.role() !== "romane")) return;
const ROMANE = Q.role() === "romane";
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const safe = id => String(id || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 60);
const bucket = () => Q.store().client.storage.from("capsules");
const cap = id => (Q.store().caps || []).find(c => c.id === id);
const PRENOM = (Q.me && ROMANE) ? (Q.me().name || "Romane") : "Romane";
const ls = { get(k, d){ try{ const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); }catch(e){ return d; } }, set(k, v){ try{ localStorage.setItem(k, JSON.stringify(v)); }catch(e){} } };

/* =================== Styles =================== */
const STYLE = `
.qy-box{display:flex;flex-direction:column;gap:10px;background:var(--card);border-radius:16px;padding:14px;margin-top:4px;font-family:var(--f);text-align:left}
.qp-sheet .qy-box{margin-top:12px}
.qy-head{display:flex;align-items:center;gap:8px;font-size:13px;color:var(--label2)}
.qy-head svg{width:15px;height:15px;flex:none}
.qy-head span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.qy-list{display:flex;flex-direction:column;gap:6px}
.qy-list:empty{display:none}
.qy-m{max-width:82%;padding:8px 12px;border-radius:18px;font-size:15px;line-height:1.35;overflow-wrap:anywhere;white-space:pre-wrap;background:var(--fill);color:var(--label);align-self:flex-start;border-bottom-left-radius:6px}
.qy-m.me{align-self:flex-end;background:var(--accent);color:var(--on-accent);border-bottom-left-radius:18px;border-bottom-right-radius:6px}
.qy-m.qy-wait{opacity:.55}
.qy-t{font-size:11.5px;color:var(--label3);align-self:center;padding:4px 0 0}
.qy-limit{font-size:12px;line-height:1.35;color:var(--label3);margin:-4px 0 0}
.qy-empty{font-size:13.5px;color:var(--label3);margin:0}
.qy-form{display:flex;gap:8px;align-items:flex-end;margin:0}
.qy-form textarea{flex:1;min-width:0;resize:none;font:16px/1.35 var(--f);color:var(--label);background:var(--fill);border:0;border-radius:18px;padding:8px 14px;max-height:120px;outline:none}
.qy-form textarea::placeholder{color:var(--label3)}
.qy-form button{flex:none;width:36px;height:36px;border-radius:50%;border:0;background:var(--accent);color:var(--on-accent);display:grid;place-items:center;cursor:pointer;padding:0}
.qy-form button svg{width:18px;height:18px}
.qy-form button:disabled{opacity:.35}
.qy-err{font-size:12.5px;color:var(--accent);margin:0}
.qp-tile .qy-dot{position:absolute;left:-3px;top:-3px;width:14px;height:14px;border-radius:50%;background:var(--accent);box-shadow:0 0 0 2.5px var(--card)}
`;
const st = document.createElement("style"); st.id = "qy-style"; st.textContent = STYLE; document.head.appendChild(st);

const SVG = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICO = {
  lock: SVG('<rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V8a4 4 0 018 0v3"/>'),
  send: SVG('<path d="M12 19V5M5.5 11.5L12 5l6.5 6.5"/>'),
};

/* =================== Données =================== */
const cache = new Map();     // capsule -> { at, msgs: [{ ts, w, text, wait }] }
const loading = new Map();
async function readText(path){
  try{ const { data, error } = await bucket().download(path); if (!error && data) return await data.text(); }catch(e){}
  try{ const r = await fetch(bucket().getPublicUrl(path).data.publicUrl); if (r.ok) return await r.text(); }catch(e){}
  return null;
}
async function load(id, force){
  const c = cache.get(id);
  if (c && !force && Date.now() - c.at < 20000) return c;
  if (loading.has(id)) return loading.get(id);
  const p = (async () => {
    const prev = cache.get(id), known = new Map((prev ? prev.msgs : []).filter(m => m.name).map(m => [m.name, m]));
    let msgs = prev ? prev.msgs.filter(m => m.wait) : [];
    if (!Q.demo()){
      const { data, error } = await bucket().list("capchat/" + safe(id), { limit: 1000, sortBy: { column: "name", order: "asc" } });
      if (error) throw error;
      const files = (data || []).map(f => { const m = f.name.match(/^(\d{14})__([ra])__[a-z0-9]+\.txt$/); return m ? { name: f.name, ts: +m[1], w: m[2] } : null; }).filter(Boolean);
      const got = await Promise.all(files.map(async f => known.has(f.name) ? known.get(f.name) : Object.assign(f, { text: await readText(`capchat/${safe(id)}/${f.name}`) })));
      msgs = got.filter(m => m.text != null && m.text.trim()).concat(msgs.filter(w => !got.some(g => g.w === w.w && g.text === w.text)));
    } else if (prev) msgs = prev.msgs;
    msgs.sort((a, b) => a.ts - b.ts);
    const v = { at: Date.now(), msgs }; cache.set(id, v); return v;
  })().finally(() => loading.delete(id));
  loading.set(id, p); return p;
}
async function send(id, text){
  const w = ROMANE ? "r" : "a", ts = Date.now();
  const entry = { ts, w, text, wait: true };
  const c = cache.get(id) || { at: 0, msgs: [] }; c.msgs.push(entry); cache.set(id, c);
  if (Q.demo()){ entry.wait = false; return; }
  const name = `${String(ts).padStart(14, "0")}__${w}__${Math.random().toString(36).slice(2, 8)}.txt`;
  const r = await bucket().upload(`capchat/${safe(id)}/${name}`, new Blob([text], { type:"text/plain;charset=utf-8" }), { contentType:"text/plain;charset=utf-8", upsert:false });
  if (r.error){ c.msgs = c.msgs.filter(m => m !== entry); throw r.error; }
  entry.wait = false; entry.name = name;
  const k = cap(id), short = text.length > 90 ? text.slice(0, 88) + "…" : text;
  if (ROMANE){ if (k && k.author_name) Q.push("to", `${PRENOM} t'a répondu sous ta capsule`, short, { names: [k.author_name] }); }
  else Q.push("romane", `${(Q.me() || {}).name || "Quelqu'un"} t'a répondu sous sa capsule`, short);
  seen(id, ts);
}
const seenKey = id => "qy_seen_" + safe(id);
function seen(id, ts){ if (ts > ls.get(seenKey(id), 0)) ls.set(seenKey(id), ts); }
function unread(id){ const c = cache.get(id); if (!c) return false; const other = ROMANE ? "a" : "r"; return c.msgs.some(m => m.w === other && m.ts > ls.get(seenKey(id), 0)); }

/* =================== Affichage du fil =================== */
const fmtT = t => { const d = new Date(t), today = new Date(Q.now()); const same = d.toDateString() === today.toDateString();
  return (same ? "Aujourd'hui" : d.toLocaleDateString("fr-FR", { day:"numeric", month:"long" })) + " à " + d.toLocaleTimeString("fr-FR", { hour:"2-digit", minute:"2-digit" }).replace(":", " h "); };
function listHTML(id){
  const c = cache.get(id), msgs = c ? c.msgs : [], mine = ROMANE ? "r" : "a";
  let last = 0, out = "";
  msgs.forEach(m => { if (m.ts - last > 3 * 3600e3) out += `<span class="qy-t">${fmtT(m.ts)}</span>`; last = m.ts; out += `<div class="qy-m ${m.w === mine ? "me" : ""} ${m.wait ? "qy-wait" : ""}">${esc(m.text)}</div>`; });
  return out;
}
const OPEN_MS = 3 * 864e5;   // la discussion reste ouverte 3 jours après l'ouverture de la capsule
function left(id){ const k = cap(id), t = k && Date.parse(k.opened_at); return t ? t + OPEN_MS - Q.now() : OPEN_MS; }
function leftText(ms){ const h = Math.ceil(ms / 3600e3); if (h <= 1) return "moins d'une heure"; if (h < 24) return h + " h"; const d = Math.floor(h / 24), r = h % 24; return d + " j" + (r ? " " + r + " h" : ""); }
function boxHTML(id){
  const ms = left(id), open = ms > 0;
  const k = cap(id), other = ROMANE ? (k && k.author_name ? k.author_name : "l'auteur") : PRENOM;
  const c = cache.get(id), empty = !c || !c.msgs.length;
  const limit = open ? `<p class="qy-limit">Encore ${leftText(ms)} pour discuter, ensuite le fil est gardé en souvenir.</p>` : `<p class="qy-limit">Discussion fermée, gardée en souvenir.</p>`;
  const hint = !c || !open ? "" : empty ? `<p class="qy-empty">${ROMANE ? `Écris un petit mot à ${esc(other)} sur sa capsule.` : `Romane peut t'écrire ici. Tu peux aussi lui écrire en premier.`}</p>` : "";
  return `<div class="qy-box" data-qy-cap="${esc(id)}">
    <div class="qy-head">${ICO.lock}<span>Entre toi et ${esc(other)}</span></div>${limit}
    <div class="qy-list">${listHTML(id)}</div>${hint}
    ${open ? `<form class="qy-form" data-qy="form"><textarea rows="1" maxlength="1000" placeholder="${ROMANE ? "Écrire à " + esc(other) : "Répondre à " + esc(other)}" aria-label="Message"></textarea><button type="submit" aria-label="Envoyer" disabled>${ICO.send}</button></form>
    <p class="qy-err" hidden></p>` : ""}</div>`;
}
function refresh(id){
  const cc = cache.get(id);
  if (cc && !cc.msgs.length && left(id) <= 0){ document.querySelectorAll(`[data-qy-cap="${CSS.escape(id)}"]`).forEach(b => b.style.display = "none"); return; }
  document.querySelectorAll(`[data-qy-cap="${CSS.escape(id)}"]`).forEach(box => {
    const ta = box.querySelector("textarea"), keep = ta ? ta.value : "", focus = ta && document.activeElement === ta;
    const tmp = document.createElement("div"); tmp.innerHTML = boxHTML(id); const nb = tmp.firstElementChild;
    box.replaceWith(nb);
    const nt = nb.querySelector("textarea"); if (nt){ nt.value = keep; grow(nt); nb.querySelector("button").disabled = !keep.trim(); if (focus) nt.focus(); }
  });
  const c = cache.get(id); if (c && c.msgs.length) seen(id, c.msgs[c.msgs.length - 1].ts);
  dots();
}
function mount(where, id, pos){
  if (where.querySelector(`[data-qy-cap="${CSS.escape(id)}"]`)) return;
  where.insertAdjacentHTML(pos || "beforeend", boxHTML(id));
  load(id).then(() => refresh(id)).catch(() => {});
}
function grow(t){ t.style.height = "auto"; t.style.height = Math.min(120, t.scrollHeight) + "px"; }

/* =================== Où le fil apparaît =================== */
function decorate(){
  if (ROMANE){
    // sous une capsule ouverte, après la rangée de réactions
    document.querySelectorAll(".sheet [data-cap]").forEach(el => { const k = cap(el.dataset.cap); if (k && k.opened_at) mount(el, el.dataset.cap); });
  } else {
    // dans la fiche « colis » de sa propre capsule
    const sh = document.querySelector(".qp-sheet"); if (!sh) return;
    const btn = sh.querySelector('[data-qp="manage"]'); if (!btn) return;
    const id = btn.dataset.v, k = cap(id), me = Q.me() || {};
    if (!k || k.author_id !== me.id || !k.opened_at) return;
    if (!sh.querySelector("[data-qy-cap]")) btn.insertAdjacentHTML("beforebegin", boxHTML(id)), load(id, true).then(() => refresh(id)).catch(() => {});
  }
}
// pastille « nouveau message » sur les tuiles des amis
let dotsAsked = false;
function dots(){
  if (ROMANE) return;
  document.querySelectorAll(".qp-grid .qp-tile[data-v]").forEach(t => {
    const on = unread(t.dataset.v), d = t.querySelector(".qy-dot");
    if (on && !d) t.insertAdjacentHTML("beforeend", '<span class="qy-dot" aria-label="Nouveau message"></span>'); else if (!on && d) d.remove();
  });
  if (!dotsAsked && document.querySelector(".qp-grid")){
    dotsAsked = true;
    const me = Q.me() || {};
    (Q.store().caps || []).filter(c => c.author_id === me.id && c.opened_at).forEach(c => load(c.id).then(dots).catch(() => {}));
  }
}
let qd = false;
new MutationObserver(() => { if (qd) return; qd = true; requestAnimationFrame(() => { qd = false; try{ decorate(); dots(); }catch(e){} }); }).observe(document.body, { childList:true, subtree:true });

// nouvelles réponses pendant que le fil est ouvert
setInterval(() => { document.querySelectorAll("[data-qy-cap]").forEach(b => { const id = b.dataset.qyCap, n = (cache.get(id) || { msgs: [] }).msgs.length; load(id, true).then(v => { if (v.msgs.length !== n) refresh(id); }).catch(() => {}); }); }, 15000);

document.addEventListener("input", e => {
  const t = e.target; if (!t.closest || !t.closest('[data-qy="form"]')) return;
  grow(t); t.closest("form").querySelector("button").disabled = !t.value.trim();
}, true);
document.addEventListener("submit", async e => {
  const f = e.target; if (!f.matches || !f.matches('[data-qy="form"]')) return;
  e.preventDefault(); e.stopPropagation();
  const box = f.closest("[data-qy-cap]"), id = box.dataset.qyCap, ta = f.querySelector("textarea"), text = ta.value.trim().slice(0, 1000);
  if (!text) return;
  if (left(id) <= 0){ refresh(id); return; }
  ta.value = ""; refresh(id);
  try{ await send(id, text); refresh(id); }
  catch(err){
    refresh(id);
    const nb = document.querySelector(`[data-qy-cap="${CSS.escape(id)}"]`);
    if (nb){ const t2 = nb.querySelector("textarea"); t2.value = text; nb.querySelector("button").disabled = false; const er = nb.querySelector(".qy-err"); er.textContent = "Le message n'est pas parti. Vérifie ta connexion et réessaie."; er.hidden = false; }
  }
}, true);
// Entrée envoie sur ordinateur ; sur téléphone, le bouton suffit
document.addEventListener("keydown", e => {
  if (e.key !== "Enter" || e.shiftKey || matchMedia("(pointer:coarse)").matches) return;
  const t = e.target; if (!t.closest || !t.closest('[data-qy="form"]')) return;
  e.preventDefault(); t.closest("form").requestSubmit();
}, true);

decorate(); dots();

}catch(err){ /* la discussion ne doit jamais gêner l'appli */ }
})();
