/* Painel SÓ DE LEITURA: resultados e respostas de uma votação, acessado por um link secreto (/r/<código>).
   Não há login nem botões de edição; o servidor só responde GET neste caminho. */
const READONLY = true;
const TOKEN = location.pathname.split("/")[2] || "";
const hhmm = (t) => new Date(t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const V = { poll: null, tab: "resultados", detail: null, err: "" };
const root = $("#root");

async function get(path) {
  const r = await fetch(`/api/r/${TOKEN}${path}`);
  if (!r.ok) throw new Error(r.status === 404 ? "not_found" : "erro");
  return r;
}
async function exportCsv() {
  try {
    const r = await get("/export.csv");
    const a = h("a", { href: URL.createObjectURL(await r.blob()), download: "votos.csv" }); document.body.append(a); a.click(); a.remove();
  } catch { alert("Não foi possível baixar agora."); }
}

function render() {
  const p = V.poll;
  if (!p) return;
  applyTheme(document.body, p.theme);
  document.title = `Resultados — ${p.title}`;
  const active = p.participants.filter((x) => x.status === "active" && !x.annulled).length;
  const tabs = [["resultados", "📊 Resultados"], ["respostas", `👥 Respostas (${p.participants.length})`]];
  root.replaceChildren(h("div", { class: "page" },
    bannerEl(p.banner),
    h("div", { class: "card", style: "margin:14px auto;max-width:1000px;padding:22px" },
      h("div", { class: "head2", style: "align-items:center" }, h("div", {},
        h("h1", { style: "margin:0;color:var(--title)" }, p.title),
        h("span", { class: "chip " + (p.status === "closed" ? "closed" : "open"), style: "margin-top:6px;display:inline-block" }, p.status === "closed" ? "Votação encerrada" : "Votação aberta")),
        h("span", { class: "chip", title: "Somente leitura" }, "👁 Somente leitura")),
      h("div", { class: "tabs", style: "margin:14px 0" }, tabs.map(([k, l]) => h("button", { type: "button", class: V.tab === k ? "on" : "", onclick: () => { V.tab = k; render(); } }, l))),
      V.tab === "resultados" ? tabResults(p) : tabAnswers(p),
      h("p", { class: "small", style: "margin-top:14px;text-align:center" }, `${active} participante(s) contando · esta página atualiza sozinha`))),
    supportEl());
}

function tabAnswers(p) {
  const total = p.sections.length * p.questions.length;
  if (!p.participants.length) return h("div", { class: "empty" }, h("b", {}, "Ninguém votou ainda"));
  return h("div", { style: "overflow-x:auto" }, h("table", { class: "t" },
    h("thead", {}, h("tr", {}, h("th", {}, "Nome"), h("th", {}, "Entrou"), h("th", {}, "Respostas"))),
    h("tbody", {}, p.participants.map((x) => h("tr", { class: x.annulled ? "annulled" : "" },
      h("td", {}, h("a", { href: "#", class: "plink", title: "Ver as respostas desta pessoa", onclick: (e) => { e.preventDefault(); V.detail = x.id; showDetail(); } }, x.name),
        x.status === "kicked" ? h("span", { class: "chip closed", style: "margin-left:8px" }, "bloqueado") : null,
        x.annulled ? h("span", { class: "chip closed", style: "margin-left:8px" }, "anuladas") : null),
      h("td", {}, hhmm(x.joined_at)),
      h("td", { style: "min-width:140px" }, h("div", { class: "pbar" }, h("i", { style: `width:${Math.round((x.answered / total) * 100)}%` })), h("span", { class: "small" }, `${x.answered}/${total}`)))))));
}

async function showDetail() {
  const id = V.detail, p = V.poll; if (!id || !p) return;
  let r; try { r = await (await get(`/answers/${id}`)).json(); } catch { V.detail = null; $("#modal")?.remove(); return; }
  if (V.detail !== id) return;
  const val = (i, j) => r.votes[`${i}_${j}`] || 0;
  const tot = p.sections.map((_, i) => p.questions.reduce((t, _q, j) => t + val(i, j), 0));
  const head = h("tr", {}, h("th", {}, "Pergunta"), p.sections.map((s, i) => h("th", { class: "c" }, s.title || `Seção ${i + 1}`, s.competitor ? h("div", { class: "comp" }, s.competitor) : null)));
  const body = h("tbody", {}, p.questions.map((q, j) => h("tr", {}, h("td", {}, q), p.sections.map((_, i) => h("td", { class: "c" }, showVal(p, val(i, j)))))));
  const foot = labelsOf(p) ? null : h("tr", {}, h("td", {}, h("b", {}, "Soma da seção")), tot.map((t) => h("td", { class: "c" }, h("b", {}, t || "–"))));
  const close = () => { V.detail = null; $("#modal")?.remove(); };
  $("#modal")?.remove();
  document.body.append(h("div", { class: "modal", id: "modal", onclick: (e) => e.target.id === "modal" && close() },
    h("div", { class: "card modalbox" },
      h("div", { class: "head2", style: "align-items:center" }, h("h2", {}, r.name), h("button", { class: "btn ghost sm", type: "button", onclick: close }, "Fechar")),
      r.annulled ? h("p", { class: "small" }, "Respostas anuladas — não contam nos resultados.") : null,
      h("div", { style: "overflow-x:auto" }, h("table", { class: "t" }, h("thead", {}, head), body, foot ? h("tfoot", {}, foot) : null)))));
}
document.addEventListener("keydown", (e) => e.key === "Escape" && V.detail && (V.detail = null, $("#modal")?.remove()));

async function refresh() {
  try {
    V.poll = await (await get("")).json(); render();
    if (V.detail) showDetail();
  } catch (e) {
    if (e.message === "not_found") { clearInterval(timer); root.replaceChildren(h("div", { class: "card full" }, h("div", { class: "ico" }, "🔒"), h("h1", {}, "Link indisponível"), h("p", {}, "Este link de resultados não existe ou foi desativado pelo organizador."))); }
  }
}
const timer = setInterval(() => !document.hidden && refresh(), 4000);
document.addEventListener("visibilitychange", () => !document.hidden && refresh());
refresh();
