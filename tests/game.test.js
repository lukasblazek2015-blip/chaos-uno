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

test("builds a 108-card deck with numbers, actions, and wild cards", () => {
  const deck = createDeck();
  assert.equal(deck.length, 108);
  assert.equal(new Set(deck.map((card) => card.id)).size, 108);
  assert.equal(deck.filter((card) => Number.isInteger(card.face)).length, 76);
  assert.equal(deck.filter((card) => card.face === "draw2").length, 8);
  assert.equal(deck.filter((card) => card.face === "wild4").length, 4);
});

test("starts a two-player game with seven cards each and a colored discard", () => {
  const game = createGame([{ id: "a", name: "A" }, { id: "b", name: "B" }], () => 0.5);
  assert.equal(game.players.length, 2);
  assert.deepEqual(game.players.map((player) => player.hand.length), [7, 7]);
  assert.equal(game.discardPile.length, 1);
  assert.ok(["coral", "blue", "yellow", "green"].includes(game.discardPile[0].color));
  assert.ok(Number.isInteger(game.discardPile[0].face));
  assert.equal(game.drawPile.length, 93);
});

test("matches cards by color, face, or wild card", () => {
  const game = fixedGame([[], []]);
  assert.equal(isPlayable({ color: "coral", face: 1 }, game), true);
  assert.equal(isPlayable({ color: "blue", face: 5 }, game), true);
  assert.equal(isPlayable({ color: "blue", face: 1 }, game), false);
  assert.equal(isPlayable({ color: "wild", face: "wild4" }, game), true);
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

test("wild cards require and set a chosen color", () => {
  const game = fixedGame([[{ id: "wild", color: "wild", face: "wild" }, { id: "extra", color: "blue", face: 5 }], []]);
  assert.throws(() => playCard(game, "a", "wild"), /Choose a color/);
  playCard(game, "a", "wild", "green");
  assert.equal(game.currentColor, "green");
  assert.equal(game.currentPlayer, 1);
});

test("skip and reverse cards skip the other player in a two-player game", () => {
  const skip = fixedGame([[{ id: "skip", color: "coral", face: "skip" }, { id: "extra", color: "blue", face: 1 }], []]);
  playCard(skip, "a", "skip");
  assert.equal(skip.currentPlayer, 0);

  const reverse = fixedGame([[{ id: "reverse", color: "coral", face: "reverse" }, { id: "extra", color: "blue", face: 1 }], []]);
  playCard(reverse, "a", "reverse");
  assert.equal(reverse.direction, -1);
  assert.equal(reverse.currentPlayer, 0);
});

test("draw-two and wild-four cards penalize the opponent and keep the turn", () => {
  const drawTwo = fixedGame([[{ id: "tax", color: "coral", face: "draw2" }, { id: "extra", color: "blue", face: 1 }], []]);
  playCard(drawTwo, "a", "tax");
  assert.equal(drawTwo.players[1].hand.length, 2);
  assert.equal(drawTwo.currentPlayer, 0);

  const wildFour = fixedGame([[{ id: "four", color: "wild", face: "wild4" }, { id: "extra", color: "blue", face: 1 }], []]);
  playCard(wildFour, "a", "four", "yellow");
  assert.equal(wildFour.players[1].hand.length, 4);
  assert.equal(wildFour.currentPlayer, 0);
  assert.equal(wildFour.currentColor, "yellow");
});

test("draws one card and passes the turn", () => {
  const game = fixedGame([[], []]);
  drawCard(game, "a");
  assert.equal(game.players[0].hand.length, 1);
  assert.equal(game.players[0].hand[0].id, "draw-2");
  assert.equal(game.currentPlayer, 1);
});
