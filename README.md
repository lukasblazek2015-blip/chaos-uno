# Chaos Club

Chaos Club is an original, mobile-friendly two-player number-card game. Match the top card by color or number and be the first to empty your hand. Every card is a number card; there are no special cards.

## Play locally

Open `index.html` in a modern browser with an internet connection. PeerJS is loaded from a CDN for online room connections.

## Publish with GitHub Pages

1. Create a GitHub repository and push these files to its `main` branch.
2. In the repository, open **Settings → Pages**.
3. Set the source to **Deploy from a branch**, select `main` and `/(root)`, then save.
4. Share the Pages URL with your friends. One player creates a room and sends the invite link; the other opens it and taps **Join**.

The room uses PeerJS for connection signaling and sends game moves directly between players. Both players need an internet connection and a browser that supports WebRTC. High scores are stored in the browser on each device; they are not a shared online leaderboard.

## Test

With Node.js installed, run:

```sh
node --test tests/game.test.js
```
