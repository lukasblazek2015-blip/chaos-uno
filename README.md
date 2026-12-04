# Chaos Club

Chaos Club is an original, mobile-friendly card game for two to four seats. Mix human players and bots, choose Easy, Medium, or Hard bot difficulty, match cards by color or number, and play special action cards.

## Play locally

Open `index.html` in a modern browser with an internet connection. PeerJS is loaded from a CDN for online room connections.

## Publish with GitHub Pages

1. Create a GitHub repository and push these files to its `main` branch.
2. In the repository, open **Settings → Pages**.
3. Set the source to **Deploy from a branch**, select `main` and `/(root)`, then save.
4. Share the Pages URL with your friends. One player creates a room and sends the invite link; the other opens it and taps **Join**.

Choose how many people and bots should play before creating a room. To play alone, choose one person and at least one bot; bot-only games do not need the online room connection. To invite friends, choose the total number of people (including you) and bots; share the room code or QR invite and the game starts once all human seats join. Bot difficulty is selected when the room is created.

Rooms use PeerJS for connection signaling and send game moves directly between the host and players. All players need an internet connection and a browser that supports WebRTC. High scores are stored in the browser on each device; they are not a shared online leaderboard.

## Test

With Node.js installed, run:

```sh
node --test tests/game.test.js
```
