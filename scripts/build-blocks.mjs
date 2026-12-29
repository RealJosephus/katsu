import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const crate = resolve('crates/blocks')
const target = resolve(process.env.CARGO_TARGET_DIR || join(crate, 'target'))
const platform = 'wasm32-unknown-unknown'
execFileSync(
  'cargo',
  [
    'build',
    '--manifest-path',
    join(crate, 'Cargo.toml'),
    '--target-dir',
    target,
    '--target',
    platform,
    '--release',
    '--locked',
  ],
  { stdio: 'inherit' },
)
const bytes = readFileSync(join(target, platform, 'release', 'katsu_blocks.wasm'))
if (!WebAssembly.validate(bytes)) throw new Error('Invalid WebAssembly decoder')
const output = resolve('src/assets/generated')
const file = join(output, 'blocks.wasm')
mkdirSync(output, { recursive: true })
let existing
try {
  existing = readFileSync(file)
} catch (error) {
  if (error.code !== 'ENOENT') throw error
}
if (!existing?.equals(bytes)) writeFileSync(file, bytes)
