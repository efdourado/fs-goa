/**
 * `npm run db:seed-pdf` — a "Laboratório de PDF" group for @dudupizzas on a LOCAL database, with three challenges
 * built to stress the PDF export: all still running, one with many properties per item, one with many properties
 * checked in daily for months, and a long four-day workout split. A group, so the personal space's challenge limit
 * stays out of it. `--reset` removes only that group (by name) and makes it again.
 *
 * Everything goes through the same domain services the API uses. It refuses any non-local DATABASE_URL.
 */
import process from "node:process";

import type { SessionContext } from "../../lib/auth";
import { getPool, withClient } from "../../lib/db";
import { createChallenge, createGroup } from "../../lib/goa-domain";
import { saveEntry, transitionChallenge } from "../../lib/goa-challenges";
import { createGroupCatalogAttribute, listGroupCatalogAttributes } from "../../lib/goa/catalog-attributes";
import { createGroupLibrary, listGroupLibraries } from "../../lib/goa/catalog";
import { purgeChallengeRows, purgeGroupRows } from "../../lib/goa/purge";
import { ApiError } from "../../lib/http";

import { addDays, fail, isSeedError, looksRemote, readShape, resolveAccount, sessionFor } from "../seed-reading/helpers";
import { random } from "../seed-local/data";

const ORIGIN = (process.env.APP_ORIGIN ?? "http://localhost:3000").replace(/\/$/, "");
const GROUP = { name: "Laboratório de PDF", description: "Desafios de teste para a exportação em PDF." };
const TITLES = { coffee: "Cafés do ano", sleep: "Diário de sono e energia", gym: "Treino ABCD" };

type Person = { id: string; session: SessionContext; groupId: string };

const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const day = (offset: number) => addDays(today, offset);
const round = (value: number, step: number) => Number((Math.round(value / step) * step).toFixed(2));
const created: Array<{ label: string; id: string }> = [];

async function entry(me: Person, challengeId: string, body: Record<string, unknown>): Promise<void> {
  await saveEntry(me.session, challengeId, { participantId: me.id, ...body });
}

/** The option ids the server gave a choice field, by label. */
async function optionIds(challengeId: string, key: string): Promise<Map<string, string>> {
  return withClient(async (client) => {
    const rows = await client.query<{ id: string; label: string }>(
      `SELECT fo.id, fo.label FROM field_options fo JOIN challenge_fields cf ON cf.id = fo.field_id
        WHERE cf.challenge_id = $1 AND cf.semantic_key = $2 AND fo.archived_at IS NULL ORDER BY fo.position`,
      [challengeId, key],
    );
    return new Map(rows.rows.map((option) => [option.label, option.id]));
  });
}

async function libraryNamed(me: Person, label: string): Promise<{ id: string }> {
  const libraries = (await listGroupLibraries(me.session, me.groupId)).libraries as Array<{ id: string; label: string | null }>;
  return libraries.find((row) => row.label === label) ?? await createGroupLibrary(me.session, me.groupId, { label });
}

const choice = (key: string, label: string, options: string[], required = false) =>
  ({ key, label, type: "select", required, config: { options: options.map((option) => ({ label: option })) } });
const number = (key: string, label: string, unit?: string, required = false) =>
  ({ key, label, type: "number", required, config: { min: 0, step: 0.01, ...(unit ? { unit } : {}) } });
const rating = (key: string, label: string, required = false) =>
  ({ key, label, type: "rating", required, config: { min: 0, max: 5, step: 0.5 } });
const text = (key: string, label: string, multiline = false) =>
  ({ key, label, type: "text", required: false, config: multiline ? { multiline: true, maxLength: 800 } : { maxLength: 120 } });
const yesNo = (key: string, label: string) => ({ key, label, type: "boolean", required: false });

// ── Many properties per item ─────────────────────────────────────────────────

const COFFEES = [
  ["Fazenda Ambiental Fortaleza", "Mococa, SP", "Natural", 1100, 89], ["Sítio Canaã", "Caparaó, MG", "Fermentado", 1250, 112],
  ["Daterra Sweet Collection", "Patrocínio, MG", "Cereja descascado", 1150, 95], ["Fazenda Santa Inês", "Carmo de Minas, MG", "Natural", 1300, 128],
  ["Sítio Rosa", "Alta Mogiana, SP", "Lavado", 1050, 78], ["Kiambu AA", "Quênia", "Lavado", 1800, 160],
  ["Yirgacheffe Konga", "Etiópia", "Lavado", 2000, 148], ["Guji Hambela", "Etiópia", "Natural", 2100, 155],
  ["Huila Pink Bourbon", "Colômbia", "Lavado", 1750, 170], ["Finca El Injerto", "Guatemala", "Lavado", 1600, 182],
  ["Las Flores Geisha", "Panamá", "Natural", 1700, 260], ["Fazenda Pantano", "Cerrado, MG", "Natural", 1000, 72],
  ["Sítio Pedra Redonda", "Matas de Minas, MG", "Anaeróbico", 1200, 118], ["Cajamarca", "Peru", "Lavado", 1900, 132],
  ["Gakenke", "Ruanda", "Lavado", 1850, 140], ["Fazenda Um", "Espírito Santo", "Conilon fermentado", 650, 84],
  ["Sumatra Mandheling", "Indonésia", "Semi-lavado", 1400, 120], ["Tarrazú La Pastora", "Costa Rica", "Honey", 1650, 138],
  ["Sítio Laranjal", "Sul de Minas", "Natural", 1150, 90], ["Fazenda Califórnia", "Norte Pioneiro, PR", "Fermentado", 900, 105],
  ["Nyeri Gatomboya", "Quênia", "Lavado", 1850, 175], ["Sidamo Bensa", "Etiópia", "Honey", 2050, 165],
] as const;
const ROASTERS = ["Isso é Café", "Um Coffee Co.", "Coffee Lab", "Futuro Refeitório", "Takkø", "Moka Clube"];
const FLAVOURS = ["chocolate amargo, caramelo", "frutas vermelhas, vinho", "jasmim, bergamota", "laranja, mel", "castanhas, açúcar mascavo", "pêssego, chá preto", "maracujá, floral", "cacau, especiarias"];
const COFFEE_NOTES = [
  "Na V60 com 15 g e 250 ml ficou redondo. Esfriando, aparece uma acidez que eu não esperava.",
  "Primeira xícara amarga demais; moí mais grosso no dia seguinte e virou outro café.",
  "Doce, sem nenhuma aresta. Café de tarde, de conversa.",
  "Pede espresso. No filtro some tudo.",
  "> O melhor do ano até aqui.\nE não foi o mais caro.",
  "Fermentação demais pro meu gosto, parece vinho.",
];

async function coffees(me: Person): Promise<void> {
  const next = random(311);
  const library = await libraryNamed(me, "Cafés");
  const props: Array<[string, string, string?]> = [
    ["Origem", "text"], ["Torrefação", "text"], ["Processo", "text"], ["Variedade", "text"],
    ["Altitude", "number", "m"], ["Preço (250 g)", "number", "R$"], ["Safra", "number"], ["Torrado em", "date"],
  ];
  // A rerun finds the properties already on the library and reuses them.
  const existing = (await listGroupCatalogAttributes(me.session, me.groupId, { libraryId: library.id })).attributes as Array<{ key: string; label: string }>;
  const keys: string[] = [];
  for (const [label, type, unit] of props) {
    const def = existing.find((row) => row.label === label) ?? await createGroupCatalogAttribute(me.session, me.groupId, { libraryId: library.id, label, type, ...(unit ? { unit } : {}) });
    keys.push(def.key);
  }
  const varieties = ["Bourbon amarelo", "Catuaí", "Geisha", "SL28", "Heirloom", "Caturra", "Mundo Novo", "Pink Bourbon"];
  const challenge = await createChallenge(me.session, me.groupId, {
    recipe: "custom", title: TITLES.coffee, description: "Um café especial por semana, todos pela mesma régua: cinco notas, o método e se eu compraria de novo.",
    libraryId: library.id, startsOn: day(-120), endsOn: day(60), participantIds: [me.id],
    items: COFFEES.map(([title, origin, process, altitude, price], index) => ({
      title,
      attributes: {
        [keys[0]]: origin, [keys[1]]: ROASTERS[index % ROASTERS.length], [keys[2]]: process, [keys[3]]: varieties[index % varieties.length],
        [keys[4]]: altitude, [keys[5]]: price, [keys[6]]: 2025 + (index % 2), [keys[7]]: day(-130 + index * 5),
      },
    })),
    fields: [
      rating("nota", "Nota", true), rating("aroma", "Aroma"), rating("acidez", "Acidez"), rating("corpo", "Corpo"), rating("docura", "Doçura"),
      choice("metodo", "Método", ["V60", "Aeropress", "Espresso", "Prensa francesa", "Kalita"]),
      number("dose", "Dose", "g"), number("agua", "Água", "ml"), number("tempo", "Tempo de extração", "min"),
      text("sabores", "Notas de sabor"), yesNo("compraria", "Compraria de novo?"), text("comentario", "Comentário", true),
    ],
  });
  const shape = await readShape(challenge.challengeId);
  await transitionChallenge(me.session, challenge.challengeId, { status: "active" }).catch(() => undefined);
  const methods = await optionIds(challenge.challengeId, "metodo");
  const methodIds = [...methods.values()];
  const tasted = COFFEES.slice(0, 15);
  for (const [index, [title]] of tasted.entries()) {
    const center = 3 + next() * 1.8;
    const method = methodIds[Math.floor(next() * methodIds.length)];
    const espresso = method === methods.get("Espresso");
    await entry(me, challenge.challengeId, {
      itemId: shape.itemId(title), occurredOn: day(-115 + index * 7 + Math.floor(next() * 3)),
      values: {
        nota: round(center, 0.5), aroma: round(center + next() - 0.5, 0.5), acidez: round(2 + next() * 3, 0.5),
        corpo: round(2.5 + next() * 2.5, 0.5), docura: round(center - 0.5 + next(), 0.5), metodo: method,
        dose: espresso ? 18 : 15, agua: espresso ? 36 : 250, tempo: espresso ? 0.5 : round(2.5 + next() * 1.5, 0.5),
        sabores: FLAVOURS[index % FLAVOURS.length], compraria: center > 3.8,
        ...(next() > 0.35 ? { comentario: COFFEE_NOTES[index % COFFEE_NOTES.length] } : {}),
      },
    });
  }
  created.push({ label: `${TITLES.coffee} (em andamento, 8 propriedades por item, 12 campos, ${tasted.length} de ${COFFEES.length} provados)`, id: challenge.challengeId });
  console.log(`  · ${TITLES.coffee}`);
}

// ── Many properties checked in every day ─────────────────────────────────────

const DAY_NOTES = [
  "Dormi tarde por causa de série. De novo.", "Acordei antes do despertador, raro.", "Dia longo, reunião atrás de reunião.",
  "Caminhada no fim da tarde ajudou muito.", "Café depois das 16h foi um erro.", "Fim de semana sem tela à noite: dormi como pedra.",
  "Dor de cabeça o dia inteiro.", "Treino cedo, energia lá em cima até o almoço.",
];

async function sleepDiary(me: Person): Promise<void> {
  const next = random(419);
  const challenge = await createChallenge(me.session, me.groupId, {
    recipe: "habit", title: TITLES.sleep, description: "Todo dia, antes de dormir: como dormi, quanta energia tive e o que pode ter mudado isso.",
    startsOn: day(-150), endsOn: day(30), participantIds: [me.id],
    fields: [
      number("sono", "Horas de sono", "h", true), rating("qualidade", "Qualidade do sono"), rating("energia", "Energia"),
      choice("humor", "Humor", ["Ótimo", "Bom", "Ok", "Ruim"]), number("passos", "Passos"), number("agua", "Água", "L"),
      number("cafes", "Cafés"), number("tela", "Tela antes de dormir", "min"), yesNo("treinou", "Treinou?"), yesNo("alcool", "Bebeu álcool?"),
      text("nota_dia", "Como foi o dia?", true),
    ],
  });
  const shape = await readShape(challenge.challengeId);
  await transitionChallenge(me.session, challenge.challengeId, { status: "active" }).catch(() => undefined);
  const moods = [...(await optionIds(challenge.challengeId, "humor")).values()];
  let count = 0;
  for (let offset = -150; offset <= 0; offset += 1) {
    if (next() < 0.14) continue;
    const weekday = new Date(`${day(offset)}T12:00:00Z`).getUTCDay();
    const weekend = weekday === 0 || weekday === 6;
    const screen = round(next() * 90, 5);
    const sleep = round(6 + next() * 2.2 + (weekend ? 0.8 : 0) - screen / 150, 0.25);
    const energy = Math.min(5, Math.max(1, round(sleep - 3.2 + next(), 0.5)));
    await entry(me, challenge.challengeId, {
      entryTypeId: shape.typeByPurpose.get("checkin"), occurredOn: day(offset),
      values: {
        sono: sleep, qualidade: Math.min(5, Math.max(0.5, round(energy + next() - 0.5, 0.5))), energia: energy,
        humor: moods[Math.min(moods.length - 1, Math.max(0, Math.round(4.5 - energy)))],
        passos: Math.round((4000 + next() * 9000) / 10) * 10, agua: round(1.2 + next() * 1.8, 0.1), cafes: Math.floor(next() * 4),
        tela: screen, treinou: [1, 2, 4, 5].includes(weekday) && next() > 0.2, alcool: weekend && next() > 0.6,
        ...(next() < 0.3 ? { nota_dia: DAY_NOTES[Math.floor(next() * DAY_NOTES.length)] } : {}),
      },
    });
    count += 1;
  }
  created.push({ label: `${TITLES.sleep} (em andamento, 11 campos, ${count} check-ins em 5 meses)`, id: challenge.challengeId });
  console.log(`  · ${TITLES.sleep}`);
}

// ── A long workout split ─────────────────────────────────────────────────────

const SPLIT: Record<string, Array<[string, number]>> = {
  A: [["Supino reto com barra", 60], ["Supino inclinado com halteres", 20], ["Crucifixo no cabo", 12], ["Desenvolvimento militar", 35], ["Elevação lateral", 8], ["Tríceps na polia", 20], ["Tríceps francês", 14]],
  B: [["Agachamento livre", 70], ["Leg press", 140], ["Cadeira extensora", 40], ["Afundo búlgaro", 10], ["Panturrilha em pé", 50], ["Abdominal na polia", 20]],
  C: [["Puxada alta", 50], ["Remada baixa", 45], ["Remada curvada", 40], ["Pulldown com corda", 20], ["Rosca direta", 20], ["Rosca martelo", 12], ["Face pull", 15]],
  D: [["Levantamento terra", 90], ["Stiff", 50], ["Mesa flexora", 35], ["Elevação pélvica", 60], ["Cadeira abdutora", 40], ["Pallof press", 10], ["Panturrilha sentada", 30]],
};
const GYM_NOTES = ["Pesado hoje, mas saiu.", "Dormi mal, baixei a carga.", "Recorde no supino!", "Treino rápido, academia lotada.", "Joelho reclamou no búlgaro.", "Melhor treino do mês."];

async function gym(me: Person): Promise<void> {
  const next = random(523);
  const library = await libraryNamed(me, "Exercícios");
  const titles = Object.values(SPLIT).flat().map(([title]) => title);
  const challenge = await createChallenge(me.session, me.groupId, {
    recipe: "custom", recordingMode: "session", sessionName: "Treino", sessionNoteLabel: "Como foi?", title: TITLES.gym,
    description: "Quatro treinos (A, B, C, D) girando a semana inteira. Sobe a carga quando as repetições passam de 12.", libraryId: library.id,
    startsOn: day(-140), endsOn: day(45), participantIds: [me.id], items: titles.map((title) => ({ title })),
    fields: [number("peso", "Peso", "kg", true), number("repeticoes", "Repetições", undefined, true), number("series", "Séries")],
  });
  const shape = await readShape(challenge.challengeId);
  await transitionChallenge(me.session, challenge.challengeId, { status: "active" }).catch(() => undefined);
  const order = ["A", "B", "C", "D"];
  let session = 0;
  for (let offset = -140; offset <= 0; offset += 1) {
    const weekday = new Date(`${day(offset)}T12:00:00Z`).getUTCDay();
    if (weekday === 0 || next() < 0.22) continue;
    const plan = SPLIT[order[session % order.length]];
    const progress = (offset + 140) / 140;
    await entry(me, challenge.challengeId, {
      entryTypeId: shape.typeByPurpose.get("checkin"), occurredOn: day(offset),
      values: next() < 0.18 ? { [shape.fieldId("nota_sessao", "checkin")]: GYM_NOTES[Math.floor(next() * GYM_NOTES.length)] } : {},
      children: plan.filter(() => next() > 0.08).map(([title, base]) => ({
        itemId: shape.itemId(title),
        values: {
          [shape.fieldId("peso", "progress")]: round(base * (1 + progress * 0.3) - (next() < 0.15 ? base * 0.1 : 0), base >= 20 ? 2.5 : 1),
          [shape.fieldId("repeticoes", "progress")]: 6 + Math.floor(next() * 9),
          [shape.fieldId("series", "progress")]: next() < 0.7 ? 3 : 4,
        },
      })),
    });
    session += 1;
  }
  created.push({ label: `${TITLES.gym} (em andamento, ${titles.length} exercícios, ${session} treinos)`, id: challenge.challengeId });
  console.log(`  · ${TITLES.gym}`);
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const reset = process.argv.includes("--reset");
  const unknown = process.argv.slice(2).filter((arg) => arg !== "--reset");
  if (unknown.length) fail(`Argumento não reconhecido: ${unknown.join(" ")}`);
  if (looksRemote()) fail("db:seed-pdf só roda num banco local (DATABASE_URL em localhost). Nada foi feito.");

  console.log("\n\x1b[1mdb:seed-pdf\x1b[0m");
  const account = await resolveAccount();
  const session = sessionFor(account);
  console.log(`conta: @${account.username}`);

  // Leftovers: the lab group, and any of these titles an earlier version of this seed put in the personal space.
  const leftovers = await withClient(async (client) => ({
    groups: (await client.query<{ id: string; name: string }>(
      "SELECT id, name FROM groups WHERE owner_user_id = $1 AND kind = 'standard' AND name = $2", [account.id, GROUP.name],
    )).rows,
    personal: (await client.query<{ id: string; title: string }>(
      `SELECT c.id, c.title FROM challenges c JOIN groups g ON g.id = c.group_id
        WHERE g.owner_user_id = $1 AND g.kind = 'personal' AND c.title = ANY($2::text[])`,
      [account.id, Object.values(TITLES)],
    )).rows,
  }));
  if (leftovers.groups.length || leftovers.personal.length) {
    if (!reset) fail(`Já existem dados desta seed (${[...leftovers.groups.map((row) => row.name), ...leftovers.personal.map((row) => row.title)].join(", ")}). Rode com --reset para recriá-los.`);
    console.log("removendo a seed anterior");
    await withClient(async (client) => {
      await client.query("BEGIN");
      try {
        for (const row of leftovers.groups) await purgeGroupRows(client, row.id);
        for (const row of leftovers.personal) await purgeChallengeRows(client, row.id);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    });
  }

  const group = await createGroup(session, GROUP);
  const me: Person = { id: account.id, session, groupId: group.id };
  console.log(`grupo: ${GROUP.name}`);
  await coffees(me);
  await sleepDiary(me);
  await gym(me);

  console.log("\n\x1b[1mPronto\x1b[0m");
  for (const row of created) console.log(`${row.label}\n    ${ORIGIN}/challenges/${row.id}\n    PDF: ${ORIGIN}/challenges/${row.id}/export`);
  await getPool().end();
}

main().catch(async (error: unknown) => {
  console.error(`\n\x1b[31m${isSeedError(error) || error instanceof ApiError ? (error as Error).message : error instanceof Error ? error.stack : String(error)}\x1b[0m`);
  await getPool().end().catch(() => undefined);
  process.exitCode = 1;
});
