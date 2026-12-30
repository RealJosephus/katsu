import { expect, test } from 'vitest'
import { inspectMember } from '../../src/document/files'
import { documentPlayback } from '../../src/document/playback'
import { readTracks } from '../../src/document/scene'
import { Workspace } from '../../src/document/workspace'
import { createPlayback } from '../../src/timeline/playback'
import { decimalTime, frameAt, rational, readTimeline } from '../../src/timeline'
import { sampleTimeline } from '../fixtures/timeline'

const parse = (s: string) => readTracks(readTimeline(new TextEncoder().encode(s)))
const track = (v: string, attrs = '') =>
  '<interpolable owner="Timeline" id="timeScale" ' +
  attrs +
  '><keyframe time="0" value="' +
  v +
  '"/></interpolable>'
const zero = rational(0n)

test('snapshots are shared across redraws and only distinct host ticks move playback', () => {
  const input = readTracks(readTimeline(sampleTimeline()))
  const player = createPlayback(input)
  const frame = player.seek(decimalTime('1.0000038'))
  expect(frame).toMatchObject({ scale: 0.75, writer: 'track/0', revision: 0 })
  expect(player.current).toBe(frame)
  expect(player.seek(rational(5000019n, 5000000n))).toBe(frame)
  expect(player.tick(rational(300n))).toBe(frame)
  player.play(rational(15n), rational(1n, 2n))
  expect(() => player.play(zero)).toThrow('already')
  expect(player.tick(rational(15n))).toBe(frame)
  const next = player.tick(rational(16n))
  expect(next.time).toEqual(decimalTime('1.3750038'))
  expect(next.scale).toBe(0.5)
  expect(player.tick(rational(16n))).toBe(next)
  expect(() => player.tick(rational(15n))).toThrow('backwards')
  expect(player.tick(rational(19n)).time).toEqual(decimalTime('0.1250038'))
  player.pause()
  const frozen = player.current
  expect(player.tick(rational(999n))).toBe(frozen)
  player.play(rational(1280n), rational(-1n))
  expect(player.tick(rational(1281n)).time).toEqual(decimalTime('1.1250038'))
  expect(player.step(-1n, 60).time).toEqual(rational(83125285n, 75000000n))
  expect(player.playing).toBe(false)
  expect(player.step(1n, 60).time).toEqual(decimalTime('1.1250038'))
})

test('absolute frame positions bypass playback speed and loops, including pre-roll', () => {
  const fps = rational(30000n, 1001n)
  const player = createPlayback(readTracks(readTimeline(sampleTimeline())))
  const { time } = player.seekFrame(107892n, fps)
  expect(107892n * 1602n - frameAt(time, 48000)).toBe(43157n)
  expect(107892n * 33367n - frameAt(time, 1000000)).toBe(35964n)
  expect(player.seekFrame(-3n, fps, rational(1n, 10n)).time).toEqual(rational(-1n, 10000n))
  player.play(zero)
  expect(player.tick(rational(20001n, 10000n)).time).toEqual(zero)
})

test('disabled, empty, ambiguous and foreign clocks never override the saved scale', () => {
  const player = createPlayback(
    parse(
      '<root timeScale="0.625">' +
        track('3', 'enabled="false"') +
        track('4', 'enabled="0"') +
        track('5', 'enabled="unknown"') +
        track('6', 'parameter=""') +
        '<interpolable owner="Timeline" id="timeScale"/>' +
        track('2').replace('</interpolable>', '<keyframe time="0.0" value="8"/></interpolable>') +
        '</root>',
    ),
  )
  expect(player.tracks.map((t) => t.status)).toEqual([
    'disabled',
    'disabled',
    'invalid',
    'empty',
    'invalid',
  ])
  expect(player.mix({ solo: ['track/0'] })).toMatchObject({ scale: 0.625, writer: null })
  player.play(zero)
  expect(player.tick(rational(1n)).time).toEqual(rational(5n, 8n))
})

test('conflicts are explicit, mute wins over solo and a stopped clock is still seekable', () => {
  const player = createPlayback(parse('<root>' + track('2') + track('0') + '</root>'))
  expect(player.tracks.map((t) => t.status)).toEqual(['conflict', 'conflict'])
  expect(player.current).toMatchObject({ writer: null, scale: 1 })
  const frozen = player.mix({ solo: ['track/1'] })
  expect(frozen).toMatchObject({ writer: 'track/1', scale: 0 })
  player.play(zero)
  expect(player.tick(rational(7n))).toBe(frozen)
  expect(player.step(1n, 30).time).toEqual(rational(1n, 30n))
  const muted = player.mix({ solo: ['track/0'], muted: ['track/0'] })
  expect(player.tracks.map((t) => t.status)).toEqual(['muted', 'excluded'])
  expect(muted.writer).toBeNull()
  expect(() => player.revise({ timelineRoot: { duration: '0' } })).toThrow('duration')
  expect(player.current).toBe(muted)
  expect(player.mix({ muted: ['track/1'] })).toMatchObject({ writer: 'track/0', scale: 2 })
})

test('two instances use their own clock edits, cancellation and history at the same instant', async () => {
  const workspace = new Workspace()
  const asset = await inspectMember(sampleTimeline(), 'clip.xml')
  workspace.add([asset])
  const first = documentPlayback(workspace, workspace.selected!.id)
  workspace.duplicate()
  const second = documentPlayback(workspace, workspace.selected!.id)
  const time = decimalTime('1.0000038')
  first().seek(time)
  const before = second().seek(time)
  workspace.begin('track/0/key/1')
  workspace.move(0.25)
  expect(first().current).toMatchObject({ time, scale: 0.75 })
  const preview = second().current
  expect(preview).toMatchObject({ time, scale: 0.625 })
  expect(second().current).toBe(preview)
  workspace.cancel()
  expect(second().current).not.toBe(before)
  expect(second().current.scale).toBe(0.75)
  workspace.begin('track/0/key/0')
  workspace.move(1.5)
  workspace.finish()
  const edited = second().current
  expect(edited.scale).toBe(1)
  workspace.undo()
  expect(second().current.scale).toBe(0.75)
  workspace.redo()
  expect(second().current.scale).toBe(1)
  expect(second().current.revision).toBeGreaterThan(edited.revision)
  expect(first().current.scale).toBe(0.75)
  workspace.clear()
  expect(() => second()).toThrow('Missing')
})
