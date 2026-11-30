let pending = false;
const listeners = new Set<() => void>();

export function timelineWritePending() {
  return pending;
}

export function subscribeTimelineWrite(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function setTimelineWritePending(value: boolean) {
  pending = value;
  listeners.forEach((listener) => listener());
}
