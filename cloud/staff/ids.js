// An employee's key is their sign-in (it is their personal link), so it never leaves the server to anyone but the owner.
// Everyone else knows a person by this id, made from the key and of no use for signing in.
import { createHash } from 'node:crypto';

export const publicId = (key) => (key === 'owner' ? key : 'p_' + createHash('sha256').update('kanibar-staff-id ' + key).digest('base64url').slice(0, 20));

/** A record's id as it may be asked for: anything else (a path, an object) is not looked up. */
export const isId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(v);

/** The error as the caller may see it: the rules' own short words, never the database's (they name keys and paths). */
export const errorOut = (e) => (e?.constructor === Error && e.code === undefined && /^[a-z ]{3,40}$/.test(e.message) ? e.message : 'server error');
