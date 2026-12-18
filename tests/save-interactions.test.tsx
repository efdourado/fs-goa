import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";

import { ChallengeStatePanel } from "../app/goa/screens/challenge-actions";
import { SessionLog, sessionSpecOf, type SessionPayload, type SessionSaveResult } from "../app/goa/session-log";
import { ParticipantChallengeScreen } from "../app/goa/screens/participant-challenge";
import type { ChallengeDetail, Entry } from "../app/goa/types";
import { dateKeyInSaoPaulo, shiftDateKey } from "../app/goa/utils";
import { withIntl } from "./helpers/intl";

/** Picks a rating through the slider's keyboard, the way a screen-reader user would. */
async function rate(typeId: string, value: number) {
  const slider = document.querySelector<HTMLElement>(`#entry-type-${typeId} [role="slider"]`)!;
  const key = (name: string) => act(async () => { slider.dispatchEvent(new window.KeyboardEvent("keydown", { key: name, bubbles: true })); });
  await key("Home");
  for (let guard = 0; Number(slider.getAttribute("aria-valuenow")) < value && guard < 40; guard++) await key("ArrowRight");
  assert.equal(Number(slider.getAttribute("aria-valuenow")), value);
}

function setup() {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, {
    window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    requestAnimationFrame: (callback: () => void) => { callback(); return 0; },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  dom.window.HTMLElement.prototype.scrollIntoView = () => undefined;
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  dom.window.HTMLDialogElement.prototype.close = function () { this.open = false; };
  const root = createRoot(document.getElementById("root")!);
  const button = (label: string) => {
    const found = [...document.querySelectorAll("button")].find((node) => node.textContent?.trim() === label || node.getAttribute("aria-label") === label);
    assert.ok(found, `button ${label} exists`);
    return found;
  };
  // The shared Save names what it saves ("Salvar nota", "Salvar tudo"…): found by its prefix.
  const save = () => {
    const found = [...document.querySelectorAll("button")].find((node) => /^Salvar/.test(node.textContent?.trim() ?? ""));
    assert.ok(found, "a Save button exists");
    return found;
  };
  const hasSave = () => [...document.querySelectorAll("button")].some((node) => /^Salvar/.test(node.textContent?.trim() ?? ""));
  return { root, button, save, hasSave, cleanup: async () => { await act(async () => root.unmount()); dom.window.close(); } };
}

const workout = {
  id: "workout", status: "active", items: [{ id: "bench", title: "Bench", position: 0 }], libraries: [],
  entryTypes: [
    { id: "visit", name: "Treino", fields: [] },
    { id: "record", name: "Exercise", parentTypeId: "visit", fields: [{ id: "weight", label: "Weight", type: "number", required: true }] },
  ],
} as unknown as ChallengeDetail;

test("Done during a pending workout save reuses the returned workout and exercise ids without waiting for props", async () => {
  const ui = setup();
  try {
    const calls: Array<{ payload: SessionPayload; entry?: Entry }> = [];
    let finish!: (saved: SessionSaveResult) => void;
    const first = new Promise<SessionSaveResult>((resolve) => { finish = resolve; });
    const onSave = async (payload: SessionPayload, entry?: Entry) => {
      calls.push({ payload, entry });
      return calls.length === 1 ? first : { id: "saved-visit", children: [{ id: "saved-record", itemId: "bench", values: {} }] };
    };
    await act(async () => ui.root.render(withIntl(<SessionLog challenge={workout} spec={sessionSpecOf(workout)!} entries={[]} userId="me" canEdit onSave={onSave} />)));
    await act(async () => ui.button("Registrar as respostas de hoje").click());
    await act(async () => ui.button("Bench+").click());
    await act(async () => ui.button("Mais Weight").click());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 950)); });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].entry, undefined);
    // Editing while the network request is pending must survive its response.
    await act(async () => ui.button("Mais Weight").click());
    await act(async () => ui.button("Pronto").click());
    assert.equal(calls.length, 1, "Done queues its save while the request is pending");
    await act(async () => finish({ id: "saved-visit", children: [{ id: "saved-record", itemId: "bench", values: { weight: 1 } }] }));
    assert.equal(calls.length, 2);
    assert.equal(calls[1].entry?.id, "saved-visit", "the queued save edits the same workout");
    assert.equal(calls[1].payload.children[0].id, "saved-record", "the exercise is updated, not recreated");
    assert.equal(calls[1].payload.children[0].values.weight, 2, "the latest edit is kept");
  } finally { await ui.cleanup(); }
});

test("a save that lands after another day was opened stays on its own day", async () => {
  const ui = setup();
  try {
    const today = dateKeyInSaoPaulo(new Date());
    const yesterday = shiftDateKey(today, { days: -1 });
    const past: Entry[] = [
      { id: "old", userId: "me", entryTypeId: "visit", occurredOn: yesterday, values: {} } as Entry,
      { id: "old-bench", userId: "me", entryTypeId: "record", parentEntryId: "old", itemId: "bench", occurredOn: yesterday, values: { weight: 40 } } as Entry,
    ];
    const calls: Array<{ payload: SessionPayload; entry?: Entry }> = [];
    let finish!: (saved: SessionSaveResult) => void;
    const first = new Promise<SessionSaveResult>((resolve) => { finish = resolve; });
    const onSave = async (payload: SessionPayload, entry?: Entry) => { calls.push({ payload, entry }); return first; };
    await act(async () => ui.root.render(withIntl(<SessionLog challenge={workout} spec={sessionSpecOf(workout)!} entries={past} userId="me" canEdit dayOpensSheet onSave={onSave} />)));
    const day = (key: string) => document.querySelector<HTMLButtonElement>(`[data-day="${key}"]`)!;
    await act(async () => day(today).click());
    // The tray shows Bench with its last weight ("Bench40+").
    await act(async () => [...document.querySelectorAll("button")].find((node) => /^Bench/.test(node.textContent?.trim() ?? ""))!.click());
    await act(async () => ui.button("Mais Weight").click());
    // Done saves today's workout; before it answers, yesterday is opened.
    await act(async () => ui.button("Pronto").click());
    assert.equal(calls.length, 1);
    await act(async () => day(yesterday).click());
    await act(async () => finish({ id: "today-visit", children: [{ id: "today-record", itemId: "bench", values: { weight: 1 } }] }));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 950)); });
    assert.equal(calls.length, 1, "nothing is saved again for yesterday");
    assert.equal(window.localStorage.getItem(`goa.workout.workout.${yesterday}`), null, "yesterday holds no draft of today's workout");
    assert.equal(window.localStorage.getItem(`goa.workout.workout.${today}`), null, "today's saved workout leaves no draft");
    const values = [...document.querySelectorAll("input")].map((input) => input.value);
    assert.equal(values.includes("40"), true, "yesterday's sheet shows yesterday's set");
    assert.equal(values.includes("1"), false, "today's set never lands in yesterday's sheet");
  } finally { await ui.cleanup(); }
});

const cinema = {
  id: "cinema", title: "Movie club", status: "active", scope: "personal", kind: "round", isParticipant: true,
  submissionMode: "item", participants: [], fields: [], checkpoints: [], metrics: [], ruleSections: [], result: null,
  items: [{ id: "film", title: "Film", position: 0 }],
  entryTypes: [
    { id: "expectation", name: "Expectativa", purpose: "expectation", targetPolicy: "required", cardinality: "once_per_item", schedulePolicy: "while_active", fields: [{ id: "guess", key: "guess", label: "Expectativa", type: "rating", required: true }] },
    { id: "rating", name: "Avaliação", purpose: "rating", targetPolicy: "required", cardinality: "once_per_item", schedulePolicy: "while_active", isPrimary: true, fields: [{ id: "score", key: "score", label: "Nota", type: "rating", required: false }] },
  ],
} as unknown as ChallengeDetail;

test("the challenge switch activates, closes, and reopens using the saved state", async () => {
  const ui = setup();
  try {
    const transitions: Array<"active" | "closed"> = [];
    const renderState = (status: ChallengeDetail["status"]) => {
      ui.root.render(withIntl(<ChallengeStatePanel challenge={{ ...cinema, status }} canActivate={status === "draft"} onTransition={async (next) => {
        transitions.push(next);
        renderState(next);
      }} />));
    };
    await act(async () => renderState("draft"));
    const toggle = ui.button("Desafio ativo");
    assert.equal(toggle.getAttribute("aria-checked"), "false");

    await act(async () => toggle.click());
    assert.equal(toggle.getAttribute("aria-checked"), "true");

    await act(async () => toggle.click());
    assert.equal(toggle.getAttribute("aria-checked"), "false");
    assert.match(document.body.textContent ?? "", /Clique para reabrir/);

    await act(async () => toggle.click());
    assert.equal(toggle.getAttribute("aria-checked"), "true");
    assert.deepEqual(transitions, ["active", "closed", "active"]);
  } finally { await ui.cleanup(); }
});

/** Taps the item's row in the list: its answer opens in a sheet (a dialog on a wide screen). */
async function openItem() {
  const row = document.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"][aria-label$=". Film"]');
  assert.equal(row === null, false, "the item's row opens its sheet");
  await act(async () => row!.click());
  assert.equal(document.querySelector("dialog") === null, false, "the answer opens in a dialog");
}

test("the list has no Today tab: forms wait in the item's sheet, which closes once saved", async () => {
  const ui = setup();
  try {
    const types: string[] = [];
    await act(async () => ui.root.render(withIntl(<ParticipantChallengeScreen challenge={cinema} entries={[]} user={{ id: "me" } as never} tab="today" onTab={() => undefined} onBack={() => undefined} onSaveEntry={async (_item, _values, _entry, _date, type) => { types.push(type!); }} />)));
    assert.equal(document.querySelector('[role="slider"]') === null, true, "no form on the page itself");
    assert.equal(document.querySelector('[aria-pressed="true"]') === null, true, "no row stays selected");
    await openItem();
    assert.equal([...document.querySelectorAll("button")].filter((button) => /Salvar/.test(button.textContent ?? "")).length, 1);
    assert.equal(document.querySelector('button[aria-label="Editar resposta"]') === null, true, "the sheet is already editable");
    await rate("expectation", 4);
    assert.equal(ui.save().textContent?.trim(), "Salvar expectativa", "Save says what it saves");
    await act(async () => ui.save().click());
    assert.deepEqual(types, ["expectation"], "blank actual rating is neither required nor created");
    assert.equal(document.querySelector("dialog") === null, true, "saving closes the sheet");
  } finally { await ui.cleanup(); }
});

test("a saved answer reopens from its row, blocks an unchanged Save, and × drops edits", async () => {
  const ui = setup();
  try {
    const saved: Array<{type: string | undefined; values: Record<string, unknown>}> = [];
    const entries = [{id:"guess-entry",userId:"me",itemId:"film",entryTypeId:"expectation",values:{guess:3}}] as Entry[];
    await act(async () => ui.root.render(withIntl(<ParticipantChallengeScreen challenge={cinema} entries={entries} user={{id:"me"} as never} tab="today" onTab={() => undefined} onBack={() => undefined} onSaveEntry={async (_item,values,_entry,_date,type) => {saved.push({type,values});}} />)));
    await openItem();
    assert.equal(ui.save().disabled,true);
    await rate("expectation", 4);
    assert.equal(ui.save().disabled,false);
    assert.equal(ui.save().textContent?.trim(),"Salvar alterações","a saved guess is changed, not created");
    await act(async () => ui.button("Fechar").click());
    assert.equal(ui.hasSave(),false,"the sheet closed without saving");
    await openItem();
    assert.equal(ui.save().disabled,true,"closing restores saved answers");
    await rate("expectation", 4);
    await act(async () => ui.save().click());
    assert.deepEqual(saved,[{type:"expectation",values:{guess:4}}]);
  } finally {await ui.cleanup();}
});

for (const required of [true, false]) {
  test(`Save independently commits expectation and ${required ? "required" : "optional"} rating`, async () => {
    const ui = setup();
    try {
      const challenge = { ...cinema, entryTypes: cinema.entryTypes.map((type) => type.id === "rating" ? { ...type, fields: type.fields.map((field) => ({ ...field, required })) } : type) };
      const types: string[] = [];
      let finish!: () => void;
      const pending = new Promise<void>((resolve) => { finish = resolve; });
      await act(async () => ui.root.render(withIntl(<ParticipantChallengeScreen challenge={challenge} entries={[]} user={{ id: "me" } as never} tab="today" onTab={() => undefined} onBack={() => undefined} onSaveEntry={async (_item, _values, _entry, _date, type) => {
        types.push(type!);
        if (type === "expectation") await pending;
      }} />)));
      await openItem();
      await rate("expectation", 4);
      await rate("rating", 3);
      assert.equal(ui.save().textContent?.trim(), "Salvar tudo", "two changed answers save together");
      await act(async () => { ui.save().click(); });
      assert.deepEqual(types, ["expectation", "rating"], "rating saves independently while expectation is pending");
      await act(async () => finish());
      assert.deepEqual(types, ["expectation", "rating"]);
    } finally { await ui.cleanup(); }
  });
}

test("rating can be saved first without filling expectation", async () => {
  const ui=setup(); const saved:string[]=[];
  try {
    await act(async () => ui.root.render(withIntl(<ParticipantChallengeScreen challenge={cinema} entries={[]} user={{id:"me"} as never} tab="today" onTab={() => undefined} onBack={() => undefined} onSaveEntry={async (_item,_values,_entry,_date,type) => {saved.push(type!);}} />)));
    await openItem();
    assert.equal(ui.save().disabled,true);
    await rate("rating", 3);
    assert.equal(ui.save().textContent?.trim(),"Salvar nota");
    await act(async () => ui.save().click());
    assert.deepEqual(saved,["rating"]);
  } finally {await ui.cleanup();}
});

test("clearing a saved answer and saving removes it; the sheet then opens empty", async () => {
  const ui=setup(); let deletes=0;
  const value={...cinema,entryTypes:[cinema.entryTypes[0]]};
  const entry={id:"guess-entry",userId:"me",itemId:"film",entryTypeId:"expectation",values:{guess:3}} as Entry;
  try {
    await act(async()=>ui.root.render(withIntl(<ParticipantChallengeScreen challenge={value} entries={[entry]} user={{id:"me"} as never} tab="today" onTab={()=>undefined} onBack={()=>undefined} onSaveEntry={async()=>undefined} onDeleteEntry={async()=>{deletes++;}} />)));
    assert.equal(ui.hasSave(),false);
    await openItem();
    assert.equal(ui.button("Remover resposta") === undefined, false, "a saved answer can be removed from its sheet");
    const slider=document.querySelector<HTMLElement>('#entry-type-expectation [role="slider"]')!;
    await act(async()=>{slider.dispatchEvent(new window.KeyboardEvent("keydown",{key:"Backspace",bubbles:true}));});
    await act(async()=>ui.save().click());
    assert.equal(deletes,1);
    assert.equal(document.querySelector("dialog") === null, true, "the sheet closes");
  } finally {await ui.cleanup();}
});

test("a saved day of a daily challenge can be removed from its modal, after asking", async () => {
  const ui = setup(); const deleted: string[] = [];
  const today = dateKeyInSaoPaulo(new Date()), day = shiftDateKey(today, { days: -1 });
  const fields = [{ id: "energy", label: "Energia", type: "rating", required: true, config: { min: 0, max: 5 } }];
  const value = {
    id: "diary", status: "active", isParticipant: true, startsOn: shiftDateKey(today, { days: -5 }), endsOn: null, submissionMode: "daily",
    items: [], libraries: [], checkpoints: [], participants: [], fields, metrics: [], timeZone: "America/Sao_Paulo",
    entryTypes: [{ id: "daily", name: "Dia", purpose: "checkin", answerScope: "individual", cardinality: "once_per_day", fields }],
  } as unknown as ChallengeDetail;
  const entry = { id: "day-entry", userId: "me", entryTypeId: "daily", occurredOn: day, values: { energy: 3 } } as unknown as Entry;
  try {
    await act(async () => ui.root.render(withIntl(<ParticipantChallengeScreen challenge={value} entries={[entry]} user={{ id: "me" } as never} tab="today" onTab={() => undefined} onBack={() => undefined} onSaveEntry={async () => undefined} onDeleteEntry={async (id) => { deleted.push(id); }} />)));
    const cell = [...document.querySelectorAll("button")].find((node) => node.textContent?.trim().startsWith(String(Number(day.slice(8)))) || node.getAttribute("data-day") === day);
    assert.equal(Boolean(cell), true, "the day is on the strip");
    await act(async () => cell!.click());
    await act(async () => ui.button("Remover resposta").click());
    assert.deepEqual(deleted, [], "it asks first");
    await act(async () => ui.button("Remover").click());
    assert.deepEqual(deleted, ["day-entry"]);
    assert.equal(document.querySelector("dialog") === null, true, "the modal closes");
  } finally { await ui.cleanup(); }
});

test("an admin outside a one-person challenge reads that person's answers, and can't change them", async () => {
  const ui = setup();
  const value = { ...cinema, entryTypes: [cinema.entryTypes[1]], isParticipant: false, participants: [{ id: "ana", userId: "ana", name: "Ana" }] } as ChallengeDetail;
  const entry = { id: "ana-rating", userId: "ana", itemId: "film", entryTypeId: "rating", values: { rating: 4 } } as unknown as Entry;
  const render = (challenge: ChallengeDetail) => act(async () => ui.root.render(withIntl(<ParticipantChallengeScreen challenge={challenge} entries={[entry]} user={{ id: "me" } as never} tab="today" onTab={() => undefined} onBack={() => undefined} onSaveEntry={async () => undefined} onDeleteEntry={async () => undefined} />)));
  try {
    await render(value);
    assert.match(document.body.textContent ?? "", /Respostas de Ana/);
    assert.match(document.body.textContent ?? "", /1 feitos?/);
    await openItem();
    const buttons = [...document.querySelectorAll("button")].map((node) => node.textContent?.trim() ?? "");
    assert.equal(ui.hasSave() || buttons.includes("Remover resposta"), false, "read only");
    // With more people in it, the list stays the viewer's own.
    await render({ ...value, participants: [...value.participants, { id: "bia", userId: "bia", name: "Bia" }] });
    assert.doesNotMatch(document.body.textContent ?? "", /Respostas de Ana/);
  } finally { await ui.cleanup(); }
});
