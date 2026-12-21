import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";

import { ExportDocument } from "../app/goa/export/export-document";
import { buildExportModel, coverLines, type DocEntry, longestStreak, summariseMonth } from "../app/goa/export/model";
import type { ChallengeDetail, Entry } from "../app/goa/types";
import { renderWithIntl } from "./helpers/intl";

const words = { yes: "Sim", no: "Não", group: "Grupo" };
const rating = {
  id: "rate", name: "Avaliação", semanticKey: "avaliacao", purpose: "rating", answerScope: "individual", parentTypeId: null,
  fields: [
    { id: "nota", key: "nota", label: "Nota", type: "rating", required: true, config: { min: 0, max: 5, inRanking: true } },
    { id: "comentario", key: "comentario", label: "Comentário", type: "text", required: false, config: { multiline: true } },
  ],
};
const progress = {
  id: "prog", name: "Progresso", semanticKey: "progresso", purpose: "progress", answerScope: "individual", parentTypeId: null,
  fields: [{ id: "paginas", key: "paginas", label: "Páginas lidas", type: "number", required: true }],
};
const films = ["Gente Grande", "John Wick", "Projeto Almanaque", "Triângulo do Medo", "O Caso Collini", "The Station Agent", "La La Land"];
const challenge = {
  id: "c", title: "Cine Dupla Rodada 01", status: "active", participants: [
    { id: "p1", userId: "vivi", name: "Vivi" }, { id: "p2", userId: "dudu", name: "Dudu" },
  ],
  entryTypes: [rating, progress],
  checkpoints: [],
  ruleSections: [{ title: "A ordem tem lógica.", description: "Cada filme conversa com o anterior." }],
  items: films.map((title, index) => ({
    id: `f${index}`, title, position: index,
    catalogItem: { id: `cat${index}`, kind: "film", title, year: 2000 + index, runtimeMinutes: 100 },
    recommendedBy: { kind: "member", id: index % 2 ? "dudu" : "vivi", name: index % 2 ? "Dudu" : "Vivi" },
  })),
} as unknown as ChallengeDetail;

const entry = (partial: Partial<Entry> & { id: string }): Entry => ({ values: {}, answerScope: "individual", ...partial });
const entries: Entry[] = [
  entry({ id: "e1", userId: "vivi", participantName: "Vivi", entryTypeId: "rate", itemId: "f0", occurredOn: "2026-09-01", values: { nota: 3, comentario: "'Sabe quando…'\nRi demais." } }),
  entry({ id: "e2", userId: "dudu", participantName: "Dudu", entryTypeId: "rate", itemId: "f0", occurredOn: "2026-09-01", values: { nota: 2 } }),
  entry({ id: "e3", userId: "vivi", participantName: "Vivi", entryTypeId: "rate", itemId: "f1", occurredOn: "2026-09-03", values: { nota: 5 } }),
  entry({ id: "e4", userId: "dudu", participantName: "Dudu", entryTypeId: "rate", itemId: "f1", occurredOn: "2026-09-04", values: { nota: 4.5 } }),
  entry({ id: "e5", userId: "dudu", participantName: "Dudu", entryTypeId: "prog", itemId: "f2", occurredOn: "2026-09-05", values: { paginas: 30 } }),
  entry({ id: "e6", userId: "dudu", participantName: "Dudu", entryTypeId: "prog", itemId: "f2", occurredOn: "2026-09-06", values: { paginas: 45 } }),
];

test("o placar sai das notas: média por item, campeão e maior decepção", () => {
  const model = buildExportModel({ challenge, entries, userId: "dudu", words });
  const [first, second] = model.chapters.flatMap((chapter) => chapter.items);
  assert.equal(first.score, 2.5);
  assert.equal(second.score, 4.75);
  assert.equal(model.champion?.title, "John Wick");
  assert.equal(model.disappointment?.title, "Gente Grande");
  assert.deepEqual(model.people.map((person) => person.name), ["Vivi", "Dudu"]);
  assert.ok(model.chapters.flatMap((chapter) => chapter.items).every((item) => !("recommender" in item)));
});

test("sete itens sem sessões viram blocos de cores seguidas; o progresso de cada dia vira uma linha com total", () => {
  const model = buildExportModel({ challenge, entries, userId: "dudu", words });
  assert.ok(model.chapters.length > 1 && model.chapters.length <= 5);
  assert.deepEqual(model.chapters.flatMap((chapter) => chapter.items.map((item) => item.number)), [1, 2, 3, 4, 5, 6, 7]);
  const almanaque = model.chapters.flatMap((chapter) => chapter.items).find((item) => item.title === "Projeto Almanaque")!;
  assert.equal(almanaque.entries.length, 0);
  assert.equal(almanaque.progress[0].total, 75);
  assert.deepEqual(model.stats.map((stat) => stat.kind), ["items", "entries", "years", "runtime"]);
});

test("só os meus registros deixa de fora o que os outros escreveram", () => {
  const model = buildExportModel({ challenge, entries, userId: "dudu", onlyMine: true, words });
  assert.deepEqual(model.people.map((person) => person.name), ["Dudu"]);
  assert.equal(model.chapters.flatMap((chapter) => chapter.items).flatMap((item) => item.ratings).every((row) => row.personKey === "dudu"), true);
});

test("a maior sequência conta dias seguidos, mesmo virando o mês", () => {
  assert.equal(longestStreak(["2026-08-30", "2026-08-31", "2026-09-01", "2026-09-03", "2026-09-01"]), 3);
  assert.equal(longestStreak([]), 0);
});

test("o título da capa quebra em até três linhas", () => {
  assert.deepEqual(coverLines("Cine Dupla 01"), ["Cine", "Dupla", "01"]);
  assert.equal(coverLines("Um ano inteiro de leituras lentas e boas").length, 3);
});

test("a nota do título é a do ranking, com duas casas, e só quando conta as mesmas notas da página", () => {
  const scored = { ...challenge, itemScores: { f0: { value: 2.614, count: 2 }, f1: { value: 4.587, count: 3 } } } as ChallengeDetail;
  const [first, second] = buildExportModel({ challenge: scored, entries, userId: "dudu", words }).chapters.flatMap((chapter) => chapter.items);
  assert.deepEqual([first.score, first.ranked], [2.614, true]);
  assert.deepEqual([second.score, second.ranked], [4.75, false], "conta uma nota que esta pessoa não vê: vale o que está na página");
  const html = renderWithIntl(createElement(ExportDocument, { challenge: scored, entries, userId: "dudu" }));
  assert.match(html, /<span>Pontuação Goa<\/span><b>.*?2,61<\/b>/);
});

test("o documento mostra capa, regras, cartões e placar preenchido", () => {
  const html = renderWithIntl(createElement(ExportDocument, { challenge: { ...challenge, groupName: "Clube de Quinta" }, entries, userId: "dudu" }));
  assert.match(html, /class="xd-cover-head"><p>Clube de Quinta<\/p><p>set\. de 2026<\/p>/, "no alto, o grupo e quando foi");
  assert.match(html, /Por <b>Vivi e Dudu<\/b>/);
  assert.match(html, /A ordem tem lógica\./);
  assert.match(html, /<blockquote>Sabe quando…<\/blockquote>/, "a citação do comentário vira citação");
  assert.match(html, /class="xd-plot".*>John Wick<\/text>.*a melhor · 4,8/, "a capa desenha todas as notas numa linha, com a melhor nomeada");
  assert.match(html, /<b>75<\/b><span class="xd-soft">em 2 dias<\/span>/);
  assert.match(html, /Baixar PDF/);
  assert.doesNotMatch(html, /<span>Notas<\/span>/, "as notas de cada um ficam nas linhas e no placar, não num quadro apertado");
  assert.match(html, /class="xd-score"><span>Nota<\/span>/, "a nota geral fica ao lado do título");
  assert.doesNotMatch(html, /<span>(Média|Registros)<\/span>|xd-tiles/, "sem média e sem contagem de registros");
  const solo = renderWithIntl(createElement(ExportDocument, {
    challenge: { ...challenge, ruleSections: [], participants: [challenge.participants[1]] }, entries: entries.filter((row) => row.userId === "dudu"), userId: "dudu",
  }));
  assert.match(solo, /<span>Nota<\/span>/, "uma pessoa só: a nota dela, no singular");
  assert.doesNotMatch(html, /Legenda/, "a legenda dos campos saiu do PDF");
  assert.match(solo, /class="xd-cover-head"><p>Dudu<\/p>/, "sem grupo, o nome da pessoa vai no alto");
  assert.doesNotMatch(solo, /xd-cover-by/, "e não se repete embaixo");
  assert.doesNotMatch(solo, /Como funciona/, "sem regras, a seção some — e o botão dela também");
});

test("num cartão, cada pessoa aparece uma vez: as notas numa linha, os comentários embaixo, sem tipo nem data (e, sozinho, sem nome nem contagem)", () => {
  const expectation = {
    id: "exp", name: "Expectativa", semanticKey: "expectativa", purpose: "expectation", answerScope: "individual", parentTypeId: null,
    fields: [{ id: "expectativa", key: "expectativa", label: "Expectativa", type: "rating", required: true, config: { min: 0, max: 5 } }],
  };
  const solo = { ...challenge, ruleSections: [], participants: [challenge.participants[1]], entryTypes: [rating, expectation], items: challenge.items.slice(0, 1) } as unknown as ChallengeDetail;
  const html = renderWithIntl(createElement(ExportDocument, {
    challenge: solo, userId: "dudu", entries: [
      entry({ id: "r", userId: "dudu", participantName: "Dudu", entryTypeId: "rate", itemId: "f0", occurredOn: "2026-09-07", values: { nota: 5, comentario: "A virada no meio." } }),
      entry({ id: "x", userId: "dudu", participantName: "Dudu", entryTypeId: "exp", itemId: "f0", occurredOn: "2026-09-07", values: { expectativa: 4.5 } }),
    ],
  }));
  const card = html.slice(html.indexOf('class="xd-rows"'), html.indexOf("</dl>", html.indexOf('class="xd-rows"')));
  assert.equal(card.match(/class="xd-row[ "]/g)?.length, 1, "uma linha só para a mesma pessoa");
  assert.doesNotMatch(card, /<dt>/, "sozinho, a linha não repete o nome (é tudo seu)");
  assert.ok(card.indexOf("Expectativa") < card.indexOf("A virada no meio."));
  // Sozinho, a nota de um campo só é a primeira das notas da linha: nem quadro, nem ao lado do título.
  const article = html.slice(html.lastIndexOf("<article", html.indexOf('class="xd-rows"')), html.indexOf("</article>", html.indexOf('class="xd-rows"')));
  assert.equal(article.match(/<span>Nota<\/span>/g)?.length, 1, "a nota aparece uma vez, entre as notas da linha");
  assert.doesNotMatch(article, /xd-tiles|xd-score/, "sem quadro e sem nota ao lado do título");
  assert.doesNotMatch(card, /Avaliação|set\./, "sem o nome do tipo e sem a data");
  assert.doesNotMatch(html, /<span>Registros<\/span>/, "sozinho, sem o quadro de registros");
});

test("em grupo, cada pessoa é uma coluna: a nota grande, a linha da expectativa à nota e só depois o que escreveu", () => {
  const expectation = {
    id: "exp", name: "Expectativa", semanticKey: "expectativa", purpose: "expectation", answerScope: "individual", parentTypeId: null,
    fields: [{ id: "expectativa", key: "expectativa", label: "Expectativa", type: "rating", required: true, config: { min: 0, max: 5 } }],
  };
  const html = renderWithIntl(createElement(ExportDocument, {
    challenge: { ...challenge, ruleSections: [], entryTypes: [rating, expectation, progress] } as unknown as ChallengeDetail, userId: "dudu", entries: [
      ...entries, entry({ id: "x", userId: "vivi", participantName: "Vivi", entryTypeId: "exp", itemId: "f0", occurredOn: "2026-09-01", values: { expectativa: 4 } }),
    ],
  }));
  const card = html.slice(html.indexOf('class="xd-people'), html.indexOf("</article>", html.indexOf('class="xd-people')));
  assert.equal(card.match(/class="xd-person"/g)?.length, 2);
  assert.match(card, /<h4>Vivi<\/h4><b>3<\/b>.*?class="open"[^>]*left:80%.*?class="full"[^>]*left:60%.*?<small[^>]*>4<\/small>.*?Ri demais\..*?<h4>Dudu<\/h4><b>2<\/b>/);
  assert.doesNotMatch(card, /<span>(Nota|Expectativa)<\/span>/, "as duas notas já estão na linha, não se repetem embaixo");
  assert.match(html, /class="xd-key">.*?Expectativa.*?Nota<\/p>/, "a legenda diz uma vez o que é cada ponto");
  assert.doesNotMatch(renderWithIntl(createElement(ExportDocument, { challenge, entries, userId: "dudu" })), /xd-key/, "sem expectativa, sem legenda");
});

test("sem pedir datas, o PDF não mostra data: nem coluna no placar, nem campo de data opcional", () => {
  const watched = {
    ...rating,
    fields: [...rating.fields, { id: "quando", key: "quando", label: "Assisti em", type: "date", required: false, config: {} }],
  };
  const html = renderWithIntl(createElement(ExportDocument, {
    challenge: { ...challenge, entryTypes: [watched, progress] } as unknown as ChallengeDetail, userId: "dudu",
    entries: [entry({ id: "w", userId: "dudu", participantName: "Dudu", entryTypeId: "rate", itemId: "f0", occurredOn: "2026-09-07", values: { nota: 4, quando: "2026-09-07" } })],
  }));
  assert.doesNotMatch(html, /Assisti em/, "a data opcional fica de fora");
  assert.doesNotMatch(html, /<th>Data<\/th>/, "o placar não tem coluna de data");
});

test("o diário resume o mês pela média dos números e notas, a escolha mais comum e quantas vezes foi sim", () => {
  const day = (id: string, hours: number, mood: string, trained: boolean): DocEntry => ({
    id, personKey: "me", typeName: "Registro", purpose: "checkin", day: "2026-01-01", rating: null, itemTitle: null, children: [],
    values: [
      { label: "Sono", text: `${hours} h`, type: "number", number: hours, unit: "h", long: false, required: true },
      { label: "Energia", text: String(hours - 4).replace(".", ","), type: "rating", number: null, unit: null, long: false, required: false },
      { label: "Humor", text: mood, type: "select", number: null, unit: null, long: false, required: false },
      { label: "Treinou?", text: trained ? "Sim" : "Não", type: "boolean", number: null, unit: null, long: false, required: false },
      { label: "Nota do dia", text: "Um dia longo e cheio de coisas para contar.", type: "text", number: null, unit: null, long: true, required: false },
    ],
  });
  const lines = summariseMonth([day("a", 6, "Bom", true), day("b", 8.5, "Ok", false), day("c", 7, "Bom", true)], words);
  assert.deepEqual(lines, [{
    name: "Registro", personKey: "me", times: 3, facts: [
      { kind: "average", label: "Sono", value: 7.166666666666667, unit: "h" },
      { kind: "average", label: "Energia", value: 3.1666666666666665, unit: null },
      { kind: "choice", label: "Humor", text: "Bom" },
      { kind: "yes", label: "Treinou?", count: 2, of: 3 },
    ],
  }]);
});

test("o cartão traz as propriedades do item; sem registro, num desafio em andamento, não ganha carinha", () => {
  const withFacts = {
    ...challenge, startsOn: "2026-08-01", endsOn: "2027-01-31",
    items: challenge.items.map((item, index) => index ? item : {
      ...item, catalogItem: { ...item.catalogItem, attributes: [
        { key: "origem", label: "Origem", type: "text", value: "Etiópia" },
        { key: "altitude", label: "Altitude", type: "number", value: 2050, unit: "m" },
        { key: "safra", label: "Safra", type: "number", value: 2025 },
      ] },
    }),
  } as unknown as ChallengeDetail;
  const model = buildExportModel({ challenge: withFacts, entries: [], userId: "vivi", words });
  assert.deepEqual(model.chapters[0].items[0].facts.map((fact) => fact.label), ["Origem", "Altitude", "Safra"]);
  const html = renderWithIntl(createElement(ExportDocument, { challenge: withFacts, entries: entries.slice(0, 1), userId: "vivi" }));
  assert.ok(html.includes("Etiópia · 2050 m · 2025"), "as propriedades entram na linha sob o título");
  assert.ok(!html.includes("xd-card-face"), "em andamento, o item sem registro não ganha carinha");
  assert.ok(/<p>ago\. de 2026/.test(html), "a capa mostra o período do desafio, não o dia do registro");
  const closed = renderWithIntl(createElement(ExportDocument, { challenge: { ...withFacts, status: "closed" }, entries: entries.slice(0, 1), userId: "vivi" }));
  assert.ok(closed.includes("xd-card-face"), "encerrado, o item sem registro mantém a carinha");
});

test("na capa, uma coluna com muitas notas iguais para em três pontos e um ⋮, sem crescer", () => {
  const tied = films.map((_, index) => entry({ id: `t${index}`, userId: "vivi", participantName: "Vivi", entryTypeId: "rate", itemId: `f${index}`, occurredOn: "2026-09-01", values: { nota: index === 6 ? 2 : 4 } }));
  const html = renderWithIntl(createElement(ExportDocument, { challenge, entries: tied, userId: "vivi" }));
  const plot = html.slice(html.indexOf('class="xd-plot"'), html.indexOf("</svg>", html.indexOf('class="xd-plot"')));
  assert.equal(plot.match(/r="0.55"/g)?.length, 3, "o ⋮ são três pontinhos");
  assert.equal(plot.match(/r="2.4" fill="#98948a"/g)?.length, 2, "seis empatados: a melhor e mais dois pontos, não seis");
});

test("num treino, cada exercício mostra onde começou e a melhor série inteira, sem misturar séries", () => {
  const session = { id: "sess", name: "Treino", semanticKey: "treino", purpose: "checkin", answerScope: "individual", parentTypeId: null, fields: [] };
  const record = {
    id: "rec", name: "Desempenho", semanticKey: "desempenho", purpose: "progress", answerScope: "individual", parentTypeId: "sess",
    fields: [
      { id: "peso", key: "peso", label: "Peso", type: "number", required: true, config: { unit: "kg" } },
      { id: "reps", key: "reps", label: "Reps", type: "number", required: true },
    ],
  };
  const gym = {
    ...challenge, title: "Treino", participants: [{ id: "p1", userId: "dudu", name: "Dudu" }], entryTypes: [session, record], ruleSections: [],
    items: [{ id: "supino", title: "Supino", position: 0 }],
  } as unknown as ChallengeDetail;
  const day = (id: string, occurredOn: string, weight: number, reps: number): Entry[] => [
    entry({ id, userId: "dudu", participantName: "Dudu", entryTypeId: "sess", occurredOn }),
    entry({ id: `${id}-s`, userId: "dudu", participantName: "Dudu", entryTypeId: "rec", parentEntryId: id, itemId: "supino", occurredOn, values: { peso: weight, reps } }),
  ];
  const model = buildExportModel({
    challenge: gym, userId: "dudu", words,
    entries: [...day("a", "2026-01-05", 60, 14), ...day("b", "2026-01-07", 70, 6), ...day("c", "2026-01-09", 70, 8), ...day("d", "2026-01-12", 65, 15)],
  });
  const [supino] = model.records;
  assert.equal(supino.sessions, 4);
  assert.equal(supino.first, 60);
  // The heaviest set with its own reps (70 × 8), never 70 kg with the 15 reps of a lighter day.
  assert.deepEqual(supino.best, { lead: { label: "Peso", value: 70, unit: "kg" }, rest: [{ label: "Reps", value: 8, unit: null }] });
});
