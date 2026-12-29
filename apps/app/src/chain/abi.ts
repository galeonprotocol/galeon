// SPDX-License-Identifier: GPL-3.0-or-later
// The vault contract's encoding. It comes from the ABI that the contract workspace exports, so
// there is none until that export exists, and the app can't be built for a network.
import type { VaultBinding } from './binding.js'

export const vaultBinding: VaultBinding | undefined = undefined
