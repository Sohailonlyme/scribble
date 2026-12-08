# Scribble

Run `npm ci` and `npm start`, then open http://localhost:3000. To play together on the same network, run `HOST=0.0.0.0 npm start`, then open the server computer's LAN address on port 3000 and share a private room's invite link. Public matchmaking connects visitors to this independent instance only.

The hosted build runs as a Worker using D1 for room state. Run `node scripts/build-worker.mjs` to build it with the Site manifest.

## Verify

- `npm run check` — JavaScript syntax checks.
- `npm test` — multiplayer server integration tests.
- `node tests/browser.mjs` — Chrome UI tests (uses installed Google Chrome on macOS).

Run `node tests/mobile-qa.mjs` for touch gestures and keyboard layout. Run `node scripts/build-worker.mjs && node tests/hosted-browser.mjs` for the delayed-network two-player drawing regression.

Use two browser profiles or devices for two independent players. Create a private room, share the invite, change settings, start, choose a word, draw, guess, and check scores. Test undo, fill, right-click secondary colors, hints, timed turns, custom words, settings, moderation, and mobile touch interaction.

## Architecture

The frontend is authored vanilla HTML/CSS/JavaScript. `server.mjs` is an independently implemented Node HTTP server with WebSocket drawing updates, SSE fallback, authenticated player tokens and room-specific actions. The original production JavaScript is not included. No build or runtime dependencies are required; Playwright is only a development dependency.

Local room state lives in memory and resets when the server restarts. Reports are appended to a local `reports.jsonl` file; they are not sent to Skribbl or an external moderation service. Rooms expire after disconnected participants leave. The hosted Worker exposes the same game actions and event stream.

## Source and fidelity

Reference: https://skribbl.io/ . Original illustrations, animated GIFs and fonts are preserved locally, with their source mapping in `docs/research/`. Layout and mechanics are recreated from observed public screens. Original advertising/tracking integrations are omitted. Links to the original credits and terms retain their destination.

This is an independent recreation, not connected to Skribbl's servers. The original word dictionaries, scoring formula, anti-abuse systems, moderation infrastructure, matchmaking population and backend are not public. Matching these exactly cannot be verified; the implementation supplies its own equivalents. Browser checks do not substitute for the owner's review or physical-phone testing.

## Room voice

Open **Voice** in the room and choose **Join voice** to enable the microphone. Use **Mute mic** or **Leave voice** at any time. Each participant must opt in. Voice works over HTTPS or loopback and uses WebRTC with a public STUN service. Networks that require a TURN relay may prevent a connection.
