// SPDX-License-Identifier: GPL-3.0-or-later
// Runs circom 2.2.3 from its official release, checked against a pinned hash.
import { execFileSync } from 'node:child_process'
import { chmodSync } from 'node:fs'
import { download } from './files.mjs'

export const CIRCOM_VERSION = '2.2.3'
const RELEASE = `https://github.com/iden3/circom/releases/download/v${CIRCOM_VERSION}/`
// The release has one macOS build, for Intel. Apple silicon runs it through Rosetta.
const BUILDS = {
  'linux-x64': [
    'circom-linux-amd64',
    '85342c7ff332d948df7c0c50ecf201e6129349aef550ce873f3c811b79fe53a3',
  ],
  darwin: [
    'circom-macos-amd64',
    'e006332b3fe225f11c3b87bd2debbf5d7f568d6efbde25e5a6a12cd6988c8ecb',
  ],
}

export function circomBuild(platform, arch) {
  const build = BUILDS[platform] ?? BUILDS[`${platform}-${arch}`]
  if (!build) throw new Error(`circom ${CIRCOM_VERSION} has no release for ${platform} ${arch}`)
  return build
}

export function circom(args) {
  const [name, pin] = circomBuild(process.platform, process.arch)
  const path = download(`${name}-${CIRCOM_VERSION}`, RELEASE + name, pin)
  chmodSync(path, 0o755)
  execFileSync(path, args, { stdio: ['ignore', 'pipe', 'inherit'] })
}
