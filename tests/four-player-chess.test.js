const test = require("node:test");
const assert = require("node:assert/strict");
const {
  applyMove,
  chooseBotMove,
  createGame,
  getLegalMoves,
  getLegalMoveList,
  isInCheck,
  isPlayable,
  parseSquare,
  pieceAt
} = require("../four-player-chess.js");

function emptyGame(pieces, turn = "north") {
  const game = createGame({
    north: "North",
    east: "East",
    south: "South",
    west: "West"
  });
  game.board = Array.from({ length: 14 }, () => Array(14).fill(null));
  game.turn = turn;
  for (const [square, seat, type, hasMoved] of pieces) {
    const position = parseSquare(square);
    game.board[position.row][position.col] = { seat, type, hasMoved: Boolean(hasMoved) };
  }
  return game;
}

test("creates the four-arm cross board and gives each side twenty opening moves", () => {
  const game = createGame({
    north: "North",
    east: "East",
    south: "South",
    west: "West"
  });
  assert.equal(isPlayable(0, 0), false);
  assert.equal(isPlayable(0, 6), true);
  assert.equal(pieceAt(game, "h14").type, "king");
  assert.equal(pieceAt(game, "n7").seat, "east");
  assert.equal(pieceAt(game, "h1").seat, "south");
  assert.equal(pieceAt(game, "a7").seat, "west");
  for (const seat of ["north", "east", "south", "west"]) {
    const sideState = { ...game, turn: seat };
    const opening = getLegalMoves(sideState, {
      north: "g13",
      east: "m7",
      south: "g2",
      west: "b7"
    }[seat]);
    assert.equal(opening.length, 2);
    assert.equal(getLegalMoveList(sideState, seat).length, 20);
  }
});

test("cycles turns clockwise and moves each side's pawns toward the center", () => {
  let game = createGame({
    north: "North",
    east: "East",
    south: "South",
    west: "West"
  });
  const moves = [
    ["d13", "d12", "east"],
    ["m11", "l11", "south"],
    ["d2", "d3", "west"],
    ["b11", "c11", "north"]
  ];
  for (const [from, to, nextTurn] of moves) {
    game = applyMove(game, from, to);
    assert.equal(game.turn, nextTurn);
  }
});

test("castles along the player's back rank when the path is safe", () => {
  const game = emptyGame([
    ["h14", "north", "king"],
    ["k14", "north", "rook"],
    ["d1", "south", "king"],
    ["n7", "east", "king"],
    ["a7", "west", "king"]
  ]);
  assert.ok(getLegalMoves(game, "h14").includes("j14"));
  const castled = applyMove(game, "h14", "j14");
  assert.equal(pieceAt(castled, "j14").type, "king");
  assert.equal(pieceAt(castled, "i14").type, "rook");
});

test("eliminates a checkmated player and skips their turn", () => {
  const game = emptyGame([
    ["d14", "north", "king"],
    ["d13", "north", "pawn"],
    ["a11", "north", "rook"],
    ["a10", "north", "rook"],
    ["n11", "east", "king"],
    ["d1", "south", "king"],
    ["a5", "west", "king"]
  ]);
  assert.equal(isInCheck(game, "east"), true);
  const next = applyMove(game, "d13", "d12");
  assert.equal(next.players.east.eliminated, true);
  assert.equal(next.players.east.eliminationReason, "checkmate");
  assert.equal(next.turn, "south");
  assert.equal(pieceAt(next, "n11"), null);
});

test("four-player bots choose legal moves and kings cannot be captured", () => {
  const game = createGame({
    north: { name: "Human", bot: false },
    east: { name: "Bot East", bot: true },
    south: { name: "Bot South", bot: true },
    west: { name: "Bot West", bot: true }
  });
  game.turn = "east";
  const move = chooseBotMove(game, () => 0.5);
  assert.ok(move);
  assert.ok(getLegalMoves(game, move.from).includes(move.to));
  assert.equal(pieceAt(game, "h14").type, "king");

  const kingCapture = emptyGame([
    ["h14", "north", "king"],
    ["h13", "east", "rook"],
    ["n7", "east", "king"],
    ["h1", "south", "king"],
    ["a7", "west", "king"]
  ], "east");
  assert.equal(getLegalMoves(kingCapture, "h13").includes("h14"), false);
  assert.throws(() => applyMove(kingCapture, "h13", "h14"), /not legal/);
});
