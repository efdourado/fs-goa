import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";

import { ChallengeStatePanel } from "../app/goa/screens/challenge-actions";
import { SessionLog, sessionSpecOf, type SessionPayload, type SessionSaveResult } from "../app/goa/session-log";
import { ParticipantChallengeScreen } from "../app/goa/screens/participant-challenge";
import type { ChallengeDetail, Entry } from "../app/goa/types";
import { withIntl } from "./helpers/intl";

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

test("expectation and optional rating share one Save; a guess can be saved before rating", async () => {
  const ui = setup();
  try {
    const types: string[] = [];
    await act(async () => ui.root.render(withIntl(<ParticipantChallengeScreen challenge={cinema} entries={[]} user={{ id: "me" } as never} tab="today" onTab={() => undefined} onBack={() => undefined} onSaveEntry={async (_item, _values, _entry, _date, type) => { types.push(type!); }} />)));
    assert.equal([...document.querySelectorAll("button")].filter((button) => /Salvar/.test(button.textContent ?? "")).length, 1);
    assert.equal(document.querySelector('button[aria-label="Cancelar"]') === null, true,"empty answers have no header edit control");
    await act(async () => document.querySelector<HTMLButtonElement>('#entry-type-expectation button[aria-label="Nota 4"]')!.click());
    assert.equal(ui.save().textContent?.trim(), "Salvar expectativa", "Save says what it saves");
    await act(async () => ui.save().click());
    assert.deepEqual(types, ["expectation"], "blank actual rating is neither required nor created");
  } finally { await ui.cleanup(); }
});

test("editing a saved expectation shows Save and blocks unchanged answers", async () => {
  const ui = setup();
  try {
    const saved: Array<{type: string | undefined; values: Record<string, unknown>}> = [];
    const entries = [{id:"guess-entry",userId:"me",itemId:"film",entryTypeId:"expectation",values:{guess:3}}] as Entry[];
    await act(async () => ui.root.render(withIntl(<ParticipantChallengeScreen challenge={cinema} entries={entries} user={{id:"me"} as never} tab="today" onTab={() => undefined} onBack={() => undefined} onSaveEntry={async (_item,values,_entry,_date,type) => {saved.push({type,values});}} />)));
    await act(async () => ui.button("Editar resposta").click());
    assert.ok(document.querySelector('[role="dialog"]'), "the settings icon opens the answer in a sheet");
    assert.equal([...document.querySelectorAll("button")].filter((button) => button.textContent?.trim() === "Cancelar").length,0);
    assert.equal(ui.save().disabled,true);
    const save = ui.save();
    assert.equal(document.querySelector('button [data-lock-state]') === null, true);
    assert.equal(document.querySelector('#entry-type-expectation button[aria-label="Editar resposta"]') === null, true);
    await act(async () => document.querySelector<HTMLButtonElement>('#entry-type-expectation button[aria-label="Nota 4"]')!.click());
    assert.equal(save.disabled,false);
    assert.equal(save.textContent?.trim(),"Salvar alterações","a saved guess is changed, not created");
    // The sheet's × (named after the sheet) closes it without saving.
    await act(async () => document.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-label="Film"]')!.click());
    assert.equal(ui.hasSave(),false,"Save is hidden outside edit mode");
    await act(async () => ui.button("Editar resposta").click());
    assert.equal(ui.save().disabled,true,"canceling restores saved answers");
    await act(async () => document.querySelector<HTMLButtonElement>('#entry-type-expectation button[aria-label="Nota 4"]')!.click());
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
      await act(async () => document.querySelector<HTMLButtonElement>('#entry-type-expectation button[aria-label="Nota 4"]')!.click());
      await act(async () => document.querySelector<HTMLButtonElement>('#entry-type-rating button[aria-label="Nota 3"]')!.click());
      assert.equal(ui.save().textContent?.trim(), "Salvar tudo", "two changed answers save together");
      await act(async () => ui.save().click());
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
    assert.equal(ui.save().disabled,true);
    await act(async () => document.querySelector<HTMLButtonElement>('#entry-type-rating button[aria-label="Nota 3"]')!.click());
    assert.equal(ui.save().textContent?.trim(),"Salvar nota");
    await act(async () => ui.save().click());
    assert.deepEqual(saved,["rating"]);
  } finally {await ui.cleanup();}
});

test("a saved answer gains an edit control and clearing it removes the control while Save stays visible", async () => {
  const ui=setup(); let deletes=0;
  const value={...cinema,entryTypes:[cinema.entryTypes[0]]};
  const entry={id:"guess-entry",userId:"me",itemId:"film",entryTypeId:"expectation",values:{guess:3}} as Entry;
  try {
    await act(async()=>ui.root.render(withIntl(<ParticipantChallengeScreen challenge={value} entries={[entry]} user={{id:"me"} as never} tab="today" onTab={()=>undefined} onBack={()=>undefined} onSaveEntry={async()=>undefined} onDeleteEntry={async()=>{deletes++;}} />)));
    assert.equal(ui.hasSave(),false);
    await act(async()=>ui.button("Editar resposta").click());
    await act(async()=>document.querySelector<HTMLButtonElement>('#entry-type-expectation button[aria-label="Nota 3"]')!.click());
    await act(async()=>ui.save().click());
    assert.equal(deletes,1);
    assert.equal(document.querySelector('button[aria-label="Editar resposta"]') === null, true);
    assert.equal(document.querySelector('button[aria-label="Cancelar"]') === null, true);
    assert.equal(ui.save().disabled,true);
    assert.equal(document.querySelector<HTMLButtonElement>('#entry-type-expectation button[aria-label="Nota 4"]')!.disabled,false,"the empty form is ready to answer again");
  } finally {await ui.cleanup();}
});
