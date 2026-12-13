import {eq} from 'drizzle-orm';
import {db} from './index.ts';
import {authUsernames, users} from './schema.ts';

const USERNAME_REGEX = /^[a-zA-Z0-9._-]{3,30}$/;

export function normalizeUsername(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!USERNAME_REGEX.test(trimmed)) return null;
  return trimmed.toLowerCase();
}

export async function getOrCreateUser(
  uid: string,
  email: string,
  displayName?: string,
) {
  try {
    const safeName = (displayName || email.split('@')[0] || 'Cloud Operator').slice(0, 100);
    const result = await db
      .insert(users)
      .values({
        uid,
        email,
        displayName: safeName,
        role: 'Cloud Architect',
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          displayName: safeName,
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    console.error('Failed to sync user profile:', error);
    throw new Error('Unable to synchronize user account.', {cause: error});
  }
}

export async function isUsernameAvailable(rawUsername: string): Promise<boolean> {
  const normalized = normalizeUsername(rawUsername);
  if (!normalized) return false;
  const rows = await db
    .select({uid: authUsernames.uid})
    .from(authUsernames)
    .where(eq(authUsernames.username, normalized))
    .limit(1);
  return rows.length === 0;
}

export async function registerUsernameForUser(
  uid: string,
  email: string,
  rawUsername: string,
): Promise<
  | {ok: true; username: string; displayName: string}
  | {ok: false; reason: string; status: number}
> {
  const cleanDisplay = rawUsername.trim().slice(0, 30);
  const normalized = normalizeUsername(cleanDisplay);
  if (!normalized) {
    return {
      ok: false,
      status: 400,
      reason: 'Username must be 3–30 characters using letters, numbers, dots, underscores, or hyphens.',
    };
  }

  const existing = await db
    .select({uid: authUsernames.uid})
    .from(authUsernames)
    .where(eq(authUsernames.username, normalized))
    .limit(1);

  if (existing.length > 0 && existing[0].uid !== uid) {
    return {
      ok: false,
      status: 409,
      reason: 'That username is already taken. Please choose another username.',
    };
  }

  await db
    .insert(authUsernames)
    .values({
      uid,
      username: normalized,
      displayName: cleanDisplay,
      email,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: authUsernames.uid,
      set: {
        username: normalized,
        displayName: cleanDisplay,
        email,
        updatedAt: new Date(),
      },
    });

  return {ok: true, username: normalized, displayName: cleanDisplay};
}

export async function getUserByUsername(rawUsername: string) {
  const normalized = normalizeUsername(rawUsername);
  if (!normalized) return null;
  const rows = await db
    .select()
    .from(authUsernames)
    .where(eq(authUsernames.username, normalized))
    .limit(1);
  return rows[0] ?? null;
}

export async function getUserByUid(uid: string) {
  try {
    const rows = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Failed to query user by UID:', error);
    throw new Error('Unable to fetch user record.', {cause: error});
  }
}
