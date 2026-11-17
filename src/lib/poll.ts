/**
 * Like setInterval, but only while the page is visible: a tab left open in the background
 * stops calling the server, and catches up with one call as soon as it is shown again.
 * Returns the function that stops it (for a useEffect cleanup).
 */
export function pollWhileVisible(fn: () => void, ms: number): () => void {
  let timer: ReturnType<typeof setInterval> | null = null
  const start = () => {
    if (timer === null) timer = setInterval(fn, ms)
  }
  const stop = () => {
    if (timer !== null) clearInterval(timer)
    timer = null
  }
  const onVisibility = () => {
    if (document.hidden) {
      stop()
    } else {
      fn()
      start()
    }
  }
  if (!document.hidden) start()
  document.addEventListener('visibilitychange', onVisibility)
  return () => {
    stop()
    document.removeEventListener('visibilitychange', onVisibility)
  }
}
