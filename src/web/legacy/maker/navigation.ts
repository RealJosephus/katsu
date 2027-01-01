/** The player's Horizontal and Vertical axes, excluding text input. */
export function makerDirection(event: Pick<KeyboardEvent, 'key' | 'code'>) {
  switch (event.code) {
    case 'KeyA':
      return 'ArrowLeft'
    case 'KeyD':
      return 'ArrowRight'
    case 'KeyW':
      return 'ArrowUp'
    case 'KeyS':
      return 'ArrowDown'
    default:
      return event.key
  }
}
