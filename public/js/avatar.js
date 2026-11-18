// Avatar values, shared by the server (rooms.js) and the browser (progress.js), so both sides accept
// and draw exactly the same things. No DOM, no imports.
//
// An avatar is cosmetic: an id like "fox" / "engine-tram" (mapped to a picture by progress.js AVATARS,
// unknown ids from a newer client fall back to the colour dot) or one raw emoji. Engine avatars are
// a claim the player makes about their own Garage, which only lives on their device: the server does not
// (and cannot) check it, so an engine badge never proves an unlock and nothing may depend on it.

/** Avatar ids: what the picker sends. */
export const AVATAR_ID = /^[a-z0-9][a-z0-9_-]{0,23}$/i;
/**
 * Longest raw-emoji avatar in UTF-16 code units. One emoji sequence only (see ONE_EMOJI): the longest
 * common ones fit (a family of four is 11, a kiss with two skin tones 15, the Scotland flag 14).
 */
export const MAX_EMOJI_UNITS = 16;
// only (assigned) emoji characters and the components that build emoji sequences: ZWJ, VS16, skin
// tones, tags, the keycap mark, regional indicators
const EMOJI_ONLY = /^[\p{Emoji}\p{Emoji_Component}]+$/u;
// something that draws: an emoji that is not just a sequence component (ZWJ, VS16, skin tone, tag, digit,
// #, *, a single regional indicator), a flag (two regional indicators) or a keycap (1️⃣, #️⃣)
const VISIBLE = /(?!\p{Emoji_Component})\p{Emoji}|\p{Regional_Indicator}{2}|[0-9#*]️?⃣/u;
// Exactly one emoji, i.e. one grapheme cluster, so the round badge always holds a single glyph (several
// emoji would wrap or spill into the name / leaderboard row). It is a keycap (1️⃣), a flag (two regional
// indicators), or pictographic emoji joined by ZWJ (👨‍👩‍👧‍👦, 🏳️‍🌈), each with an optional skin tone (only on
// a modifier base) or VS16 and an optional tag sequence (🏴 + tags = a subdivision flag). Only pictographs
// join (Unicode grapheme rule GB11): a ZWJ next to a keycap or a flag does not, and two emoji side by side
// (🦊🦊, 🇭🇰🇭🇰, 1️⃣2️⃣, 🦊🏽) are two glyphs: all refused. The same regex on server and browser (no
// Intl.Segmenter, whose answer could differ by runtime / ICU version; the tests use it as an oracle).
const PICT = String.raw`(?:(?:\p{Emoji_Modifier_Base}\p{Emoji_Modifier}|(?=\p{Extended_Pictographic})\p{Emoji}️?)(?:[\u{E0020}-\u{E007E}]+\u{E007F})?)`;
const ONE_EMOJI = new RegExp(String.raw`^(?:[0-9#*]️?⃣|\p{Regional_Indicator}{2}|${PICT}(?:‍${PICT})*)$`, 'u');

/** A raw-emoji avatar that shows exactly one emoji (never a lone joiner, selector or modifier, never two). */
export function isEmojiAvatar(v) {
  return typeof v === 'string' && v.length > 0 && v.length <= MAX_EMOJI_UNITS && EMOJI_ONLY.test(v) && VISIBLE.test(v) && ONE_EMOJI.test(v);
}

/** The avatar to keep for a client value: an id, a visible emoji, or null (dropped). */
export function cleanAvatar(v) {
  if (typeof v !== 'string') return null;
  if (AVATAR_ID.test(v)) return v;
  return isEmojiAvatar(v) ? v : null;
}
