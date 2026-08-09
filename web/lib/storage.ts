/** Own ship layout only ever exists in plaintext client-side — persist locally
 *  so a page reload after committing doesn't lose it (the contract never stores
 *  or returns plaintext board data). */
export function saveOwnBoard(gameId: string, bitmap: bigint) {
  localStorage.setItem(`darkwaters:board:${gameId}`, bitmap.toString());
}

export function loadOwnBoard(gameId: string): bigint | null {
  const raw = localStorage.getItem(`darkwaters:board:${gameId}`);
  return raw ? BigInt(raw) : null;
}
