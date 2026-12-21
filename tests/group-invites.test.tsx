import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { act, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";

import { GroupScreen } from "../app/goa/screens/group";
import type { GroupInviteResult } from "../app/goa/types";
import { Toaster } from "../app/goa/ui";
import { withIntl } from "./helpers/intl";

function setup() {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  const originalFormData = globalThis.FormData;
  Object.assign(globalThis, {
    window: dom.window, document: dom.window.document, FormData: dom.window.FormData,
    HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true,
  });
  dom.window.HTMLDialogElement.prototype.showModal = () => undefined;
  dom.window.HTMLDialogElement.prototype.close = () => undefined;
  // jsdom has no popovers; the selects and menus only need the calls to exist.
  Object.assign(dom.window.HTMLElement.prototype, { showPopover: () => undefined, hidePopover: () => undefined });
  const root = createRoot(document.getElementById("root")!);
  return {
    dom,
    root,
    cleanup: async () => {
      await act(async () => root.unmount());
      dom.window.close();
      globalThis.FormData = originalFormData;
    },
  };
}

const noop = () => undefined;
const noopAsync = async () => undefined;
const pending = { id: "pending", name: "Outra", username: "outra", createdAt: "2026-11-20T12:00:00Z" };
const group = { id: "g", name: "Grupo", role: "owner", members: [{ id: "u", name: "Teste", username: "teste", role: "participant" }] } satisfies ComponentProps<typeof GroupScreen>["group"];

function groupScreen(props: Partial<ComponentProps<typeof GroupScreen>>) {
  return (
    <GroupScreen
      group={group} challenges={[]} challengeLimit={10} pendingRequests={[pending]}
      onBack={noop} onCreateChallenge={noop} onQuickCreate={noop} onOpenChallenge={noop} onOpenCatalog={noop}
      onCreateInvite={async () => ({ url: "http://localhost/invite" })}
      onInviteByUsername={async () => ({ groupId: group.id, status: "already_member", member: group.members[0] })}
      onCancelRequest={noopAsync} onUpdateGroup={noopAsync}
      {...props}
    />
  );
}

const menuItem = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((item) => item.textContent === label) ?? null;
const openMembers = () => menuItem("Membros")!.click();

test("the group header uses at most three member circles alongside the invite button", async () => {
  const { root, cleanup } = setup();
  const members = Array.from({ length: 4 }, (_, index) => ({
    ...group.members[0],
    id: `member-${index}`,
    name: `Pessoa ${index}`,
  }));
  try {
    await act(async () => root.render(withIntl(groupScreen({ group: { ...group, members } }))));
    const invite = document.querySelector<HTMLButtonElement>('button[aria-label="Convidar pessoas"]');
    const stack = invite?.parentElement;
    assert.ok(stack);
    assert.equal(stack.children.length, 4);
    assert.equal(stack.querySelectorAll("span[title]").length, 2);
    assert.equal(invite.previousElementSibling?.textContent, "+2");
  } finally {
    await cleanup();
  }
});

test("the invite window names where its link leads: the group, or one of its running challenges", async () => {
  const { root, cleanup } = setup();
  const created: Array<{ challengeId?: string; replacesInviteId?: string }> = [];
  const challenge = (id: string, title: string, status: "active" | "draft") => ({ id, title, status, groupId: "g" }) as unknown as ComponentProps<typeof GroupScreen>["challenges"][number];
  const onCreateInvite: ComponentProps<typeof GroupScreen>["onCreateInvite"] = async (payload) => {
    created.push({ challengeId: payload.challengeId, replacesInviteId: payload.replacesInviteId });
    return { id: `link-${created.length}`, url: `http://localhost/invites/${created.length}` };
  };
  try {
    await act(async () => root.render(withIntl(groupScreen({ onCreateInvite, challenges: [challenge("films", "Doze filmes", "active"), challenge("later", "Rascunho", "draft")] }))));
    await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Convidar pessoas"]')!.click());
    const dialog = document.querySelector("dialog")!;
    const options = () => [...dialog.querySelectorAll<HTMLButtonElement>('[aria-label="Quem abrir o link entra em"] [role="option"]')];
    assert.deepEqual(options().map((option) => option.textContent), ["Grupo (só o grupo)", "Doze filmes"]);
    assert.match(dialog.textContent ?? "", /entra no grupo(?! e)/);
    await act(async () => options()[1].click());
    // Nobody had the first link yet, so the one to the challenge takes its place.
    assert.deepEqual(created, [{ challengeId: undefined, replacesInviteId: undefined }, { challengeId: "films", replacesInviteId: "link-1" }]);
    assert.equal(dialog.querySelector<HTMLInputElement>("input[readonly]")?.value, "http://localhost/invites/2");
    assert.match(dialog.textContent ?? "", /entra no grupo e no desafio/);
  } finally {
    await cleanup();
  }
});

test("rapid @-invite submits send once and closing the dialog does not replay feedback", async () => {
  const { dom, root, cleanup } = setup();
  const submissions: string[] = [];
  let finish!: (result: GroupInviteResult) => void;
  const invited = new Promise<GroupInviteResult>((resolve) => { finish = resolve; });
  try {
    await act(async () => root.render(withIntl(
      <>
        <Toaster />
        {groupScreen({ onInviteByUsername: (username) => { submissions.push(username); return invited; } })}
      </>,
    )));
    await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Convidar pessoas"]')!.click());
    const input = document.querySelector<HTMLInputElement>('input[name="username"]')!;
    input.value = "@teste";
    const form = input.form!;
    await act(async () => {
      form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
    });
    assert.deepEqual(submissions, ["@teste"]);
    await act(async () => finish({ groupId: "g", status: "requested", member: { id: "u", name: "Teste", username: "teste", role: "participant" } }));
    assert.equal(input.value, "");
    const toastCount = () => [...document.querySelectorAll('[role="status"]')].filter((toast) => toast.textContent?.includes("Convite enviado para @teste.")).length;
    assert.equal(toastCount(), 1);
    await act(async () => document.querySelector<HTMLButtonElement>('dialog button[aria-label="Fechar"]')!.click());
    assert.equal(toastCount(), 1);
  } finally {
    await cleanup();
  }
});

test("the members window lists every member and, for those who run the group, the pending invitations", async () => {
  const { root, cleanup } = setup();
  const members = Array.from({ length: 6 }, (_, index) => ({
    ...group.members[0], id: `member-${index}`, name: `Pessoa ${index + 1}`,
  }));
  const pendingRequests = Array.from({ length: 5 }, (_, index) => ({
    ...pending, id: `invite-${index}`, name: `Convidada ${index + 1}`,
  }));
  const names = () => [...document.querySelectorAll("dialog li strong")].map((name) => name.textContent);
  try {
    await act(async () => root.render(withIntl(groupScreen({ group: { ...group, members }, pendingRequests }))));
    // The page itself no longer lists people.
    assert.equal(document.querySelector("li strong") === null, true);
    await act(async () => openMembers());
    assert.equal(document.querySelector("dialog h2")?.textContent, "Membros");
    assert.deepEqual(names(), [...members.map((member) => member.name), ...pendingRequests.map((request) => request.name)]);
  } finally {
    await cleanup();
  }
});

test("role changes run directly while removals and cancellations confirm inside the dialog", async () => {
  const { root, cleanup } = setup();
  const calls: string[] = [];
  const findButton = (label: string, scope: ParentNode = document) => {
    const button = [...scope.querySelectorAll("button")].find((node) => node.textContent?.includes(label));
    assert.ok(button, `button ${label} exists`);
    return button;
  };
  const handlers = {
    onSetMemberRole: async (id, role) => { calls.push(`role:${id}:${role}`); },
    onRemoveMember: async (id) => { calls.push(`remove:${id}`); },
    onCancelRequest: async (id) => { calls.push(`cancel:${id}`); },
  } satisfies Partial<ComponentProps<typeof GroupScreen>>;
  try {
    await act(async () => root.render(withIntl(groupScreen(handlers))));
    await act(async () => openMembers());
    // Done with a person, the members window comes back.
    const backOnMembers = () => assert.equal(document.querySelector("dialog h2")?.textContent, "Membros");

    const confirm = async (row: string, title: string, action: string, confirmLabel: string, expectedCall: string) => {
      const rowButton = findButton(row);
      assert.equal(rowButton.getAttribute("aria-haspopup"), "dialog");
      await act(async () => rowButton.click());
      const dialog = document.querySelector("dialog")!;
      assert.equal(dialog.querySelector("h2")?.textContent, title);
      const callCount = calls.length;
      await act(async () => findButton(action, dialog).click());
      assert.equal(calls.length, callCount);
      assert.equal(document.querySelector("dialog") === dialog, true);
      assert.equal(findButton(action, dialog).getAttribute("aria-expanded"), "true");
      await act(async () => findButton(confirmLabel, dialog).click());
      assert.equal(calls.at(-1), expectedCall);
      backOnMembers();
    };

    // A participant carries no role word; only admins and the owner do.
    assert.doesNotMatch(findButton("@teste").textContent ?? "", /Participante/);
    await act(async () => findButton("@teste").click());
    const memberDialog = document.querySelector("dialog")!;
    const promote = findButton("Tornar admin", memberDialog);
    // Two actions share one row, the red one on the left.
    const removeButton = findButton("Remover do grupo", memberDialog);
    assert.equal(removeButton.parentElement === promote.parentElement, true);
    assert.equal(removeButton.nextElementSibling === promote, true);
    assert.equal(promote.hasAttribute("aria-expanded"), false);
    await act(async () => promote.click());
    assert.deepEqual(calls, ["role:u:admin"]);
    backOnMembers();

    await act(async () => root.render(withIntl(groupScreen({
      ...handlers,
      group: { ...group, members: [{ ...group.members[0], role: "admin" }] },
    }))));
    await act(async () => findButton("@teste").click());
    const demote = findButton("Tornar participante", document.querySelector("dialog")!);
    assert.equal(demote.hasAttribute("aria-expanded"), false);
    await act(async () => demote.click());
    assert.deepEqual(calls, ["role:u:admin", "role:u:participant"]);
    backOnMembers();
    await confirm("@teste", "Gerenciar Teste", "Remover do grupo", "Confirmar remoção", "remove:u");
    await confirm("@outra", "Convite para Outra", "Cancelar convite", "Confirmar cancelamento", "cancel:pending");

    await act(async () => root.render(withIntl(groupScreen({
      group: { ...group, role: "participant" },
    }))));
    const memberRow = [...document.querySelectorAll("li")].find((row) => row.textContent?.includes("@teste"));
    assert.ok(memberRow);
    assert.equal(memberRow.querySelector("button") === null, true);
    assert.doesNotMatch(document.body.textContent ?? "", /@outra/);
  } finally {
    await cleanup();
  }
});

test("the header menu offers edit, members and leave by role, and confirms leaving", async () => {
  const { root, cleanup } = setup();
  let leaves = 0;
  const onLeaveGroup = async () => { leaves += 1; };
  const button = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  const labels = () => [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent);
  try {
    await act(async () => root.render(withIntl(groupScreen({ onDeleteGroup: noopAsync }))));
    const trigger = button("Opções do grupo");
    assert.ok(trigger);
    assert.equal(trigger.getAttribute("aria-haspopup"), "menu");
    // The owner can't leave (ownership passes first) but can delete the group, last and in red.
    assert.deepEqual(labels(), ["Editar grupo", "Membros", "Excluir grupo"]);
    assert.ok(menuItem("Excluir grupo")!.classList.contains("text-[var(--danger)]"));
    await act(async () => menuItem("Editar grupo")!.click());
    const ownerDialog = document.querySelector("dialog")!;
    assert.ok(ownerDialog.querySelector("input"));
    // The edit window only saves or cancels; deleting lives in the menu.
    const save = ownerDialog.querySelector("button[type='submit']");
    const cancel = save?.parentElement?.querySelector<HTMLButtonElement>("button[type='button']");
    assert.ok(cancel);
    assert.equal(cancel.textContent, "Cancelar");
    assert.equal(cancel.nextElementSibling === save, true);
    assert.doesNotMatch(ownerDialog.textContent ?? "", /Excluir/);
    await act(async () => cancel.click());
    assert.equal(document.querySelector("dialog") === null, true);

    await act(async () => menuItem("Excluir grupo")!.click());
    const deleteDialog = document.querySelector("dialog")!;
    assert.equal(deleteDialog.querySelector("h2")?.textContent, "Excluir grupo?");
    assert.match(deleteDialog.textContent ?? "", /vai para a lixeira/);
    await act(async () => button("Fechar")!.click());

    await act(async () => root.render(withIntl(groupScreen({ group: { ...group, role: "admin" }, onLeaveGroup }))));
    // Leaving comes last, in red, under a rule.
    assert.deepEqual(labels(), ["Editar grupo", "Membros", "Sair do grupo"]);
    const leave = menuItem("Sair do grupo")!;
    assert.ok(leave.classList.contains("text-[var(--danger)]"));
    assert.equal(leave.previousElementSibling?.getAttribute("role"), "separator");
    await act(async () => menuItem("Editar grupo")!.click());
    const adminDialog = document.querySelector("dialog")!;
    assert.ok(adminDialog.querySelector("input"));
    assert.ok(adminDialog.querySelector(".overflow-y-auto"), "the body scrolls under a title that stays put");
    const saveBar = adminDialog.querySelector("button[type='submit']")?.parentElement;
    assert.ok(saveBar);
    assert.ok(saveBar.classList.contains("sticky"));
    assert.doesNotMatch(adminDialog.textContent ?? "", /Sair do grupo/);
    await act(async () => button("Fechar")!.click());

    await act(async () => root.render(withIntl(groupScreen({ group: { ...group, role: "participant" }, onLeaveGroup }))));
    assert.deepEqual(labels(), ["Membros", "Sair do grupo"]);
    await act(async () => menuItem("Sair do grupo")!.click());
    const memberDialog = document.querySelector("dialog")!;
    assert.equal(memberDialog.querySelector("h2")?.textContent, "Sair do grupo?");
    assert.match(memberDialog.textContent ?? "", /Tudo seu neste grupo é apagado\./);
    assert.equal(leaves, 0);
    const confirm = [...memberDialog.querySelectorAll("button")].find((action) => action.textContent === "Confirmar saída");
    assert.ok(confirm);
    await act(async () => confirm.click());
    assert.equal(leaves, 1);
    assert.equal(document.querySelector("dialog") === null, true);
  } finally {
    await cleanup();
  }
});
