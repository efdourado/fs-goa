import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";

import { timestamptz } from "./columns";

export const users = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    displayName: text("display_name").notNull(),
    username: text("username").notNull(),
    usernameNormalized: text("username_normalized").notNull(),
    email: text("email"),
    emailNormalized: text("email_normalized"),
    // Set when a sign-in provider vouched for the e-mail; only then may another provider join on the e-mail alone.
    emailVerifiedAt: timestamptz("email_verified_at"),
    // Null for an account born from Google / Apple that never set a password.
    passwordHash: text("password_hash"),
    passwordChangedAt: timestamptz("password_changed_at").defaultNow().notNull(),
    platformAdmin: boolean("platform_admin").notNull().default(false),
    disabledAt: timestamptz("disabled_at"),
    // Reversible self-service "deactivate account" — separate from disabledAt
    // (an admin ban) so logging back in reactivates without lifting a ban.
    deactivatedAt: timestamptz("deactivated_at"),
    deletedAt: timestamptz("deleted_at"),
    createdAt: timestamptz("created_at").defaultNow().notNull(),
    updatedAt: timestamptz("updated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("users_username_normalized_uidx").on(table.usernameNormalized),
    uniqueIndex("users_email_normalized_uidx")
      .on(table.emailNormalized)
      .where(sql`${table.emailNormalized} is not null`),
    check(
      "users_username_normalized_check",
      sql`${table.usernameNormalized} ~ '^[a-z0-9][a-z0-9._-]{2,31}$'`,
    ),
    check(
      "users_display_name_check",
      sql`char_length(btrim(${table.displayName})) between 1 and 80`,
    ),
    check("users_username_check", sql`char_length(${table.username}) between 3 and 32`),
    // /admin lists the newest accounts first, a page at a time.
    index("users_created_idx").on(table.createdAt.desc(), table.id),
  ],
);

/** A Google / Apple account joined to a Goa account: (provider, subject) is the provider's stable user id. */
export const userIdentities = pgTable(
  "user_identities",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    subject: text("subject").notNull(),
    email: text("email"),
    createdAt: timestamptz("created_at").defaultNow().notNull(),
    lastUsedAt: timestamptz("last_used_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("user_identities_provider_subject_uidx").on(table.provider, table.subject),
    uniqueIndex("user_identities_user_provider_uidx").on(table.userId, table.provider),
    check("user_identities_provider_check", sql`${table.provider} in ('google', 'apple')`),
    check("user_identities_subject_check", sql`char_length(${table.subject}) between 1 and 255`),
  ],
);

/** A provider sign-in waiting on the person: a username to pick, or the password of the account holding the e-mail. */
export const oauthPending = pgTable(
  "oauth_pending",
  {
    tokenHash: text("token_hash").primaryKey(),
    provider: text("provider").notNull(),
    subject: text("subject").notNull(),
    email: text("email"),
    emailVerified: boolean("email_verified").notNull().default(false),
    name: text("name"),
    linkUserId: text("link_user_id").references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamptz("created_at").defaultNow().notNull(),
    expiresAt: timestamptz("expires_at").notNull(),
  },
  (table) => [
    index("oauth_pending_expires_at_idx").on(table.expiresAt),
    check("oauth_pending_provider_check", sql`${table.provider} in ('google', 'apple')`),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    createdAt: timestamptz("created_at").defaultNow().notNull(),
    expiresAt: timestamptz("expires_at").notNull(),
    lastSeenAt: timestamptz("last_seen_at").defaultNow().notNull(),
    revokedAt: timestamptz("revoked_at"),
    revokeReason: text("revoke_reason"),
    rotatedFromSessionId: text("rotated_from_session_id"),
  },
  (table) => [
    unique("sessions_token_hash_unique").on(table.tokenHash),
    unique("sessions_rotated_from_unique").on(table.rotatedFromSessionId),
    foreignKey({
      name: "sessions_rotated_from_fk",
      columns: [table.rotatedFromSessionId],
      foreignColumns: [table.id],
    }).onDelete("set null"),
    index("sessions_user_active_idx").on(table.userId, table.revokedAt),
    index("sessions_expires_at_idx").on(table.expiresAt),
    check(
      "sessions_token_hash_check",
      sql`${table.tokenHash} ~ '^[A-Za-z0-9_-]{43}$'`,
    ),
    check("sessions_expiry_check", sql`${table.expiresAt} > ${table.createdAt}`),
    check(
      "sessions_revocation_check",
      sql`${table.revokedAt} is null or ${table.revokedAt} >= ${table.createdAt}`,
    ),
  ],
);

/**
 * Fixed-window counters behind `lib/rate-limit.ts`: one row per key ("ip:login:1.2.3.4", "user:write:<id>") — the
 * window it started and how many requests landed in it. Rows of finished windows are pruned as it goes.
 */
export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").primaryKey(),
    windowStartedAt: timestamptz("window_started_at").defaultNow().notNull(),
    hits: integer("hits").notNull().default(0),
  },
  (table) => [index("rate_limits_window_started_at_idx").on(table.windowStartedAt)],
);

// This table deliberately does not reference users: unknown identifiers must be
// rate-limited exactly like existing ones, without leaking account existence.
// The key is a normalized username OR e-mail (login accepts either), so the
// check only bounds length rather than matching the username grammar.
export const loginAttempts = pgTable(
  "login_attempts",
  {
    usernameNormalized: text("username_normalized").primaryKey(),
    windowStartedAt: timestamptz("window_started_at").defaultNow().notNull(),
    failureCount: integer("failure_count").notNull().default(0),
    lockedUntil: timestamptz("locked_until"),
  },
  (table) => [
    index("login_attempts_locked_until_idx").on(table.lockedUntil),
    check(
      "login_attempts_identifier_check",
      sql`char_length(btrim(${table.usernameNormalized})) between 1 and 254`,
    ),
    check("login_attempts_failure_count_check", sql`${table.failureCount} >= 0`),
    check(
      "login_attempts_lock_window_check",
      sql`${table.lockedUntil} is null or ${table.lockedUntil} >= ${table.windowStartedAt}`,
    ),
  ],
);

// Single-use "new password" links a platform admin hands to a person (by message, there is no e-mail
// channel). Only the SHA-256 (base64url) of the token is stored; the raw token lives only in the link.
export const passwordResetTokens = pgTable(
  "password_reset_tokens",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    createdAt: timestamptz("created_at").defaultNow().notNull(),
    expiresAt: timestamptz("expires_at").notNull(),
    usedAt: timestamptz("used_at"),
  },
  (table) => [
    unique("password_reset_tokens_token_hash_unique").on(table.tokenHash),
    index("password_reset_tokens_user_active_idx").on(table.userId, table.usedAt),
    check(
      "password_reset_tokens_token_hash_check",
      sql`${table.tokenHash} ~ '^[A-Za-z0-9_-]{43}$'`,
    ),
    check(
      "password_reset_tokens_expiry_check",
      sql`${table.expiresAt} > ${table.createdAt}`,
    ),
    check(
      "password_reset_tokens_used_at_check",
      sql`${table.usedAt} is null or ${table.usedAt} >= ${table.createdAt}`,
    ),
  ],
);


/** What a platform admin did to someone's account (a new-password link, a ban, admin access): no content. */
export const adminActions = pgTable(
  "admin_actions",
  {
    id: text("id").primaryKey(),
    actorUserId: text("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    targetUserId: text("target_user_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    createdAt: timestamptz("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("admin_actions_created_idx").on(table.createdAt),
    check("admin_actions_action_check", sql`char_length(btrim(${table.action})) between 1 and 60`),
  ],
);
