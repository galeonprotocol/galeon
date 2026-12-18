// SPDX-License-Identifier: GPL-3.0-or-later

/** Every rejection the library raises. The message is the stable reason code. */
export class WalletError extends Error {
  readonly reason: string

  constructor(reason: string) {
    super(reason)
    this.name = 'WalletError'
    this.reason = reason
  }
}

/** Throws a {@link WalletError} with `reason` unless `test` holds. */
export function check(test: unknown, reason: string): asserts test {
  if (!test) throw new WalletError(reason)
}
