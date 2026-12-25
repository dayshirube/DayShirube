/* AI orb — the glass sphere of the DayShirube Cloud phone app (ai-orb.css).
 * Shared by the PC screen (index.html) and the phone screen that connects to the PC (m.html). */
"use strict";

// live = breathing and swirling (stops when the device asks for reduced motion).
const aiOrb = (live = false) => `<span class="ai-orb${live ? " live" : ""}" aria-hidden="true"><span class="ai-orb-glass"><span class="ai-orb-flow"></span></span></span>`;

// Keep the same sphere through redraws. A visible reply gets one brief highlight.
function aiOrbStatus(button, busy, waiting, reply = false) {
  if (!button) return;
  const state = waiting ? "approval" : busy ? "busy" : "idle";
  if (button.dataset.orb !== state) button.dataset.orb = state;
  if (reply && !button.hidden && getComputedStyle(button).visibility === "visible" &&
      matchMedia("(prefers-reduced-motion: no-preference)").matches) {
    button.querySelector(".ai-orb")?.animate([
      { filter: "brightness(1)" },
      { filter: "brightness(1.32) drop-shadow(0 0 7px #68cfff)" },
      { filter: "brightness(1)" },
    ], { duration: 850, easing: "ease-in-out" });
  }
}
