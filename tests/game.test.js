const test = require("node:test");
const assert = require("node:assert/strict");
const { chooseBotAction, createDeck, createGame, drawCard, isPlayable, playCard } = require("../game.js");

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
    winnerId: null,
    finishOrder: []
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

test("supports two to four players and rejects other table sizes", () => {
  for (let count = 2; count <= 4; count += 1) {
    const players = Array.from({ length: count }, (_, index) => ({ id: `p${index}`, name: `Player ${index}` }));
    const game = createGame(players, () => 0.5);
    assert.equal(game.players.length, count);
    assert.ok(game.players.every((player) => player.hand.length === 7));
  }
  assert.throws(() => createGame([{ id: "solo", name: "Solo" }]), /two to four/);
  assert.throws(() => createGame(Array.from({ length: 5 }, (_, i) => ({ id: `p${i}`, name: `P${i}` }))), /two to four/);
});

test("supports the configured mix of human and bot seats", () => {
  for (const [humanCount, botCount] of [[1, 1], [1, 3], [2, 2], [3, 1], [4, 0]]) {
    const players = Array.from({ length: humanCount + botCount }, (_, index) => ({
      id: `p${index}`,
      name: `Player ${index}`,
      isBot: index >= humanCount,
      difficulty: index >= humanCount ? "hard" : undefined
    }));
    const game = createGame(players, () => 0.5);
    assert.equal(game.players.filter((player) => !player.isBot).length, humanCount);
    assert.equal(game.players.filter((player) => player.isBot).length, botCount);
    assert.ok(game.players.filter((player) => player.isBot).every((player) => player.difficulty === "hard"));
  }
});

test("matches cards by color, face, or wild card", () => {
  const game = fixedGame([[], []]);
  assert.equal(isPlayable({ color: "coral", face: 1 }, game), true);
  assert.equal(isPlayable({ color: "blue", face: 5 }, game), true);
  assert.equal(isPlayable({ color: "blue", face: 1 }, game), false);
  assert.equal(isPlayable({ color: "wild", face: "wild4" }, game), true);
});

test("first place finishes their hand without ending the game", () => {
  const game = fixedGame([[{ id: "one", color: "blue", face: 5 }], []]);
  playCard(game, "a", "one");
  assert.equal(game.status, "playing");
  assert.equal(game.winnerId, "a");
  assert.deepEqual(game.finishOrder, ["a"]);
  assert.equal(game.currentPlayer, 1);

  const ongoing = fixedGame([[{ id: "one", color: "coral", face: 2 }, { id: "two", color: "green", face: 4 }], []]);
  playCard(ongoing, "a", "one");
  assert.equal(ongoing.currentPlayer, 1);
  assert.equal(ongoing.currentColor, "coral");
});

test("continues after first place, skips finished players, and records final placements", () => {
  const game = {
    id: "placements",
    players: [
      { id: "a", name: "A", hand: [{ id: "a-last", color: "coral", face: 2 }] },
      { id: "b", name: "B", hand: [
        { id: "b-skip", color: "coral", face: "skip" },
        { id: "b-last", color: "coral", face: 2 }
      ] },
      { id: "c", name: "C", hand: [{ id: "c-last", color: "coral", face: 3 }] },
      { id: "d", name: "D", hand: [{ id: "d-last", color: "coral", face: 5 }] }
    ],
    drawPile: [],
    discardPile: [{ id: "top", color: "coral", face: 4 }],
    currentColor: "coral",
    currentPlayer: 0,
    direction: 1,
    status: "playing",
    winnerId: null,
    finishOrder: []
  };

  playCard(game, "a", "a-last");
  assert.deepEqual(game.finishOrder, ["a"]);
  assert.equal(game.status, "playing");
  assert.equal(game.currentPlayer, 1);

  playCard(game, "b", "b-skip");
  assert.equal(game.currentPlayer, 3);

  playCard(game, "d", "d-last");
  assert.deepEqual(game.finishOrder, ["a", "d"]);
  assert.equal(game.currentPlayer, 1);

  playCard(game, "b", "b-last");
  assert.deepEqual(game.finishOrder, ["a", "d", "b"]);
  assert.equal(game.currentPlayer, 2);
  assert.equal(game.status, "playing");

  playCard(game, "c", "c-last");
  assert.deepEqual(game.finishOrder, ["a", "d", "b", "c"]);
  assert.equal(game.status, "finished");
  assert.equal(game.winnerId, "a");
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

test("special cards correctly advance turns around a four-player table", () => {
  const players = [
    { id: "a", name: "A", hand: [{ id: "skip", color: "coral", face: "skip" }, { id: "extra", color: "blue", face: 1 }] },
    { id: "b", name: "B", hand: [] },
    { id: "c", name: "C", hand: [] },
    { id: "d", name: "D", hand: [] }
  ];
  const game = {
    players,
    drawPile: [],
    discardPile: [{ id: "top", color: "coral", face: 4 }],
    currentColor: "coral",
    currentPlayer: 0,
    direction: 1,
    status: "playing",
    winnerId: null
  };
  playCard(game, "a", "skip");
  assert.equal(game.currentPlayer, 2);
});

test("bots choose legal plays or draw at every difficulty", () => {
  for (const difficulty of ["easy", "medium", "hard"]) {
    const game = fixedGame([[{ id: `${difficulty}-wild`, color: "wild", face: "wild" }], []]);
    game.players[0].hand.push({ id: `${difficulty}-number`, color: "coral", face: 2 });
    const action = chooseBotAction(game, "a", difficulty, () => 0);
    assert.equal(action.type, "play");
    assert.ok(game.players[0].hand.some((card) => card.id === action.cardId));
    if (action.cardId === `${difficulty}-wild`) assert.ok(["coral", "blue", "yellow", "green"].includes(action.color));
  }

  const game = fixedGame([[{ id: "unplayable", color: "blue", face: 2 }], []]);
  assert.deepEqual(chooseBotAction(game, "a", "hard"), { type: "draw" });
  assert.throws(() => chooseBotAction(game, "b", "easy"), /not this bot's turn/);
});

test("hard bots punish an opponent who is close to winning", () => {
  const game = fixedGame([
    [
      { id: "number", color: "coral", face: 4 },
      { id: "tax", color: "coral", face: "draw2" }
    ],
    [{ id: "last-card", color: "blue", face: 1 }]
  ]);
  const action = chooseBotAction(game, "a", "hard");
  assert.equal(action.cardId, "tax");
});

test("draws one card and passes the turn", () => {
  const game = fixedGame([[], []]);
  drawCard(game, "a");
  assert.equal(game.players[0].hand.length, 1);
  assert.equal(game.players[0].hand[0].id, "draw-2");
  assert.equal(game.currentPlayer, 1);
});
