# Browser QA

Run: 2026-11-29T10:29:32.779Z

Chrome desktop 1440×1000 and mobile emulation 390×844. Two separate browser contexts use an isolated local server on port 3011.

## Passed

- avatar selection changes sprite
- private room created
- second browser joins same room
- non-host cannot change lobby settings
- opt-in voice exchanges audio tracks and supports mute and leave
- host settings synchronize
- lobby chat reaches other player
- word hidden from guesser
- drawing synchronized to second browser
- undo synchronizes
- fill and clear synchronize
- correct guess reveals word and awards score
- settings and theme persist
- mobile homepage fits viewport
- no uncaught browser exceptions

## Failures

None.

## Limits

Mobile emulation does not replace physical phone checks. These checks validate local functionality, not exact parity with the original private server, word databases, scoring, or audio. Deployment status is tracked separately by Sites.
