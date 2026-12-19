# Helium prompts for Book My Wish

Open the repository root in Antigravity. Send **Build** alone first. The [brief](helium/build.md) and [demo snapshot](helium/run.json) are self-contained. The other prompts are optional. Use only the one that fits the result.

## 1. Build

```text
Implement docs/helium/build.md now, using docs/helium/run.json. Edit frontend/ only. Build distinct desktop web and mobile PWA layouts sharing one state model. Finish both checkout flows before secondary features. Build, fix and verify. Skip the plan and code dump. Leave me a runnable app.
```

## 2. Resume after a token limit

```text
Continue the existing frontend using docs/helium/build.md. Inspect current files and run npm run build in frontend/. Keep working code. Finish desktop checkout, mobile takeover and unresolved and confirmed outcomes first. Then finish saved wishes, cricket preview, alerts and responsive polish. Rebuild. Report only remaining gaps.
```

## 3. Art direction pass

```text
Open the current app at 390×844 and 1440×900. Keep routes and behavior. Make the ticket feel like a collectible first-day-first-show pass. Let one oversized subject fill the right edge, bleed through the frame and stop short of the price. Keep the two-line title legible at thumbnail size. Align the seat numbers and amount across a perforated stub. Keep desktop controls in the right stub and the mobile action pinned above the safe area. In Cricket, carry the ball’s arc across the same seam. Keep the film or player visually dominant over decorative effects. Remove filler, repeated labels, excess borders and unnecessary pills. Test both widths again, fix clipping and rebuild. Return before/after screenshots if supported.
```

## 4. Last-mile quality check

```text
Test frontend/ locally. At 1440×900 try Open checkout and Send to iPhone. Tap the simulated alert and resize to 390×844. Check the same countdown and run survive. At 375×812 verify the ₹760 ticket, G7 + G8, changing Movies/Cricket, editing a future wish, the alert preview and the takeover route. Reload during countdown, simulate disconnect, recover, choose Still checking, reload and then explicitly confirm. Ensure no accidental success, second run, reset timer, dead control or horizontal overflow. Check keyboard-only use, 768px layout and both orientations. Fix failures, run npm run build, report tested vs untested in five lines.
```

## Optional artwork

The default demo is fictional. For a real film or player, place matching artwork you can use in `frontend/public/art/` as `movie.webp` and `cricket.webp`. Supply the title and match details with the prompt. Keep artwork out of the model context when it can read local files.

```text
Use /art/movie.webp and /art/cricket.webp from frontend/public for the two ticket faces. Map the supplied title and team names to their matching art in mock data. Keep the original SVG fallback on load failure. Set separate object positions per image and breakpoint. Preserve faces, the bat and the ball. Let shoulders or the bat extend over the perforation without covering controls. Sample one accent per image and keep text contrast strong. No unrelated UI changes. Verify phone and desktop crops.
```

If starting from scratch, these two short image prompts can go to an image model separately. Helium can complete the UI without them.

**Cinema**

```text
Create a wide 3:2 key art still for a fictional Telugu thriller, Opening Night. A determined Indian projectionist in a windblown jacket looks back over one shoulder, dramatically backlit by a huge amber projector lens. Hyderabad rooftops at blue hour, torn screen-print edges, tactile film grain, hard black shadows. Keep face and lens on the right third, the left half near-black and quiet for type. No lettering, logos, borders or watermark.
```

**Cricket**

```text
Wide 3:2 sports editorial poster. Indian batter in an unbranded deep-violet kit completing a powerful lofted cover drive under Hyderabad stadium floodlights. Low camera, crisp rim light, sharp face behind the helmet grille, red ball with a fine curved trail. Confine the figure and raised bat to the right half. Leave the left half dark and calm for typography. Screen-print grain and charcoal shadows. No text, logos or watermark.
```

The visual reference is [Matiks on the App Store](https://apps.apple.com/in/app/matiks-brain-games-puzzles/id6738620563). The ticket shape, poster treatment and handoff flow belong to Book My Wish. Real Web Push, remote access and backend integration are separate from this frontend demo.
