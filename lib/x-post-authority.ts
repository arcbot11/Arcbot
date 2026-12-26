import { ARC_COMMAND_AUTHORIZATION_MS } from './arc/social-timing';

export type AuthoritativeXPost = {
  id: string;
  text: string;
  created_at?: string;
  edit_history_tweet_ids?: string[];
  note_tweet?: { text: string; entities?: { urls?: Array<{ url: string; expanded_url?: string; unwound_url?: string }> } };
  entities?: { urls?: Array<{ url: string; expanded_url?: string; unwound_url?: string }> };
};

/** X snowflakes bind the creation time even if a legacy row has no timestamp. */
export function xPostTimestamp(id: string): number | null {
  if (!/^\d{15,22}$/.test(id)) return null;
  const at = Number((BigInt(id) >> 22n) + 1288834974657n);
  return Number.isSafeInteger(at) ? at : null;
}
export function xPostAuthority<T extends AuthoritativeXPost>(post: T, now = Date.now()) {
  const ids = post.edit_history_tweet_ids ?? [post.id];
  if (!ids.length || ids.length > 10 || !ids.includes(post.id) || ids.some(id => xPostTimestamp(id) === null)) throw Error('X post identity unavailable');
  const editIds = [...new Set(ids)].sort((a, b) => BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0);
  const rootPostId = editIds[0], postedAt = xPostTimestamp(rootPostId)!;
  const observedAt = post.created_at === undefined ? xPostTimestamp(post.id)! : Date.parse(post.created_at);
  if (!Number.isFinite(observedAt) || Math.abs(observedAt - xPostTimestamp(post.id)!) > 2_000 || postedAt > now + 2_000) throw Error('X post timestamp unavailable');
  const note = post.note_tweet;
  if (note && (typeof note.text !== 'string' || !note.text.trim())) throw Error('Full X post text unavailable');
  if (!note && /(?:…|\.\.\.)\s+https:\/\/t\.co\/\S+\s*$/.test(post.text)) throw Error('Full X post text unavailable');
  return { rootPostId, editIds, postedAt, fresh: now - postedAt <= ARC_COMMAND_AUTHORIZATION_MS,
    post: { ...post, text: note?.text ?? post.text, entities: note ? note.entities : post.entities } };
}
