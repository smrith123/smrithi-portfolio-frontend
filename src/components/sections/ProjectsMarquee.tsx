"use client";

import { useEffect, useRef, type FocusEvent, type PointerEvent } from "react";
import { motion, useAnimationFrame, useInView, useMotionValue, useReducedMotion } from "motion/react";
import type { Project } from "@/types/content";
import { ProjectCard } from "./ProjectCard";

/** Cruising speed in px per ms (45px/s): slow enough to read a card as it passes. */
const SPEED = 0.045;
/** Time constant of the ease back up to speed after a pause. */
const RAMP_MS = 280;
/** How far a press must move sideways before it is a drag, not a click or tap. */
const DRAG_SLOP = 6;
/** Time constant of the glide after a flick, and the fastest flick it takes (px per ms). */
const GLIDE_MS = 325;
const MAX_FLICK = 3;

/** The same strip position, brought into one period (-period, 0], where the copies cover the panel. */
const wrap = (x: number, period: number) => (period ? -((((-x % period) + period) % period)) : x);

/*
 * Card widths match the static grid at every breakpoint: one per view below sm,
 * two from sm, three from lg. They are sized against the section's content box
 * (the `@container` below), so letting the strip run past it into the gutters
 * never changes a card. Margins rather than `gap`, so one copy of the list is
 * exactly one loop period, `--n * (--card + --gap)`, wide.
 */
const sizing =
  "@container mx-auto max-w-[1224px] [--gap:24px] [--card:100cqw] sm:[--card:calc((100cqw_-_24px)/2)] lg:[--gap:12px] lg:[--card:calc((100cqw_-_24px)/3)]";
/* The still (reduced-motion) row drops the last trailing gap, so its end rests on the content edge like its start. */
const item = "shrink-0 mr-(--gap) w-(--card) motion-reduce:snap-start motion-reduce:last:mr-0";

/**
 * Copies of the list in the track: one before the real cards (it fills the left
 * gutter), the real one, and two after. The section, not this component, clips
 * the strip, so cards run edge to edge of the dark panel.
 *
 * ponytail: four copies cover a panel up to ~5,300px wide with four cards;
 * render copies from a measured count if wider screens ever matter.
 */
const COPIES = 4;
const REAL = 1;

/**
 * More than three projects: the cards drift left in a seamless loop across the
 * whole dark panel. It stops the instant a pointer (mouse, pen or finger) is on
 * the strip or a card has keyboard focus, and eases back up to speed afterwards.
 * It can be dragged (finger or mouse, gliding on after a flick) and scrolled
 * sideways (trackpad, Shift + wheel); vertical swipes and wheels stay with the
 * page, and a drag never opens the card it started on.
 * With reduced motion it is a plain swipeable row instead (mouse drag included).
 *
 * The section it sits in must clip horizontally (`overflow-x-clip`): that is
 * the only edge the cards are cut at, and it is the edge of the dark panel.
 */
export function ProjectsMarquee({ items }: { items: Project[] }) {
  const viewport = useRef<HTMLDivElement>(null);
  const firstCopy = useRef<HTMLUListElement>(null); // the real, focusable copy
  const period = useRef(0);
  const speed = useRef(0);
  const hold = useRef({ pointer: false, focus: false });
  /** The press being tracked; `dragging` once it has moved sideways past DRAG_SLOP. */
  const press = useRef<{ id: number; x0: number; y0: number; from: number; dragging: boolean; lastX: number; lastT: number; v: number } | null>(null);
  /** Set by a drag, so the click that ends it doesn't open a card. Cleared by the next press. */
  const dragged = useRef(false);
  /** px per ms the strip glides on after a flick, decaying to rest. */
  const glide = useRef(0);

  const x = useMotionValue(0);
  const reduce = useReducedMotion();
  const inView = useInView(viewport);

  // One copy's width is the loop period; it changes with the breakpoint and the card count.
  useEffect(() => {
    const list = firstCopy.current;
    if (!list) return;
    const measure = () => {
      period.current = list.getBoundingClientRect().width;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, []);

  useAnimationFrame((_, delta) => {
    if (reduce || !inView || !period.current || press.current?.dragging) return;
    const dt = Math.min(delta, 100); // a backgrounded tab must not fast-forward the strip
    const target = hold.current.pointer || hold.current.focus ? 0 : SPEED;
    // Stop dead on pause; ease back up on resume.
    speed.current = target === 0 ? 0 : speed.current + (target - speed.current) * Math.min(1, dt / RAMP_MS);
    glide.current = Math.abs(glide.current) < 0.01 ? 0 : glide.current * Math.exp(-dt / GLIDE_MS);
    if (!speed.current && !glide.current) return;
    x.set(wrap(x.get() + (glide.current - speed.current) * dt, period.current));
  });

  // Sideways wheel: a trackpad swipe, or Shift + wheel. Not a React handler: those are passive and can't keep the page from scrolling.
  useEffect(() => {
    const el = viewport.current;
    if (!el || reduce) return; // the reduced-motion row scrolls natively
    const onWheel = (e: WheelEvent) => {
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1;
      const dx = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0) * unit;
      if (!dx) return; // vertical scrolling stays with the page
      e.preventDefault();
      glide.current = 0;
      x.set(wrap(x.get() - dx, period.current));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [reduce, x]);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    dragged.current = false;
    // The reduced-motion row pans natively under a finger or pen; only the mouse needs help there.
    if (!e.isPrimary || e.button !== 0 || (reduce && e.pointerType !== "mouse")) return;
    glide.current = 0;
    const from = reduce ? e.currentTarget.scrollLeft : x.get();
    press.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, from, dragging: false, lastX: e.clientX, lastT: e.timeStamp, v: 0 };
    if (e.pointerType === "mouse") e.currentTarget.dataset.grabbing = "";
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (!p || e.pointerId !== p.id) return;
    const dx = e.clientX - p.x0;
    if (!p.dragging) {
      if (Math.abs(dx) < DRAG_SLOP || Math.abs(dx) < Math.abs(e.clientY - p.y0)) return;
      p.dragging = dragged.current = true;
      // Captured only once it is a drag: capturing on press would retarget the click away from a card's link.
      e.currentTarget.setPointerCapture(e.pointerId);
      if (reduce) e.currentTarget.style.scrollSnapType = "none";
    }
    const dt = e.timeStamp - p.lastT;
    if (dt > 0) p.v = 0.8 * ((e.clientX - p.lastX) / dt) + 0.2 * p.v;
    p.lastX = e.clientX;
    p.lastT = e.timeStamp;
    if (reduce) e.currentTarget.scrollLeft = p.from - dx;
    else x.set(wrap(p.from + dx, period.current));
  };

  const onPointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (!p || e.pointerId !== p.id) return;
    press.current = null;
    delete e.currentTarget.dataset.grabbing;
    if (!p.dragging) return;
    if (reduce) e.currentTarget.style.scrollSnapType = ""; // snaps to the nearest card
    // A flick glides on; a release after holding still just stops.
    else if (e.type === "pointerup" && e.timeStamp - p.lastT < 80) glide.current = Math.max(-MAX_FLICK, Math.min(MAX_FLICK, p.v));
  };

  const onFocus = (e: FocusEvent<HTMLDivElement>) => {
    hold.current.focus = true;
    // Keyboard focus only: shifting the strip under a mouse press would break the click.
    if (reduce || !(e.target as HTMLElement).matches(":focus-visible")) return;
    const card = e.target.getBoundingClientRect();
    const view = e.currentTarget.getBoundingClientRect();
    // Bring the focused card fully onto the content box. Only the real copy is focusable, so x stays within one period.
    if (card.left < view.left) x.set(x.get() + view.left - card.left);
    else if (card.right > view.right) x.set(x.get() - (card.right - view.right));
  };

  return (
    <div className={sizing} style={{ ["--n" as string]: items.length }}>
      <div
        ref={viewport}
        onPointerEnter={() => (hold.current.pointer = true)}
        onPointerLeave={() => (hold.current.pointer = false)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        // No text selection, native link/image drag or focus on press: a drag moves the strip instead.
        onMouseDown={(e) => e.button === 0 && e.preventDefault()}
        onClickCapture={(e) => {
          if (!dragged.current) return;
          e.preventDefault();
          e.stopPropagation();
        }}
        onFocus={onFocus}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) hold.current.focus = false;
        }}
        // Reduced motion: a native scroller that bleeds to the panel edges, padded so the first and last cards rest on the content edges.
        // touch-pan-y: the browser keeps vertical swipes (page scroll), sideways ones come here as a drag.
        className="cursor-grab touch-pan-y touch-pinch-zoom data-grabbing:cursor-grabbing motion-reduce:touch-auto [&_a]:cursor-[inherit] [--bleed:calc((100vw_-_100cqw)/2)] motion-reduce:-mx-(--bleed) motion-reduce:snap-x motion-reduce:snap-mandatory motion-reduce:overflow-x-auto motion-reduce:scroll-px-(--bleed) motion-reduce:px-(--bleed)"
      >
        {/* Shifted one period left in CSS, so the real cards start on the content edge from the first paint. */}
        <motion.div
          style={{ x }}
          className="-ml-[calc(var(--n)_*_(var(--card)_+_var(--gap)))] flex w-max motion-reduce:ml-0"
        >
          {Array.from({ length: COPIES }, (_, copy) => (
            <ul
              key={copy}
              ref={copy === REAL ? firstCopy : undefined}
              // The copies are clickable, but hidden from assistive tech and the tab order.
              aria-hidden={copy !== REAL || undefined}
              className={copy === REAL ? "flex shrink-0" : "flex shrink-0 motion-reduce:hidden"}
            >
              {items.map((project) => (
                <li key={project.id} className={item}>
                  <ProjectCard project={project} tabIndex={copy === REAL ? undefined : -1} />
                </li>
              ))}
            </ul>
          ))}
        </motion.div>
      </div>
    </div>
  );
}
