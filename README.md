# Chaos Club

Chaos Club is a mobile-friendly game library with **Chaos Cards**, **Exploding Chess**, and **Four-Player Chess**. Chaos Cards is an original card battle for two to four seats. Mix human players and bots, choose Easy, Medium, or Hard bot difficulty, match cards by color or number, and play special action cards. Empty your hand to claim first place; the game continues until everyone is ranked. Finished players spectate and can see the remaining hands.

## Play locally

Open `index.html` in a modern browser with an internet connection and choose a game. PeerJS is loaded from a CDN for online room connections.

## Publish with GitHub Pages

1. Create a GitHub repository and push these files to its `main` branch.
2. In the repository, open **Settings → Pages**.
3. Set the source to **Deploy from a branch**, select `main` and `/(root)`, then save.
4. Share the Pages URL with your friends. One player creates a room and sends the invite link; the other opens it and taps **Join**.

Choose how many people and bots should play before creating a room. To play alone, choose one person and at least one bot; bot-only games do not need the online room connection. To invite friends, choose the total number of people (including you) and bots; share the room code or QR invite and the game starts once all human seats join. Bot difficulty is selected when the room is created.

In **Player settings**, you can enable automatic drawing when your hand has no playable cards. It is off by default and saved only in the current browser on the current device.

Rooms use PeerJS for connection signaling and send game moves directly between the host and players. All players need an internet connection and a browser that supports WebRTC. Game results are kept on this device and placement totals are also saved online for signed-in profiles.

## Exploding Chess

Exploding Chess is an Atomic Chess variant with standard chess checks. Play solo against the Atomic Bot, host an online room and share its invite link, or join a friend's room code. The bot chooses legal moves, looks for winning blasts, and avoids captures that would destroy its own king. Chess uses standard piece movement, castling, and en passant; pawns automatically promote to queens. On a capture, the captured piece and the capturing piece are destroyed, along with adjacent non-pawns. Nearby pawns survive. A king is in check when attacked by a normal chess move or threatened by a capture that could blast a nearby piece. The king cannot be captured directly; checkmate ends the game. The threatened king is highlighted, and legal moves must escape or remove the threat. Stalemate is a draw, and captures that would blast your own king are not allowed. Pieces animate smoothly when they move.

## Four-Player Chess

Four-Player Chess is a free-for-all on a cross-shaped 14×14 board. Play locally against three bots, host an online room, or invite up to three friends from the Friends menu; bots can fill empty seats. Players take turns North → East → South → West. Checkmate or stalemate eliminates that player and their pieces; the last king standing wins. Pawns promote to queens on the far edge, and castling and en passant are supported.

## Username profiles

Chaos Club asks you to sign in or create a username before entering the game library. Your username is remembered on the current device; passwords are never saved. A password-protected profile asks for its password again on a new visit. The Hall of Chaos is public to view without an account or password.

The app uses the `chaos-games` Supabase project to store usernames and placement counts. In Supabase, open **SQL Editor** and run [`supabase/schema.sql`](./supabase/schema.sql) (run it again on existing projects to add placement columns and optional profile passwords). This enables the Hall of Chaos leaderboard, which lists first- through fourth-place finishes. To enable friends and play requests, also run [`supabase/friends.sql`](./supabase/friends.sql). Username-only profiles are not identity-verified; use a unique username and add a password if you want to protect score updates.

Games can read the signed-in public profile through `window.ChaosClub.profile` (for example, `window.ChaosClub.profile.username`). The object is `null` until a profile is loaded and does not expose passwords.

The crown is a visual owner badge for the `owner_luky` username in profile lists, the leaderboard, and game player names. It does not grant special game permissions.

Profiles are public to view, and passwords are optional. A password is stored as a server-side bcrypt hash and protects placement-score updates; it cannot be recovered because profiles do not use email. The first person to set a password on an unprotected username can claim it, so choose a unique username. Passwords require the updated schema and are never saved in the browser's local storage. Failed password checks are temporarily rate-limited using a one-way hash of the request address. Friend links and play requests remain public and are not protected by profile passwords. Do not use a real name or store private information. The browser uses a publishable API key; never put a Supabase secret or service-role key in the site.

## Friends and play requests

Use **Friends** in the game library to browse registered accounts, search usernames, and see public win counts. Load your username to add or remove friends. Select a game and invite your friends from the same menu: Chaos Cards supports up to three friends and optional bots in a four-seat room; Exploding Chess is 1v1; Four-Player Chess supports up to three friends, with bots filling remaining seats. Friends can accept or decline from their **Friends → Play requests** list; accepted requests open the matching game. Incoming requests are checked about every 10 seconds. Everyone needs the game open and an internet connection while playing.

Friend links and play requests are public database records, not identity-verified invitations. Anyone can view or alter them, and username-only profiles can be impersonated. Only share usernames you are comfortable making public.

## Test

With Node.js installed, run:

```sh
node --test tests/game.test.js tests/exploding-chess.test.js
```
