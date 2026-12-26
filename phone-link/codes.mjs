// @ts-check
/** The four letters that name a room. No vowels, so no code spells a word. */
export const ROOM_LETTERS = 'BCDFGHJKLMNPQRSTVWXZ';
export const ROOM_RE = /^[BCDFGHJKLMNPQRSTVWXZ]{4}$/;
/** @param {string} [letters] */
export const newCode = (letters = ROOM_LETTERS) => Array.from({ length: 4 }, () => letters[Math.floor(Math.random() * letters.length)]).join('');
