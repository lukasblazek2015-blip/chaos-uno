const test = require("node:test");
const assert = require("node:assert/strict");
const { createDeck, createGame, drawCard, isPlayable, playCard } = require("../game.js");

function fixedGame(cards, currentPlayer = 0) {
  return {
    id: "test-game",
    players: [
      { id: "a", name: "A", hand: cards[0] },
      { id: "b", name: "B", hand: cards[1] }
    ],
    drawPile: [{ id: "draw-1", color: "blue", face: 3 }, { id: "draw-2", color: "green", face: 4 }],
    discardPile: [{ id: "top", color: "coral", face: 5 }],
    currentColor: "coral",
    currentPlayer,
    direction: 1,
    status: "playing",
    winnerId: null
  };
}

test("builds a 76-card number-only deck with unique ids", () => {
  const deck = createDeck();
  assert.equal(deck.length, 76);
  assert.equal(new Set(deck.map((card) => card.id)).size, 76);
  assert.ok(deck.every((card) => Number.isInteger(card.face) && card.face >= 0 && card.face <= 9));
});

test("starts a two-player game with seven cards each and a number discard", () => {
  const game = createGame([{ id: "a", name: "A" }, { id: "b", name: "B" }], () => 0.5);
  assert.equal(game.players.length, 2);
  assert.deepEqual(game.players.map((player) => player.hand.length), [7, 7]);
  assert.equal(game.discardPile.length, 1);
  assert.ok(Number.isInteger(game.discardPile[0].face));
  assert.equal(game.drawPile.length, 61);
});

test("matches cards by current color or face number", () => {
  const game = fixedGame([[], []]);
  assert.equal(isPlayable({ color: "coral", face: 1 }, game), true);
  assert.equal(isPlayable({ color: "blue", face: 5 }, game), true);
  assert.equal(isPlayable({ color: "blue", face: 1 }, game), false);
});

test("plays a matching card, advances the turn, and sets a win", () => {
  const game = fixedGame([[{ id: "one", color: "blue", face: 5 }], []]);
  playCard(game, "a", "one");
  assert.equal(game.status, "finished");
  assert.equal(game.winnerId, "a");

  const ongoing = fixedGame([[{ id: "one", color: "coral", face: 2 }, { id: "two", color: "green", face: 4 }], []]);
  playCard(ongoing, "a", "one");
  assert.equal(ongoing.currentPlayer, 1);
  assert.equal(ongoing.currentColor, "coral");
});

test("enforces turns and matching", () => {
  const game = fixedGame([[{ id: "off", color: "blue", face: 2 }], []]);
  assert.throws(() => playCard(game, "b", "off"), /not your turn/);
  assert.throws(() => playCard(game, "a", "off"), /does not match/);
});

test("playing a number advances the turn without applying special effects", () => {
  const game = fixedGame(
    [[{ id: "two", color: "coral", face: 2 }, { id: "five", color: "blue", face: 5 }],
      [{ id: "matching-two", color: "blue", face: 2 }, { id: "extra", color: "green", face: 8 }]]
  );
  playCard(game, "a", "two");
  assert.equal(game.currentPlayer, 1);
  playCard(game, "b", "matching-two");
  assert.equal(game.currentPlayer, 0);
  playCard(game, "a", "five");
  assert.equal(game.status, "finished");
  assert.equal(game.winnerId, "a");
});

test("draws one card and passes the turn", () => {
  const game = fixedGame([[], []]);
  drawCard(game, "a");
  assert.equal(game.players[0].hand.length, 1);
  assert.equal(game.players[0].hand[0].id, "draw-2");
  assert.equal(game.currentPlayer, 1);
});
