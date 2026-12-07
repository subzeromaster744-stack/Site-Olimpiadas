/* Painel do organizador (link principal "/"): cria votações, mostra QR, acompanha ao vivo e expulsa. */
const RODADAS = ["1° Rodada", "2° Rodada", "3° Rodada", "Final"];
const TURNOS = ["1° Turno", "2° Turno", "3° Turno"];
const CATS = ["Segurança", "Quick Kaizen", "Standard Kaizen"];
const DEF_Q = ["Solução do problema", "Impacto nos indicadores", "Simplicidade da solução", "Retorno financeiro (se aplicável)", "Criatividade da solução", "Solução devidamente expandida (se aplicável)"];
const TOKEN_KEY = "olp_admin";
const USER_KEY = "olp_user";

const A = { token: localStorage.getItem(TOKEN_KEY), user: (() => { try { return JSON.parse(localStorage.getItem(USER_KEY)); } catch { return null; } })(), polls: new Map(), folders: [], place: {}, order: {}, sel: null, view: "poll", tab: "live", conn: "off", sock: null, loaded: false, flash: null, dupFrom: null };
const root = $("#root");
const fmt = (x) => (x ? x.toFixed(2).replace(".", ",") : "–");
const hhmm = (t) => new Date(t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const voteUrl = (id) => `${location.origin}/v/${id}`;
const activeOf = (p) => p.participants.filter((x) => x.status === "active");

async function api(path, opts = {}) {
  const r = await fetch(path, { ...opts, headers: { authorization: "Bearer " + A.token, ...(opts.body && typeof opts.body === "string" ? { "content-type": "application/json" } : {}), ...opts.headers } });
  if (r.status === 401) { logout(); throw new Error("Sessão expirada"); }
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.error || "Erro " + r.status);
  return b;
}

/* ---------- login / criar conta ---------- */
function logout() {
  localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY);
  A.token = null; A.user = null; A.sock?.close(); A.sock = null; A.loaded = false; A.polls.clear(); showLogin();
}
function showLogin(msg, mode = "in") {
  const reg = mode === "up";
  const name = h("input", { type: "text", placeholder: "Seu nome (como aparece no painel)", autocomplete: "name", maxlength: 60 });
  const user = h("input", { type: "text", placeholder: "Usuário", autocomplete: "username", autocapitalize: "none", spellcheck: false, autofocus: true });
  const pw = h("input", { type: "password", placeholder: reg ? "Senha (mínimo 6 caracteres)" : "Senha", autocomplete: reg ? "new-password" : "current-password" });
  const pw2 = h("input", { type: "password", placeholder: "Repita a senha", autocomplete: "new-password" });
  const code = h("input", { type: "text", placeholder: "Código de convite", autocomplete: "off", style: "display:none" });
  fetch("/api/auth/config").then((r) => r.json()).then((c) => { if (c.needsCode) code.style.display = ""; }).catch(() => {});
  const err = h("div", { class: "err-text" }, msg || "");
  const done = (b, fallbackName) => {
    A.token = b.token; A.user = { name: b.name || fallbackName };
    localStorage.setItem(TOKEN_KEY, b.token); localStorage.setItem(USER_KEY, JSON.stringify(A.user)); boot();
  };
  const post = async (url, body) => {
    const r = await fetch(url, { method: "POST", body: JSON.stringify(body) });
    const b = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(b.error || "Erro " + r.status);
    return b;
  };
  const go = async () => {
    err.textContent = ""; btn.disabled = true;
    try {
      const u = user.value.trim();
      if (reg) {
        if (pw.value !== pw2.value) throw new Error("As senhas não são iguais.");
        done(await post("/api/auth/register", { username: u, name: name.value, password: pw.value, code: code.value }));
      } else if (u.toLowerCase() === "admin") {
        done(await post("/api/admin/login", { password: pw.value }), "Administrador");
      } else {
        done(await post("/api/auth/login", { username: u, password: pw.value }));
      }
    } catch (e) { err.textContent = e.message || "Falha no login"; btn.disabled = false; }
  };
  const btn = h("button", { class: "btn", type: "button", style: "width:100%", onclick: go }, reg ? "Criar conta e entrar" : "Entrar");
  for (const i of [name, user, pw, pw2, code]) i.addEventListener("keydown", (e) => e.key === "Enter" && go());
  const tab = (m, label) => h("button", { type: "button", class: mode === m ? "on" : "", onclick: () => showLogin("", m) }, label);
  root.replaceChildren(h("div", { class: "card login" },
    h("div", { class: "logo" }, "🏅"), h("h1", {}, "Painel de votações"),
    h("p", { class: "small", style: "margin:0 0 14px" }, "Crie sua conta de organizador para montar formulários, gerar QR Codes e acompanhar as respostas ao vivo."),
    h("div", { class: "seg" }, tab("in", "Entrar"), tab("up", "Criar conta")),
    h("div", { class: "stack" }, ...(reg ? [name, user, pw, pw2, code] : [user, pw])),
    err, h("div", { style: "margin-top:12px" }, btn),
    h("p", { class: "small", style: "margin:16px 0 0;text-align:center" }, "Quem vai apenas votar não precisa de conta: basta escanear o QR Code."),
    h("p", { class: "small", style: "margin:10px 0 0;text-align:center" }, "Suporte: ", h("a", { href: "mailto:" + SUPPORT_EMAIL }, SUPPORT_EMAIL))));
}

/* ---------- tempo real ---------- */
const editing = (id) => A.view === "new" || (A.view === "poll" && A.tab === "config" && A.sel === id);
function connect() {
  A.sock = liveSocket(() => `/ws/admin?token=${encodeURIComponent(A.token)}`, {
    onstatus: (s) => { A.conn = s; renderBar(); },
    onmessage: (m) => {
      if (m.t === "init") {
        A.polls = new Map(m.polls.map((p) => [p.id, p])); A.loaded = true; A.folders = m.folders || []; A.place = m.placement || {}; A.order = m.order || {};
        if (!A.sel || !A.polls.has(A.sel)) A.sel = m.polls[0]?.id || null;
        if (editing(A.sel)) { renderSide(); renderBar(); } else renderAll();
      } else if (m.t === "folders") { A.folders = m.folders; A.place = m.placement; A.order = m.order || {}; renderSide();
      } else if (m.t === "poll") {
        A.polls.set(m.poll.id, m.poll);
        if (editing(m.poll.id)) { renderSide(); renderBar(); } else renderAll();
      } else if (m.t === "live") {
        const p = A.polls.get(m.poll); if (!p) return;
        p.participants = m.participants; p.results = m.results;
        if (A.detail && A.detail.poll === m.poll) refreshDetail();
        renderSide(); renderBar();
        if (A.sel === m.poll && A.view === "poll") { renderHead(); renderTabs(); if (["live", "resultados", "bloqueados"].includes(A.tab)) renderTab(); }
      } else if (m.t === "deleted") {
        A.polls.delete(m.poll); if (A.detail?.poll === m.poll) closeDetail();
        if (A.sel === m.poll) { A.sel = A.polls.keys().next().value || null; A.view = "poll"; A.tab = "live"; }
        renderAll();
      }
    },
  });
}
function boot() { A.view = "poll"; layout(); connect(); }

/* ---------- layout ---------- */
function layout() {
  root.replaceChildren(h("div", { class: "adm" }, h("div", { class: "bar", id: "bar" }),
    h("div", { class: "layout" }, h("aside", { class: "card side", id: "side" }), h("section", { class: "card main", id: "main" })), supportEl()));
  renderAll();
}
function renderAll() { renderBar(); renderSide(); renderMain(); }
function renderBar() {
  const bar = $("#bar"); if (!bar) return;
  const online = [...A.polls.values()].reduce((n, p) => n + activeOf(p).filter((x) => x.online).length, 0);
  bar.replaceChildren(h("h1", {}, h("span", {}, "🏅 "), "Painel de votações"),
    h("div", { style: "display:flex;gap:14px;align-items:center" },
      h("span", { class: "conn " + A.conn }, h("i"), A.conn === "on" ? `ao vivo · ${online} online` : "reconectando…"),
      A.user ? h("span", { class: "who" }, "👤 " + A.user.name) : null,
      h("button", { class: "btn ghost sm", type: "button", onclick: logout }, "Sair")));
}
/* ---------- pastas (árvore na lateral) ---------- */
const COLL_KEY = "olp_collapsed";
const collapsed = (() => { try { return new Set(JSON.parse(localStorage.getItem(COLL_KEY) || "[]")); } catch { return new Set(); } })();
const saveColl = () => { try { localStorage.setItem(COLL_KEY, JSON.stringify([...collapsed])); } catch {} };
const byName = (a, b) => a.name.localeCompare(b.name, "pt-BR", { numeric: true, sensitivity: "base" });
const ordOf = (id) => (A.order[id] ?? 1e9);
const byOrd = (a, b) => ordOf(a.id) - ordOf(b.id) || byName(a, b);
const kidsOf = (parent) => A.folders.filter((f) => (f.parent || null) === parent).sort(byOrd);
const folderOfPoll = (p) => (A.folders.some((f) => f.id === A.place[p.id]) ? A.place[p.id] : null);
const pollsIn = (fid) => [...A.polls.values()].filter((p) => folderOfPoll(p) === fid).sort((a, b) => ordOf(a.id) - ordOf(b.id));
const countIn = (fid) => pollsIn(fid).length + kidsOf(fid).reduce((n, f) => n + countIn(f.id), 0);
const descendants = (id) => kidsOf(id).flatMap((f) => [f.id, ...descendants(f.id)]);
let drag = null;

const foldersApi = (path, method, body) => api(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) }).catch((e) => { alert(e.message); });
const newFolder = (parent) => { const name = prompt(parent ? "Nome da subpasta:" : "Nome da pasta:"); if (name?.trim()) foldersApi("/api/folders", "POST", { name, parent }).then(() => parent && (collapsed.delete(parent), saveColl())); };
const renameFolder = (f) => { const name = prompt("Novo nome da pasta:", f.name); if (name?.trim() && name.trim() !== f.name) foldersApi(`/api/folders/${f.id}`, "PUT", { name }); };
const deleteFolder = (f) => { if (confirm(`Excluir a pasta “${f.name}”?\n\nOs formulários e subpastas dentro dela NÃO são apagados: sobem um nível.`)) foldersApi(`/api/folders/${f.id}`, "DELETE"); };
const movePoll = (pid, fid) => foldersApi("/api/placement", "PUT", { poll: pid, folder: fid }).then(() => fid && (collapsed.delete(fid), saveColl(), renderSide()));
const moveFolder = (id, parent) => foldersApi(`/api/folders/${id}`, "PUT", { parent }).then(() => parent && (collapsed.delete(parent), saveColl(), renderSide()));
const dropOn = (target) => { // target: id da pasta ou null (raiz)
  if (!drag) return; const d = drag; drag = null; $("#side")?.classList.remove("dragging"); clearMarks();
  if (d.kind === "poll") movePoll(d.id, target); else if (d.id !== target) moveFolder(d.id, target);
};
/* ordem: coloca o item `d` {kind,id} dentro de `parent` (pasta ou null), antes/depois do irmão `ref` (ou no fim) */
const clearMarks = () => document.querySelectorAll(".mk-before,.mk-after,.over").forEach((e) => e.classList.remove("mk-before", "mk-after", "over"));
async function reorder(d, parent, ref, after) {
  const sibs = (d.kind === "poll" ? pollsIn(parent) : kidsOf(parent)).map((x) => x.id).filter((id) => id !== d.id);
  let i = ref ? sibs.indexOf(ref) : sibs.length; if (i < 0) i = sibs.length; if (ref && after) i++;
  sibs.splice(i, 0, d.id);
  const cur = d.kind === "poll" ? folderOfPoll(A.polls.get(d.id)) : (A.folders.find((f) => f.id === d.id)?.parent || null);
  if (cur !== parent) {
    if (d.kind === "folder" && (d.id === parent || descendants(d.id).includes(parent))) return;
    await foldersApi(d.kind === "poll" ? "/api/placement" : `/api/folders/${d.id}`, "PUT", d.kind === "poll" ? { poll: d.id, folder: parent } : { parent });
  }
  if (parent) { collapsed.delete(parent); saveColl(); }
  await foldersApi("/api/order", "PUT", { ids: sibs });
}
const nudge = (d, parent, dir) => { // ⬆/⬇ pelo menu
  const sibs = (d.kind === "poll" ? pollsIn(parent) : kidsOf(parent)).map((x) => x.id), i = sibs.indexOf(d.id), j = i + dir;
  if (i < 0 || j < 0 || j >= sibs.length) return;
  [sibs[i], sibs[j]] = [sibs[j], sibs[i]]; foldersApi("/api/order", "PUT", { ids: sibs });
};
const half = (e) => { const r = e.currentTarget.getBoundingClientRect(); return e.clientY > r.top + r.height / 2; }; // true = metade de baixo

function closeMenu() { $("#ctxmenu")?.remove(); }
function openMenu(btn, items) {
  closeMenu();
  const r = btn.getBoundingClientRect();
  const menu = h("div", { class: "ctxmenu", id: "ctxmenu", style: `top:${Math.min(r.bottom + 4, innerHeight - 20 - items.length * 40)}px;left:${Math.max(8, Math.min(r.right - 200, innerWidth - 208))}px` },
    items.map(([label, fn, danger]) => h("button", { type: "button", class: danger ? "danger" : "", onclick: () => { closeMenu(); fn(); } }, label)));
  document.body.append(menu);
  setTimeout(() => addEventListener("click", closeMenu, { once: true }), 0);
}
function pickFolder(title, current, blocked, onPick) { // escolher a pasta de destino (também serve no celular, onde arrastar é ruim)
  const walk = (parent, depth) => kidsOf(parent).flatMap((f) => [
    h("button", { type: "button", class: "pickrow" + (current === f.id ? " cur" : ""), style: `padding-left:${12 + depth * 16}px`, disabled: blocked.has(f.id), onclick: () => { close(); onPick(f.id); } }, "📁 " + f.name),
    ...walk(f.id, depth + 1)]);
  const close = () => $("#pickmodal")?.remove();
  document.body.append(h("div", { class: "modal", id: "pickmodal", onclick: (e) => e.target.id === "pickmodal" && close() },
    h("div", { class: "card modalbox", style: "max-width:420px" },
      h("div", { class: "head2", style: "align-items:center" }, h("h2", { style: "font-size:18px" }, title), h("button", { class: "btn ghost sm", type: "button", onclick: close }, "Cancelar")),
      h("div", { class: "pickbox" },
        h("button", { type: "button", class: "pickrow" + (!current ? " cur" : ""), onclick: () => { close(); onPick(null); } }, "🏠 Fora de pastas"),
        ...walk(null, 0), A.folders.length ? null : h("p", { class: "small", style: "padding:8px 12px" }, "Você ainda não tem pastas. Crie uma em “📁 Nova pasta”.")))));
}

function renderSide() {
  const side = $("#side"); if (!side) return;
  const dots = (on) => h("span", { class: "dot " + (on ? "on" : "") });
  const pollItem = (p, depth) => {
    const on = activeOf(p).filter((x) => x.online).length;
    const kebab = h("button", { type: "button", class: "kebab", title: "Mais opções", "aria-label": "Mais opções", onclick: (e) => { e.stopPropagation(); openMenu(kebab, [["⬆ Subir", () => nudge({ kind: "poll", id: p.id }, folderOfPoll(p), -1)], ["⬇ Descer", () => nudge({ kind: "poll", id: p.id }, folderOfPoll(p), 1)], ["📂 Mover para…", () => pickFolder("Mover formulário para…", folderOfPoll(p), new Set(), (fid) => movePoll(p.id, fid))]]); } }, "⋮");
    return h("li", { class: "pit" + (depth ? " nest" : ""), draggable: "true", style: depth ? `margin-left:${depth * 14}px` : "",
      ondragstart: (e) => { drag = { kind: "poll", id: p.id }; e.dataTransfer.setData("text/plain", p.id); e.dataTransfer.effectAllowed = "move"; side.classList.add("dragging"); },
      ondragend: () => { drag = null; side.classList.remove("dragging"); },
      ondragover: (e) => { if (!drag) return; e.preventDefault(); e.stopPropagation(); if (drag.kind === "poll" && drag.id !== p.id) { clearMarks(); e.currentTarget.classList.add(half(e) ? "mk-after" : "mk-before"); } },
      ondragleave: (e) => e.currentTarget.classList.remove("mk-before", "mk-after"),
      ondrop: (e) => { e.preventDefault(); e.stopPropagation(); const af = half(e); if (drag?.kind === "poll" && drag.id !== p.id) { const d = drag; drag = null; side.classList.remove("dragging"); clearMarks(); reorder(d, folderOfPoll(p), p.id, af); } else dropOn(folderOfPoll(p)); } },
      h("button", { type: "button", class: p.id === A.sel && A.view === "poll" ? "on" : "", onclick: () => { A.sel = p.id; A.view = "poll"; renderAll(); } },
        h("span", { class: "t" }, p.title),
        h("span", { class: "m" }, dots(on), `${on} online · ${activeOf(p).length} participantes`, p.status === "closed" ? h("span", { class: "chip closed" }, "encerrada") : null)), kebab);
  };
  const zone = (e) => { const r = e.currentTarget.getBoundingClientRect(), y = (e.clientY - r.top) / r.height; return y < 0.28 ? "before" : y > 0.72 ? "after" : null; };
  const folderItems = (f, depth) => {
    const open = !collapsed.has(f.id);
    const kebab = h("button", { type: "button", class: "kebab", title: "Opções da pasta", "aria-label": "Opções da pasta", onclick: (e) => { e.stopPropagation(); openMenu(kebab, [
      ["⬆ Subir", () => nudge({ kind: "folder", id: f.id }, f.parent || null, -1)], ["⬇ Descer", () => nudge({ kind: "folder", id: f.id }, f.parent || null, 1)],
      ["✎ Renomear", () => renameFolder(f)], ["📁 Nova subpasta", () => newFolder(f.id)],
      ["📂 Mover para…", () => pickFolder("Mover pasta para…", f.parent || null, new Set([f.id, ...descendants(f.id)]), (pid) => moveFolder(f.id, pid))],
      ["🗑 Excluir pasta", () => deleteFolder(f), true]]); } }, "⋮");
    const row = h("li", { class: "frow" + (depth ? " nest" : ""), draggable: "true", style: depth ? `margin-left:${depth * 14}px` : "",
      onclick: () => { open ? collapsed.add(f.id) : collapsed.delete(f.id); saveColl(); renderSide(); },
      ondragstart: (e) => { drag = { kind: "folder", id: f.id }; e.dataTransfer.setData("text/plain", f.id); e.dataTransfer.effectAllowed = "move"; side.classList.add("dragging"); },
      ondragend: () => { drag = null; side.classList.remove("dragging"); },
      ondragover: (e) => { if (!drag || (drag.kind === "folder" && (drag.id === f.id || descendants(drag.id).includes(f.id)))) return; e.preventDefault(); e.stopPropagation(); clearMarks(); const z = zone(e); if (drag.kind === "folder" && z) row.classList.add("mk-" + z); else row.classList.add("over"); },
      ondragleave: () => row.classList.remove("over", "mk-before", "mk-after"),
      ondrop: (e) => { e.preventDefault(); e.stopPropagation(); const z = zone(e); clearMarks(); if (drag?.kind === "folder" && z) { const d = drag; drag = null; side.classList.remove("dragging"); reorder(d, f.parent || null, f.id, z === "after"); } else dropOn(f.id); } },
      h("span", { class: "caret" }, open ? "▾" : "▸"), h("span", { class: "ficon" }, open ? "📂" : "📁"), h("span", { class: "fname" }, f.name), h("span", { class: "fcount" }, String(countIn(f.id))), kebab);
    return [row, ...(open ? [...kidsOf(f.id).flatMap((c) => folderItems(c, depth + 1)), ...pollsIn(f.id).map((p) => pollItem(p, depth + 1))] : [])];
  };
  const ul = h("ul", { class: "plist",
    ondragover: (e) => { if (drag) e.preventDefault(); }, ondrop: (e) => { e.preventDefault(); dropOn(null); } },
    kidsOf(null).flatMap((f) => folderItems(f, 0)), pollsIn(null).map((p) => pollItem(p, 0)));
  side.replaceChildren(...[
    h("button", { class: "btn", type: "button", style: "width:100%", onclick: () => { A.view = "new"; A.dupFrom = null; renderAll(); } }, "＋ Criar formulário"),
    // durante o arraste, este cabeçalho vira a área "tirar da pasta" (mesma altura: nada pula de lugar)
    h("div", { class: "sidehead", ondragover: (e) => { if (drag) { e.preventDefault(); e.currentTarget.classList.add("over"); } }, ondragleave: (e) => e.currentTarget.classList.remove("over"),
      ondrop: (e) => { e.preventDefault(); e.currentTarget.classList.remove("over"); dropOn(null); } },
      h("h3", {}, "Seus formulários"), h("button", { class: "btn ghost sm", type: "button", onclick: () => newFolder(null) }, "📁 Nova pasta"), h("span", { class: "rootmsg" }, "⬆ Solte aqui para tirar da pasta")),
    A.loaded ? (A.polls.size || A.folders.length ? ul : h("p", { class: "small" }, "Você ainda não criou nenhum.")) : h("p", { class: "small" }, "Carregando…"),
    A.loaded && A.polls.size > 1 && !A.folders.length ? h("p", { class: "small hintfold" }, "Dica: crie pastas e arraste os formulários para organizar (ou use ⋮ → Mover para…).") : null].filter(Boolean));
}
function renderMain() {
  const main = $("#main"); if (!main) return;
  if (A.view === "new") { main.replaceChildren(formView(null, { from: A.dupFrom })); return; }
  const p = A.polls.get(A.sel);
  if (!p) {
    main.replaceChildren(!A.loaded ? h("div", { class: "empty" }, "Carregando…") : welcome());
    return;
  }
  main.replaceChildren(h("div", { id: "head" }), h("div", { class: "tabs", id: "tabs" }), h("div", { id: "tab" }));
  renderHead(); renderTabs(); renderTab();
}
function welcome() {
  const step = (n, t, d) => h("div", { class: "wstep" }, h("div", { class: "wn" }, n), h("div", {}, h("b", {}, t), h("div", { class: "small" }, d)));
  return h("div", { class: "welcome" }, h("div", { class: "logo" }, "🏅"), h("h2", {}, "Bem-vindo! Vamos criar o primeiro formulário"),
    h("p", { class: "small", style: "max-width:520px;margin:0 auto 22px" }, "É rápido: você monta o formulário, mostra o QR Code e acompanha tudo em tempo real."),
    h("div", { class: "wsteps" }, step("1", "Crie o formulário", "Título (rodada, categoria e turno são opcionais), seções com imagem e perguntas."),
      step("2", "Mostre o QR Code", "Quem escanear informa o nome e já pode votar."),
      step("3", "Acompanhe ao vivo", "Veja quem entrou, os resultados e expulse quem não for convidado.")),
    h("button", { class: "btn", type: "button", style: "margin-top:24px;font-size:17px;padding:14px 30px", onclick: () => { A.view = "new"; renderAll(); } }, "＋ Criar formulário"));
}
function renderHead() {
  const head = $("#head"); const p = A.polls.get(A.sel); if (!head || !p) return;
  const act = activeOf(p), online = act.filter((x) => x.online).length;
  const closed = p.status === "closed";
  head.replaceChildren(
    h("div", { class: "head2" }, h("div", {}, h("h2", {}, p.title), h("span", { class: "chip " + (closed ? "closed" : "") }, closed ? "Encerrada – não aceita novos votos" : "Aberta para votação")),
      h("button", { class: "btn ghost sm", type: "button", onclick: () => api(`/api/polls/${p.id}`, { method: "PUT", body: JSON.stringify({ status: closed ? "open" : "closed" }) }).catch((e) => alert(e.message)) }, closed ? "Reabrir" : "Encerrar votação")),
    h("div", { class: "kpis" },
      kpi(online, "online agora", "on"), kpi(act.length, "participantes"), kpi(p.results.respondents, "já votaram")));
}
const kpi = (n, l, cls) => h("div", { class: "kpi " + (cls || "") }, h("b", {}, String(n)), h("span", {}, l));
function renderTabs() {
  const t = $("#tabs"); if (!t) return;
  const p = A.polls.get(A.sel), nk = p ? p.participants.filter((x) => x.status === "kicked").length : 0;
  const tabs = [["live", "👥 Ao vivo"], ["resultados", "📊 Resultados"], ["bloqueados", "🚫 Bloqueados" + (nk ? ` (${nk})` : "")], ["qr", "🔳 QR Code"], ["config", "⚙️ Configurar"]];
  t.replaceChildren(...tabs.map(([k, l]) => h("button", { type: "button", class: A.tab === k ? "on" : "", onclick: () => { A.tab = k; renderTabs(); renderTab(); } }, l)));
}
function renderTab() {
  const el = $("#tab"); const p = A.polls.get(A.sel); if (!el || !p) return;
  el.replaceChildren(A.tab === "live" ? tabLive(p) : A.tab === "resultados" ? tabResults(p) : A.tab === "bloqueados" ? tabBlocked(p) : A.tab === "qr" ? tabQR(p) : configTab(p));
}

/* ---------- ao vivo (participantes) ---------- */
function tabLive(p) {
  const active = activeOf(p).sort((a, b) => b.online - a.online || a.name.localeCompare(b.name, "pt-BR"));
  const kicked = p.participants.filter((x) => x.status === "kicked");
  const w = h("div", {});
  if (!active.length) {
    w.append(h("div", { class: "empty" }, h("div", { style: "font-size:42px" }, "📲"), h("b", {}, "Ninguém entrou ainda"), h("div", { class: "small", style: "margin:6px 0 14px" }, "Mostre o QR Code para os participantes. Quem entrar aparece aqui na hora."),
      h("button", { class: "btn", type: "button", onclick: () => { A.tab = "qr"; renderTabs(); renderTab(); } }, "Ver QR Code")));
  } else {
    w.append(h("p", { class: "small", style: "margin:0 0 10px" }, "Não reconhece alguém? ", h("b", {}, "Expulsar"), " desconecta a pessoa e bloqueia o acesso. ", h("b", {}, "Anular respostas"), " mantém a pessoa, mas as notas dela deixam de contar (dá para restaurar)."));
    const tb = h("tbody", {});
    for (const x of active) {
      tb.append(h("tr", { class: x.annulled ? "annulled" : "" },
        h("td", {}, h("span", { class: "dot " + (x.online ? "on" : "") }), " ", x.online ? "Online" : "Offline"),
        h("td", {}, nameLink(p, x), x.annulled ? h("span", { class: "chip closed", style: "margin-left:8px" }, "respostas anuladas") : null), h("td", {}, hhmm(x.joined_at)),
        h("td", { style: "min-width:140px" }, h("div", { class: "pbar" }, h("i", { style: `width:${Math.round((x.answered / x.total) * 100)}%` })), h("span", { class: "small" }, `${x.answered}/${x.total} respostas`)),
        h("td", { class: "c acts" },
          h("button", { class: "btn ghost sm", type: "button", onclick: () => showAnswers(p, x) }, "Ver respostas"),
          x.annulled
            ? h("button", { class: "btn ghost sm", type: "button", onclick: () => act(p, x, "restore") }, "Restaurar respostas")
            : h("button", { class: "btn ghost sm", type: "button", onclick: () => annul(p, x) }, "Anular respostas"),
          h("button", { class: "btn danger sm", type: "button", onclick: () => kick(p, x) }, "Expulsar"))));
    }
    w.append(h("div", { style: "overflow-x:auto" }, h("table", { class: "t" }, h("thead", {}, h("tr", {}, ["Situação", "Nome", "Entrou às", "Progresso", ""].map((c) => h("th", {}, c)))), tb)));
  }
  if (kicked.length) w.append(h("p", { class: "small", style: "margin:18px 0 0" }, `🚫 ${kicked.length} pessoa(s) bloqueada(s). `,
    h("a", { href: "#", onclick: (e) => { e.preventDefault(); A.tab = "bloqueados"; renderTabs(); renderTab(); } }, "Ver lista de bloqueados")));
  return w;
}
/* ---------- respostas de uma pessoa ---------- */
const nameLink = (p, x) => h("a", { href: "#", class: "plink", title: "Ver as respostas desta pessoa", onclick: (e) => { e.preventDefault(); showAnswers(p, x); } }, x.name);
function showAnswers(p, x) { A.detail = { poll: p.id, pid: x.id }; refreshDetail(true); }
function closeDetail() { A.detail = null; $("#modal")?.remove(); }
async function refreshDetail(first) {
  const d = A.detail; if (!d) return;
  const p = A.polls.get(d.poll); if (!p) return closeDetail();
  let r;
  try { r = await api(`/api/polls/${d.poll}/participants/${d.pid}/answers`); } catch (e) { if (first) alert(e.message); return closeDetail(); }
  if (A.detail !== d) return;
  const val = (i, j) => r.votes[`${i}_${j}`] || 0;
  const tot = p.sections.map((_, i) => p.questions.reduce((t, _q, j) => t + val(i, j), 0));
  const all = tot.reduce((a, b) => a + b, 0), answered = Object.keys(r.votes).length, totalQ = p.sections.length * p.questions.length;
  const head = h("tr", {}, h("th", {}, "Pergunta"), p.sections.map((s, i) => h("th", { class: "c" }, s.title || `Seção ${i + 1}`,
    s.competitor ? h("div", { class: "comp" }, s.competitor) : null, h("div", { class: "sentflag " + (r.sent.includes(i) ? "yes" : "") }, r.sent.includes(i) ? "✓ enviada" : "não enviada"))));
  const body = h("tbody", {}, p.questions.map((q, j) => h("tr", {}, h("td", {}, q), p.sections.map((_, i) => h("td", { class: "c" }, showVal(p, val(i, j)))))));
  const foot = labelsOf(p) ? null : h("tr", {}, h("td", {}, h("b", {}, "Soma da seção")), tot.map((t) => h("td", { class: "c" }, h("b", {}, t || "–"))));
  const chipsRow = h("div", { style: "margin:6px 0 12px;display:flex;gap:8px;flex-wrap:wrap;align-items:center" },
    r.status === "kicked" ? h("span", { class: "chip closed" }, "bloqueado") : null,
    r.annulled ? h("span", { class: "chip closed" }, "respostas anuladas — não contam nos resultados") : null,
    h("span", { class: "small" }, `${answered}/${totalQ} respostas · entrou às ${hhmm(r.joined_at)}`, labelsOf(p) ? "" : " · soma total: ", labelsOf(p) ? null : h("b", {}, String(all))));
  $("#modal")?.remove();
  const modal = h("div", { class: "modal", id: "modal", onclick: (e) => e.target.id === "modal" && closeDetail() },
    h("div", { class: "card modalbox" },
      h("div", { class: "head2", style: "align-items:center" }, h("h2", {}, r.name), h("button", { class: "btn ghost sm", type: "button", onclick: closeDetail }, "Fechar")),
      chipsRow,
      h("div", { style: "overflow-x:auto" }, h("table", { class: "t" }, h("thead", {}, head), body, foot ? h("tfoot", {}, foot) : null)),
      h("p", { class: "small", style: "margin-top:10px" }, "Atualiza sozinho enquanto a pessoa responde.")));
  document.body.append(modal);
}
document.addEventListener("keydown", (e) => e.key === "Escape" && A.detail && closeDetail());

/* ---------- bloqueados ---------- */
function tabBlocked(p) {
  const kicked = p.participants.filter((x) => x.status === "kicked");
  if (!kicked.length) return h("div", { class: "empty" }, h("div", { style: "font-size:42px" }, "✅"), h("b", {}, "Ninguém bloqueado"),
    h("div", { class: "small", style: "margin-top:6px" }, "Quando você expulsar alguém na aba Ao vivo, o nome aparece aqui e fica impedido de votar neste formulário."));
  return h("div", {},
    h("div", { class: "head2", style: "margin:0 0 8px;align-items:center" },
      h("p", { class: "small", style: "margin:0" }, `${kicked.length} nome(s) bloqueado(s) neste formulário. Readmitir libera a pessoa; apagar remove o nome e as respostas dela de vez.`),
      h("button", { class: "btn danger sm", type: "button", onclick: () => deleteKicked(p, kicked) }, "🗑 Apagar todos")),
    h("div", { style: "overflow-x:auto" }, h("table", { class: "t" },
      h("thead", {}, h("tr", {}, ["Nome", "Entrou às", "Respostas dadas", ""].map((c) => h("th", {}, c)))),
      h("tbody", {}, kicked.map((x) => h("tr", {}, h("td", {}, nameLink(p, x)), h("td", {}, hhmm(x.joined_at)), h("td", {}, `${x.answered}/${x.total}`),
        h("td", { class: "c acts" },
          h("button", { class: "btn ghost sm", type: "button", onclick: () => act(p, x, "unkick") }, "Readmitir"),
          h("button", { class: "btn danger sm", type: "button", onclick: () => removeOne(p, x) }, "🗑 Apagar"))))))));
}
const act = (p, x, action) => api(`/api/polls/${p.id}/participants/${x.id}/${action}`, { method: "POST" }).catch((e) => alert(e.message));
function annul(p, x) {
  if (!confirm(`Anular as respostas de “${x.name}”?\n\nAs notas ficam guardadas, mas deixam de contar nos resultados (inclusive as próximas). Você pode restaurar depois.`)) return;
  act(p, x, "annul");
}
function removeOne(p, x) {
  if (!confirm(`Apagar “${x.name}” da lista de expulsos?\n\nO nome deixa de ser bloqueado e as respostas dessa pessoa são apagadas de vez.`)) return;
  api(`/api/polls/${p.id}/participants/${x.id}`, { method: "DELETE" }).catch((e) => alert(e.message));
}
function deleteKicked(p, list) {
  if (!confirm(`Apagar todos os ${list.length} nomes da lista de expulsos?\n\nOs nomes deixam de ser bloqueados e as respostas dessas pessoas são apagadas de vez.`)) return;
  api(`/api/polls/${p.id}/kicked`, { method: "DELETE" }).catch((e) => alert(e.message));
}
function kick(p, x) {
  if (!confirm(`Expulsar “${x.name}” desta votação?\n\nOs votos dessa pessoa deixam de contar e o nome fica bloqueado.`)) return;
  api(`/api/polls/${p.id}/participants/${x.id}/kick`, { method: "POST" }).catch((e) => alert(e.message));
}

/* ---------- tipo de voto ---------- */
const VT = { stars: "⭐ Estrelas (1 a 5)", yesno: "👍 Sim ou Não", tf: "✅ Verdadeiro ou Falso", options: "🔘 Escolher uma opção" };
const labelsOf = (p) => p.vtype === "yesno" ? ["Sim", "Não"] : p.vtype === "tf" ? ["Verdadeiro", "Falso"] : p.vtype === "options" ? (p.vopts || []) : null;
const showVal = (p, v) => { const l = labelsOf(p); return !v ? "–" : l ? (l[v - 1] ?? String(v)) : `★ ${v}`; };

/* ---------- resultados ---------- */
function tabResults(p) {
  if (labelsOf(p)) return tabResultsChoice(p);
  const sum = (i, j) => { const c = p.results.cells[`${i}_${j}`]; return c ? Math.round(c.avg * c.n) : 0; };
  const totals = p.sections.map((_, i) => p.questions.reduce((t, _q, j) => t + sum(i, j), 0));
  const max = Math.max(0, ...totals), winners = max > 0 ? totals.map((t, i) => (t === max ? i : -1)).filter((i) => i >= 0) : [];
  const head = h("tr", {}, h("th", {}, "Pergunta"), p.sections.map((s, i) => h("th", { class: "c" + (winners.includes(i) ? " win" : "") },
    winners.includes(i) ? "🏆 " : "", s.title || `Seção ${i + 1}`, s.competitor ? h("div", { class: "comp" }, s.competitor) : null)));
  const body = h("tbody", {}, p.questions.map((q, j) => h("tr", {}, h("td", {}, q), p.sections.map((_, i) => h("td", { class: "c" + (winners.includes(i) ? " win" : "") }, sum(i, j) ? String(sum(i, j)) : "–")))));
  const foot = h("tr", {}, h("td", {}, h("b", {}, "Total do projeto (soma de todas as notas)")), totals.map((t, i) => h("td", { class: "c" + (winners.includes(i) ? " win" : "") }, h("b", {}, t ? String(t) : "–"))));
  const label = (i) => `${p.sections[i].title || "Seção " + (i + 1)}${p.sections[i].competitor ? " — " + p.sections[i].competitor : ""}`;
  const banner = winners.length
    ? h("div", { class: "winner" }, h("div", { class: "trophy" }, "🏆"), h("div", {},
        h("small", {}, winners.length > 1 ? `Empate em 1º lugar · ${max} pontos` : `Vencedor · ${max} pontos`),
        ...winners.map((i) => h("div", { class: "wname" }, p.sections[i].competitor || h("span", { class: "dim" }, "(sem competidor informado)"),
          h("span", { class: "wproj" }, " · " + (p.sections[i].title || "Seção " + (i + 1)))))))
    : h("div", { class: "winner none" }, "O vencedor aparece aqui assim que chegarem as primeiras notas.");
  return h("div", {},
    banner,
    h("div", { class: "head2" }, h("p", { class: "small", style: "margin:0" }, `${p.results.respondents} participante(s) com notas · atualiza sozinho · cada célula é a soma das notas (1 a 5) · votos de expulsos e de respostas anuladas não contam.`),
      h("button", { class: "btn ghost sm", type: "button", onclick: () => exportCsv(p) }, "⬇ Baixar CSV")),
    h("div", { style: "overflow-x:auto" }, h("table", { class: "t" }, h("thead", {}, head), body, h("tfoot", {}, foot))),
    p.sections.some((s) => !s.competitor) ? h("p", { class: "small", style: "margin-top:12px" }, "Dica: informe o nome do competidor de cada seção em Configurar para ele aparecer aqui.") : null);
}
function tabResultsChoice(p) { // votos que não são notas: quantas pessoas escolheram cada resposta + qual foi a mais votada
  const lab = labelsOf(p), cnt = (i, j, k) => p.results.dist?.[`${i}_${j}`]?.[k + 1] || 0;
  const head = h("tr", {}, h("th", {}, "Pergunta"), p.sections.map((s, i) => h("th", { class: "c" }, s.title || `Seção ${i + 1}`, s.competitor ? h("div", { class: "comp" }, s.competitor) : null)), p.sections.length > 1 ? h("th", { class: "c" }, "Geral (todas as seções)") : null);
  const cellOf = (counts) => { // counts: votos por resposta; destaca a(s) mais votada(s)
    const tot = counts.reduce((a, b) => a + b, 0), top = Math.max(...counts);
    if (!tot) return h("td", { class: "c" }, "–");
    const winners = lab.filter((_, k) => counts[k] === top);
    return h("td", { class: "c" },
      h("div", { class: "topwin" }, "🏆 ", winners.join(" / "), winners.length > 1 ? h("span", { class: "dim" }, " (empate)") : null),
      lab.map((l, k) => h("div", { class: "distline" + (counts[k] === top ? " top" : "") }, h("b", {}, String(counts[k])), ` ${l}`, h("span", { class: "dim" }, ` · ${Math.round((counts[k] / tot) * 100)}%`))));
  };
  const body = h("tbody", {}, p.questions.map((q, j) => h("tr", {}, h("td", {}, q),
    p.sections.map((_, i) => cellOf(lab.map((_l, k) => cnt(i, j, k)))),
    p.sections.length > 1 ? cellOf(lab.map((_l, k) => p.sections.reduce((t, _s, i) => t + cnt(i, j, k), 0))) : null)));
  return h("div", {},
    h("div", { class: "head2" }, h("p", { class: "small", style: "margin:0" }, `${p.results.respondents} participante(s) · atualiza sozinho · 🏆 = resposta mais votada em cada pergunta (sem soma de pontos neste tipo de voto) · votos de expulsos e de respostas anuladas não contam.`),
      h("button", { class: "btn ghost sm", type: "button", onclick: () => exportCsv(p) }, "⬇ Baixar CSV")),
    h("div", { style: "overflow-x:auto" }, h("table", { class: "t" }, h("thead", {}, head), body)));
}
async function exportCsv(p) {
  try {
    const r = await fetch(`/api/polls/${p.id}/export.csv`, { headers: { authorization: "Bearer " + A.token } });
    if (!r.ok) throw new Error("Falha ao exportar");
    const a = h("a", { href: URL.createObjectURL(await r.blob()), download: `votos-${p.id}.csv` }); document.body.append(a); a.click(); a.remove();
  } catch (e) { alert(e.message); }
}

/* ---------- QR code ---------- */
function drawQR(canvas, p) {
  const url = voteUrl(p.id);
  const qr = qrcode(0, "M"); qr.addData(url); qr.make();
  const n = qr.getModuleCount(), W = 720, pad = 48, qs = W - pad * 2, cell = Math.floor(qs / n), size = cell * n, off = Math.round((W - size) / 2);
  const ctx = canvas.getContext("2d");
  const lines = []; const words = p.title.split(" "); let cur = "";
  ctx.font = "700 40px 'Segoe UI',Arial,sans-serif";
  for (const wd of words) { if (ctx.measureText((cur + " " + wd).trim()).width > W - 80) { lines.push(cur); cur = wd; } else cur = (cur + " " + wd).trim(); }
  if (cur) lines.push(cur);
  const top = 40 + lines.length * 48 + 20, H = top + size + 110;
  canvas.width = W; canvas.height = H;
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#0f4c75"; ctx.textAlign = "center"; ctx.font = "700 40px 'Segoe UI',Arial,sans-serif";
  lines.forEach((l, i) => ctx.fillText(l, W / 2, 62 + i * 48));
  ctx.fillStyle = "#000";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect(off + c * cell, top + r * cell, cell, cell);
  ctx.fillStyle = "#1f3d57"; ctx.font = "600 26px 'Segoe UI',Arial,sans-serif"; ctx.fillText("Aponte a câmera para votar", W / 2, top + size + 44);
  ctx.fillStyle = "#5d6b78"; ctx.font = "20px 'Segoe UI',Arial,sans-serif"; ctx.fillText(url, W / 2, top + size + 80);
}
function tabQR(p) {
  const canvas = h("canvas", { style: "width:min(100%,420px)" });
  drawQR(canvas, p);
  const url = voteUrl(p.id), inp = h("input", { type: "text", readonly: true, value: url });
  inp.addEventListener("focus", () => inp.select());
  const copy = h("button", { class: "btn ghost sm", type: "button", onclick: async () => { try { await navigator.clipboard.writeText(url); } catch { inp.select(); document.execCommand("copy"); } copy.textContent = "Copiado ✓"; setTimeout(() => (copy.textContent = "Copiar"), 1500); } }, "Copiar");
  const flash = A.flash === "created" ? h("div", { class: "success" }, "✅ Formulário criado! Mostre este QR Code para os participantes (ou envie o link).") : null;
  A.flash = null;
  return h("div", {}, flash, h("div", { class: "qrwrap" }, canvas, h("div", { class: "qrside" },
    h("h3", { style: "margin:0 0 4px;color:var(--title)" }, "Link para votar"),
    h("div", { class: "linkbox" }, inp, copy),
    h("div", { class: "actions", style: "margin-top:0" },
      h("button", { class: "btn", type: "button", onclick: () => canvas.toBlob((b) => { const a = h("a", { href: URL.createObjectURL(b), download: `qr-${p.id}.png` }); document.body.append(a); a.click(); a.remove(); }) }, "⬇ Baixar PNG"),
      h("button", { class: "btn ghost", type: "button", onclick: () => window.print() }, "🖨 Imprimir")),
    h("ul", { class: "tips" }, h("li", {}, "Quem escanear só consegue responder este formulário."), h("li", {}, "Antes de começar, a pessoa precisa digitar o nome."), h("li", {}, "Você vê quem entrou na aba “Ao vivo” e pode expulsar.")),
    p.status === "closed" ? h("div", { class: "notice" }, "Esta votação está encerrada: ninguém novo consegue entrar.") : null)));
}

/* ---------- formulário: criar (em passos) / configurar ---------- */
function resizeImage(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), im = new Image();
    im.onload = async () => {
      let maxW = 1600, q = 0.85;
      for (let t = 0; t < 14; t++) {
        const sc = Math.min(1, maxW / im.width), c = document.createElement("canvas");
        c.width = Math.round(im.width * sc); c.height = Math.round(im.height * sc);
        const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height);
        const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", q));
        if (blob.size < 1_500_000) { URL.revokeObjectURL(url); return res(blob); }
        if (q > 0.55) q -= 0.1; else maxW = Math.round(maxW * 0.8);
      }
      rej(new Error("Imagem muito grande"));
    };
    im.onerror = () => rej(new Error("Arquivo de imagem inválido"));
    im.src = url;
  });
}

function chips(items, get, set, after) {
  const box = h("div", { class: "chips", role: "radiogroup" });
  const draw = () => box.replaceChildren(...items.map((i) => h("button", { type: "button", role: "radio", "aria-checked": String(get() === i), class: "chipbtn" + (get() === i ? " on" : ""), onclick: () => { set(i); draw(); after?.(); } }, i)));
  draw(); box.redraw = draw; return box;
}
const fmtSize = (n) => (!n ? "" : n >= 1048576 ? (n / 1048576).toFixed(1).replace(".", ",") + " MB" : Math.max(1, Math.round(n / 1024)) + " KB");

/* PDF → imagem da 1ª página (pdf.js carregado só quando preciso) */
let pdfjsReady;
function loadPdfjs() {
  return (pdfjsReady ||= new Promise((res, rej) => {
    const s = document.createElement("script"); s.src = "/vendor/pdf.min.js";
    s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = "/vendor/pdf.worker.min.js"; res(window.pdfjsLib); };
    s.onerror = () => { pdfjsReady = null; rej(new Error("Não foi possível carregar o leitor de PDF.")); };
    document.head.append(s);
  }));
}
async function pdfToImage(file) {
  const lib = await loadPdfjs();
  let doc;
  try { doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise; }
  catch { throw new Error("Não foi possível ler este PDF (protegido por senha ou corrompido)."); }
  const page = await doc.getPage(1), base = page.getViewport({ scale: 1 });
  let width = 1600, q = 0.85;
  for (let t = 0; t < 12; t++) {
    const vp = page.getViewport({ scale: Math.min(4, width / base.width) });
    const c = document.createElement("canvas"); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: x, viewport: vp }).promise;
    const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", q));
    if (blob.size < 1_500_000) return { blob, pages: doc.numPages };
    if (q > 0.55) q -= 0.1; else width = Math.round(width * 0.8);
  }
  throw new Error("Não foi possível gerar a prévia do PDF.");
}
const configTab = (p) => formView(p);

function formView(p, opts = {}) {
  const edit = !!p, base = p || opts.from || null, dup = !edit && !!opts.from;
  const v = { rodada: base?.rodada ?? "", categoria: base?.categoria ?? "", turno: base?.turno ?? "", title: edit ? p.title : "", bannerBig: base?.banner?.big ?? "10", bannerSub: base?.banner?.sub ?? "Anos · Olimpíadas" };
  const bn = { img: base?.banner?.img || null, file: null, removed: false };
  v.theme = { preset: base?.theme?.preset || "azul", accent: base?.theme?.accent || "#d4a017", bg: base?.theme?.bg || "#101010", dark: base?.theme?.dark ?? true };
  const mkDraft = (s) => ({ title: s?.title || "", competitor: s?.competitor || "", img: s?.img || null, file: null, removed: false, pdf: null, pdfUrl: s?.pdf || null, pdfName: s?.pdfName || null, pdfSize: s?.pdfSize || null, pdfPages: null, pdfRemoved: false });
  const drafts = (base?.sections || Array.from({ length: 4 }, () => null)).map(mkDraft);
  const vt = { type: base?.vtype || "stars", opts: (base?.vopts || ["Ruim", "Regular", "Bom", "Ótimo"]).join("\n") };
  const vsel = h("select", { id: "vtype" }, Object.entries(VT).map(([k, l]) => h("option", { value: k, selected: k === vt.type }, l)));
  const vopts = h("textarea", { rows: "5", placeholder: "Uma opção por linha (de 2 a 8)" }); vopts.value = vt.opts;
  const voptsBox = h("div", { class: "voptsbox" }, h("p", { class: "hint", style: "margin:10px 0 4px" }, "Opções de resposta (uma por linha, de 2 a 8):"), vopts);
  const syncVt = () => { vt.type = vsel.value; voptsBox.classList.toggle("hidden", vt.type !== "options"); };
  vsel.addEventListener("change", syncVt); vopts.addEventListener("input", () => (vt.opts = vopts.value));
  const qs = h("textarea", { rows: "8", placeholder: "Uma pergunta por linha" }); qs.value = (base?.questions || DEF_Q).join("\n");

  /* bloco 1: dados */
  const preview = h("div", { class: "previewline" });
  const upd = () => { const t = [v.rodada, v.categoria, v.turno].filter(Boolean).join(" · "); preview.replaceChildren(h("small", {}, "Como vai aparecer para o participante"), h("b", {}, v.title.trim() || t || "Votação")); };
  const cat = h("input", { type: "text", maxlength: "40", value: v.categoria, placeholder: "Opcional — ex.: Segurança" });
  cat.addEventListener("input", () => { v.categoria = cat.value; catChips.redraw?.(); upd(); });
  const catChips = chips(CATS, () => v.categoria, (c) => { v.categoria = c; cat.value = c; }, upd);
  const title = h("input", { type: "text", maxlength: "120", value: v.title, placeholder: "Ex.: Votação do projeto X (vazio = usa rodada/categoria/turno)" });
  title.addEventListener("input", () => { v.title = title.value; upd(); });
  const turnoChips = chips([...TURNOS, "Sem turno"], () => (v.turno === "" ? "Sem turno" : v.turno), (t) => (v.turno = t === "Sem turno" ? "" : t), upd);
  /* banner (topo da página de votação) */
  const bpv = h("div", { class: "bannerpv" });
  const drawBanner = () => {
    const src = bn.file ? URL.createObjectURL(bn.file) : bn.removed ? null : bn.img;
    bpv.replaceChildren(bannerEl({ big: v.bannerBig, sub: v.bannerSub, img: src }));
    applyTheme(bpv, v.theme); drawMock();
  };
  /* estilo do formulário (cores) */
  const tpv = h("div", { class: "themepv" });
  const drawMock = () => {
    const stars = h("div", { class: "stars", style: "padding:8px 0 0;max-width:230px" }, [1, 2, 3, 4, 5].map((n) => { const b = h("button", { type: "button", class: n <= 3 ? "on" : "", tabindex: "-1" }); b.innerHTML = STAR; return b; }));
    tpv.replaceChildren(h("div", { class: "card mock" }, h("b", { class: "mt" }, "Solução do problema"), stars, h("div", { style: "margin-top:12px" }, h("button", { class: "btn sm", type: "button", tabindex: "-1" }, "Continuar"))));
    applyTheme(tpv, v.theme);
  };
  const THEME_KEYS = Object.keys(THEMES), THEME_LABELS = Object.fromEntries(THEME_KEYS.map((k) => [k, THEMES[k].label]));
  const themeChips = chips(THEME_KEYS.map((k) => THEME_LABELS[k]), () => THEME_LABELS[v.theme.preset], (l) => { v.theme.preset = THEME_KEYS.find((k) => THEME_LABELS[k] === l); drawCustom(); drawBanner(); });
  const custom = h("div", { class: "customtheme" });
  const drawCustom = () => {
    custom.classList.toggle("hidden", v.theme.preset !== "custom");
    const col = (label, key) => { const i = h("input", { type: "color", value: v.theme[key] }); i.addEventListener("input", () => { v.theme[key] = i.value; drawBanner(); }); return h("label", { class: "colorpick" }, i, h("span", {}, label)); };
    const mode = chips(["Cartões claros", "Cartões escuros"], () => (v.theme.dark ? "Cartões escuros" : "Cartões claros"), (m) => (v.theme.dark = m === "Cartões escuros"), drawBanner);
    custom.replaceChildren(h("div", { style: "display:flex;gap:18px;flex-wrap:wrap;margin-bottom:8px" }, col("Cor de destaque (botões, estrelas)", "accent"), col("Cor do fundo da página", "bg")), mode);
  };
  drawCustom();
  const themeField = h("div", { class: "field" }, h("label", { class: "lbl" }, "Estilo do formulário"),
    h("div", { class: "hint", style: "margin:0 0 8px" }, "Muda as cores da página que o participante vê."),
    themeChips, custom, tpv);
  const bigIn = h("input", { type: "text", maxlength: "12", value: v.bannerBig, placeholder: "Ex.: 10" });
  const subIn = h("input", { type: "text", maxlength: "40", value: v.bannerSub, placeholder: "Ex.: Anos · Olimpíadas" });
  bigIn.addEventListener("input", () => { v.bannerBig = bigIn.value; drawBanner(); });
  subIn.addEventListener("input", () => { v.bannerSub = subIn.value; drawBanner(); });
  const bfile = h("input", { type: "file", accept: "image/*", id: "bfile", class: "hidden" });
  bfile.addEventListener("change", async () => {
    const f = bfile.files[0]; if (!f) return;
    try { bn.file = await resizeImage(f); bn.removed = false; } catch (e) { alert(e.message); }
    bfile.value = ""; drawBanner();
  });
  const bannerField = h("div", { class: "field" }, h("label", { class: "lbl" }, "Banner do topo"),
    h("div", { class: "hint", style: "margin:0 0 8px" }, "Edite os textos ou use sua própria imagem no lugar (ideal: formato de faixa, ex.: 1200 × 690)."),
    bpv,
    h("div", { class: "grid2" }, h("div", {}, h("label", { class: "lbl sm" }, "Texto grande"), bigIn), h("div", {}, h("label", { class: "lbl sm" }, "Texto pequeno"), subIn)),
    h("div", { style: "display:flex;gap:10px;margin-top:8px;flex-wrap:wrap" },
      h("label", { class: "btn ghost sm", for: "bfile" }, "🖼 Usar uma imagem"), bfile,
      h("button", { class: "btn ghost sm", type: "button", onclick: () => { bn.file = null; bn.removed = true; drawBanner(); } }, "Voltar ao banner de texto")));
  drawBanner();
  const b1 = h("div", { class: "block" },
    h("div", { class: "field" }, h("label", { class: "lbl" }, "Rodada (opcional)"), chips([...RODADAS, "Sem rodada"], () => (v.rodada === "" ? "Sem rodada" : v.rodada), (r) => (v.rodada = r === "Sem rodada" ? "" : r), upd)),
    h("div", { class: "field" }, h("label", { class: "lbl" }, "Categoria (opcional)"), cat, catChips, h("div", { class: "hint" }, "Escolha uma sugestão, digite outra ou deixe vazio.")),
    h("div", { class: "field" }, h("label", { class: "lbl" }, "Turno (opcional)"), turnoChips),
    h("div", { class: "field" }, h("label", { class: "lbl" }, "Título da votação"), title), preview, themeField, bannerField);
  upd();

  /* bloco 2: seções */
  const list = h("div", {});
  const drawSecs = () => list.replaceChildren(...drafts.map((d, i) => {
    const t = h("input", { type: "text", maxlength: "120", placeholder: "Nome do projeto (ex.: Usinagem de Eixos A)", value: d.title }); t.addEventListener("input", () => (d.title = t.value));
    const comp = h("input", { type: "text", maxlength: "80", placeholder: "Competidor (nome da pessoa)", value: d.competitor, class: "compin" }); comp.addEventListener("input", () => (d.competitor = comp.value));
    const pv = h("div", { class: "thumb" }), badge = h("div", { class: "pdfbadge" }), views = h("span", { class: "viewbtns" });
    const showPv = () => {
      pv.replaceChildren(); const src = d.file ? URL.createObjectURL(d.file) : d.removed ? null : d.img;
      pv.append(src ? h("img", { src, alt: "", title: "Clique para abrir", style: "cursor:zoom-in", onclick: () => window.open(src, "_blank", "noopener") }) : h("span", {}, "Sem imagem"));
      const hasPdf = d.pdf || (d.pdfUrl && !d.pdfRemoved);
      const pdfHref = d.pdf ? URL.createObjectURL(d.pdf) : (hasPdf ? (String(d.pdfUrl).startsWith("/") ? d.pdfUrl : base?.id ? `/pdf/${base.id}/${i}` : null) : null);
      views.replaceChildren(...[
        src ? h("a", { class: "btn ghost sm", href: src, target: "_blank", rel: "noopener" }, "🖼 Ver imagem") : null,
        pdfHref ? h("a", { class: "btn ghost sm", href: pdfHref, target: "_blank", rel: "noopener" }, "📄 Abrir PDF") : null].filter(Boolean));
      badge.replaceChildren(); badge.classList.toggle("hidden", !hasPdf);
      if (hasPdf) badge.append("📄 ", h("b", {}, d.pdf ? d.pdf.name : d.pdfName || "documento.pdf"), ` · ${fmtSize(d.pdf ? d.pdf.size : d.pdfSize)}`, d.pdfPages ? ` · ${d.pdfPages} pág.` : "", h("span", { class: "small" }, " — o participante vê a 1ª página e pode abrir o PDF completo"));
    };
    const f = h("input", { type: "file", accept: "image/*,application/pdf,.pdf", id: `f${i}`, class: "hidden" });
    f.addEventListener("change", async () => {
      const file = f.files[0]; if (!file) return;
      try {
        if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
          if (file.size > 20 * 1024 * 1024) throw new Error("O PDF tem mais de 20 MB.");
          pv.replaceChildren(h("span", {}, "Gerando prévia…"));
          const { blob, pages } = await pdfToImage(file);
          d.file = blob; d.pdf = file; d.pdfPages = pages; d.pdfRemoved = false; d.removed = false;
        } else {
          d.file = await resizeImage(file); d.removed = false;
          d.pdf = null; d.pdfPages = null; if (d.pdfUrl) d.pdfRemoved = true;   // trocar por imagem comum tira o PDF antigo
        }
      } catch (e) { alert(e.message); }
      f.value = ""; showPv();
    });
    showPv();
    return h("div", { class: "secrow" }, h("div", { class: "secnum" }, String(i + 1)),
      h("div", { class: "secbody" }, t, comp, h("div", { class: "r" }, h("label", { class: "btn ghost sm", for: `f${i}` }, "📎 Imagem ou PDF"), f,
        h("button", { class: "btn ghost sm", type: "button", onclick: () => { d.file = null; d.removed = true; d.pdf = null; d.pdfPages = null; if (d.pdfUrl) d.pdfRemoved = true; f.value = ""; showPv(); } }, "Remover"), views), badge),
      pv);
  }));
  drawSecs();
  const b2 = h("div", { class: "block" }, h("p", { class: "hint", style: "margin-top:0" }, "Cada seção aparece como uma página para o participante, começando pela imagem do projeto."), list,
    h("div", { class: "r", style: "display:flex;gap:10px;margin-top:6px" },
      h("button", { class: "btn ghost sm", type: "button", onclick: () => { if (drafts.length < 12) { drafts.push(mkDraft(null)); drawSecs(); } } }, "＋ Adicionar seção"),
      h("button", { class: "btn ghost sm", type: "button", onclick: () => { if (drafts.length > 1 && confirm("Remover a última seção? Os votos dela serão apagados ao salvar.")) { drafts.pop(); drawSecs(); } } }, "− Remover última")));

  /* bloco 3: perguntas */
  const b3 = h("div", { class: "block" }, h("p", { class: "hint", style: "margin-top:0" }, "As mesmas perguntas valem para todas as seções."),
    h("label", { class: "lbl", for: "vtype", style: "display:block;margin:6px 0 4px;font-weight:600" }, "Tipo de voto"), vsel, voptsBox,
    h("p", { class: "hint", style: "margin:6px 0 10px" }, "Só o voto por estrelas gera soma e vencedor. Nos outros tipos, os resultados mostram quantas pessoas escolheram cada resposta. Trocar o tipo apaga os votos já dados."), qs);
  syncVt();

  const err = h("div", { class: "err-text" });
  const save = async (btn, label) => {
    err.textContent = "";
    if (!qs.value.split("\n").some((x) => x.trim())) { err.textContent = "Escreva ao menos uma pergunta."; return; }
    if (vt.type === "options") { const n = vt.opts.split("\n").filter((x) => x.trim()).length; if (n < 2 || n > 8) { err.textContent = "Informe de 2 a 8 opções de resposta."; return; } }
    if (edit && (p.vtype || "stars") !== vt.type && p.results.respondents > 0 && !confirm("Trocar o tipo de voto apaga os votos já dados neste formulário. Continuar?")) return;
    btn.disabled = true; btn.textContent = "Salvando…";
    try {
      const body = JSON.stringify({ rodada: v.rodada, categoria: v.categoria, turno: v.turno, title: v.title, bannerBig: v.bannerBig, bannerSub: v.bannerSub, theme: v.theme, sections: drafts.map((d) => ({ title: d.title, competitor: d.competitor })), questions: qs.value.split("\n"), vtype: vt.type, vopts: vt.type === "options" ? vt.opts.split("\n") : null });
      const poll = edit ? (await api(`/api/polls/${p.id}`, { method: "PUT", body }), p) : await api("/api/polls", { method: "POST", body });
      const putBanner = (blob) => api(`/api/polls/${poll.id}/image/-1`, { method: "PUT", body: blob, headers: { "content-type": blob.type || "image/jpeg" } });
      if (bn.file) await putBanner(bn.file);
      else if (bn.removed && bn.img && edit) await api(`/api/polls/${poll.id}/image/-1`, { method: "DELETE" });
      else if (dup && bn.img && !bn.removed) await putBanner(await (await fetch(bn.img)).blob());
      for (let i = 0; i < drafts.length; i++) {
        const d = drafts[i], put = (blob) => api(`/api/polls/${poll.id}/image/${i}`, { method: "PUT", body: blob, headers: { "content-type": blob.type || "image/jpeg" } });
        if (d.file) await put(d.file);
        else if (d.removed && d.img && edit) await api(`/api/polls/${poll.id}/image/${i}`, { method: "DELETE" });
        else if (dup && d.img && !d.removed) await put(await (await fetch(d.img)).blob());
        const putPdf = (blob, name) => api(`/api/polls/${poll.id}/pdf/${i}`, { method: "PUT", body: blob, headers: { "content-type": "application/pdf", "x-filename": encodeURIComponent(name) } });
        if (d.pdf) await putPdf(d.pdf, d.pdf.name);
        else if (d.pdfRemoved && d.pdfUrl && edit) await api(`/api/polls/${poll.id}/pdf/${i}`, { method: "DELETE" });
        else if (dup && d.pdfUrl && !d.pdfRemoved) await putPdf(await (await fetch(d.pdfUrl)).blob(), d.pdfName || "documento.pdf");
      }
      A.sel = poll.id; A.view = "poll";
      if (edit) {
        // o formulário continua aberto: marca o que já foi salvo para não reenviar nem perder a prévia
        if (bn.file) { bn.img = URL.createObjectURL(bn.file); bn.file = null; } else if (bn.removed) { bn.img = null; bn.removed = false; }
        for (const d of drafts) {
          if (d.file) { d.img = URL.createObjectURL(d.file); d.file = null; } else if (d.removed) { d.img = null; d.removed = false; }
          if (d.pdf) { d.pdfUrl = "salvo"; d.pdfName = d.pdf.name; d.pdfSize = d.pdf.size; d.pdf = null; } else if (d.pdfRemoved) { d.pdfUrl = null; d.pdfRemoved = false; }
        }
        drawSecs();
        A.tab = "config"; const bt = $("#savedmsg"); btn.disabled = false; btn.textContent = label; if (bt) { bt.textContent = "✓ Alterações salvas"; setTimeout(() => (bt.textContent = ""), 2500); } renderHead(); renderSide(); }
      else { A.tab = "qr"; A.flash = "created"; renderAll(); }
    } catch (e) { err.textContent = e.message; btn.disabled = false; btn.textContent = label; }
  };

  if (edit) {
    const sv = h("button", { class: "btn", type: "button" }, "Salvar alterações"); sv.addEventListener("click", () => save(sv, "Salvar alterações"));
    const closed = p.status === "closed";
    return h("div", {},
      h("h3", { class: "bh" }, "1 · Dados"), b1, h("h3", { class: "bh" }, "2 · Seções e imagens"), b2, h("h3", { class: "bh" }, "3 · Perguntas"), b3, err,
      h("div", { class: "actions" }, sv, h("span", { id: "savedmsg", class: "small" }), h("span", { style: "flex:1" }),
        h("button", { class: "btn ghost", type: "button", onclick: () => { A.dupFrom = p; A.view = "new"; renderAll(); } }, "⧉ Duplicar (ex.: outro turno)"),
        h("button", { class: "btn danger", type: "button", onclick: () => { if (confirm(`Excluir “${p.title}”?\n\nTodos os votos e participantes serão apagados. Esta ação não pode ser desfeita.`)) api(`/api/polls/${p.id}`, { method: "DELETE" }).catch((e) => alert(e.message)); } }, "Excluir")));
  }

  /* assistente em 3 passos */
  const names = ["Dados", "Seções e imagens", "Perguntas"], blocks = [b1, b2, b3];
  let step = 0;
  const wrap = h("div", {});
  const draw = () => {
    wrap.replaceChildren(...[
      h("h2", { style: "margin:0 0 4px" }, dup ? "Duplicar formulário" : "Novo formulário"),
      dup ? h("p", { class: "small", style: "margin:0 0 6px" }, `Copiando de “${base.title}”. Ajuste o que mudou (por exemplo, o turno).`) : null,
      h("ol", { class: "stepper" }, names.map((n, i) => h("li", { class: i === step ? "on" : i < step ? "done" : "", onclick: () => { if (i <= step) { step = i; draw(); } } }, h("span", {}, i < step ? "✓" : String(i + 1)), n))),
      blocks[step], err,
      h("div", { class: "nav", style: "margin-top:20px" },
        step > 0 ? h("button", { class: "btn ghost", type: "button", onclick: () => { err.textContent = ""; step--; draw(); } }, "Voltar") : h("button", { class: "btn ghost", type: "button", onclick: () => { A.view = "poll"; renderAll(); } }, "Cancelar"),
        step < 2 ? h("button", { class: "btn", type: "button", onclick: () => { err.textContent = ""; step++; draw(); window.scrollTo({ top: 0, behavior: "smooth" }); } }, "Continuar")
          : (() => { const b = h("button", { class: "btn", type: "button" }, "✓ Criar formulário e gerar QR"); b.addEventListener("click", () => save(b, "✓ Criar formulário e gerar QR")); return b; })())].filter(Boolean));
  };
  draw();
  return wrap;
}

/* ---------- início ---------- */
if (A.token) boot(); else showLogin();
