import { prefersReducedMotion } from './motion';
import type { SpringSpec } from './springPhysics';

interface SpringTask {
  position: number;
  velocity: number;
  target: number;
  stiffness: number;
  damping: number;
  mass: number;
  precision: number;
  lastTime: number;
  onUpdate: (value: number) => void;
  onComplete?: () => void;
}

const activeTasks = new Map<object | string, SpringTask>();
let rafId = 0;

function isThemeRippleActive(): boolean {
  return (
    typeof document !== 'undefined' &&
    document.documentElement.classList.contains('nsac-theme-ripple')
  );
}

function tick(now: number): void {
  rafId = 0;
  const rippleActive = isThemeRippleActive();

  for (const [key, task] of Array.from(activeTasks.entries())) {
    if (activeTasks.get(key) !== task) continue;

    if (rippleActive) {
      task.position = task.target;
      task.velocity = 0;
      activeTasks.delete(key);
      task.onUpdate(task.target);
      task.onComplete?.();
      continue;
    }

    const dt = Math.min(Math.max((now - task.lastTime) / 1000, 0), 0.032);
    task.lastTime = now;

    const displacement = task.position - task.target;
    const springForce = -task.stiffness * displacement;
    const dampingForce = -task.damping * task.velocity;
    const acceleration = (springForce + dampingForce) / task.mass;

    task.velocity += acceleration * dt;
    task.position += task.velocity * dt;

    if (
      Math.abs(task.velocity) < task.precision &&
      Math.abs(task.target - task.position) < task.precision
    ) {
      task.position = task.target;
      task.velocity = 0;
      activeTasks.delete(key);
      task.onUpdate(task.target);
      task.onComplete?.();
    } else {
      task.onUpdate(task.position);
    }
  }

  if (activeTasks.size > 0 && rafId === 0) {
    rafId = requestAnimationFrame(tick);
  }
}

/**
 * Single global `requestAnimationFrame` spring scheduler (at most 1 active rAF loop for the
 * entire app, 0 fps when idle) integrating the exact same Hooke's Law ODE as `springPhysics.ts`
 * and invoking imperative DOM callbacks with zero React `setState` per frame.
 */
export function animateSpringImperative(
  keyOrHandle: object | string,
  from: number,
  to: number,
  spec: SpringSpec,
  onUpdate: (value: number) => void,
  onComplete?: () => void
): () => void {
  const mass = spec.mass ?? 1;
  const stiffness = spec.stiffness;
  const damping = spec.dampingRatio * 2 * Math.sqrt(stiffness * mass);
  const precision = spec.precision ?? 0.005;

  const existing = activeTasks.get(keyOrHandle);
  const initialVelocity =
    existing && Math.abs(existing.position - from) < precision ? existing.velocity : 0;

  if (
    typeof requestAnimationFrame === 'undefined' ||
    prefersReducedMotion() ||
    isThemeRippleActive() ||
    (Math.abs(initialVelocity) < precision && Math.abs(to - from) < precision)
  ) {
    activeTasks.delete(keyOrHandle);
    if (activeTasks.size === 0 && rafId !== 0) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    onUpdate(to);
    onComplete?.();
    return () => {};
  }

  const task: SpringTask = {
    position: from,
    velocity: initialVelocity,
    target: to,
    stiffness,
    damping,
    mass,
    precision,
    lastTime: performance.now(),
    onUpdate,
    onComplete,
  };

  activeTasks.set(keyOrHandle, task);
  if (rafId === 0) {
    rafId = requestAnimationFrame(tick);
  }

  return () => {
    if (activeTasks.get(keyOrHandle) === task) {
      activeTasks.delete(keyOrHandle);
      if (activeTasks.size === 0 && rafId !== 0) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    }
  };
}
