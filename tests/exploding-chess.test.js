const test = require("node:test");
const assert = require("node:assert/strict");
const {
  applyMove,
  chooseBotMove,
  createGame,
  getAllLegalMoves,
  getLegalMoves,
  isAtomicCheck,
  parseSquare,
  pieceAt
} = require("../exploding-chess.js");

function emptyGame(pieces, turn = "white") {
  const game = createGame("White", "Black");
  game.board = Array.from({ length: 8 }, () => Array(8).fill(null));
  game.turn = turn;
  for (const [square, color, type, hasMoved] of pieces) {
    const position = parseSquare(square);
    game.board[position.row][position.col] = { color, type, hasMoved: Boolean(hasMoved) };
  }
  return game;
}

test("starts with the standard chess setup and twenty opening moves", () => {
  const game = createGame("White", "Black");
  assert.equal(pieceAt(game, "e1").type, "king");
  assert.equal(pieceAt(game, "e8").type, "king");
  assert.equal(getAllLegalMoves(game, "white").length, 20);
  assert.equal(getLegalMoves(game, "e2").length, 2);
  assert.equal(getLegalMoves(game, "b1").length, 2);
});

test("captures explode the target and nearby non-pawns but spare collateral pawns", () => {
  const game = emptyGame([
    ["e1", "white", "king"],
    ["h8", "black", "king"],
    ["a1", "white", "rook"],
    ["a2", "black", "pawn"],
    ["b2", "white", "bishop"],
    ["b1", "black", "knight"],
    ["b3", "white", "pawn"],
    ["a3", "black", "pawn"]
  ]);
  const next = applyMove(game, "a1", "a2");
  assert.equal(next.status, "playing");
  assert.equal(pieceAt(next, "a2"), null);
  assert.equal(pieceAt(next, "b2"), null);
  assert.equal(pieceAt(next, "b1"), null);
  assert.equal(pieceAt(next, "b3").type, "pawn");
  assert.equal(pieceAt(next, "a3").type, "pawn");
  assert.equal(next.explosion.length, 6);
});

test("a capture that blasts the enemy king wins immediately", () => {
  const game = emptyGame([
    ["h1", "white", "king"],
    ["b5", "black", "king"],
    ["a1", "white", "rook"],
    ["a4", "black", "rook"]
  ]);
  const next = applyMove(game, "a1", "a4");
  assert.equal(next.status, "finished");
  assert.equal(next.winner, "white");
  assert.equal(next.endReason, "explosion");
  assert.equal(pieceAt(next, "b5"), null);
});

test("rejects a capture that would blast the moving player's own king", () => {
  const game = emptyGame([
    ["c4", "white", "king"],
    ["h8", "black", "king"],
    ["b1", "white", "rook"],
    ["b4", "black", "queen"]
  ]);
  assert.throws(() => applyMove(game, "b1", "b4"), /not legal/);
});

test("supports en passant and castling", () => {
  const enPassant = emptyGame([
    ["a1", "white", "king"],
    ["h8", "black", "king"],
    ["e5", "white", "pawn"],
    ["d7", "black", "pawn"]
  ], "black");
  const afterDoubleStep = applyMove(enPassant, "d7", "d5");
  assert.ok(getLegalMoves(afterDoubleStep, "e5").includes("d6"));
  const afterEnPassant = applyMove(afterDoubleStep, "e5", "d6");
  assert.equal(pieceAt(afterEnPassant, "d5"), null);
  assert.equal(pieceAt(afterEnPassant, "d6"), null);

  const castle = emptyGame([
    ["e1", "white", "king"],
    ["h1", "white", "rook"],
    ["e8", "black", "king"]
  ]);
  assert.ok(getLegalMoves(castle, "e1").includes("g1"));
  const afterCastle = applyMove(castle, "e1", "g1");
  assert.equal(pieceAt(afterCastle, "g1").type, "king");
  assert.equal(pieceAt(afterCastle, "f1").type, "rook");
});

test("atomic check means a legal capture could blast a nearby king", () => {
  const game = emptyGame([
    ["e4", "white", "king"],
    ["e8", "black", "king"],
    ["d4", "white", "pawn"],
    ["d8", "black", "rook"]
  ], "black");
  assert.equal(isAtomicCheck(game, "white"), true);
  assert.equal(isAtomicCheck(game, "black"), false);
});

test("a king in atomic check must leave the blast radius", () => {
  const game = emptyGame([
    ["e4", "white", "king"],
    ["h8", "black", "king"],
    ["d4", "white", "pawn"],
    ["d8", "black", "rook"]
  ]);
  assert.equal(isAtomicCheck(game, "white"), true);
  assert.ok(getLegalMoves(game, "e4").includes("f4"));
  const escape = applyMove(game, "e4", "f4");
  assert.equal(isAtomicCheck(escape, "white"), false);
});

test("standard attacks check the king, and checkmate ends the game", () => {
  const check = emptyGame([
    ["e1", "white", "king"],
    ["a8", "black", "king"],
    ["e8", "black", "rook"]
  ]);
  assert.equal(isAtomicCheck(check, "white"), true);
  assert.equal(getLegalMoves(check, "e1").includes("e2"), false);
  assert.equal(getLegalMoves(check, "e1").includes("d1"), true);

  const mate = emptyGame([
    ["h1", "white", "king"],
    ["h8", "black", "king"],
    ["g3", "black", "queen"],
    ["g8", "black", "rook"]
  ], "black");
  const finished = applyMove(mate, "g3", "g2");
  assert.equal(finished.status, "finished");
  assert.equal(finished.winner, "black");
  assert.equal(finished.endReason, "checkmate");
});

test("promotes a pawn to a queen and never permits a direct king capture", () => {
  const promotion = emptyGame([
    ["e1", "white", "king"],
    ["h8", "black", "king"],
    ["a7", "white", "pawn"]
  ]);
  const promoted = applyMove(promotion, "a7", "a8");
  assert.equal(pieceAt(promoted, "a8").type, "queen");

  const kingCapture = emptyGame([
    ["h1", "white", "king"],
    ["a1", "white", "rook"],
    ["a8", "black", "king"]
  ]);
  assert.equal(getLegalMoves(kingCapture, "a1").includes("a8"), false);
});

test("alternates legal turns throughout a sequence of moves", () => {
  let game = createGame("White", "Black");
  let plies = 0;
  while (game.status === "playing" && plies < 32) {
    const moves = [];
    for (let row = 0; row < 8; row += 1) {
      for (let col = 0; col < 8; col += 1) {
        const piece = game.board[row][col];
        if (!piece || piece.color !== game.turn) continue;
        const from = `${"abcdefgh"[col]}${8 - row}`;
        for (const to of getLegalMoves(game, from)) moves.push({ from, to });
      }
    }
    if (!moves.length) break;
    const move = moves[(plies * 17 + 3) % moves.length];
    game = applyMove(game, move.from, move.to);
    plies += 1;
  }
  assert.ok(plies >= 8);
});

test("the bot chooses legal moves and takes a winning king blast", () => {
  const game = emptyGame([
    ["h8", "black", "king"],
    ["b5", "white", "king"],
    ["a8", "black", "rook"],
    ["a4", "white", "rook"]
  ], "black");
  const move = chooseBotMove(game, () => 0.5);
  assert.equal(move.from, "a8");
  assert.equal(move.to, "a4");
  const result = applyMove(game, move.from, move.to);
  assert.equal(result.winner, "black");

  const opening = createGame("White", "Black");
  opening.turn = "black";
  const reply = chooseBotMove(opening, () => 0.5);
  assert.ok(getLegalMoves(opening, reply.from).includes(reply.to));
});
