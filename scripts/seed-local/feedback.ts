/**
 * `npm run db:seed-local-feedback` — a varied inbox for the admin console's Feedback tab: every impact, short and
 * long answers, optional questions left blank, signed-in and signed-out senders, spread over four months; 46 in
 * all, so the inbox has two pages.
 * Safe to run again: it replaces its own rows (ids `seed_fb_…`). LOCAL databases only.
 */
import process from "node:process";

import { getPool, withClient } from "../../lib/db";

import { fail, isSeedError, looksRemote } from "../seed-reading/helpers";

interface SeedFeedback {
  /** A seeded username, or null for someone signed out. */
  by: string | null;
  daysAgo: number;
  impact: "blocked" | "effort" | "minor" | "idea";
  area: string;
  goal: string;
  succeeded?: boolean | null;
  ease?: number | null;
  friction?: string;
  wish?: string;
  route?: string;
  locale?: string;
}

const FEEDBACK: SeedFeedback[] = [
  {
    by: "demo_bia", daysAgo: 0, impact: "blocked", area: "Registro do dia", goal: "Registrar o livro que terminei ontem à noite",
    succeeded: false, ease: 1, route: "/challenges",
    friction: "Escolhi a data de ontem e o botão Salvar ficou cinza. Tentei três vezes, fechei o app, abri de novo e nada. No fim desisti e vou anotar no caderno por enquanto.",
    wish: "Deixar registrar dias anteriores sem precisar adivinhar o que está errado.",
  },
  { by: null, daysAgo: 0, impact: "idea", area: "Modelos", goal: "Ver se tem modelo de corrida", succeeded: true, ease: 5, wish: "Um modelo de corrida com pace e distância.", route: "/modelos" },
  {
    by: "demo_nina", daysAgo: 1, impact: "effort", area: "Coleção", goal: "Organizar meus filmes por diretor",
    succeeded: true, ease: 2, route: "/catalog",
    friction: "Consegui, mas tive que criar a propriedade Diretor, voltar, editar filme por filme. Com 80 filmes foi uma tarde inteira.",
    wish: "Editar uma propriedade em vários itens de uma vez.",
  },
  { by: "demo_ze", daysAgo: 2, impact: "minor", area: "Início", goal: "Achar o desafio do clube", succeeded: true, ease: 4, friction: "Demorei um pouco pra achar, estava lá embaixo." },
  { by: null, daysAgo: 3, impact: "minor", area: "Login", goal: "Entrar", ease: 3, friction: "Esqueci se usei Google ou senha.", route: "/" },
  {
    by: "demo_caio", daysAgo: 4, impact: "blocked", area: "Convite", goal: "Entrar no grupo do meu irmão pelo link",
    succeeded: false, ease: 1, route: "/invites",
    friction: "O link dizia que o convite expirou, mas ele tinha acabado de mandar.",
  },
  { by: "demo_bia", daysAgo: 6, impact: "idea", area: "Resultados", goal: "Mostrar o fio pros amigos", succeeded: true, ease: 5, wish: "Poder baixar o fio em formato de story vertical com o meu nome.", route: "/results" },
  {
    by: null, daysAgo: 8, impact: "effort", area: "Criar desafio", goal: "Criar um desafio de leitura para o ano",
    succeeded: null, ease: 3, locale: "en",
    friction: "Too many choices at the start. I didn't know what a 'library' was or why I needed one before adding books.",
    wish: "A quick start with sensible defaults, then let me tweak later.",
  },
  { by: "demo_nina", daysAgo: 11, impact: "minor", area: "Tema escuro", goal: "Ler à noite", succeeded: true, ease: 4, friction: "Alguns cinzas ficam claros demais no escuro.", route: "/voce" },
  { by: "demo_ze", daysAgo: 15, impact: "idea", area: "Notificações", goal: "Lembrar de registrar", wish: "Um lembrete às 21h se eu não registrei nada no dia." },
  {
    by: null, daysAgo: 19, impact: "blocked", area: "Exportar PDF", goal: "Imprimir o resumo do desafio para o clube",
    succeeded: false, ease: 2, locale: "es", route: "/challenges",
    friction: "El PDF salió con la última página en blanco y las portadas cortadas.",
  },
  { by: "demo_caio", daysAgo: 24, impact: "effort", area: "Treino", goal: "Registrar o treino ABCD", succeeded: true, ease: 2, friction: "Cada exercício pede séries e carga separadas, são muitos toques no celular." },
  { by: null, daysAgo: 31, impact: "minor", area: "Sobre", goal: "Entender o que é o Goa", succeeded: true, ease: 5 },
  {
    by: "demo_bia", daysAgo: 38, impact: "idea", area: "Ranking", goal: "Comparar notas com o grupo",
    succeeded: true, ease: 4,
    wish: "Ver quem tem o gosto mais parecido com o meu e quem é o oposto. Seria ótimo para escolher o próximo filme do clube: a gente sempre briga porque metade quer drama e metade quer terror, e um mapa de gostos ajudaria a achar um meio-termo que ninguém odeie.",
  },
  { by: "demo_nina", daysAgo: 47, impact: "effort", area: "Lixeira", goal: "Recuperar um item que apaguei sem querer", succeeded: true, ease: 3, friction: "Não sabia que existia lixeira, achei pelo menu da conta." },
  { by: null, daysAgo: 58, impact: "blocked", area: "Cadastro", goal: "Criar conta", succeeded: false, ease: 1, friction: "O nome de usuário com acento não era aceito e a mensagem não dizia por quê." },
];

/** A further batch, built from a few parts, so the inbox runs past one page (30) and the paginator shows. */
const AREAS = ["Início", "Coleção", "Registro do dia", "Grupo", "Resultados", "Convite", "Modelos", "Conta", "Treino", "Notas"];
const GOALS = [
  "Achar o desafio de leitura do clube no meio dos outros",
  "Mudar a nota que dei ontem para um filme",
  "Adicionar a capa de um livro que não aparece na busca",
  "Ver quantos dias seguidos eu registrei este mês",
  "Convidar minha irmã sem ela ter conta ainda",
  "Copiar o desafio do ano passado para começar de novo",
];
const FRICTIONS = [
  "O botão fica escondido atrás do teclado no celular.",
  "Não ficou claro se salvou ou não.",
  "Demorou para carregar a lista inteira.",
  undefined,
];
const IMPACT_CYCLE = ["minor", "idea", "effort", "minor", "blocked", "idea"] as const;
for (let index = 0; index < 30; index += 1) {
  FEEDBACK.push({
    by: index % 3 === 0 ? null : ["demo_bia", "demo_nina", "demo_ze", "demo_caio"][index % 4],
    daysAgo: 60 + index * 2,
    impact: IMPACT_CYCLE[index % IMPACT_CYCLE.length],
    area: AREAS[index % AREAS.length],
    goal: GOALS[index % GOALS.length],
    ease: (index % 5) + 1,
    friction: FRICTIONS[index % FRICTIONS.length],
    wish: index % 4 === 1 ? "Um jeito mais rápido de fazer isso pelo celular." : undefined,
  });
}

async function main(): Promise<void> {
  if (looksRemote()) fail("db:seed-local-feedback só roda num banco local (DATABASE_URL em localhost). Nada foi feito.");
  console.log("\n\x1b[1mdb:seed-local-feedback\x1b[0m");
  await withClient(async (client) => {
    await client.query("DELETE FROM feedback WHERE id LIKE 'seed\\_fb\\_%'");
    for (const [index, item] of FEEDBACK.entries()) {
      const user = item.by
        ? (await client.query<{ id: string }>("SELECT id FROM users WHERE username_normalized = $1 AND deleted_at IS NULL", [item.by])).rows[0]?.id ?? null
        : null;
      await client.query(
        `INSERT INTO feedback (id, user_id, route, locale, form_version, area, goal, succeeded, ease, friction, impact, wish, created_at)
         VALUES ($1, $2, $3, $4, 2, $5, $6, $7, $8, $9, $10, $11,
                 now() - make_interval(days => $12) - make_interval(mins => $13))`,
        [
          `seed_fb_${String(index).padStart(2, "0")}`, user, item.route ?? null, item.locale ?? "pt-BR", item.area, item.goal,
          item.succeeded ?? null, item.ease ?? null, item.friction ?? null, item.impact, item.wish ?? null, item.daysAgo, index * 37,
        ],
      );
    }
  });
  console.log(`  · ${FEEDBACK.length} feedbacks (rode db:seed-local-accounts antes para ligar alguns às contas demo). Tudo inventado.`);
  await getPool().end();
}

main().catch(async (error: unknown) => {
  console.error(`\n\x1b[31m${isSeedError(error) ? error.message : error instanceof Error ? error.stack : String(error)}\x1b[0m`);
  await getPool().end().catch(() => undefined);
  process.exitCode = 1;
});
