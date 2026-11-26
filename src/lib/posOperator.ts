// The staff member currently operating a POS terminal, verified by PIN.
// Held in module memory ONLY — never written to localStorage/sessionStorage —
// because these terminals are shared: a refresh or tab close must drop the
// session so the next person has to enter their own PIN. The server-side
// posSessions token is revoked on logout/idle-lock via pins.endSession.
export type PosOperator = {
  staffAccountId: string;
  username: string;
  displayName: string;
  role: string;
  photoUrl?: string;
  // Server-issued POS session token — required by all waiter/counter
  // mutations/queries so the client can't impersonate another staff member.
  sessionToken?: string;
  // When the server-side session expires (epoch ms) — the shell locks the
  // terminal back to the PIN pad at this time.
  sessionExpiresAt?: number;
};

let current: PosOperator | null = null;

export function getPosOperator(): PosOperator | null {
  return current;
}

export function setPosOperator(operator: PosOperator): void {
  current = operator;
}

export function clearPosOperator(): void {
  current = null;
}
