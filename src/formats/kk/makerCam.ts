import type { MakerCamera } from '../../scene/makerCamera'

export type MakerShot = Pick<MakerCamera, 'target' | 'pitch' | 'yaw' | 'distance' | 'fov'>
export interface MakerCam {
  readonly enabled: boolean
  readonly x: number
  readonly y: number
  readonly scaled: boolean
  readonly passThrough: boolean
  readonly swap: boolean
  readonly hideOnCapture: boolean
  readonly count: number
  readonly startup: number
  readonly saved: readonly MakerShot[]
}

function number(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(Math.fround(value)))
    throw new Error('Invalid MakerCam number')
  return Math.fround(value)
}
function readShot(input: unknown): MakerShot {
  if (!input || typeof input !== 'object') throw new Error('Invalid MakerCam slot')
  const { Pos, Dir, Rot, Fov } = input as Record<string, unknown>
  function vector(value: unknown) {
    if (!value || typeof value !== 'object') throw new Error('Missing MakerCam vector')
    const { x, y, z } = value as Record<string, unknown>
    return [number(x), number(y), number(z)] as const
  }
  const [x, y, z] = vector(Dir)
  const [pitch, yaw, roll] = vector(Rot)
  const fov = number(Fov)
  if (x || y || z > 0 || roll || fov <= 0 || fov >= 180)
    throw new Error('Unsupported MakerCam view')
  return { target: vector(Pos), distance: z === 0 ? 0 : -z, pitch, yaw, fov }
}

/** The visible count can be smaller than the on-disk list after a decrement. */
export function readMakerCam(config: string, json?: string): MakerCam {
  const entries = new Map<string, string>()
  let active = false
  for (const raw of config.split(/\r?\n/)) {
    const line = raw.trim()
    if (line.startsWith('[')) active = line === '[Maker]'
    if (!active || !line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq < 1) continue
    const name = line.slice(0, eq).trim()
    if (entries.has(name)) throw new Error('Duplicate MakerCam setting: ' + name)
    entries.set(name, line.slice(eq + 1).trim())
  }
  function flag(key: string, fallback = false) {
    const value = entries.get(key)
    if (value === undefined) return fallback
    if (!/^(true|false)$/i.test(value)) throw new Error('Invalid MakerCam setting: ' + key)
    return value.toLowerCase() === 'true'
  }
  function scalar(key: string, fallback: number) {
    const value = entries.get(key)
    if (value === undefined) return fallback
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value))
      throw new Error('Invalid MakerCam number: ' + key)
    return number(Number(value))
  }
  const count = scalar('Camera Count', 5),
    startup = scalar('Startup Camera', -1)
  if (
    !Number.isInteger(count) ||
    count < 1 ||
    count > 10 ||
    !Number.isInteger(startup) ||
    startup < -1 ||
    startup > 9
  )
    throw new Error('Invalid MakerCam slot range')
  const list: unknown = json === undefined ? [] : JSON.parse(json.replace(/^\uFEFF/, ''))
  if (!Array.isArray(list) || list.length > 10) throw new Error('Invalid MakerCam save')
  return {
    enabled: flag('Enabled On Maker Start', true),
    x: scalar('Config Window Startup X', 705),
    y: scalar('Config Window Startup Y', 3),
    scaled: flag('Config Window Resolution Adjust'),
    passThrough: flag('Drag Pass Mode'),
    count,
    startup,
    swap: flag('Swap Buttons'),
    hideOnCapture: flag('Hide on Cover Capture', true),
    saved: list.map(readShot),
  }
}

export function writeMakerShots(shots: readonly MakerShot[]) {
  if (!shots.length || shots.length > 10) throw new Error('Invalid MakerCam slot count')
  const records = shots.map(({ target: [x, y, z], pitch, yaw, distance, fov }) => {
    const record = {
      Pos: { x, y, z },
      Dir: { x: 0, y: 0, z: -distance },
      Rot: { x: pitch, y: yaw, z: 0 },
      Fov: fov,
    }
    readShot(record)
    return record
  })
  return JSON.stringify(records, null, 4)
}

const initial: MakerShot = { target: [0, 0, 0], pitch: 0, yaw: 0, distance: 0, fov: 23 }
export function makerCamView(settings: MakerCam, index: number, camera: MakerCamera): MakerCamera {
  if (!Number.isInteger(index) || index < 0 || index >= settings.count)
    throw new RangeError('Invalid MakerCam slot')
  return { ...camera, ...(settings.saved[index] ?? initial) }
}

export function editMakerCam(
  settings: MakerCam,
  action: number | 'add' | 'remove',
  camera: MakerCamera,
) {
  if (action === 'remove') {
    if (settings.count <= 2) return settings
    return { ...settings, count: settings.count - 1 }
  }
  if (action === 'add' && settings.count === 10) return settings
  const count = settings.count + Number(action === 'add')
  const index = action === 'add' ? count - 1 : action
  if (!Number.isInteger(index) || index < 0 || index >= count)
    throw new RangeError('Invalid MakerCam slot')
  const saved = Array.from({ length: count }, (_, i) => settings.saved[i] ?? initial)
  const { target, pitch, yaw, distance, fov } = camera
  saved[index] = { target, pitch, yaw, distance, fov }
  return { ...settings, count, saved }
}
