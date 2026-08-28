/** Sentinel returned by AsyncQueue.next() once the queue is closed/cancelled and drained. */
export const DONE = Symbol('async-queue-done')

/**
 * Minimal FIFO queue for a producer/consumer pair running concurrently in the same
 * process (e.g. a scanner streaming jobs while an applier consumes them). next()
 * resolves as soon as an item is available, so the consumer never has to poll.
 */
export class AsyncQueue<T> {
  private items: T[] = []
  private waiters: Array<(value: T | typeof DONE) => void> = []
  private closed = false

  push(item: T): void {
    if (this.closed) return
    const waiter = this.waiters.shift()
    if (waiter) waiter(item)
    else this.items.push(item)
  }

  /** No more items will be pushed — lets whatever's already queued drain normally. */
  close(): void {
    if (this.closed) return
    this.closed = true
    while (this.waiters.length > 0) this.waiters.shift()!(DONE)
  }

  /** Immediately unblocks every waiting consumer with DONE, discarding anything still queued. */
  cancel(): void {
    this.items = []
    this.close()
  }

  async next(): Promise<T | typeof DONE> {
    if (this.items.length > 0) return this.items.shift()!
    if (this.closed) return DONE
    return new Promise<T | typeof DONE>(resolve => this.waiters.push(resolve))
  }
}
