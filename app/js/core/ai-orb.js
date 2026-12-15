/* AI orb — the glass sphere of the DayShirube Cloud phone app (ai-orb.css).
 * Shared by the PC screen (index.html) and the phone screen that connects to the PC (m.html). */
"use strict";

// live = breathing and swirling (stops when the device asks for reduced motion).
const aiOrb = (live = false) => `<span class="ai-orb${live ? " live" : ""}" aria-hidden="true"><span class="ai-orb-glass"><span class="ai-orb-flow"></span></span></span>`;
