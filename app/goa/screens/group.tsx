"use client";

import { StateButton } from "../state-button";

import { useTranslations } from "next-intl";
import { type FormEvent, useRef, useState } from "react";

import { ConfirmDialog, Dialog, InlineConfirmation, ModalActions } from "../dialog";
import { useGoaFormat } from "../format";
import { type CreateInvite, InviteDialog, useInviteLink } from "../invite-dialog";
import { CatalogShelfView } from "../catalog-shelf";
import { TasteMap } from "../taste-map";
import { useCatalogShelf } from "../libraries";
import { NewChallengeButton } from "../welcome";
import type { ChallengeSummary, GroupInviteResult, GroupSummary, Id, PendingGroupRequest } from "../types";
import { AvatarMark, BackButton, Button, cx, FaceEmptyState, Field, InlineSubmit, inputClass, Menu, SlidersIcon, StatusMessage } from "../ui";

import { canManage } from "../utils";
import { ActiveChallengeCard, ChallengeShelf } from "./dashboard";

const groupActionClass = "grid h-9 w-9 flex-none cursor-pointer place-items-center rounded-full text-[var(--muted)] transition hover:bg-[var(--hover)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--main)]/25";
const groupActionIconClass = "h-[18px] w-[18px]";
const groupAvatarClass = "size-7 place-items-center overflow-hidden rounded-full border-2 border-[var(--paper)]";
const groupAvatarOverlap = "-ml-3 sm:-ml-2";
const groupAvatarCountClass = cx(groupAvatarClass, "grid bg-[var(--wash-strong)] text-[10px] font-black text-[var(--muted)]");
const personRowClass = "flex w-full items-center justify-between gap-3 rounded-xl px-2 py-3 text-left";
const personRowButtonClass = cx(personRowClass, "cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]");
const memberRoleClass = "flex-none text-xs text-[var(--muted)]";

type SelectedPerson = { kind: "member"; id: Id } | { kind: "invite"; request: PendingGroupRequest };
type PersonAction = { label: string; confirmation?: { label: string; body: string }; danger?: boolean; run: () => Promise<void> };

function PersonRowIdentity({ name, detail }: { name: string; detail: string }) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      <span className="grid h-8 w-8 flex-none place-items-center overflow-hidden rounded-full bg-[var(--wash-strong)]">
        <AvatarMark />
      </span>
      <span className="min-w-0">
        <strong className="block truncate text-[13.5px] font-medium">{name}</strong>
        <small className="text-[var(--muted)]">{detail}</small>
      </span>
    </span>
  );
}

export function GroupScreen({
  group,
  challenges,
  pendingRequests,
  onBack,
  backLabel,
  onCreateChallenge,
  onQuickCreate,
  onOpenChallenge,
  onOpenCatalog,
  onCreateInvite,
  onInviteByUsername,
  onCancelRequest,
  onUpdateGroup,
  onDeleteGroup,
  onLeaveGroup,
  onSetMemberRole,
  onRemoveMember,
  challengeLimit,
}: {
  group: GroupSummary;
  challenges: ChallengeSummary[];
  challengeLimit: number;
  pendingRequests: PendingGroupRequest[];
  onBack: () => void;
  /** What the button says — the parent screen's name; falls back to plain "Back". */
  backLabel?: string;
  onCreateChallenge: () => void;
  /** The guided, question-by-question way to start a challenge here. */
  onQuickCreate: () => void;
  onOpenChallenge: (id: Id) => void;
  onOpenCatalog: () => void;
  onCreateInvite: CreateInvite;
  onInviteByUsername: (username: string) => Promise<GroupInviteResult>;
  onCancelRequest: (id: Id) => Promise<void>;
  onUpdateGroup: (payload: { name: string; description: string }) => Promise<void>;
  onDeleteGroup?: () => Promise<void>;
  /** Present for non-owners: leave the group. */
  onLeaveGroup?: () => Promise<void>;
  /** Present for owners: promote a participant to admin or demote an admin back. */
  onSetMemberRole?: (userId: Id, role: "admin" | "participant" | "owner") => Promise<void>;
  /** Present for those who run the group: ban a member (everything of theirs here is erased) or lift a ban. */
  /** Out of the group, their records erased, the same as leaving; an invite can bring them back. */
  onRemoveMember?: (userId: Id) => Promise<void>;
}) {
  const t = useTranslations("group");
  const canManageGroup = canManage(group.role);
  const canCreateChallenge = canManageGroup && challenges.length < challengeLimit;
  const tc = useTranslations("common");
  const tr = useTranslations("roles");
  const f = useGoaFormat();
  const [showInvite, setShowInvite] = useState(false);
  const [showGroupEdit, setShowGroupEdit] = useState(false);
  const [showMembers, setShowMembers] = useState(false);
  const [deletingGroup, setDeletingGroup] = useState(false);
  const [groupName, setGroupName] = useState(group.name);
  const [groupDescription, setGroupDescription] = useState(group.description ?? "");
  const inviteLink = useInviteLink(onCreateInvite);
  const memberActionRef = useRef(false);
  const [memberBusy, setMemberBusy] = useState(false);
  const [memberError, setMemberError] = useState<string | null>(null);
  const [memberSuccess, setMemberSuccess] = useState<string | null>(null);
  const catalogScope = { groupId: group.id };
  const shelfData = useCatalogShelf(catalogScope);
  const groupActionRef = useRef(false);
  const [groupBusy, setGroupBusy] = useState(false);
  const [groupError, setGroupError] = useState<string | null>(null);
  const [groupSuccess, setGroupSuccess] = useState<string | null>(null);
  const [selectedPerson, setSelectedPerson] = useState<SelectedPerson | null>(null);
  const [confirmation, setConfirmation] = useState<PersonAction | null>(null);
  const memberCount = group.memberCount ?? group.members?.length ?? 0;
  const headerMembers = (group.members ?? []).slice(0, memberCount > 3 ? 2 : 3);
  const remainingMemberCount = memberCount - headerMembers.length;
  const [leaving, setLeaving] = useState(false);

  const selectedMember = selectedPerson?.kind === "member" ? group.members?.find((member) => member.id === selectedPerson.id) : undefined;
  const selectedInvite = selectedPerson?.kind === "invite" ? selectedPerson.request : undefined;
  const person = selectedMember ?? selectedInvite;
  const personActions: PersonAction[] = [];
  if (selectedMember && selectedMember.role !== "owner") {
    // The role changes first, side by side; removing sits alone underneath.
    if (onSetMemberRole && group.role === "owner") {
      const promote = selectedMember.role !== "admin";
      personActions.push({
        label: t(promote ? "makeAdmin" : "makeParticipant"),
        run: () => onSetMemberRole(selectedMember.id, promote ? "admin" : "participant"),
      });
      if (selectedMember.role === "admin") {
        personActions.push({
          label: t("makeOwner"),
          confirmation: { label: t("confirmMakeOwner"), body: t("makeOwnerBody", { name: selectedMember.name }) },
          run: () => onSetMemberRole(selectedMember.id, "owner"),
        });
      }
    }
    if (onRemoveMember && (group.role === "owner" || selectedMember.role === "participant")) {
      personActions.push({
        label: t("removeMember"),
        confirmation: { label: t("confirmRemoveMember"), body: t("removeMemberBody", { name: selectedMember.name }) },
        danger: true,
        run: () => onRemoveMember(selectedMember.id),
      });
    }
  }
  if (selectedInvite && canManageGroup) {
    personActions.push({
      label: t("cancelInvite"),
      confirmation: { label: t("confirmCancelInvite"), body: t("cancelInviteConfirm", { name: selectedInvite.name }) },
      danger: true,
      run: async () => {
        await onCancelRequest(selectedInvite.id);
        setMemberSuccess(t("inviteCancelled"));
      },
    });
  }

  function openGroupEdit() {
    setGroupName(group.name);
    setGroupDescription(group.description ?? "");
    setGroupError(null);
    setGroupSuccess(null);
    setShowGroupEdit(true);
  }

  async function updateGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManageGroup || groupActionRef.current) return;
    groupActionRef.current = true;
    setGroupBusy(true);
    setGroupError(null);
    setGroupSuccess(null);
    try {
      await onUpdateGroup({ name: groupName.trim(), description: groupDescription.trim() });
      setGroupSuccess(t("updated"));
    } catch (cause) {
      setGroupError(f.error(cause));
    } finally {
      groupActionRef.current = false;
      setGroupBusy(false);
    }
  }

  function openInvite() {
    setShowInvite(true);
    inviteLink.ensure();
  }

  async function inviteMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (memberActionRef.current) return;
    const form = event.currentTarget;
    const username = String(new FormData(form).get("username") ?? "").trim();
    if (!username) return;
    memberActionRef.current = true;
    setMemberBusy(true);
    setMemberError(null);
    setMemberSuccess(null);
    try {
      const result = await onInviteByUsername(username);
      const handle = `@${result.member.username}`;
      setMemberSuccess(
        result.status === "requested" ? t("inviteRequested", { handle })
          : result.status === "already_pending" ? t("invitePending", { handle })
          : t("alreadyMember", { handle }),
      );
      form.reset();
    } catch (cause) {
      setMemberError(f.error(cause));
    } finally {
      memberActionRef.current = false;
      setMemberBusy(false);
    }
  }

  function selectPerson(person: SelectedPerson | null) {
    setSelectedPerson(person);
    setConfirmation(null);
    setMemberError(null);
  }

  async function runPersonAction(action: PersonAction) {
    if (memberActionRef.current) return;
    memberActionRef.current = true;
    setMemberBusy(true);
    setMemberError(null);
    setMemberSuccess(null);
    try {
      await action.run();
      selectPerson(null);
    } catch (cause) {
      setMemberError(f.error(cause));
    } finally {
      memberActionRef.current = false;
      setMemberBusy(false);
    }
  }

  const groupHeaderDescription = group.description || undefined;

  return (
    <main className="px-4 py-8 pb-24 sm:px-6 sm:py-12 lg:px-20">
      <BackButton onClick={onBack} label={backLabel ?? tc("back")} className="mb-6" />
      <StatusMessage error={memberError} success={memberSuccess} />

      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-3xl font-semibold tracking-[-0.03em] sm:text-[2rem]">{group.name}</h1>
          {groupHeaderDescription ? <p className="mt-2 max-w-[52ch] text-sm leading-6 text-[var(--muted)]">{groupHeaderDescription}</p> : null}
        </div>
      </div>

      <div className="mt-4 flex items-center gap-2 border-b border-[var(--line)] pb-5 sm:gap-3">
        <div className="flex shrink-0">
          {headerMembers.map((member, index) => (
            <span key={member.id} title={member.name} className={cx(groupAvatarClass, "grid bg-[var(--main-line)]", index > 0 && groupAvatarOverlap)}>
              <AvatarMark />
            </span>
          ))}
          {remainingMemberCount > 0 ? <span className={cx(groupAvatarCountClass, headerMembers.length > 0 && groupAvatarOverlap)}>+{remainingMemberCount}</span> : null}
          {/* An empty seat at the end of the faces: the quiet way in to inviting someone. */}
          {canManageGroup ? (
            <StateButton type="button" onClick={openInvite} aria-label={t("inviteTitle")} title={t("inviteTitle")} className={cx(groupAvatarClass, "grid cursor-pointer bg-[var(--canvas)] text-[var(--muted)] opacity-75 outline-1 outline-dashed -outline-offset-[3px] outline-[var(--line)] transition-opacity hover:opacity-100", memberCount > 0 && groupAvatarOverlap)}>
              <svg viewBox="0 0 16 16" className="h-3 w-3" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
            </StateButton>
          ) : null}
        </div>
        <span className="min-w-0 flex-1 truncate text-xs text-[var(--muted)]">{t("peopleCount", { count: memberCount })} · {tr(group.role)}</span>
        <Menu ariaLabel={t("groupMenu")} className={cx(groupActionClass, "hover:text-[var(--ink)] aria-expanded:bg-[var(--hover)] aria-expanded:text-[var(--ink)]")} items={[
          ...(canManageGroup ? [{ label: t("editToggleClosed"), onSelect: openGroupEdit }] : []),
          { label: t("membersTitle"), onSelect: () => setShowMembers(true) },
          ...(onDeleteGroup ? [{ label: t("deleteGroup"), danger: true, onSelect: () => setDeletingGroup(true) }] : []),
          ...(onLeaveGroup ? [{ label: t("leaveToggle"), danger: true, onSelect: () => setLeaving(true) }] : []),
        ]}>
          <SlidersIcon className={groupActionIconClass} />
        </Menu>
      </div>

      {deletingGroup && onDeleteGroup ? (
        <ConfirmDialog
          title={t("deleteTitle")}
          body={t("deleteConfirm", { name: group.name })}
          confirmLabel={tc("confirmDelete")}
          busyLabel={tc("deleting")}
          danger
          onClose={() => setDeletingGroup(false)}
          onConfirm={onDeleteGroup}
        />
      ) : null}

      {leaving && onLeaveGroup ? (
        <ConfirmDialog
          title={t("leaveTitle")}
          body={t("leaveConfirm")}
          confirmLabel={t("confirmLeave")}
          busyLabel={tc("wait")}
          danger
          onClose={() => setLeaving(false)}
          onConfirm={async () => {
            await onLeaveGroup();
            setLeaving(false);
          }}
        />
      ) : null}

      {/* The people, in a window of their own; picking one swaps it for that person's window, and closing that comes back here. */}
      {showMembers && !(canManageGroup && person) ? (
        <Dialog title={t("membersTitle")} onClose={() => setShowMembers(false)} busy={memberBusy}>
          {group.members?.length ? (
            <ul className="divide-y divide-[var(--line)]">
              {group.members.map((member) => {
                const content = (
                  <>
                    <PersonRowIdentity name={member.name} detail={`@${member.username}`} />
                    {member.role !== "participant" ? <span className={memberRoleClass}>{tr(member.role)}</span> : null}
                  </>
                );
                return (
                  <li key={member.id}>
                    {canManageGroup
                      ? <StateButton type="button" aria-haspopup="dialog" className={personRowButtonClass} onClick={() => selectPerson({ kind: "member", id: member.id })}>{content}</StateButton>
                      : <div className={personRowClass}>{content}</div>}
                  </li>
                );
              })}
            </ul>
          ) : <p className="text-sm leading-6 text-[var(--muted)]">{t("membersUnavailable")}</p>}
          {canManageGroup && pendingRequests.length ? (
            <div className="mt-6 border-t border-[var(--line)] pt-5">
              <h3 className="text-sm font-semibold">{t("pendingInvitesTitle")}</h3>
              <ul className="mt-2 divide-y divide-[var(--line)]">
                {pendingRequests.map((request) => (
                  <li key={request.id}>
                    <StateButton type="button" aria-haspopup="dialog" className={personRowButtonClass} onClick={() => selectPerson({ kind: "invite", request })}>
                      <PersonRowIdentity name={request.name} detail={t("pendingInviteMeta", { username: request.username, date: f.date(request.createdAt) })} />
                    </StateButton>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Dialog>
      ) : null}

      {canManageGroup && person ? (
        <Dialog title={t(selectedInvite ? "inviteDetailsTitle" : "memberDetailsTitle", { name: person.name })} busy={memberBusy} onClose={() => selectPerson(null)}>
          <div className="flex items-center gap-3 rounded-2xl bg-[var(--wash)] p-3">
            <span className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-full bg-[var(--wash-strong)]"><AvatarMark /></span>
            <p className="min-w-0 flex-1 break-words text-sm text-[var(--muted)]">
              {selectedInvite ? t("pendingInviteMeta", { username: person.username, date: f.date(selectedInvite.createdAt) }) : `@${person.username}`}
            </p>
            {selectedMember && selectedMember.role !== "participant" ? <span className={memberRoleClass}>{tr(selectedMember.role)}</span> : null}
          </div>
          {personActions.length ? (
            <div className="mt-6 space-y-3 border-t border-[var(--line)] pt-4">
              {/* Two actions share a row, the red one on the left; more than two split into the plain ones, then the red one. */}
              {(personActions.length <= 2
                ? [[...personActions.filter((action) => action.danger), ...personActions.filter((action) => !action.danger)]]
                : [personActions.filter((action) => !action.danger), personActions.filter((action) => action.danger)]
              ).map((row, index) => row.length ? (
                <ModalActions key={index}>
                  {row.map((action) => (
                    <Button key={action.label} variant={action.danger ? "danger" : "secondary"} className="whitespace-nowrap !px-3" disabled={memberBusy} aria-expanded={action.confirmation ? confirmation?.label === action.label : undefined} onClick={() => {
                      if (!action.confirmation) {
                        setConfirmation(null);
                        void runPersonAction(action);
                        return;
                      }
                      setMemberError(null);
                      setConfirmation(confirmation?.label === action.label ? null : action);
                    }}>
                      {action.label}
                    </Button>
                  ))}
                </ModalActions>
              ) : null)}
            </div>
          ) : null}
          {confirmation?.confirmation ? (
            <div className="mt-4">
              <InlineConfirmation
                key={confirmation.label}
                body={confirmation.confirmation.body}
                danger={confirmation.danger}
                busy={memberBusy}
                label={memberBusy ? tc("saving") : confirmation.confirmation.label}
                onConfirm={() => void runPersonAction(confirmation)}
              />
            </div>
          ) : null}
        </Dialog>
      ) : null}

      {showGroupEdit && canManageGroup ? (
        <Dialog title={t("editTitle")} onClose={() => setShowGroupEdit(false)} busy={groupBusy} stickyActions>
          <form className="space-y-5" onSubmit={updateGroup}>
            <Field label={t("nameLabel")}><input className={inputClass} value={groupName} onChange={(event) => setGroupName(event.target.value)} disabled={groupBusy} required maxLength={120} /></Field>
            <Field label={t("descriptionLabel")} optional><textarea className={inputClass} rows={3} value={groupDescription} onChange={(event) => setGroupDescription(event.target.value)} disabled={groupBusy} maxLength={1000} placeholder={t("descriptionPlaceholder")} /></Field>
            <StatusMessage error={groupError} success={groupSuccess} />
            <ModalActions className="border-t border-[var(--line)] pt-4" sticky>
              <Button type="button" variant="secondary" disabled={groupBusy} onClick={() => setShowGroupEdit(false)}>{tc("cancel")}</Button>
              <Button type="submit" disabled={groupBusy}>{groupBusy ? tc("saving") : tc("save")}</Button>
            </ModalActions>
          </form>
        </Dialog>
      ) : null}

      {showInvite ? (
        <InviteDialog title={t("inviteTitle")} groupName={group.name} link={inviteLink} busy={memberBusy} onClose={() => setShowInvite(false)}
          challenges={challenges.filter((challenge) => challenge.status === "active")}>
          <form onSubmit={inviteMember} className="mt-6">
            <div className="flex min-h-[46px] items-center gap-1 rounded-full border border-[var(--control-line)] py-1 pl-4 pr-1 transition duration-300 ease-[cubic-bezier(0.22,0.61,0.36,1)] focus-within:border-[var(--field-focus)] focus-within:shadow-[0_0_0_2px_var(--field-halo)]">
              <input className="min-h-9 min-w-0 flex-1 bg-transparent text-sm text-[var(--ink)] outline-none placeholder:text-[var(--muted)]" name="username" placeholder={t("inviteUsernamePlaceholder")} aria-label={t("inviteUsernameLabel")} required maxLength={33} disabled={memberBusy} spellCheck={false} />
              <InlineSubmit label={t("sendInvite")} disabled={memberBusy} />
            </div>
          </form>
        </InviteDialog>
      ) : null}

      <div className="mt-8 space-y-12">
        <ChallengeShelf
          title={t("challengesTitle")}
          challenges={challenges}
          actions={canCreateChallenge ? <NewChallengeButton label={tc("newChallengePill")} onChat={onQuickCreate} onManual={onCreateChallenge} /> : undefined}
          empty={<div className="w-full"><FaceEmptyState title={t("noChallengesTitle")} compact /></div>}
          renderCard={(challenge) => <ActiveChallengeCard key={challenge.id} challenge={challenge} onOpen={onOpenChallenge} />}
        />

        <CatalogShelfView scope={catalogScope} canManage={canManage(group.role)} data={shelfData} onOpenCatalog={onOpenCatalog} />

        {memberCount > 1 ? <TasteMap groupId={group.id} youLabel={t("tasteYou")} /> : null}
      </div>
    </main>
  );
}
