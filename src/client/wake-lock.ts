/** Keeps the screen on while wanted. The system drops the lock whenever the page is hidden. */
export class ScreenWakeLock {
  #wanted = false;
  #lock: WakeLockSentinel | null = null;

  async enable(): Promise<void> {
    this.#wanted = true;
    if (!('wakeLock' in navigator) || document.hidden || (this.#lock && !this.#lock.released)) return;
    try {
      const lock = await navigator.wakeLock.request('screen');
      if (this.#wanted) this.#lock = lock;
      else await lock.release();
    } catch (err) {
      console.debug('wake lock refused', err); // for example in Low Power Mode
    }
  }

  disable(): void {
    this.#wanted = false;
    this.#lock?.release().catch(() => {});
    this.#lock = null;
  }
}
