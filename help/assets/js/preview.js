import { reducedMotion } from "./motion.js";

/**
 * Click-to-play previews for the skins grid and the FAQ answers.
 * No clip is fetched until a thumbnail is pressed; a mouse resting on one gets a small loop.
 */

const LOADING_MESSAGE = "Loading preview…";
const FAILED_MESSAGE = "This preview could not be loaded.";

/**
 * Failure needs three paths: `error` misses a 404 in WebKit, `play()` never settles on a
 * missing source, and the timeout catches a stall. A HEAD probe on click catches a 404
 * before the timeout does.
 */
const START_TIMEOUT_MS = 20000;

/** Rest on a thumbnail this long and its short silent loop fades in over the poster. */
const LOOP_DELAY_MS = 120;

/** Every preview on the page, so only one plays at a time. */
const previews = [...document.querySelectorAll("video")].flatMap((video) => {
  const container = video.parentElement;
  const button = container?.querySelector(":scope > .preview-play");
  const status = container?.querySelector(":scope > .preview-status");
  return button && status ? [{ video, button, status }] : [];
});

/** Give an unlabelled button a name from the question or card it belongs to. */
for (const { video, button } of previews) {
  if (button.hasAttribute("aria-label")) continue;
  const heading =
    video.closest(".faq-item")?.querySelector(".faq-q") ??
    video.closest(".card")?.querySelector("h2");
  button.setAttribute(
    "aria-label",
    heading ? `Play: ${heading.textContent.trim()}` : "Play this video"
  );
}

for (const { video, button, status } of previews) {
  let timer = null;
  let failed = false;

  const stopWaiting = () => {
    clearTimeout(timer);
    timer = null;
    button.removeAttribute("aria-busy");
  };

  const fail = () => {
    failed = true;
    stopWaiting();
    status.textContent = FAILED_MESSAGE;
  };

  button.addEventListener("click", () => {
    // A second press while loading would orphan the first timer, which then reports a
    // failure over a clip that is playing.
    if (button.hasAttribute("aria-busy")) return;

    for (const other of previews) {
      if (other.video !== video && !other.video.paused) other.video.pause();
    }

    // A failed element keeps that state and never settles a play() promise, so a
    // second press has to reset it to be a real retry.
    if (failed) {
      failed = false;
      video.load();
    }

    // WebKit's `error` event misses a 404, so probe the source here and fail fast.
    const src = video.currentSrc || video.querySelector("source")?.src;
    if (src) {
      fetch(src, { method: "HEAD" })
        .then((r) => {
          if (!r.ok) fail();
        })
        .catch(() => {});
    }

    button.setAttribute("aria-busy", "true");
    status.textContent = LOADING_MESSAGE;
    timer = setTimeout(fail, START_TIMEOUT_MS);

    // Started, not awaited: play() has to be called in the gesture, but its
    // promise is not the signal that playback began — `playing` is.
    // AbortError means another preview paused this one, not that it is broken.
    video.play().catch((error) => {
      if (error.name !== "AbortError") fail();
    });
  });

  // Pressing another preview pauses this one, possibly before it ever started.
  video.addEventListener("pause", () => {
    if (!button.hasAttribute("aria-busy")) return;
    stopWaiting();
    status.textContent = "";
  });

  video.addEventListener("playing", () => {
    stopWaiting();
    failed = false;
    // Controls appear only once there is something to control.
    video.controls = true;
    button.hidden = true;
    status.textContent = "";
  });

  // Captured rather than bubbled: a failed <source> fires this on the source.
  video.addEventListener("error", fail, true);
}

for (const frame of document.querySelectorAll(".media-frame[data-loop]")) {
  const button = frame.querySelector(".preview-play");
  let loop = null;
  let timer = 0;

  const stop = () => {
    clearTimeout(timer);
    frame.classList.remove("is-looping");
    loop?.pause();
  };

  frame.addEventListener("pointerenter", (event) => {
    // Touch has no resting pointer, and once the real clip is up the loop is in its way.
    if (event.pointerType !== "mouse" || reducedMotion.matches || button.hidden) return;

    timer = setTimeout(() => {
      if (!loop) {
        loop = document.createElement("video");
        Object.assign(loop, {
          muted: true,
          loop: true,
          playsInline: true,
          src: frame.dataset.loop,
        });
        loop.className = "preview-loop";
        loop.setAttribute("aria-hidden", "true");
        loop.addEventListener("playing", () => frame.classList.add("is-looping"));
        button.before(loop);
      }
      // Decoration: a loop that will not play just leaves the poster.
      loop.play().catch(() => {});
    }, LOOP_DELAY_MS);
  });

  frame.addEventListener("pointerleave", stop);
  button.addEventListener("click", stop);
}
