// SPDX-License-Identifier: GPL-3.0-or-later
// Choices about how the wallet treats money. Change them here, or pass others to `App`.

/**
 * Received payments below this are not used for a withdrawal, in millionths of a USDC. The
 * person can add them. Zero leaves none out.
 */
export const SMALL_PAYMENT = 1_000_000n
