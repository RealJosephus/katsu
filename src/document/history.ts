/** Use immutable snapshots with structural sharing. Revision numbers never rewind. */
export class History<T> {
  #past: T[] = []
  #future: T[] = []
  #present: T
  #revision = 0
  constructor(initial: T) {
    this.#present = initial
  }
  get revision() {
    return this.#revision
  }
  get current() {
    return this.#present
  }
  get canUndo() {
    return this.#past.length > 0
  }
  get canRedo() {
    return this.#future.length > 0
  }
  commit(next: T) {
    if (Object.is(this.current, next)) return
    this.#past.push(this.current)
    this.#present = next
    this.#future = []
    this.#revision++
  }
  undo() {
    if (!this.canUndo) return
    this.#future.push(this.current)
    this.#present = this.#past.pop()!
    this.#revision++
  }
  redo() {
    if (!this.canRedo) return
    this.#past.push(this.current)
    this.#present = this.#future.pop()!
    this.#revision++
  }
}
