/* Funções de resultados compartilhadas pelo painel (admin.js) e pelo painel só de leitura (view.js).
   Dependem de: h (common.js) e de uma função global exportCsv(p) definida por cada página. */
const fmt = (x) => (x ? x.toFixed(2).replace(".", ",") : "–");
/* ---------- tipo de voto ---------- */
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
    (typeof READONLY === "undefined" && p.sections.some((s) => !s.competitor)) ? h("p", { class: "small", style: "margin-top:12px" }, "Dica: informe o nome do competidor de cada seção em Configurar para ele aparecer aqui.") : null);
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
