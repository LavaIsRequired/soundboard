// Small, quick movements. Everything here collapses to nothing when motion is off.
const EASE = 'cubic-bezier(.2,.7,.2,1)';
const system = matchMedia('(prefers-reduced-motion: reduce)');
let mode = 'normal';
export function setMotion(m) {
  mode = m;
  document.documentElement.classList.toggle('still', scale() === 0);
  document.documentElement.style.setProperty('--slow', scale());
}
const scale = () => (mode === 'off' || (mode === 'normal' && system.matches) ? 0 : mode === 'quick' ? 0.6 : mode === 'relaxed' ? 1.6 : 1);
/** True when animations are off. */
export const still = () => !scale();
system.addEventListener('change', () => setMotion(mode));
export const zoom = () => parseFloat(document.documentElement.style.zoom) || 1;

function run(el, frames, ms, opts) {
  const k = scale();
  return k && el.isConnected && !document.hidden ? el.animate(frames, { duration: ms * k, easing: EASE, ...opts }).finished.catch(() => {}) : Promise.resolve();
}
export const enter = (el, { x = 0, y = 4, size = 1, ms = 170, delay = 0 } = {}) => run(el, [{ opacity: 0, transform: `translate(${x}px, ${y}px) scale(${size})` }, { opacity: 1, transform: 'none' }], ms, delay && { delay: delay * scale(), fill: 'backwards' });
/** Fades an element out, then removes it. */
export async function leave(el, { x = 0, y = 0, ms = 110 } = {}) {
  el.style.pointerEvents = 'none';
  await run(el, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translate(${x}px, ${y}px)` }], ms, { fill: 'forwards' });
  el.remove();
}
/** Runs `change`, then glides items to their new places and fades new ones in. Items are matched by `attr`. */
export function flip(root, attr, change) {
  const all = () => [...root.querySelectorAll(`[${attr}]`)];
  if (!scale() || !root.isConnected) return change();
  const before = new Map(all().slice(0, 150).map((el) => [el.getAttribute(attr), el.getBoundingClientRect()]));
  change();
  const z = zoom(), after = all().slice(0, 150).map((el) => [el, el.getBoundingClientRect()]);
  for (const [el, b] of after) {
    const a = before.get(el.getAttribute(attr));
    if (!a) { if (before.size) enter(el, { y: 0, size: 0.97 }); continue; }
    const dx = (a.left - b.left) / z, dy = (a.top - b.top) / z;
    if (Math.abs(dx) + Math.abs(dy) > 1) run(el, [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], 200);
  }
}
/** Rebuilds part of the page without losing the keyboard user's place. */
export function keepFocus(root, change) {
  const was = document.activeElement, name = (el) => el.getAttribute('aria-label') || el.textContent;
  const inside = root.contains(was) && was !== root, key = inside && name(was);
  change();
  if (!inside || root.contains(document.activeElement)) return;
  const items = [...root.querySelectorAll('button, input, [tabindex]')], hit = items.find((el) => name(el) === key);
  if (!hit) return;
  const target = hit.disabled ? items.slice(items.indexOf(hit)).find((el) => !el.disabled) : hit;
  target?.focus({ preventScroll: true });
}
/** Cross-fades the whole window for a theme change. */
export function crossfade(change) {
  if (!scale() || !document.startViewTransition || document.hidden) return change();
  const t = document.startViewTransition(change);
  for (const p of [t.ready, t.finished]) p.catch(() => {}); // skipped when another change follows quickly
}
