# Book My Wish · frontend build brief

Implement both desktop web and mobile web (installable PWA) as one responsive demo in `frontend/` now. Work directly in files. Read only this brief, sibling `run.json` and relevant frontend files. Preserve existing work. If empty, scaffold Vite React TypeScript. Use CSS variables, Lucide icons and locally bundled fonts. One typed mock adapter, one state reducer, shared components. Add a standalone web manifest and matching W icon. No backend, live API calls, paid services or extra UI framework. Skip planning output. Spend tokens on working interactions and verification.

## Design the first frame

Imagine a Matiks duel screen art-directed by a Hyderabad film-poster designer. Near-black ink #101112, charcoal #1D1F21, ivory #FAF8EF. Barlow Condensed 800 uppercase headlines, Manrope body, tabular digits. Lime #C1FF49 for the main action, amber for cinema, lilac for cricket. Crisp outlines, 12px corners, subtle grid behind artwork only. Avoid glass, rainbow gradients, emoji and dashboard tiles.

## Two layouts, one run

Both open on the ticket. Show a ticket-shaped W, Book My Wish, Simulation, Movies / Cricket and a bell. Feature THEY CALL HIM OG by default. Retain the five selectable Telugu titles and their matched artwork. A perforated seam with punched ends separates art and stub. Show AMB · Hyderabad, showtime, Telugu · 2D, G7 + G8 and ₹760.

**Desktop web, 1440×900.** A wide masthead above a centered 1200px spread. Landscape poster and seat preview on the left 60%. On the right, a vertical ticket stub with large countdown, itemized ₹700 + ₹60, total and “Open checkout” plus “Send to iPhone”. Show a simulated alert preview on send. Edit future wishes in a side panel. Keep the main actions above the fold and support keyboard operation.

**Mobile web, 390×844.** Compact header, switch, portrait ticket with a horizontal seam, thumb-sized bottom sheets. Keep the countdown and a sticky “Continue on Mac” visible without scrolling. Add “Controls the open checkout on your Mac.” On the takeover route prioritize the mock viewer, amount and return action over artwork. Respect safe areas. At intermediate widths stack the panes. Resizing preserves state and edits.

Use the local posters and match photos in `frontend/public/art/`. Maintain the Cricket rotation from Virat Kohli to RCB vs SRH to Kohli batting every three seconds. Include pause, manual choice and reduced motion. Preserve sharp photos with no blur.

## Make it work

- Start at /runs/demo-01 with the supplied snapshot. Copy the JSON into src. Use IST and integer paise. Anchor the simulated clock to server_now once, persist through reload and resync on return. Unknown expiry shows “Deadline unavailable”.
- “Open checkout”, “Continue on Mac” and the alert preview all open /runs/demo-01/takeover with a clearly simulated viewer, same seats, amount and countdown. “Return to deck” preserves the attempt. “Check result” asks whether the order appears in Your Orders. Offer Confirmed, Verified unsuccessful and Still checking. Persist Still checking as RECONCILING. Only explicit verification ends the run. Expiry, refresh and disconnection never resolve payment. Simulate handoff within this browser. No device sync, real notifications or payment fields.
- “Next wish” opens an editable sheet. Pick AMB, AAA, Allu Cinemas or Prasad’s, quantity, total budget and preferred rows on a miniature seat map. Save locally without mutating the active ticket. Cricket shows a Hyderabad v Bengaluru preview with editable stand preferences. Keep the active movie intact.
- Bell opens iPhone Home Screen guidance and a simulated alert preview linking to takeover. A small Demo menu covers waiting, disconnected, missing deadline and reset. Disable stale actions but keep recovery available. Keep Simulation visible everywhere.
- Use 44px targets, keyboard focus, labelled controls and iPhone safe areas. No dead buttons. Support direct navigation and refresh on both routes. Run the production build, fix errors and test at 375×812, 768×1024 and 1440×900. Capture phone and desktop screenshots if supported. Report run command, checks and remaining gaps in five lines. Never paste source into chat.
